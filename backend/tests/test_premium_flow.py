"""Backend tests for the Premium gating flow (Block 9).

Covers:
  - GET /api/subscription/status default free
  - POST /api/subscription/dev-toggle {premium: true/false}
  - AI endpoints (chat, daily-advice, chat/history) return 402 when free, 200 when premium
  - GET /api/weather is public (not gated)

Notes:
  * Frontend contract uses {"premium": bool} as the dev-toggle body (see
    /app/frontend/src/api.ts line 270). The review request mentions {"on": true}
    but that is only semantic; the actual API expects `premium`.
"""
import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    BASE_URL = "https://homepm-pro.preview.emergentagent.com"


@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    yield s
    # Cleanup: leave subscription off after the run
    try:
        s.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": False}, timeout=15)
    except Exception:
        pass


def _set_premium(api, on: bool):
    r = api.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": on}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()


# ---------- Subscription endpoints ----------
class TestSubscription:
    def test_status_shape(self, api):
        # Start from FREE
        _set_premium(api, False)
        r = api.get(f"{BASE_URL}/api/subscription/status", timeout=15)
        assert r.status_code == 200
        data = r.json()
        assert "is_premium" in data
        assert "plan" in data
        # allowed_features field — review calls it allowed_features, backend
        # exposes it under "features". Accept either.
        assert ("features" in data) or ("allowed_features" in data)
        assert data["is_premium"] is False
        assert data["plan"] == "free"

    def test_dev_toggle_on(self, api):
        data = _set_premium(api, True)
        assert data["is_premium"] is True
        assert data["plan"] == "premium"
        # verify persistence via GET
        r = api.get(f"{BASE_URL}/api/subscription/status", timeout=15)
        j = r.json()
        assert j["is_premium"] is True
        assert j["plan"] == "premium"

    def test_dev_toggle_off(self, api):
        data = _set_premium(api, False)
        assert data["is_premium"] is False
        assert data["plan"] == "free"
        r = api.get(f"{BASE_URL}/api/subscription/status", timeout=15)
        j = r.json()
        assert j["is_premium"] is False

    def test_dev_toggle_empty_body_defaults_to_false(self, api):
        # First set premium=true, then send an empty body {} — default should
        # be False (fail-safe) rather than True.
        _set_premium(api, True)
        r = api.post(f"{BASE_URL}/api/subscription/dev-toggle", json={}, timeout=15)
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["is_premium"] is False, (
            f"empty body must default to premium=False (fail-safe), got {data}"
        )
        assert data["plan"] == "free"
        # Confirm persistence
        r2 = api.get(f"{BASE_URL}/api/subscription/status", timeout=15)
        assert r2.json()["is_premium"] is False

    def test_dev_toggle_new_session_gated_when_free(self, api):
        _set_premium(api, False)
        r = api.post(f"{BASE_URL}/api/ai/chat/new-session", json={}, timeout=15)
        assert r.status_code in (402, 403), (
            f"new-session should be gated when free, got {r.status_code}: {r.text}"
        )

    def test_dev_toggle_new_session_ok_when_premium(self, api):
        _set_premium(api, True)
        try:
            r = api.post(f"{BASE_URL}/api/ai/chat/new-session", json={}, timeout=15)
            assert r.status_code == 200, r.text
            data = r.json()
            assert "session_id" in data or "id" in data or isinstance(data, dict)
        finally:
            _set_premium(api, False)


# ---------- AI gating (Premium features) ----------
class TestAIGatingFree:
    def setup_method(self, method):
        requests.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": False}, timeout=15)

    def test_chat_blocked(self, api):
        r = api.post(f"{BASE_URL}/api/ai/chat", json={"message": "ciao"}, timeout=30)
        assert r.status_code in (402, 403), f"expected paywall status, got {r.status_code}: {r.text}"

    def test_daily_advice_blocked(self, api):
        r = api.get(f"{BASE_URL}/api/ai/daily-advice", timeout=30)
        assert r.status_code in (402, 403)

    def test_chat_history_blocked(self, api):
        r = api.get(f"{BASE_URL}/api/ai/chat/history", timeout=30)
        assert r.status_code in (402, 403), f"chat/history should be gated, got {r.status_code}"


class TestAIGatingPremium:
    def setup_method(self, method):
        requests.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": True}, timeout=15)

    def teardown_method(self, method):
        requests.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": False}, timeout=15)

    def test_chat_history_ok(self, api):
        r = api.get(f"{BASE_URL}/api/ai/chat/history", timeout=30)
        assert r.status_code == 200, r.text
        data = r.json()
        assert "messages" in data

    def test_chat_ok(self, api):
        r = api.post(f"{BASE_URL}/api/ai/chat", json={"message": "ciao", "language": "it"}, timeout=60)
        # LLM may occasionally be slow — accept 200 as the success case.
        # 500 with budget_exhausted or similar is a soft failure — flag it.
        assert r.status_code == 200, f"chat failed while premium: {r.status_code} {r.text}"
        data = r.json()
        assert "reply" in data and isinstance(data["reply"], str) and len(data["reply"]) > 0

    def test_daily_advice_ok(self, api):
        r = api.get(f"{BASE_URL}/api/ai/daily-advice", params={"language": "it"}, timeout=60)
        assert r.status_code == 200, r.text
        data = r.json()
        assert "tips" in data
        assert isinstance(data["tips"], list)


# ---------- Weather (public) ----------
class TestWeatherPublic:
    def test_weather_free(self, api):
        # Force free
        requests.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": False}, timeout=15)
        # Try with explicit lat/lon (Rome) so we don't depend on preferences.location
        r = api.get(f"{BASE_URL}/api/weather", params={"lat": 41.9028, "lon": 12.4964, "lang": "en"}, timeout=30)
        assert r.status_code == 200, f"weather should be public, got {r.status_code}: {r.text}"
        data = r.json()
        assert "current" in data
