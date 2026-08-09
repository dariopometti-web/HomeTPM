"""
Iteration 25 — Phase 1: Day 0 & new scheduling
Tests the `initial_next_due_offset()` helper wiring in:
- POST /api/onboarding/apply
- POST /api/rooms
- POST /api/rooms/{id}/add-preset
- Regression: GET /api/rooms, /api/appliances, /api/health-score, /api/preferences, POST /api/completions
"""
import os
from datetime import datetime, timezone

import pytest
import requests

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
API = f"{BASE_URL}/api"


def _now_utc():
    return datetime.now(timezone.utc)


def _parse(dt_str: str) -> datetime:
    # Accept both '...Z' and '...+00:00'
    if dt_str.endswith("Z"):
        dt_str = dt_str[:-1] + "+00:00"
    d = datetime.fromisoformat(dt_str)
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d


@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


# --- Sanity ---------------------------------------------------------------
def test_health_root_reachable(api):
    r = api.get(f"{API}/")
    assert r.status_code == 200


# --- 1) Onboarding apply -------------------------------------------------
@pytest.fixture(scope="module")
def onboarded(api):
    payload = {
        "room_counts": {"kitchen": 1, "bathroom": 1, "bedroom": 1, "living_room": 1},
        "pet_counts": {"cats": 0, "dogs": 0},
        "appliance_keys": ["washer", "robot_vacuum"],
        "house_profile": "balanced",
        "daily_time_budget_min": 25,
    }
    r = api.post(f"{API}/onboarding/apply", json=payload)
    assert r.status_code == 200, r.text
    data = r.json()
    return data


def test_onboarding_apply_shape(onboarded):
    assert onboarded.get("tasks_count", 0) > 0
    assert onboarded.get("appliances_count") == 2
    rooms_field = onboarded.get("rooms", 0)
    rooms_count = len(rooms_field) if isinstance(rooms_field, list) else int(rooms_field)
    assert rooms_count >= 4, f"rooms count {rooms_count} < 4; payload={onboarded}"


# --- 2) All tasks have next_due > now (Day 0 rule) -----------------------
def test_no_task_is_overdue_on_day0(api, onboarded):
    r = api.get(f"{API}/tasks")
    assert r.status_code == 200
    tasks = r.json()
    assert isinstance(tasks, list) and len(tasks) > 0
    now = _now_utc()
    offenders = []
    for t in tasks:
        nd = _parse(t["next_due"])
        if nd <= now:
            offenders.append({"key": t.get("key"), "name": t.get("name"), "next_due": t["next_due"]})
    assert not offenders, f"{len(offenders)} tasks are due today/past: {offenders[:5]}"


def _find(tasks, key):
    return [t for t in tasks if t.get("key") == key]


def test_frequency_offsets_are_correct(api, onboarded):
    r = api.get(f"{API}/tasks")
    assert r.status_code == 200
    tasks = r.json()
    now = _now_utc()

    # Collect actual offsets in days for logging + assertions
    observed = {}

    def offset_days(t):
        return (_parse(t["next_due"]) - now).total_seconds() / 86400.0

    # Weekly x1 — deep_clean_bathroom => >= 7 days (may be shifted forward by budget)
    weekly = _find(tasks, "deep_clean_bathroom")
    assert weekly, "deep_clean_bathroom missing"
    for t in weekly:
        d = offset_days(t)
        observed.setdefault("deep_clean_bathroom", []).append(t["next_due"])
        assert d >= 7 - 0.05, f"weekly offset too small: {d}"
        assert d < 60, f"weekly offset unreasonably large: {d}"

    # Daily x1 — wipe_kitchen_counters => >= 1 day, not far future
    daily = _find(tasks, "wipe_kitchen_counters")
    assert daily, "wipe_kitchen_counters missing"
    for t in daily:
        d = offset_days(t)
        observed.setdefault("wipe_kitchen_counters", []).append(t["next_due"])
        assert d >= 1 - 0.05, f"daily offset too small: {d}"
        # daily under load may be pushed a few days forward — still shouldn't exceed ~30d
        assert d < 30, f"daily offset unexpectedly large: {d}"

    # Monthly x3 — clean_windows: base 90 days, allow +/- 30% tolerance
    monthly3 = _find(tasks, "clean_windows")
    assert monthly3, "clean_windows missing"
    for t in monthly3:
        d = offset_days(t)
        observed.setdefault("clean_windows", []).append(t["next_due"])
        assert d >= 90 - 0.5, f"monthly x3 offset too small: {d}"
        assert d <= 90 * 1.5, f"monthly x3 offset too large: {d}"

    # Washer maintenance: monthly x1 (~30 days). Keys use 'maintenance.' prefix.
    # Filter tasks linked to an appliance whose category is washer.
    appliances = api.get(f"{API}/appliances").json()
    washer_ids = {a["id"] for a in appliances if a.get("category_key") == "washer"}
    washer_maint = [t for t in tasks if t.get("appliance_id") in washer_ids]
    assert washer_maint, "washer maintenance task missing"
    for t in washer_maint:
        d = offset_days(t)
        observed.setdefault(t["key"], []).append(t["next_due"])
        # Expected around 30d. Allow small jitter (< +3 days from add_preset).
        assert d >= 30 - 0.5, f"{t['key']} offset too small: {d}"
        assert d <= 30 + 10, f"{t['key']} offset too large: {d}"

    print("OBSERVED NEXT_DUE (sample):", observed)


# --- 3) POST /api/rooms creates a room whose tasks respect Day 0 ---------
def test_new_room_tasks_respect_day0(api):
    payload = {"name": "TEST_Cellar", "icon": "cube-outline", "color": "#7EB77F", "key": "garage"}
    r = api.post(f"{API}/rooms", json=payload)
    assert r.status_code in (200, 201), r.text
    room = r.json()
    room_id = room["id"]
    try:
        r2 = api.get(f"{API}/tasks", params={"room_id": room_id})
        assert r2.status_code == 200
        tasks = r2.json()
        # Some room categories may not have presets — that's OK
        now = _now_utc()
        for t in tasks:
            nd = _parse(t["next_due"])
            delta = (nd - now).total_seconds() / 86400.0
            assert delta >= 1 - 0.05, f"new-room task {t.get('key')} offset {delta} < 1d"
    finally:
        api.delete(f"{API}/rooms/{room_id}")


# --- 4) add-preset uses recurrence-based offset --------------------------
def test_add_preset_daily(api):
    rooms = api.get(f"{API}/rooms").json()
    kitchen = next((r for r in rooms if r.get("key") == "kitchen"), rooms[0])
    r = api.post(f"{API}/rooms/{kitchen['id']}/add-preset", json={"key": "wipe_kitchen_counters"})
    assert r.status_code == 200, r.text
    task = r.json()
    now = _now_utc()
    d = (_parse(task["next_due"]) - now).total_seconds() / 86400.0
    assert 1 - 0.05 <= d <= 1.5, f"daily add-preset offset off: {d}"
    # cleanup
    api.delete(f"{API}/tasks/{task['id']}")


def test_add_preset_weekly(api):
    rooms = api.get(f"{API}/rooms").json()
    bath = next((r for r in rooms if r.get("key") == "bathroom"), rooms[0])
    r = api.post(f"{API}/rooms/{bath['id']}/add-preset", json={"key": "deep_clean_bathroom"})
    assert r.status_code == 200, r.text
    task = r.json()
    now = _now_utc()
    d = (_parse(task["next_due"]) - now).total_seconds() / 86400.0
    assert 7 - 0.05 <= d <= 7.5, f"weekly add-preset offset off: {d}"
    api.delete(f"{API}/tasks/{task['id']}")


# --- 5) REGRESSION checks ------------------------------------------------
def test_rooms_endpoint(api):
    r = api.get(f"{API}/rooms")
    assert r.status_code == 200
    assert isinstance(r.json(), list)


def test_appliances_endpoint(api):
    r = api.get(f"{API}/appliances")
    assert r.status_code == 200
    assert isinstance(r.json(), list)


def test_health_score(api):
    r = api.get(f"{API}/health-score")
    assert r.status_code == 200
    body = r.json()
    assert "score" in body
    assert isinstance(body["score"], (int, float))


def test_preferences_onboarding_completed(api):
    r = api.get(f"{API}/preferences")
    assert r.status_code == 200
    body = r.json()
    assert body.get("onboarding_completed") is True


def test_completion_advances_next_due(api):
    tasks = api.get(f"{API}/tasks").json()
    assert tasks, "need at least one task"
    t = tasks[0]
    prev_next_due = _parse(t["next_due"])
    r = api.post(f"{API}/completions", json={"task_id": t["id"]})
    assert r.status_code in (200, 201), r.text
    # confirm advance
    t2 = api.get(f"{API}/tasks/{t['id']}").json()
    new_next_due = _parse(t2["next_due"])
    assert new_next_due > prev_next_due, (
        f"next_due did not advance after completion: {prev_next_due} -> {new_next_due}"
    )
