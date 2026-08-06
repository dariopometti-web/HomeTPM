"""
Iteration 17 — RevenueCat multi-tier subscription + webhook tests.

Covers:
 - GET /api/subscription/status new schema (tier, features, tier_hierarchy, feature_matrix, ...)
 - POST /api/subscription/dev-toggle multi-tier ({tier:'premium'|'lifetime'|'free'}) + legacy ({premium:true}) + validation
 - AI endpoints gated via require_tier -> 402 (free) / 200 (premium)
 - GET /api/weather NOT gated
 - POST /api/revenuecat/webhook: INITIAL_PURCHASE / RENEWAL / UNCANCELLATION / EXPIRATION / CANCELLATION
 - Webhook dedup by event.id
 - Webhook 400 when event.id missing
"""

import os
import time
import uuid
import pytest
import requests
from dotenv import load_dotenv

load_dotenv("/app/frontend/.env")
BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    yield s
    # Always leave the singleton subscription at 'free' at the end so we
    # don't leak state into the next iteration.
    try:
        s.post(f"{API}/subscription/dev-toggle", json={"tier": "free"}, timeout=10)
    except Exception:
        pass


def _reset_free(client):
    r = client.post(f"{API}/subscription/dev-toggle", json={"tier": "free"}, timeout=10)
    assert r.status_code == 200, r.text
    assert r.json()["tier"] == "free"


# --------------------------------------------------------------------
# /subscription/status schema
# --------------------------------------------------------------------
class TestSubscriptionStatus:
    def test_status_schema_free(self, client):
        _reset_free(client)
        r = client.get(f"{API}/subscription/status", timeout=10)
        assert r.status_code == 200
        d = r.json()
        # New fields
        for k in ("tier", "plan", "is_premium", "features", "tier_hierarchy",
                  "feature_matrix", "store", "environment", "product_id",
                  "will_renew", "source", "app_user_id"):
            assert k in d, f"missing key {k}"
        assert d["tier"] == "free"
        assert d["is_premium"] is False
        assert d["plan"] == "free"
        assert isinstance(d["features"], dict)
        assert d["features"].get("ai_chat") is False
        assert d["features"].get("ai_advice") is False
        assert d["tier_hierarchy"].get("premium") == 1
        assert d["feature_matrix"].get("ai_chat") == "premium"


# --------------------------------------------------------------------
# /subscription/dev-toggle multi-tier + legacy compat + validation
# --------------------------------------------------------------------
class TestDevToggle:
    def test_dev_toggle_premium_tier(self, client):
        r = client.post(f"{API}/subscription/dev-toggle", json={"tier": "premium"}, timeout=10)
        assert r.status_code == 200
        d = r.json()
        assert d["tier"] == "premium"
        assert d["is_premium"] is True
        assert d["features"]["ai_chat"] is True
        assert d["features"]["ai_advice"] is True

    def test_dev_toggle_lifetime(self, client):
        r = client.post(f"{API}/subscription/dev-toggle", json={"tier": "lifetime"}, timeout=10)
        assert r.status_code == 200
        d = r.json()
        assert d["tier"] == "lifetime"
        assert d["is_premium"] is True
        assert d["expires_at"] is None
        # lifetime should still grant premium features
        assert d["features"]["ai_chat"] is True

    def test_dev_toggle_free(self, client):
        r = client.post(f"{API}/subscription/dev-toggle", json={"tier": "free"}, timeout=10)
        assert r.status_code == 200
        assert r.json()["tier"] == "free"

    def test_dev_toggle_legacy_bool(self, client):
        r = client.post(f"{API}/subscription/dev-toggle", json={"premium": True}, timeout=10)
        assert r.status_code == 200
        d = r.json()
        assert d["is_premium"] is True
        assert d["tier"] == "premium"
        # Cleanup back to free
        client.post(f"{API}/subscription/dev-toggle", json={"premium": False}, timeout=10)

    def test_dev_toggle_unknown_tier_400(self, client):
        r = client.post(f"{API}/subscription/dev-toggle", json={"tier": "nonexistent"}, timeout=10)
        assert r.status_code == 400
        assert "unknown_tier" in str(r.json().get("detail", "")).lower()


# --------------------------------------------------------------------
# require_tier gating on AI endpoints
# --------------------------------------------------------------------
class TestTierGating:
    def test_ai_chat_history_402_when_free(self, client):
        _reset_free(client)
        r = client.get(f"{API}/ai/chat/history", timeout=10)
        assert r.status_code == 402

    def test_ai_daily_advice_402_when_free(self, client):
        _reset_free(client)
        r = client.get(f"{API}/ai/daily-advice", timeout=10)
        assert r.status_code == 402

    def test_ai_endpoints_ok_when_premium(self, client):
        client.post(f"{API}/subscription/dev-toggle", json={"tier": "premium"}, timeout=10)
        r = client.get(f"{API}/ai/chat/history", timeout=15)
        assert r.status_code == 200
        # dismiss/save use path param — with a fake id we expect either 200
        # (endpoint is idempotent) or 404 (not found) but NOT 402.
        rd = client.post(f"{API}/ai/advice/{uuid.uuid4()}/dismiss", json={}, timeout=15)
        assert rd.status_code != 402
        rs = client.post(f"{API}/ai/advice/{uuid.uuid4()}/save", json={}, timeout=15)
        assert rs.status_code != 402
        _reset_free(client)

    def test_weather_not_gated(self, client):
        _reset_free(client)
        r = client.get(f"{API}/weather", params={"lat": 45.4642, "lon": 9.19}, timeout=15)
        # We just want to be sure it's NOT 402. 200 expected but 500 from an
        # upstream weather outage would still prove the endpoint isn't gated.
        assert r.status_code != 402


# --------------------------------------------------------------------
# RevenueCat webhook
# --------------------------------------------------------------------
class TestRevenueCatWebhook:
    def _payload(self, event_id, etype, entitlements=None, expires_ms=None):
        return {
            "event": {
                "id": event_id,
                "type": etype,
                "app_user_id": "test-device-uuid",
                "entitlement_ids": entitlements if entitlements is not None else ["premium"],
                "product_id": "homeflow_premium_monthly",
                "store": "APP_STORE",
                "environment": "SANDBOX",
                "expiration_at_ms": expires_ms,
            }
        }

    def test_webhook_initial_purchase_activates(self, client):
        _reset_free(client)
        future_ms = int((time.time() + 30 * 24 * 3600) * 1000)
        eid = f"TEST_{uuid.uuid4()}"
        r = client.post(f"{API}/revenuecat/webhook",
                        json=self._payload(eid, "INITIAL_PURCHASE", expires_ms=future_ms),
                        timeout=10)
        assert r.status_code == 200, r.text
        assert r.json().get("ok") is True

        # Verify projection
        s = client.get(f"{API}/subscription/status", timeout=10).json()
        assert s["tier"] == "premium"
        assert s["is_premium"] is True
        assert s["source"] == "revenuecat"
        assert s["will_renew"] is True

    def test_webhook_dedup(self, client):
        _reset_free(client)
        eid = f"TEST_DUP_{uuid.uuid4()}"
        payload = self._payload(eid, "INITIAL_PURCHASE",
                                expires_ms=int((time.time() + 3600) * 1000))
        r1 = client.post(f"{API}/revenuecat/webhook", json=payload, timeout=10)
        assert r1.status_code == 200
        r2 = client.post(f"{API}/revenuecat/webhook", json=payload, timeout=10)
        assert r2.status_code == 200
        body = r2.json()
        assert body.get("ok") is True
        assert body.get("duplicate") is True

    def test_webhook_missing_event_id_400(self, client):
        r = client.post(f"{API}/revenuecat/webhook",
                        json={"event": {"type": "INITIAL_PURCHASE"}}, timeout=10)
        assert r.status_code == 400
        assert "missing_event_id" in str(r.json().get("detail", ""))

    def test_webhook_renewal_keeps_active(self, client):
        _reset_free(client)
        # First activate.
        client.post(f"{API}/revenuecat/webhook",
                    json=self._payload(f"TEST_{uuid.uuid4()}", "INITIAL_PURCHASE",
                                       expires_ms=int((time.time() + 3600) * 1000)),
                    timeout=10)
        # Renewal.
        r = client.post(f"{API}/revenuecat/webhook",
                        json=self._payload(f"TEST_{uuid.uuid4()}", "RENEWAL",
                                           expires_ms=int((time.time() + 7200) * 1000)),
                        timeout=10)
        assert r.status_code == 200
        s = client.get(f"{API}/subscription/status", timeout=10).json()
        assert s["tier"] == "premium"

    def test_webhook_cancellation_keeps_tier_but_flags_no_renew(self, client):
        _reset_free(client)
        client.post(f"{API}/revenuecat/webhook",
                    json=self._payload(f"TEST_{uuid.uuid4()}", "INITIAL_PURCHASE",
                                       expires_ms=int((time.time() + 3600) * 1000)),
                    timeout=10)
        r = client.post(f"{API}/revenuecat/webhook",
                        json=self._payload(f"TEST_{uuid.uuid4()}", "CANCELLATION",
                                           expires_ms=int((time.time() + 3600) * 1000)),
                        timeout=10)
        assert r.status_code == 200
        s = client.get(f"{API}/subscription/status", timeout=10).json()
        assert s["tier"] == "premium"          # access continues until expiry
        assert s["will_renew"] is False

    def test_webhook_expiration_deactivates(self, client):
        _reset_free(client)
        client.post(f"{API}/revenuecat/webhook",
                    json=self._payload(f"TEST_{uuid.uuid4()}", "INITIAL_PURCHASE",
                                       expires_ms=int((time.time() + 3600) * 1000)),
                    timeout=10)
        r = client.post(f"{API}/revenuecat/webhook",
                        json=self._payload(f"TEST_{uuid.uuid4()}", "EXPIRATION",
                                           expires_ms=int((time.time() - 60) * 1000)),
                        timeout=10)
        assert r.status_code == 200
        s = client.get(f"{API}/subscription/status", timeout=10).json()
        assert s["tier"] == "free"
        assert s["is_premium"] is False

    def test_webhook_uncancellation_reactivates(self, client):
        _reset_free(client)
        r = client.post(f"{API}/revenuecat/webhook",
                        json=self._payload(f"TEST_{uuid.uuid4()}", "UNCANCELLATION",
                                           expires_ms=int((time.time() + 3600) * 1000)),
                        timeout=10)
        assert r.status_code == 200
        s = client.get(f"{API}/subscription/status", timeout=10).json()
        assert s["tier"] == "premium"
