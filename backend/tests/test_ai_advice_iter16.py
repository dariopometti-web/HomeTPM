"""Iteration 16 — Backend tests for the enhanced AI Daily Advice flow.

Covers the new endpoints introduced in server.py (~L2501):
  • GET  /api/ai/daily-advice           (cache-first, filters dismissed)
  • POST /api/ai/daily-advice/refresh   (force refresh, rate-limited 1/2h)
  • POST /api/ai/advice/{tip_id}/dismiss
  • POST /api/ai/advice/{tip_id}/save   (toggle, returns 404 if id unknown)
  • GET  /api/ai/advice/saved

Plus premium gating (402/403 when free) and light regression on existing
endpoints (chat, chat/history, weather, dev-toggle).
"""
import os
import time
import pytest
import requests
from pymongo import MongoClient
from datetime import datetime, timedelta, timezone

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    BASE_URL = "https://homepm-pro.preview.emergentagent.com"

MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.environ.get("DB_NAME", "test_database")


# ---------- Fixtures ----------
@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    yield s
    try:
        s.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": False}, timeout=15)
    except Exception:
        pass


@pytest.fixture(scope="module")
def mongo():
    client = MongoClient(MONGO_URL)
    db = client[DB_NAME]
    yield db
    client.close()


def _set_premium(api, on: bool):
    r = api.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": on}, timeout=15)
    assert r.status_code == 200, r.text


def _reset_advice_cache(mongo):
    """Clear the daily advice cache + tip states so tests start clean."""
    try:
        mongo.ai_daily_advice.delete_many({})
        mongo.ai_tip_states.delete_many({})
    except Exception:
        pass


# ---------- Premium gating (must be checked before hitting Claude) ----------
class TestGatingFree:
    def setup_method(self, method):
        requests.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": False}, timeout=15)

    def test_refresh_402_when_free(self, api):
        r = api.post(f"{BASE_URL}/api/ai/daily-advice/refresh", json={"language": "en"}, timeout=15)
        assert r.status_code in (402, 403), f"expected paywall, got {r.status_code}: {r.text}"

    def test_dismiss_402_when_free(self, api):
        r = api.post(f"{BASE_URL}/api/ai/advice/does-not-matter/dismiss", timeout=15)
        assert r.status_code in (402, 403)

    def test_save_402_when_free(self, api):
        r = api.post(f"{BASE_URL}/api/ai/advice/does-not-matter/save", json={"saved": True}, timeout=15)
        assert r.status_code in (402, 403)

    def test_saved_list_402_when_free(self, api):
        r = api.get(f"{BASE_URL}/api/ai/advice/saved", timeout=15)
        assert r.status_code in (402, 403)

    def test_daily_advice_402_when_free(self, api):
        r = api.get(f"{BASE_URL}/api/ai/daily-advice", timeout=15)
        assert r.status_code in (402, 403)


# ---------- Core flow (Premium ON) ----------
class TestDailyAdviceFlow:
    """End-to-end: generate → cache hit → refresh + rate-limit → dismiss → save → saved list."""

    @classmethod
    def setup_class(cls):
        requests.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": True}, timeout=15)

    @classmethod
    def teardown_class(cls):
        requests.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": False}, timeout=15)

    def test_01_first_call_generates_tips(self, api, mongo):
        _reset_advice_cache(mongo)
        r = api.get(f"{BASE_URL}/api/ai/daily-advice", params={"language": "en"}, timeout=90)
        assert r.status_code == 200, r.text
        data = r.json()
        # Shape assertions
        for key in ("tips", "weather_available", "language", "generated_at", "last_refresh_at"):
            assert key in data, f"missing key {key} in {list(data.keys())}"
        assert isinstance(data["tips"], list) and len(data["tips"]) >= 1, "expected 1-3 tips"
        # Field assertions on each tip
        for t in data["tips"]:
            for k in ("tip_id", "title", "body", "category", "priority", "icon", "saved"):
                assert k in t, f"tip missing key {k}: {t}"
            assert t["priority"] in ("low", "medium", "high")
            assert t["saved"] is False
        # DB persistence: a document exists for today's date_key
        date_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        doc = mongo.ai_daily_advice.find_one({"date_key": date_key, "language": "en"})
        assert doc is not None, "advice was not persisted in db.ai_daily_advice"
        # Stash on class for the next test
        TestDailyAdviceFlow._first_generated_at = data["generated_at"]
        TestDailyAdviceFlow._first_tips = data["tips"]

    def test_02_second_call_hits_cache(self, api):
        # Second call same day+lang must NOT regenerate — generated_at stable.
        r = api.get(f"{BASE_URL}/api/ai/daily-advice", params={"language": "en"}, timeout=30)
        assert r.status_code == 200, r.text
        data = r.json()
        # Compare timestamps as datetimes (tolerate microsecond precision + tz
        # differences caused by BSON round-trip when reading from cache).
        def _parse(s: str):
            return datetime.fromisoformat(s.replace("Z", "+00:00"))
        a = _parse(data["generated_at"])
        b = _parse(TestDailyAdviceFlow._first_generated_at)
        if a.tzinfo is None:
            a = a.replace(tzinfo=timezone.utc)
        if b.tzinfo is None:
            b = b.replace(tzinfo=timezone.utc)
        assert abs((a - b).total_seconds()) < 1.0, (
            f"cache miss: generated_at differs > 1s ({data['generated_at']} vs {TestDailyAdviceFlow._first_generated_at})"
        )
        # Same tip_ids (order-preserving) — proves cache read, not regen
        ids_now = [t["tip_id"] for t in data["tips"]]
        ids_before = [t["tip_id"] for t in TestDailyAdviceFlow._first_tips]
        assert ids_now == ids_before, "cache returned different tip_ids"

    def test_03_refresh_regenerates(self, api, mongo):
        # Force last_refresh_at to be > 2h ago so we can call refresh without hitting the rate-limit
        date_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        past = datetime.now(timezone.utc) - timedelta(hours=3)
        mongo.ai_daily_advice.update_one(
            {"date_key": date_key, "language": "en"},
            {"$set": {"last_refresh_at": past, "created_at": past}},
        )
        r = api.post(f"{BASE_URL}/api/ai/daily-advice/refresh", json={"language": "en"}, timeout=90)
        assert r.status_code == 200, r.text
        data = r.json()
        assert "last_refresh_at" in data and data["last_refresh_at"]
        # last_refresh_at must be recent (within last 60s)
        lr = datetime.fromisoformat(data["last_refresh_at"].replace("Z", "+00:00"))
        delta = abs((datetime.now(timezone.utc) - lr).total_seconds())
        assert delta < 120, f"last_refresh_at not recent, delta={delta}s"
        TestDailyAdviceFlow._refreshed_tips = data["tips"]

    def test_04_refresh_rate_limited_within_2h(self, api):
        # Immediate second refresh -> 429 rate_limited:{minutes}
        r = api.post(f"{BASE_URL}/api/ai/daily-advice/refresh", json={"language": "en"}, timeout=15)
        assert r.status_code == 429, f"expected 429, got {r.status_code}: {r.text}"
        detail = r.json().get("detail", "")
        assert isinstance(detail, str) and detail.startswith("rate_limited:"), (
            f"expected detail 'rate_limited:{{n}}', got {detail!r}"
        )
        # numeric part parsable
        n_str = detail.split(":", 1)[1]
        assert n_str.isdigit(), f"non-numeric minutes in {detail!r}"
        n = int(n_str)
        assert 0 < n <= 121, f"unreasonable minutes-remaining value: {n}"

    def test_05_dismiss_removes_from_list(self, api, mongo):
        # Fetch current list, dismiss the first tip, then re-fetch
        r0 = api.get(f"{BASE_URL}/api/ai/daily-advice", params={"language": "en"}, timeout=30)
        assert r0.status_code == 200
        tips0 = r0.json()["tips"]
        assert len(tips0) >= 1
        target = tips0[0]
        tid = target["tip_id"]

        rd = api.post(f"{BASE_URL}/api/ai/advice/{tid}/dismiss", timeout=15)
        assert rd.status_code == 200, rd.text
        assert rd.json() == {"ok": True}

        # DB: state must be persisted with dismissed=True and title captured
        state = mongo.ai_tip_states.find_one({"tip_id": tid})
        assert state is not None, "ai_tip_states row missing after dismiss"
        assert state.get("dismissed") is True
        assert state.get("title") == target["title"], (
            f"dismissed title not captured for no-repeat context: got {state.get('title')!r}"
        )

        # Follow-up GET must NOT include the dismissed tip
        r1 = api.get(f"{BASE_URL}/api/ai/daily-advice", params={"language": "en"}, timeout=30)
        assert r1.status_code == 200
        tips1 = r1.json()["tips"]
        assert all(t["tip_id"] != tid for t in tips1), "dismissed tip still returned"
        TestDailyAdviceFlow._surviving_tips = tips1

    def test_06_save_toggle_and_saved_list(self, api):
        surviving = getattr(TestDailyAdviceFlow, "_surviving_tips", None)
        assert surviving, "prerequisite (dismiss test) did not leave surviving tips"
        target = surviving[0]
        tid = target["tip_id"]

        # Save it
        rs = api.post(f"{BASE_URL}/api/ai/advice/{tid}/save", json={"saved": True}, timeout=15)
        assert rs.status_code == 200, rs.text
        body = rs.json()
        assert body.get("ok") is True and body.get("saved") is True

        # Appears in saved list
        rl = api.get(f"{BASE_URL}/api/ai/advice/saved", timeout=15)
        assert rl.status_code == 200
        saved_ids = [t.get("tip_id") for t in rl.json().get("tips", [])]
        assert tid in saved_ids, f"saved tip {tid} not in saved list {saved_ids}"

        # daily-advice must reflect saved=true on the card
        rc = api.get(f"{BASE_URL}/api/ai/daily-advice", params={"language": "en"}, timeout=30)
        assert rc.status_code == 200
        cards = {t["tip_id"]: t for t in rc.json()["tips"]}
        assert cards.get(tid, {}).get("saved") is True

        # Un-save
        ru = api.post(f"{BASE_URL}/api/ai/advice/{tid}/save", json={"saved": False}, timeout=15)
        assert ru.status_code == 200
        assert ru.json().get("saved") is False

        rl2 = api.get(f"{BASE_URL}/api/ai/advice/saved", timeout=15)
        assert rl2.status_code == 200
        remaining_ids = [t.get("tip_id") for t in rl2.json().get("tips", [])]
        assert tid not in remaining_ids, "un-saved tip still appears in saved list"

    def test_07_save_unknown_id_404(self, api):
        r = api.post(f"{BASE_URL}/api/ai/advice/nonexistent-uuid-xxx/save", json={"saved": True}, timeout=15)
        assert r.status_code == 404, r.text
        detail = r.json().get("detail", "")
        assert detail == "tip_not_found", f"expected 'tip_not_found', got {detail!r}"

    def test_08_no_repeat_context_persisted(self, api, mongo):
        # Verify db.ai_tip_states holds recent dismissed entries with titles
        cutoff = datetime.now(timezone.utc) - timedelta(days=30)
        rows = list(mongo.ai_tip_states.find(
            {"dismissed": True, "dismissed_at": {"$gte": cutoff}}
        ))
        assert len(rows) >= 1
        titles = [r.get("title") for r in rows]
        assert any(t for t in titles), "no dismissed titles found for no-repeat prompt context"


# ---------- Regression on existing endpoints ----------
class TestRegression:
    def test_dev_toggle_true(self, api):
        r = api.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": True}, timeout=15)
        assert r.status_code == 200
        assert r.json().get("is_premium") is True

    def test_dev_toggle_false(self, api):
        r = api.post(f"{BASE_URL}/api/subscription/dev-toggle", json={"premium": False}, timeout=15)
        assert r.status_code == 200
        assert r.json().get("is_premium") is False

    def test_chat_history_premium(self, api):
        _set_premium(api, True)
        try:
            r = api.get(f"{BASE_URL}/api/ai/chat/history", timeout=30)
            assert r.status_code == 200, r.text
            assert "messages" in r.json()
        finally:
            _set_premium(api, False)

    def test_chat_endpoint_premium(self, api):
        _set_premium(api, True)
        try:
            r = api.post(f"{BASE_URL}/api/ai/chat", json={"message": "ciao", "language": "it"}, timeout=90)
            assert r.status_code == 200, f"chat failed: {r.status_code} {r.text}"
            assert "reply" in r.json()
        finally:
            _set_premium(api, False)

    def test_weather_public(self, api):
        _set_premium(api, False)
        r = api.get(f"{BASE_URL}/api/weather", params={"lat": 41.9028, "lon": 12.4964, "lang": "en"}, timeout=30)
        # Weather is public. Very rarely OpenWeather may 502 (Cloudflare). Retry once.
        if r.status_code >= 500:
            time.sleep(2)
            r = api.get(f"{BASE_URL}/api/weather", params={"lat": 41.9028, "lon": 12.4964, "lang": "en"}, timeout=30)
        assert r.status_code == 200, r.text
        assert "current" in r.json()
