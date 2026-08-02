"""Block 8 — HomeFlow AI Assistant backend tests.

Tests weather (Open-Meteo), AI daily-advice + chat (Claude via Emergent LLM Key),
and preferences.location persistence.
"""
import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://homepm-pro.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def s():
    sess = requests.Session()
    sess.headers.update({"Content-Type": "application/json"})
    return sess


@pytest.fixture(scope="module")
def rome_location():
    return {"lat": 41.9, "lon": 12.5, "label": "Roma", "country_code": "IT"}


# -------------------- Weather search --------------------
class TestWeatherSearch:
    def test_search_rome(self, s):
        r = s.get(f"{API}/weather/search", params={"q": "Rome", "lang": "en"}, timeout=15)
        assert r.status_code == 200
        data = r.json()
        assert "results" in data and isinstance(data["results"], list)
        assert len(data["results"]) >= 1
        first = data["results"][0]
        assert "lat" in first and "lon" in first
        assert 35 < float(first["lat"]) < 48  # Italy area
        assert "country_code" in first

    def test_search_short_query(self, s):
        r = s.get(f"{API}/weather/search", params={"q": "a"}, timeout=10)
        assert r.status_code == 200
        assert r.json().get("results") == []


# -------------------- Preferences.location persistence --------------------
class TestPreferencesLocation:
    def test_set_location(self, s, rome_location):
        r = s.put(f"{API}/preferences", json={"location": rome_location}, timeout=10)
        assert r.status_code == 200, r.text
        # verify GET reflects it
        g = s.get(f"{API}/preferences", timeout=10)
        assert g.status_code == 200
        loc = g.json().get("location") or {}
        assert loc.get("label") == "Roma"
        assert abs(loc.get("lat", 0) - 41.9) < 0.01

    def test_clear_location(self, s):
        r = s.put(f"{API}/preferences", json={"location": None}, timeout=10)
        assert r.status_code == 200
        g = s.get(f"{API}/preferences", timeout=10).json()
        assert g.get("location") in (None, {})


# -------------------- Weather endpoint --------------------
class TestWeather:
    def test_weather_no_location_returns_400(self, s):
        # ensure cleared
        s.put(f"{API}/preferences", json={"location": None}, timeout=10)
        r = s.get(f"{API}/weather", params={"lang": "en"}, timeout=15)
        assert r.status_code == 400
        assert r.json().get("detail") == "no_location_configured"

    def test_weather_with_location_fallback(self, s, rome_location):
        s.put(f"{API}/preferences", json={"location": rome_location}, timeout=10)
        r = s.get(f"{API}/weather", params={"lang": "it"}, timeout=20)
        assert r.status_code == 200, r.text
        w = r.json()
        assert "current" in w
        assert w["current"].get("temp") is not None
        assert "humidity" in w["current"]
        assert "wind_kmh" in w["current"]
        assert "daily" in w and len(w["daily"]) >= 3
        assert "hourly" in w and len(w["hourly"]) >= 1
        assert "air" in w

    def test_weather_with_explicit_latlon(self, s):
        r = s.get(f"{API}/weather", params={"lat": 48.8566, "lon": 2.3522, "lang": "fr"}, timeout=20)
        assert r.status_code == 200
        assert r.json()["current"]["temp"] is not None


# -------------------- AI daily advice --------------------
class TestAiAdvice:
    def test_daily_advice_italian(self, s, rome_location):
        s.put(f"{API}/preferences", json={"location": rome_location}, timeout=10)
        r = s.get(f"{API}/ai/daily-advice", params={"language": "it"}, timeout=60)
        # Accept 200 or 402 (budget) — mark budget exhausted separately
        if r.status_code == 402:
            pytest.skip("AI budget exhausted (INFRA)")
        assert r.status_code == 200, r.text
        data = r.json()
        assert data.get("language") == "it"
        tips = data.get("tips") or []
        assert len(tips) == 3, f"Expected 3 tips, got {len(tips)}"
        for t in tips:
            for k in ("title", "body", "category", "priority", "icon"):
                assert k in t and t[k], f"Tip missing key {k}: {t}"
        assert "weather_available" in data


# -------------------- AI chat --------------------
class TestAiChat:
    session_id = None

    def test_new_session(self, s):
        r = s.post(f"{API}/ai/chat/new-session", timeout=10)
        assert r.status_code == 200
        sid = r.json().get("session_id")
        assert sid and len(sid) >= 8
        TestAiChat.session_id = sid

    def test_chat_send_message(self, s, rome_location):
        s.put(f"{API}/preferences", json={"location": rome_location}, timeout=10)
        payload = {"message": "Cosa devo fare oggi?", "language": "it", "session_id": TestAiChat.session_id}
        r = s.post(f"{API}/ai/chat", json=payload, timeout=60)
        if r.status_code == 402:
            pytest.skip("AI budget exhausted (INFRA)")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d.get("session_id")
        assert d.get("reply") and len(d["reply"]) > 5
        TestAiChat.session_id = d["session_id"]

    def test_chat_history(self, s):
        if not TestAiChat.session_id:
            pytest.skip("no session")
        r = s.get(f"{API}/ai/chat/history", params={"session_id": TestAiChat.session_id}, timeout=15)
        assert r.status_code == 200
        msgs = r.json().get("messages") or r.json().get("history") or []
        # Endpoint may return list directly under key
        if isinstance(r.json(), list):
            msgs = r.json()
        assert len(msgs) >= 2, f"Expected 2 msgs, got {len(msgs)}: {r.text[:300]}"
        roles = {m.get("role") for m in msgs}
        assert "user" in roles and "assistant" in roles


# -------------------- Regression sanity --------------------
class TestRegression:
    def test_dashboard(self, s):
        assert s.get(f"{API}/dashboard", timeout=10).status_code == 200

    def test_rooms(self, s):
        assert s.get(f"{API}/rooms", timeout=10).status_code == 200

    def test_tasks(self, s):
        assert s.get(f"{API}/tasks", timeout=10).status_code == 200
