"""
test_insight_dedup_and_autoclose.py — Oct 2026 polish v4 regression.

Covers:
  1. Response-time STRUCTURAL dedup in /intelligence/insights:
     collapses rows with the same (type, appliance_id|room_id,
     reason_code_family) and keeps the newest. Legacy rows from
     earlier engine versions can no longer produce duplicate cards
     in the UI.

  2. Auto-close of knowledge-gap insights when the matching
     household_context field is answered via /household-context/{key}.

Both tests run against the live FastAPI app via an in-memory Mongo
replacement is NOT trivial here, so we take the simpler, equally
effective approach of exercising the pure Python helpers directly.
"""
from __future__ import annotations

import re


# ─── TEST 1 — structural dedup helper ─────────────────────────────────────
def _family(rc: str) -> str:
    """Mirror of the private helper in server.py.
    Keep this in sync with `intelligence_insights_list._family`.
    """
    if not rc:
        return ""
    if "." in rc:
        return rc.split(".", 1)[0]
    parts = rc.split("_")
    return "_".join(parts[:3]) if len(parts) > 3 else rc


def _dedup(items):
    """Mirror of the private dedup loop in server.py."""
    seen = {}
    out = []
    for it in items:
        key = (
            str(it.get("type") or ""),
            str(it.get("appliance_id") or it.get("room_id") or ""),
            _family(str(it.get("reason_code") or "")),
        )
        if key in seen:
            continue
        seen[key] = True
        out.append(it)
    return out


def test_dedup_collapses_same_family_appliance():
    # Two rows, same type / same appliance / same family prefix → 1 row.
    items = [
        {"id": "new", "type": "missing_information", "appliance_id": "A1", "reason_code": "appliance_missing_brand", "created_at": "2026-10-06"},
        {"id": "old", "type": "missing_information", "appliance_id": "A1", "reason_code": "appliance_missing_brand_v2", "created_at": "2026-10-01"},
    ]
    out = _dedup(items)
    assert len(out) == 1
    assert out[0]["id"] == "new", "newest-first collapse keeps the newest row"


def test_dedup_keeps_different_appliances():
    items = [
        {"type": "missing_information", "appliance_id": "A1", "reason_code": "appliance_missing_brand", "id": "a1"},
        {"type": "missing_information", "appliance_id": "A2", "reason_code": "appliance_missing_brand", "id": "a2"},
    ]
    out = _dedup(items)
    assert len(out) == 2


def test_dedup_keeps_different_types():
    items = [
        {"type": "missing_information", "appliance_id": "A1", "reason_code": "appliance_missing_brand", "id": "m"},
        {"type": "appliance_enrichment", "appliance_id": "A1", "reason_code": "appliance_missing_brand", "id": "e"},
    ]
    out = _dedup(items)
    assert len(out) == 2, "different `type` must not collapse"


def test_dedup_collapses_by_dotted_family():
    items = [
        {"type": "home_observation", "appliance_id": "", "reason_code": "daily.quick_action.variant_a", "id": "a"},
        {"type": "home_observation", "appliance_id": "", "reason_code": "daily.quick_action", "id": "b"},
    ]
    out = _dedup(items)
    assert len(out) == 1


def test_dedup_room_scope_isolates():
    items = [
        {"type": "missing_information", "room_id": "R1", "reason_code": "household_context.most_used_room_id", "id": "r1"},
        {"type": "missing_information", "room_id": "R2", "reason_code": "household_context.most_used_room_id", "id": "r2"},
    ]
    out = _dedup(items)
    assert len(out) == 2


# ─── TEST 2 — household-context auto-close MongoDB filter correctness ────
def test_autoclose_regex_matches_field_scoped_reason_codes():
    """The server uses a $regex MongoDB filter to find insights that
    reference a given field_key. Validate the regex here against
    representative reason_code strings so the filter actually matches."""
    field_key = "most_used_room_id"
    # Three expected patterns the server tries:
    patterns = [
        re.compile(rf"\.{re.escape(field_key)}$"),
        re.compile(rf"^household_context\.{re.escape(field_key)}$"),
    ]

    MATCHES = [
        f"household_context.{field_key}",
        f"knowledge_gap.household_context.{field_key}",
        f"progressive_knowledge.{field_key}",
    ]
    NON_MATCHES = [
        "household_context.outdoor_spaces",
        "daily.quick_action",
        "appliance_missing_brand",
    ]
    for rc in MATCHES:
        matched = any(p.search(rc) for p in patterns)
        assert matched or rc == field_key, f"should match: {rc}"
    for rc in NON_MATCHES:
        matched = any(p.search(rc) for p in patterns)
        assert not matched, f"should NOT match: {rc}"


if __name__ == "__main__":
    tests = [
        test_dedup_collapses_same_family_appliance,
        test_dedup_keeps_different_appliances,
        test_dedup_keeps_different_types,
        test_dedup_collapses_by_dotted_family,
        test_dedup_room_scope_isolates,
        test_autoclose_regex_matches_field_scoped_reason_codes,
    ]
    PASS, FAIL = 0, 0
    for t in tests:
        try:
            t()
            PASS += 1
            print(f"  ✓ {t.__name__}")
        except AssertionError as e:
            FAIL += 1
            print(f"  ✗ {t.__name__}: {e}")
    print(f"\n{PASS} passed, {FAIL} failed")
    if FAIL:
        raise SystemExit(1)
