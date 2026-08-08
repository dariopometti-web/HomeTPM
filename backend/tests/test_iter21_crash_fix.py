"""
Iteration 21 — TestFlight crash fix regression tests.

Focus (backend side):
- GET /api/subscription/status returns 200 with tier / features / tier_hierarchy
- POST /api/subscription/dev-toggle continues to work end-to-end
- Bundle IDs / RC entitlement / product IDs intact in code
- Basic smoke on / and /api/
"""
import json
import os
import re
from pathlib import Path

import pytest
import requests

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")

APP_JSON = Path("/app/frontend/app.json")
SUB_CTX = Path("/app/frontend/src/subscription-context.tsx")
RC_TS = Path("/app/frontend/src/billing/revenuecat.ts")
SERVER_PY = Path("/app/backend/server.py")


# --------------------- app.json config assertions ---------------------
class TestAppJsonConfig:
    def test_load(self):
        self.cfg = json.loads(APP_JSON.read_text())["expo"]
        assert self.cfg is not None

    def _cfg(self):
        return json.loads(APP_JSON.read_text())["expo"]

    def test_no_purchases_in_plugins(self):
        plugins = self._cfg()["plugins"]
        # Normalise: each entry is either a string or [name, cfg]
        names = [p if isinstance(p, str) else p[0] for p in plugins]
        assert "react-native-purchases" not in names, (
            f"react-native-purchases must NOT be in expo.plugins (autolinking handles it). Got: {names}"
        )

    def test_expected_plugins_present(self):
        plugins = self._cfg()["plugins"]
        names = [p if isinstance(p, str) else p[0] for p in plugins]
        for expected in [
            "expo-router",
            "expo-splash-screen",
            "expo-localization",
            "expo-notifications",
            "expo-image-picker",
            "expo-secure-store",
            "expo-camera",
        ]:
            assert expected in names, f"Missing expected plugin: {expected} (have {names})"

    def test_new_arch_disabled(self):
        assert self._cfg()["newArchEnabled"] is False

    def test_version_bumps(self):
        c = self._cfg()
        assert c["version"] == "1.0.2"
        assert c["ios"]["buildNumber"] == "103"
        assert c["android"]["versionCode"] == 103

    def test_bundle_identifiers_intact(self):
        c = self._cfg()
        assert c["ios"]["bundleIdentifier"] == "com.emergent.homeflowpro.yjsasl"
        assert c["android"]["package"] == "com.emergent.homeflowpro.yjsasl"


# --------------------- subscription-context.tsx (deferred RC init) --------
class TestSubscriptionContext:
    def test_deferred_rc_init(self):
        src = SUB_CTX.read_text()
        # Must have a setTimeout wrapping configureRevenueCat with ~800ms delay
        assert "setTimeout" in src, "Deferred init via setTimeout is required"
        assert "configureRevenueCat" in src
        assert "800" in src, "Expected 800ms defer window"
        # Must have try/catch around RC init
        assert re.search(r"try\s*\{[^}]*configureRevenueCat", src, re.S), (
            "configureRevenueCat call must be wrapped in try/catch"
        )
        # Must NOT call configureRevenueCat synchronously in useEffect body
        # (i.e. no top-level `await configureRevenueCat()` outside a setTimeout callback)
        # Basic guard: ensure the first configureRevenueCat call after useEffect is inside setTimeout.
        m = re.search(r"useEffect\(\s*\(\)\s*=>\s*\{(.*?)\}\s*,\s*\[[^\]]*\]\s*\)", src, re.S)
        assert m, "useEffect block not found"
        body = m.group(1)
        idx_timer = body.find("setTimeout")
        idx_rc = body.find("configureRevenueCat")
        assert idx_timer != -1 and idx_rc != -1 and idx_timer < idx_rc, (
            "configureRevenueCat must be called AFTER setTimeout wrapper"
        )


# --------------------- revenuecat.ts identifiers intact -------------------
class TestRevenueCatConstants:
    def test_entitlement_and_products(self):
        src = RC_TS.read_text()
        assert "ENTITLEMENT_PREMIUM = 'HomeFlow Pro'" in src
        assert "PRODUCT_MONTHLY = 'homeflow_premium_monthly'" in src
        assert "PRODUCT_YEARLY = 'homeflow_premium_yearly'" in src


# --------------------- server.py entitlement mapping intact ---------------
class TestServerEntitlement:
    def test_mapping(self):
        src = SERVER_PY.read_text()
        assert '"HomeFlow Pro": "premium"' in src


# --------------------- Live backend regression ----------------------------
@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


class TestBackendRegression:
    def test_root_api(self, api):
        r = api.get(f"{BASE_URL}/api/", timeout=15)
        assert r.status_code == 200
        assert "HomeTPM" in r.text

    def test_subscription_status_shape(self, api):
        r = api.get(f"{BASE_URL}/api/subscription/status", timeout=15)
        assert r.status_code == 200, r.text
        data = r.json()
        assert "tier" in data
        assert "features" in data and isinstance(data["features"], dict)
        assert "tier_hierarchy" in data and isinstance(data["tier_hierarchy"], dict)
        # Sanity: hierarchy must include at least free + premium
        assert "free" in data["tier_hierarchy"]
        assert "premium" in data["tier_hierarchy"]

    def test_dev_toggle_roundtrip(self, api):
        # Turn premium on
        r_on = api.post(
            f"{BASE_URL}/api/subscription/dev-toggle",
            json={"premium": True},
            timeout=15,
        )
        assert r_on.status_code == 200, r_on.text
        on_data = r_on.json()
        assert on_data.get("tier") in ("premium", "lifetime", "family", "business"), on_data

        # Verify via status
        r_check = api.get(f"{BASE_URL}/api/subscription/status", timeout=15)
        assert r_check.status_code == 200
        assert r_check.json().get("tier") == on_data["tier"]

        # Turn back off (cleanup)
        r_off = api.post(
            f"{BASE_URL}/api/subscription/dev-toggle",
            json={"premium": False},
            timeout=15,
        )
        assert r_off.status_code == 200
        assert r_off.json().get("tier") == "free"

    def test_preferences_endpoint(self, api):
        r = api.get(f"{BASE_URL}/api/preferences", timeout=15)
        assert r.status_code == 200
