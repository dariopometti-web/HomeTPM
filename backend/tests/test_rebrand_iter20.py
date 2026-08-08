"""Iteration 20 — HomeFlow → HomeTPM rebrand backend regression."""
import os
import pytest
import requests

BASE_URL = os.environ.get('EXPO_BACKEND_URL', 'http://localhost:8001').rstrip('/')


@pytest.fixture(scope='module')
def s():
    sess = requests.Session()
    sess.headers.update({"Content-Type": "application/json"})
    return sess


# --- Rebrand: backend identity ---
class TestRebrandBackendIdentity:
    def test_api_root_returns_hometpm(self, s):
        r = s.get(f"{BASE_URL}/api/")
        assert r.status_code == 200
        data = r.json()
        assert data.get("message") == "HomeTPM API", f"Expected HomeTPM API, got {data}"

    def test_openapi_title(self, s):
        r = s.get(f"{BASE_URL}/openapi.json")
        assert r.status_code == 200
        j = r.json()
        assert j.get("info", {}).get("title") == "HomeTPM API"

    def test_docs_swagger_loads(self, s):
        r = s.get(f"{BASE_URL}/docs")
        assert r.status_code == 200
        # Swagger HTML embeds title
        assert "HomeTPM" in r.text or "swagger" in r.text.lower()

    def test_user_export_app_field(self, s):
        r = s.get(f"{BASE_URL}/api/user/export")
        assert r.status_code == 200
        data = r.json()
        assert data.get("app") == "HomeTPM", f"Expected app='HomeTPM', got {data.get('app')}"


# --- Subscription (RevenueCat entitlement 'HomeFlow Pro' preserved) ---
class TestSubscription:
    def test_subscription_status(self, s):
        r = s.get(f"{BASE_URL}/api/subscription/status")
        assert r.status_code == 200
        data = r.json()
        assert "tier" in data, f"tier missing from subscription/status: {data}"
        assert data["tier"] in ("free", "premium", "family", "business", "lifetime")


# --- Preferences / onboarding-related ---
class TestPreferences:
    def test_get_preferences(self, s):
        r = s.get(f"{BASE_URL}/api/preferences")
        assert r.status_code == 200
        data = r.json()
        assert "onboarding_completed" in data

    def test_reset_onboarding(self, s):
        # Reset for UI carousel testing
        r = s.put(f"{BASE_URL}/api/preferences", json={"onboarding_completed": False})
        assert r.status_code == 200
        r2 = s.get(f"{BASE_URL}/api/preferences")
        assert r2.json().get("onboarding_completed") is False


# --- Regression: core endpoints still 200 ---
class TestRegression:
    def test_rooms(self, s):
        r = s.get(f"{BASE_URL}/api/rooms")
        assert r.status_code == 200
        assert isinstance(r.json(), list)

    def test_tasks(self, s):
        r = s.get(f"{BASE_URL}/api/tasks")
        assert r.status_code == 200

    def test_appliances(self, s):
        r = s.get(f"{BASE_URL}/api/appliances")
        assert r.status_code == 200

    def test_consumables(self, s):
        r = s.get(f"{BASE_URL}/api/consumables")
        assert r.status_code == 200

    def test_dashboard(self, s):
        r = s.get(f"{BASE_URL}/api/dashboard")
        assert r.status_code == 200

    def test_daily_advice(self, s):
        r = s.get(f"{BASE_URL}/api/daily-advice")
        # Either 200 or 503 (if LLM disabled). Just check server didn't crash.
        assert r.status_code in (200, 503, 429)

    def test_consumables_crud(self, s):
        # Create
        payload = {"name": "TEST_rebrand20 filter", "category": "filter", "quantity": 3}
        r = s.post(f"{BASE_URL}/api/consumables", json=payload)
        assert r.status_code == 200
        cid = r.json()["id"]
        assert r.json()["name"] == payload["name"]
        # Get list
        r2 = s.get(f"{BASE_URL}/api/consumables")
        assert any(c["id"] == cid for c in r2.json())
        # Update
        r3 = s.patch(f"{BASE_URL}/api/consumables/{cid}", json={"quantity": 5})
        assert r3.status_code == 200
        assert r3.json()["quantity"] == 5
        # Delete
        r4 = s.delete(f"{BASE_URL}/api/consumables/{cid}")
        assert r4.status_code == 200
