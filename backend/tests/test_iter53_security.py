"""
iter 53 · Security audit remediation regression suite.

Covers:
  SEC-001  /api/admin/reset-demo    — auth-gated, admin-only, tenant-scoped
  SEC-002  /api/subscription/dev-toggle — env-gated (fail-closed) + admin-only
  SEC-003  /api/subscription/rc-sync — derives app_user_id from session,
                                        rejects mismatched client-supplied id
  SEC-004  /api/revenuecat/webhook   — remains behind auth middleware (401)
Plus regression checks for public/whitelisted endpoints.

Note: no real Apple JWT is available in this env, so authenticated-happy-path
tests are limited to schema/reachability. The primary goal is validating the
AUTH GATE layer (anonymous → 401, invalid bearer → 401, wrong env → 403).
"""

import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL", "https://homepm-pro.preview.emergentagent.com").rstrip("/")

HEADERS_JSON = {"Content-Type": "application/json"}
HEADERS_FAKE_BEARER = {"Authorization": "Bearer fakejwt", "Content-Type": "application/json"}


@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update(HEADERS_JSON)
    return s


# ---------------------------------------------------------------------------
# SEC-001 · /api/admin/reset-demo
# ---------------------------------------------------------------------------
class TestSec001ResetDemo:
    def test_reset_demo_anonymous_returns_401(self, api):
        r = api.post(f"{BASE_URL}/api/admin/reset-demo")
        assert r.status_code == 401, r.text
        assert r.json().get("detail") == "authentication required"

    def test_reset_demo_fake_bearer_returns_401(self, api):
        r = api.post(f"{BASE_URL}/api/admin/reset-demo", headers=HEADERS_FAKE_BEARER)
        assert r.status_code == 401, r.text
        # signature verification failure surfaces from auth_module
        assert "Invalid" in r.json().get("detail", "") or "token" in r.json().get("detail", "").lower()

    def test_reset_demo_get_not_allowed(self, api):
        # Non-POST verb should not accidentally leak; still auth-gated first.
        r = api.get(f"{BASE_URL}/api/admin/reset-demo")
        # 401 (middleware) or 405 (method) — both are acceptable, both mean "not
        # a delete_many({}) footgun".
        assert r.status_code in (401, 405), r.text


# ---------------------------------------------------------------------------
# SEC-002 · /api/subscription/dev-toggle
# ---------------------------------------------------------------------------
class TestSec002DevToggle:
    def test_dev_toggle_anonymous_returns_401(self, api):
        r = api.post(f"{BASE_URL}/api/subscription/dev-toggle")
        assert r.status_code == 401, r.text
        assert r.json().get("detail") == "authentication required"

    def test_dev_toggle_fake_bearer_returns_401(self, api):
        r = api.post(
            f"{BASE_URL}/api/subscription/dev-toggle",
            headers=HEADERS_FAKE_BEARER,
            json={"premium": True},
        )
        assert r.status_code == 401, r.text


# ---------------------------------------------------------------------------
# SEC-003 · /api/subscription/rc-sync
# ---------------------------------------------------------------------------
class TestSec003RcSync:
    def test_rc_sync_anonymous_returns_401(self, api):
        r = api.post(f"{BASE_URL}/api/subscription/rc-sync", json={})
        assert r.status_code == 401, r.text
        assert r.json().get("detail") == "authentication required"

    def test_rc_sync_fake_bearer_returns_401(self, api):
        r = api.post(
            f"{BASE_URL}/api/subscription/rc-sync",
            headers=HEADERS_FAKE_BEARER,
            json={"app_user_id": "someone-elses-account-uuid"},
        )
        # Invalid token rejected BEFORE the app_user_id-mismatch check.
        assert r.status_code == 401, r.text

    def test_rc_sync_empty_payload_still_gated(self, api):
        # Regression: an empty payload used to reach the code path; now must 401.
        r = api.post(f"{BASE_URL}/api/subscription/rc-sync", json={})
        assert r.status_code == 401, r.text


# ---------------------------------------------------------------------------
# SEC-004 · /api/revenuecat/webhook — still fail-closed by auth middleware
# ---------------------------------------------------------------------------
class TestSec004Webhook:
    def test_webhook_empty_body_returns_401(self, api):
        r = api.post(f"{BASE_URL}/api/revenuecat/webhook", json={})
        assert r.status_code == 401, r.text
        assert r.json().get("detail") == "authentication required"

    def test_webhook_no_body_returns_401(self, api):
        r = api.post(f"{BASE_URL}/api/revenuecat/webhook")
        assert r.status_code == 401, r.text


# ---------------------------------------------------------------------------
# REGRESSION — public / whitelisted endpoints keep working
# ---------------------------------------------------------------------------
class TestRegressionPublic:
    def test_weather_search_anonymous_ok(self, api):
        r = api.get(f"{BASE_URL}/api/weather/search", params={"q": "Rome"})
        assert r.status_code == 200, r.text
        data = r.json()
        # tolerate either {"results": [...]} or a raw list
        assert isinstance(data, (list, dict))

    def test_legal_html_pages_reachable(self, api):
        # legal_router is mounted at root (not /api/legal) — verify at least one page loads
        r = api.get(f"{BASE_URL}/legal/privacy")
        assert r.status_code == 200, r.text
        assert "html" in r.headers.get("content-type", "").lower() or r.text.strip().startswith("<")


# ---------------------------------------------------------------------------
# REGRESSION — auth endpoints still reachable and validate schemas
# ---------------------------------------------------------------------------
class TestRegressionAuthEndpoints:
    def test_auth_apple_endpoint_reachable_schema_error(self, api):
        # Empty body must yield 422 (pydantic validation), NOT 500 or import error.
        r = api.post(f"{BASE_URL}/api/auth/apple", json={})
        assert r.status_code == 422, r.text
        body = r.json()
        assert "detail" in body

    def test_auth_me_anonymous_returns_401(self, api):
        r = api.get(f"{BASE_URL}/api/auth/me")
        # /api/auth/* is whitelisted by middleware, so the endpoint's own
        # dependency has to enforce auth. Any 401 is acceptable.
        assert r.status_code == 401, r.text

    def test_auth_refresh_anonymous(self, api):
        r = api.post(f"{BASE_URL}/api/auth/refresh", json={})
        # Missing/invalid refresh_token → 401 or 422
        assert r.status_code in (401, 422), r.text


# ---------------------------------------------------------------------------
# REGRESSION — subscription/status now requires auth
# ---------------------------------------------------------------------------
class TestRegressionSubscription:
    def test_subscription_status_anonymous_returns_401(self, api):
        r = api.get(f"{BASE_URL}/api/subscription/status")
        assert r.status_code == 401, r.text
        assert r.json().get("detail") == "authentication required"


# ---------------------------------------------------------------------------
# REGRESSION — backend imports cleanly (no ImportError from lazy imports)
# ---------------------------------------------------------------------------
class TestRegressionImports:
    def test_backend_router_loaded(self, api):
        # Any /api/* call that reaches the middleware proves FastAPI booted
        # without ImportError. Reaching a 401 (not 500) confirms the lazy
        # `from auth_module import require_home_scope as _rhs` line inside
        # reset_demo/dev-toggle handlers hasn't broken the import graph.
        r = api.post(f"{BASE_URL}/api/subscription/dev-toggle")
        assert r.status_code == 401, r.text

    def test_no_500_on_any_security_endpoint(self, api):
        for path in (
            "/api/admin/reset-demo",
            "/api/subscription/dev-toggle",
            "/api/subscription/rc-sync",
            "/api/revenuecat/webhook",
        ):
            r = api.post(f"{BASE_URL}{path}", json={})
            assert r.status_code != 500, f"{path} returned 500: {r.text}"
