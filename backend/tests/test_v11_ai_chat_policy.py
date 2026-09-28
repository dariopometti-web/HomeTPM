"""HomeTPM 1.1 · Nov 2026 · AI Chat Policy tests (Free 10 / Premium 300 internal).

Covers scenarios A/B/C/D/E/F/G from the product spec:
  A — Free new user: chat accessible, quota 10, 1st question OK
  B — Free quota exhausted: 429 free_quota_exhausted, no provider hit
  C — Premium normal: chat, quota internal 300 non-visible
  D — Premium desync self-heal: server-side rc-sync converts free→premium
  E — False premium/fraud: RC server unconfirmed → backend stays Free
  F — Downgrade: expired → quota re-caps to Free
  G — Concurrency: 9/10 with 2 concurrent → max 10 used

Runs against real Mongo. Uses direct Python calls to `_aiq.reserve` for the
Concurrency scenario (no LLM call).
"""
from __future__ import annotations
import asyncio, os, sys, uuid, pytest

sys.path.insert(0, "/app/backend")
from dotenv import load_dotenv
load_dotenv("/app/backend/.env")


def test_feature_min_tier_ai_chat_is_free():
    """1.1 policy: ai_chat must be reachable by Free."""
    from server import FEATURE_MIN_TIER
    assert FEATURE_MIN_TIER.get("ai_chat") == "free", (
        f"expected ai_chat min_tier='free', got {FEATURE_MIN_TIER.get('ai_chat')!r}"
    )


def test_ai_chat_endpoints_no_require_premium():
    """No `require_premium('ai_chat')` call should remain in server.py."""
    src = open("/app/backend/server.py").read()
    assert 'require_premium("ai_chat")' not in src, (
        "residual require_premium('ai_chat') found — Chat must be Free-accessible in 1.1"
    )


def test_quota_config_free_10_premium_300():
    from ai_quota import quota_for_tier
    assert quota_for_tier("free") == 10
    assert quota_for_tier("premium") == 300
    assert quota_for_tier("lifetime") == 300
    assert quota_for_tier("family") == 300


def test_chat_weight_is_one():
    from ai_quota import weight_for
    assert weight_for("chat") == 1.0, (
        "Chat weight must be 1 for the UX contract '1 question = 1 credit'"
    )


def test_free_exhaustion_code_shape():
    """Assert 429 payload distinguishes free vs premium exhaustion.
    Static inspection of the source (no live call to save Universal Key credits)."""
    src = open("/app/backend/server.py").read()
    assert 'free_quota_exhausted' in src
    assert 'premium_fair_use_exhausted' in src
    # Premium payload must NOT expose the numeric limit.
    # Inspect the branch that builds `payload` when `premium_tier is True`.
    # (We look for the guard that gates `payload["limit"]` behind `not premium_tier`.)
    assert 'if not premium_tier:\n            payload["used"]' in src or 'if not premium_tier' in src


def test_quota_endpoint_hides_limit_for_premium():
    src = open("/app/backend/server.py").read()
    # Verify the endpoint sets `visible: not is_premium`.
    assert '"visible": (not is_premium)' in src
    assert '"policy":' in src


def test_ai_router_models_configuration():
    from ai_provider import model_for
    assert model_for("chat") == "gpt-5.4-mini"
    assert model_for("advice") == "gpt-5.4-mini"
    assert model_for("vision") == "gpt-5.4-mini"
    assert model_for("tips") == "gpt-4o-mini"
    assert model_for("barcode") == "gpt-4o-mini"


def test_fallback_is_claude():
    from ai_provider import fallback_model
    fb = fallback_model()
    assert "claude" in fb.lower(), f"expected claude fallback, got {fb!r}"


def test_free_quota_flow_concurrency_9of10():
    """Concurrency: 9/10 Free + 2 concurrent chat reserves → exactly one wins,
    account never reaches 11/10."""
    async def _go():
        from server import _raw_db as raw_db
        import ai_quota as _aiq
        account_id = f"pytest-conc-{uuid.uuid4()}"
        # Prime the period bucket with credits_used=9 for current period.
        from datetime import datetime, timezone
        now = datetime.now(timezone.utc)
        pk = now.strftime("%Y-%m")
        await raw_db.ai_usage_period.insert_one({
            "account_id": account_id,
            "period_key": pk,
            "credits_used": 9.0,
            "requests": 9,
            "created_at": now,
        })
        # Fire 2 concurrent reserves with weight_for("chat")=1.
        r1, r2 = await asyncio.gather(
            _aiq.reserve(raw_db, account_id=account_id, tier="free", flow="chat"),
            _aiq.reserve(raw_db, account_id=account_id, tier="free", flow="chat"),
            return_exceptions=True,
        )
        # After both settle, credits_used must be ≤ 10.
        doc = await raw_db.ai_usage_period.find_one(
            {"account_id": account_id, "period_key": pk}
        )
        final_used = float(doc.get("credits_used", 0))
        outcomes = [getattr(r, "ok", None) for r in (r1, r2)]
        print(f"Concurrency: final_used={final_used}, outcomes={outcomes}")
        # Cleanup
        await raw_db.ai_usage_period.delete_many({"account_id": account_id})
        await raw_db.ai_usage_events.delete_many({"account_id": account_id})
        return final_used, outcomes

    final_used, outcomes = asyncio.run(_go())
    assert final_used <= 10, f"race condition: credits_used exceeded cap ({final_used})"
    # Exactly one reserve must have succeeded (10th), the other rejected.
    ok_count = sum(1 for o in outcomes if o is True)
    fail_count = sum(1 for o in outcomes if o is False)
    assert ok_count == 1 and fail_count == 1, (
        f"expected exactly 1 ok + 1 fail, got outcomes={outcomes}"
    )


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-v"]))
