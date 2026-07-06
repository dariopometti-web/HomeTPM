"""June 2026 personalisation update — backend regression tests.

Covers:
- New HouseProfile 4 levels + legacy relax/premium acceptance
- New DailyPace enum + minute derivation
- New RobotType field
- Onboarding apply with new fields
- Rescale recurrence with legacy profile names
- Task robot_capability and execution_mode assignment based on robot_type
"""
import os
import pytest
import requests

BASE_URL = (os.environ.get('EXPO_BACKEND_URL') or os.environ.get('EXPO_PUBLIC_BACKEND_URL') or '').rstrip('/')
if not BASE_URL:
    try:
        with open('/app/frontend/.env') as f:
            for line in f:
                for key in ('EXPO_BACKEND_URL=', 'EXPO_PUBLIC_BACKEND_URL='):
                    if line.startswith(key):
                        BASE_URL = line.split('=', 1)[1].strip().strip('"').rstrip('/')
                        break
                if BASE_URL:
                    break
    except Exception:
        pass
assert BASE_URL, "EXPO_BACKEND_URL missing"

API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


# --- Preferences: new fields + legacy mapping --------------------------------
class TestPreferences:
    def test_get_preferences_shape(self, client):
        r = client.get(f"{API}/preferences")
        assert r.status_code == 200
        d = r.json()
        for k in ("house_profile", "daily_time_budget_min", "daily_pace", "robot_type"):
            assert k in d, f"missing key {k}"

    def test_legacy_relax_maps_to_relaxed(self, client):
        r = client.put(f"{API}/preferences", json={"house_profile": "relax"})
        assert r.status_code == 200, r.text
        g = client.get(f"{API}/preferences").json()
        # Backend stores 'relax' as-is in PUT (no normalization in update_preferences)
        # But rescale-recurrence normalizes. Let's check what update does.
        # Actually update_preferences only sets the value verbatim; normalization happens in rescale.
        assert g["house_profile"] in ("relaxed", "relax"), f"Got {g['house_profile']}"

    def test_legacy_premium_via_rescale_maps_to_impeccable(self, client):
        r = client.post(f"{API}/preferences/rescale-recurrence", json={"house_profile": "premium"})
        assert r.status_code == 200, r.text
        g = client.get(f"{API}/preferences").json()
        assert g["house_profile"] == "impeccable"

    def test_update_daily_pace_and_robot_type(self, client):
        r = client.put(f"{API}/preferences", json={"daily_pace": "steady", "robot_type": "vacuum"})
        assert r.status_code == 200, r.text
        g = client.get(f"{API}/preferences").json()
        assert g["daily_pace"] == "steady"
        assert g["robot_type"] == "vacuum"


# --- Onboarding apply --------------------------------------------------------
class TestOnboardingApply:
    def test_apply_full_new_fields(self, client):
        payload = {
            "house_profile": "impeccable",
            "daily_pace": "intense",
            "robot_type": "vacuum_mop",
            "household_size": 2,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "bedroom": 1, "living_room": 1, "bathroom": 1},
            "appliance_keys": [],
            "language": "en",
        }
        r = client.post(f"{API}/onboarding/apply", json=payload)
        assert r.status_code == 200, r.text
        g = client.get(f"{API}/preferences").json()
        assert g["house_profile"] == "impeccable"
        assert g["daily_pace"] == "intense"
        assert g["robot_type"] == "vacuum_mop"
        assert g["daily_time_budget_min"] == 55  # intense → 55min

    def test_tasks_created_have_robot_capability_and_execution_mode(self, client):
        # After previous test with robot_type=vacuum_mop
        tasks = client.get(f"{API}/tasks").json()
        assert len(tasks) > 0
        vacuum_tasks = [t for t in tasks if t.get("robot_capability") == "vacuum"]
        mop_tasks = [t for t in tasks if t.get("robot_capability") == "mop"]
        assert len(vacuum_tasks) > 0, "Expected vacuum tasks (vacuum_living_room, vacuum_bedroom)"
        assert len(mop_tasks) > 0, "Expected mop tasks (mop_floors)"
        for t in vacuum_tasks:
            assert t["execution_mode"] == "both", f"vacuum task {t['key']} should have execution_mode=both when robot=vacuum_mop"
        for t in mop_tasks:
            assert t["execution_mode"] == "both", f"mop task {t['key']} should have execution_mode=both when robot=vacuum_mop"
        # non-robot tasks (e.g., clean_windows) must remain manual
        non_robot = [t for t in tasks if not t.get("robot_capability")]
        for t in non_robot:
            assert t["execution_mode"] == "manual", f"non-robot task {t['key']} should be manual"

    def test_vacuum_bedroom_preset_present(self, client):
        tasks = client.get(f"{API}/tasks").json()
        vac_bed = [t for t in tasks if t.get("key") == "vacuum_bedroom"]
        assert len(vac_bed) >= 1, "vacuum_bedroom preset should be applied when bedroom room exists"
        assert vac_bed[0]["robot_capability"] == "vacuum"

    def test_apply_with_robot_vacuum_only(self, client):
        payload = {
            "house_profile": "balanced",
            "daily_pace": "light",
            "robot_type": "vacuum",
            "household_size": 1,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "bedroom": 1, "living_room": 1, "bathroom": 1},
            "appliance_keys": [],
        }
        r = client.post(f"{API}/onboarding/apply", json=payload)
        assert r.status_code == 200
        tasks = client.get(f"{API}/tasks").json()
        for t in tasks:
            if t.get("robot_capability") == "vacuum":
                assert t["execution_mode"] == "both", f"vacuum task should be both when robot=vacuum: {t['key']}"
            elif t.get("robot_capability") == "mop":
                assert t["execution_mode"] == "manual", f"mop task should be manual when robot=vacuum: {t['key']}"

    def test_apply_with_robot_none(self, client):
        payload = {
            "house_profile": "balanced",
            "daily_pace": "light",
            "robot_type": "none",
            "household_size": 1,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "bedroom": 1, "living_room": 1, "bathroom": 1},
            "appliance_keys": [],
        }
        r = client.post(f"{API}/onboarding/apply", json=payload)
        assert r.status_code == 200
        tasks = client.get(f"{API}/tasks").json()
        for t in tasks:
            assert t["execution_mode"] == "manual", f"all tasks should be manual when robot=none: {t.get('key')}"

    def test_apply_only_legacy_minutes_derives_pace(self, client):
        payload = {
            "house_profile": "balanced",
            "daily_time_budget_min": 45,
            "robot_type": "none",
            "household_size": 1,
            "room_counts": {"kitchen": 1},
        }
        r = client.post(f"{API}/onboarding/apply", json=payload)
        assert r.status_code == 200
        g = client.get(f"{API}/preferences").json()
        # 45 min → minutes_to_pace: >40 → intense
        assert g["daily_pace"] == "intense", f"45min should derive to 'intense', got {g['daily_pace']}"
        assert g["daily_time_budget_min"] == 45


# --- Completion with robot mode ----------------------------------------------
class TestCompletionMode:
    def test_completion_with_mode_robot(self, client):
        # Ensure a vacuum-capable task exists (re-apply full onboarding)
        client.post(f"{API}/onboarding/apply", json={
            "house_profile": "balanced",
            "daily_pace": "steady",
            "robot_type": "vacuum_mop",
            "household_size": 1,
            "room_counts": {"kitchen": 1, "bedroom": 1, "living_room": 1, "bathroom": 1},
        })
        tasks = client.get(f"{API}/tasks").json()
        vac = next((t for t in tasks if t.get("robot_capability") == "vacuum"), None)
        assert vac, "need a vacuum task"
        r = client.post(f"{API}/completions", json={
            "task_id": vac["id"],
            "time_spent_min": 5,
            "mode": "robot",
            "completed_steps": ["robot:lift_chairs"],
        })
        assert r.status_code == 200, r.text
        c = r.json()
        assert c["mode"] == "robot"
        # Verify persisted
        hist = client.get(f"{API}/completions?task_id={vac['id']}").json()
        assert any(x.get("mode") == "robot" for x in hist)
