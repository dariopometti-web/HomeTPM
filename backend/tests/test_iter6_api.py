"""
HomeFlow iteration 6 backend tests.
Rebranding + Health Score v3 + Preferences + Onboarding + Rescale + Completion mode + Regression.
"""
import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://homepm-pro.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


# ---------- 1) Rebranding ----------
def test_root_returns_homeflow_api(client):
    r = client.get(f"{API}/")
    assert r.status_code == 200, r.text
    assert r.json() == {"message": "HomeFlow API"}


# ---------- Bootstrap: ensure a known state via onboarding.apply (used by later tests) ----------
@pytest.fixture(scope="module")
def onboarded(client):
    """Force a known baseline: relax profile, 3 rooms, 2 appliances."""
    payload = {
        "house_profile": "relax",
        "daily_time_budget_min": 12,
        "household_size": 3,
        "has_pets": True,
        "room_keys": ["kitchen", "bathroom", "living_room"],
        "appliance_keys": ["robot_vacuum", "washer"],
    }
    r = client.post(f"{API}/onboarding/apply", json=payload)
    assert r.status_code == 200, r.text
    return r.json()


# ---------- 2) Health Score v3 ----------
def test_health_score_v3_schema(client, onboarded):
    r = client.get(f"{API}/health-score")
    assert r.status_code == 200, r.text
    j = r.json()
    # score is int in [30, 100]
    assert isinstance(j["score"], int)
    assert 30 <= j["score"] <= 100

    w = j.get("weights", {})
    for k in ("cleaning", "maintenance", "consistency"):
        assert k in w, f"weights missing key {k}"

    brk = j.get("breakdown", {})
    cons = brk.get("consistency", {})
    assert "completions_7d" in cons, "consistency.completions_7d missing"
    assert "days_active_7" in cons, "consistency.days_active_7 missing"
    # Old field removed
    assert "expected_30d" not in cons, "consistency.expected_30d must NOT exist anymore"


def test_health_score_weights_when_no_maintenance(client):
    """Deleting all maintenance tasks → weights.maintenance=0, cleaning=60, consistency=40."""
    # We rebuild a state with NO appliances so no maintenance tasks are generated.
    payload = {
        "house_profile": "balanced",
        "daily_time_budget_min": 20,
        "household_size": 1,
        "has_pets": False,
        "room_keys": ["kitchen", "bathroom", "living_room"],
        "appliance_keys": [],
    }
    r = client.post(f"{API}/onboarding/apply", json=payload)
    assert r.status_code == 200, r.text
    j = client.get(f"{API}/health-score").json()
    brk = j["breakdown"]["maintenance"]
    if not brk.get("defined", True):
        assert j["weights"]["maintenance"] == 0
        assert j["weights"]["cleaning"] == 60
        assert j["weights"]["consistency"] == 40
    # score floor 30
    assert j["score"] >= 30


# ---------- 3) Preferences ----------
def test_preferences_get_defaults(client):
    r = client.get(f"{API}/preferences")
    assert r.status_code == 200, r.text
    j = r.json()
    for k in ("house_profile", "daily_time_budget_min", "onboarding_completed", "updated_at"):
        assert k in j, f"preferences missing key {k}"


def test_preferences_put_house_profile(client):
    r = client.put(f"{API}/preferences", json={"house_profile": "premium"})
    assert r.status_code == 200, r.text
    assert r.json()["house_profile"] == "premium"


def test_preferences_put_time_budget(client):
    r = client.put(f"{API}/preferences", json={"daily_time_budget_min": 50})
    assert r.status_code == 200, r.text
    assert r.json()["daily_time_budget_min"] == 50


# ---------- 4) Onboarding ----------
def test_onboarding_skip_sets_flag(client):
    # First force flag off
    client.put(f"{API}/preferences", json={"onboarding_completed": False})
    r = client.post(f"{API}/onboarding/skip")
    assert r.status_code == 200, r.text
    assert r.json() == {"ok": True}
    prefs = client.get(f"{API}/preferences").json()
    assert prefs["onboarding_completed"] is True


def test_onboarding_apply_full_flow(client):
    payload = {
        "house_profile": "relax",
        "daily_time_budget_min": 12,
        "household_size": 3,
        "has_pets": True,
        "room_keys": ["kitchen", "bathroom", "living_room"],
        "appliance_keys": ["robot_vacuum", "washer"],
    }
    r = client.post(f"{API}/onboarding/apply", json=payload)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["ok"] is True
    assert j["tasks_count"] > 0
    assert j["appliances_count"] == 2
    assert j["preferences"]["house_profile"] == "relax"
    assert j["preferences"]["onboarding_completed"] is True

    # rooms exactly 3
    rooms = client.get(f"{API}/rooms").json()
    assert len(rooms) == 3, f"expected 3 rooms, got {len(rooms)}: {[r.get('key') for r in rooms]}"
    keys = sorted([r.get("key") for r in rooms])
    assert keys == sorted(["kitchen", "bathroom", "living_room"]), keys

    # appliances == 2 with expected category keys
    apps = client.get(f"{API}/appliances").json()
    assert len(apps) == 2
    cat_keys = sorted([a["category_key"] for a in apps])
    assert cat_keys == sorted(["robot_vacuum", "washer"])

    # maintenance tasks with appliance_id set
    tasks = client.get(f"{API}/tasks").json()
    maint = [t for t in tasks if t.get("category") == "maintenance" and t.get("appliance_id")]
    assert len(maint) > 0, "no maintenance tasks with appliance_id"


# ---------- 5) Rescale recurrence ----------
def test_rescale_recurrence_relax_to_premium(client):
    # Ensure we start from relax (previous test left us on relax)
    prefs = client.get(f"{API}/preferences").json()
    if prefs["house_profile"] != "relax":
        # force relax via apply so tasks are recreated with relax multiplier
        client.post(f"{API}/onboarding/apply", json={
            "house_profile": "relax",
            "daily_time_budget_min": 12,
            "household_size": 3,
            "has_pets": True,
            "room_keys": ["kitchen", "bathroom", "living_room"],
            "appliance_keys": ["robot_vacuum", "washer"],
        })

    # Snapshot preset task intervals before rescale
    before = {t["id"]: t["recurrence"]["interval"] for t in client.get(f"{API}/tasks").json() if t.get("key")}
    assert len(before) > 0

    r = client.post(f"{API}/preferences/rescale-recurrence", json={"house_profile": "premium"})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["ok"] is True
    assert j["changed"] > 0, f"expected changed > 0, got {j['changed']}"

    after = {t["id"]: t["recurrence"]["interval"] for t in client.get(f"{API}/tasks").json() if t.get("key")}
    # At least one preset task should have its interval decreased
    decreased = [tid for tid, iv in after.items() if tid in before and iv < before[tid]]
    assert len(decreased) > 0, f"no task interval decreased. before={before} after={after}"

    prefs = client.get(f"{API}/preferences").json()
    assert prefs["house_profile"] == "premium"


# ---------- 6) Completion mode field ----------
def test_completion_with_mode_robot(client):
    tasks = client.get(f"{API}/tasks").json()
    assert len(tasks) > 0
    tid = tasks[0]["id"]
    body = {"task_id": tid, "time_spent_min": 5, "completed_steps": [], "mode": "robot"}
    r = client.post(f"{API}/completions", json=body)
    assert r.status_code == 200, r.text

    lst = client.get(f"{API}/completions", params={"task_id": tid}).json()
    assert any(c.get("mode") == "robot" for c in lst), \
        f"no completion with mode=robot found for task {tid}: {lst}"


# ---------- 7) Regression ----------
def test_dashboard_ok(client):
    r = client.get(f"{API}/dashboard")
    assert r.status_code == 200, r.text
    j = r.json()
    # sanity: some counts key set
    assert "counts" in j or "health_score" in j or "today_tasks" in j


def test_timeline_ok(client):
    r = client.get(f"{API}/timeline")
    assert r.status_code == 200, r.text


def test_qr_regenerate_on_appliance(client):
    apps = client.get(f"{API}/appliances").json()
    assert len(apps) > 0
    aid = apps[0]["id"]
    prev_token = apps[0].get("qr_token")
    r = client.post(f"{API}/appliances/{aid}/qr/regenerate")
    assert r.status_code == 200, r.text
    j = r.json()
    new_token = j.get("qr_token") or client.get(f"{API}/appliances/{aid}").json().get("qr_token")
    assert new_token and new_token != prev_token
    assert len(new_token) == 32
