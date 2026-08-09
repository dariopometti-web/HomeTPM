"""
Iteration 24 — RevenueCat HomeTPM rebrand verification.

Verifies:
  * Frontend .env exposes EXPO_PUBLIC_RC_IOS_KEY = appl_ICrdBnrPkLBEKuYCEHeVtXEMAyH
  * Frontend billing wrapper constants are correct
        - ENTITLEMENT_PREMIUM = 'HomeTPM Pro'
        - PRODUCT_MONTHLY     = 'homeflow_premium_monthly'
        - PRODUCT_YEARLY      = 'hometpm_premium_yearly'
        - OFFERING_DEFAULT    = 'default'
  * Backend ENTITLEMENT_TO_TIER maps both 'HomeTPM Pro' and 'HomeFlow Pro' -> 'premium'
  * GET /api/subscription/status returns 200 with tier / is_premium / features
  * POST /api/revenuecat/webhook accepts a synthetic INITIAL_PURCHASE with
    entitlement 'HomeTPM Pro' and elevates the singleton to premium
  * POST /api/revenuecat/webhook with LEGACY 'HomeFlow Pro' still resolves premium
  * Frontend subscription-context exports the wired purchase/restore helpers
"""

import os
import re
import time
import uuid
import pytest
import requests
from pathlib import Path
from dotenv import load_dotenv

load_dotenv("/app/frontend/.env")
BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
API = f"{BASE_URL}/api"

FRONTEND_ENV = Path("/app/frontend/.env")
REVENUECAT_TS = Path("/app/frontend/src/billing/revenuecat.ts")
SUBSCRIPTION_CTX = Path("/app/frontend/src/subscription-context.tsx")
BACKEND_SERVER = Path("/app/backend/server.py")


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------
@pytest.fixture(scope="module")
def client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    yield s
    # Reset to free so the next iteration starts clean.
    try:
        s.post(f"{API}/subscription/dev-toggle", json={"tier": "free"}, timeout=10)
    except Exception:
        pass


def _reset_free(c):
    r = c.post(f"{API}/subscription/dev-toggle", json={"tier": "free"}, timeout=10)
    assert r.status_code == 200, r.text
    assert r.json()["tier"] == "free"


# ---------------------------------------------------------------------------
# Static frontend/backend config assertions
# ---------------------------------------------------------------------------
class TestStaticConfig:
    def test_ios_key_present_in_frontend_env(self):
        content = FRONTEND_ENV.read_text()
        assert "EXPO_PUBLIC_RC_IOS_KEY=appl_ICrdBnrPkLBEKuYCEHeVtXEMAyH" in content, \
            "iOS RC key missing or wrong in /app/frontend/.env"

    def test_revenuecat_ts_constants(self):
        content = REVENUECAT_TS.read_text()
        assert re.search(r"export\s+const\s+ENTITLEMENT_PREMIUM\s*=\s*['\"]HomeTPM Pro['\"]", content), \
            "ENTITLEMENT_PREMIUM must equal 'HomeTPM Pro'"
        assert re.search(r"export\s+const\s+PRODUCT_MONTHLY\s*=\s*['\"]homeflow_premium_monthly['\"]", content), \
            "PRODUCT_MONTHLY must equal 'homeflow_premium_monthly'"
        assert re.search(r"export\s+const\s+PRODUCT_YEARLY\s*=\s*['\"]hometpm_premium_yearly['\"]", content), \
            "PRODUCT_YEARLY must equal 'hometpm_premium_yearly'"
        assert re.search(r"export\s+const\s+OFFERING_DEFAULT\s*=\s*['\"]default['\"]", content), \
            "OFFERING_DEFAULT must equal 'default'"

    def test_backend_entitlement_map(self):
        content = BACKEND_SERVER.read_text()
        # Grab just the ENTITLEMENT_TO_TIER dict block for a focused check
        m = re.search(r"ENTITLEMENT_TO_TIER[^{]*\{([^}]*)\}", content, re.DOTALL)
        assert m, "ENTITLEMENT_TO_TIER not found in backend/server.py"
        block = m.group(1)
        assert re.search(r"['\"]HomeTPM Pro['\"]\s*:\s*['\"]premium['\"]", block), \
            "Backend must map 'HomeTPM Pro' -> 'premium'"
        assert re.search(r"['\"]HomeFlow Pro['\"]\s*:\s*['\"]premium['\"]", block), \
            "Backend must keep legacy 'HomeFlow Pro' -> 'premium'"

    def test_subscription_context_wires_purchase_and_restore(self):
        content = SUBSCRIPTION_CTX.read_text()
        assert "purchasePackage as rcPurchase" in content
        assert "restorePurchases as rcRestore" in content
        assert "rcPurchase(pkg)" in content
        assert "rcRestore()" in content


# ---------------------------------------------------------------------------
# Live backend endpoints
# ---------------------------------------------------------------------------
class TestSubscriptionStatus:
    def test_status_returns_200_with_required_fields(self, client):
        _reset_free(client)
        r = client.get(f"{API}/subscription/status", timeout=10)
        assert r.status_code == 200, r.text
        d = r.json()
        for k in ("tier", "is_premium", "features", "tier_hierarchy", "feature_matrix"):
            assert k in d, f"missing key {k}"
        assert d["tier"] == "free"
        assert d["is_premium"] is False
        assert isinstance(d["features"], dict)


class TestRevenueCatWebhook:
    def _post_event(self, client, event_type, entitlement, product_id="hometpm_premium_yearly"):
        event_id = f"TEST_{uuid.uuid4()}"
        expires_ms = int((time.time() + 60 * 60 * 24 * 365) * 1000)  # 1 year out
        payload = {
            "event": {
                "id": event_id,
                "type": event_type,
                "app_user_id": "TEST_device_1",
                "original_app_user_id": "TEST_device_1",
                "entitlement_ids": [entitlement],
                "product_id": product_id,
                "store": "APP_STORE",
                "environment": "SANDBOX",
                "expiration_at_ms": expires_ms,
            }
        }
        return client.post(f"{API}/revenuecat/webhook", json=payload, timeout=15)

    def test_webhook_hometpm_pro_activates_premium(self, client):
        _reset_free(client)
        r = self._post_event(client, "INITIAL_PURCHASE", "HomeTPM Pro")
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("ok") is True
        assert body.get("type") == "INITIAL_PURCHASE"

        # Verify persistence via GET /subscription/status
        s = client.get(f"{API}/subscription/status", timeout=10)
        assert s.status_code == 200
        d = s.json()
        assert d["tier"] == "premium", d
        assert d["is_premium"] is True
        assert d["source"] == "revenuecat"
        assert d["product_id"] == "hometpm_premium_yearly"
        # Feature gating unlocked
        assert d["features"].get("ai_chat") is True
        assert d["features"].get("ai_advice") is True

    def test_webhook_legacy_homeflow_pro_still_activates_premium(self, client):
        _reset_free(client)
        r = self._post_event(
            client, "INITIAL_PURCHASE", "HomeFlow Pro",
            product_id="homeflow_premium_monthly",
        )
        assert r.status_code == 200, r.text
        s = client.get(f"{API}/subscription/status", timeout=10)
        assert s.status_code == 200
        d = s.json()
        assert d["tier"] == "premium", d
        assert d["is_premium"] is True

    def test_webhook_dedup_on_same_event_id(self, client):
        _reset_free(client)
        event_id = f"TEST_DEDUP_{uuid.uuid4()}"
        payload = {
            "event": {
                "id": event_id,
                "type": "INITIAL_PURCHASE",
                "app_user_id": "TEST_device_dedup",
                "entitlement_ids": ["HomeTPM Pro"],
                "product_id": "hometpm_premium_yearly",
                "store": "APP_STORE",
                "environment": "SANDBOX",
                "expiration_at_ms": int((time.time() + 3600) * 1000),
            }
        }
        r1 = client.post(f"{API}/revenuecat/webhook", json=payload, timeout=15)
        r2 = client.post(f"{API}/revenuecat/webhook", json=payload, timeout=15)
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r2.json().get("duplicate") is True

    def test_webhook_expiration_downgrades_to_free(self, client):
        # Start premium
        r = self._post_event(client, "INITIAL_PURCHASE", "HomeTPM Pro")
        assert r.status_code == 200
        # Then EXPIRATION
        r2 = self._post_event(client, "EXPIRATION", "HomeTPM Pro")
        assert r2.status_code == 200
        s = client.get(f"{API}/subscription/status", timeout=10).json()
        assert s["tier"] == "free"
        assert s["is_premium"] is False
