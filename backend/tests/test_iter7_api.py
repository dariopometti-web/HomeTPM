"""HomeFlow iteration 7 backend tests.

Copre:
- POST /api/onboarding/apply con payload multi-room + pet_counts (nuovo schema)
- Legacy compat: POST /api/onboarding/apply con room_keys + has_pets (vecchio schema)
- POST/PATCH /api/rooms/{id}
- GET /api/preferences (persistenza pet_counts + room_counts)
- Regressioni: dashboard, health-score, timeline, completions con mode=robot
"""
import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL") or os.environ.get("EXPO_BACKEND_URL")
if not BASE_URL:
    raise RuntimeError("EXPO_PUBLIC_BACKEND_URL non impostata")
BASE_URL = BASE_URL.rstrip("/")
API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def api_client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


# --- 1) Multi-room + pet onboarding (nuovo schema) ---
class TestMultiRoomPetOnboarding:
    def test_apply_multi_room_and_pets(self, api_client):
        payload = {
            "house_profile": "balanced",
            "daily_time_budget_min": 25,
            "household_size": 3,
            "pet_counts": {"cats": 2, "dogs": 1},
            "room_counts": {
                "kitchen": 1, "bathroom": 2, "bedroom": 3, "living_room": 1,
                "laundry": 1, "garage": 0, "garden": 0, "balcony": 0,
            },
            "appliance_keys": ["robot_vacuum", "washer", "fridge"],
            "language": "it",
        }
        r = api_client.post(f"{API}/onboarding/apply", json=payload)
        assert r.status_code == 200, r.text
        data = r.json()
        assert data.get("ok") is True
        assert data.get("tasks_count", 0) > 15, f"tasks_count={data.get('tasks_count')}"
        assert data.get("appliances_count") == 3
        assert len(data.get("rooms", [])) == 8  # 1+2+3+1+1

    def test_rooms_names_with_suffix(self, api_client):
        r = api_client.get(f"{API}/rooms")
        assert r.status_code == 200
        rooms = r.json()
        assert len(rooms) == 8
        names = sorted([room["name"] for room in rooms])
        # Kitchen/Living Room/Laundry hanno count=1 → NIENTE suffisso
        assert "Kitchen" in names
        assert "Living Room" in names
        assert "Laundry" in names
        # Bedroom count=3 → suffisso 1/2/3
        for i in (1, 2, 3):
            assert f"Bedroom {i}" in names, f"Manca Bedroom {i} in {names}"
        # Bathroom count=2 → suffisso 1/2
        for i in (1, 2):
            assert f"Bathroom {i}" in names, f"Manca Bathroom {i} in {names}"

    def test_pet_tasks_created(self, api_client):
        r = api_client.get(f"{API}/tasks")
        assert r.status_code == 200
        tasks = r.json()
        keys = {t.get("key") for t in tasks}
        assert "pet_clean_litter_box" in keys, f"pet_clean_litter_box mancante. keys={keys}"
        assert "pet_wash_pet_bowls" in keys, f"pet_wash_pet_bowls mancante. keys={keys}"

    def test_clean_litter_interval_reduced_by_cats(self, api_client):
        # Con cats=2 il template `custom_days interval=2` deve diventare interval<2 (=1)
        r = api_client.get(f"{API}/tasks")
        tasks = r.json()
        litter = [t for t in tasks if t.get("key") == "pet_clean_litter_box"]
        assert litter, "Task pet_clean_litter_box non trovata"
        interval = litter[0]["recurrence"]["interval"]
        # base 2 // 2 cats = 1 (poi scaled_recurrence balanced=1.0 → resta 1)
        assert interval < 2, f"interval atteso <2, ricevuto {interval}"


# --- 2) Legacy compat (vecchio schema) ---
class TestLegacyOnboarding:
    def test_apply_legacy_room_keys(self, api_client):
        payload = {
            "house_profile": "balanced",
            "daily_time_budget_min": 20,
            "household_size": 2,
            "has_pets": True,
            "room_keys": ["kitchen", "bathroom"],
            "appliance_keys": ["washer"],
            "language": "en",
        }
        r = api_client.post(f"{API}/onboarding/apply", json=payload)
        assert r.status_code == 200, r.text
        data = r.json()
        assert data.get("ok") is True
        assert len(data.get("rooms", [])) == 2


# --- 3) PATCH /api/rooms/{id} ---
class TestRoomPatch:
    def test_create_and_rename_room(self, api_client):
        # crea
        r = api_client.post(f"{API}/rooms", json={"name": "TEST_Studio_iter7"})
        assert r.status_code == 200, r.text
        room = r.json()
        room_id = room["id"]

        # patch rename
        p = api_client.patch(f"{API}/rooms/{room_id}", json={"name": "TEST_Studio_Renamed"})
        assert p.status_code == 200, p.text
        renamed = p.json()
        assert renamed["name"] == "TEST_Studio_Renamed"
        assert renamed.get("key") is None, f"key attesa null, ricevuto {renamed.get('key')}"

        # verify GET
        g = api_client.get(f"{API}/rooms")
        assert g.status_code == 200
        found = [x for x in g.json() if x["id"] == room_id]
        assert found and found[0]["name"] == "TEST_Studio_Renamed" and found[0].get("key") is None

        # cleanup
        api_client.delete(f"{API}/rooms/{room_id}")


# --- 4) Preferences persistence dopo onboarding ---
class TestPreferencesPersistence:
    def test_reapply_and_read_prefs(self, api_client):
        payload = {
            "house_profile": "balanced",
            "daily_time_budget_min": 25,
            "household_size": 3,
            "pet_counts": {"cats": 2, "dogs": 1},
            "room_counts": {"kitchen": 1, "bathroom": 2, "bedroom": 3, "living_room": 1, "laundry": 1},
            "appliance_keys": ["robot_vacuum", "washer", "fridge"],
            "language": "it",
        }
        api_client.post(f"{API}/onboarding/apply", json=payload)

        r = api_client.get(f"{API}/preferences")
        assert r.status_code == 200
        prefs = r.json()
        assert prefs.get("house_profile") == "balanced"
        assert prefs.get("daily_time_budget_min") == 25
        assert prefs.get("pet_counts") == {"cats": 2, "dogs": 1}
        rc = prefs.get("room_counts") or {}
        assert rc.get("kitchen") == 1
        assert rc.get("bathroom") == 2
        assert rc.get("bedroom") == 3
        assert rc.get("living_room") == 1
        assert rc.get("laundry") == 1


# --- 5) Regressioni ---
class TestRegression:
    def test_dashboard(self, api_client):
        r = api_client.get(f"{API}/dashboard")
        assert r.status_code == 200

    def test_health_score(self, api_client):
        r = api_client.get(f"{API}/health-score")
        assert r.status_code == 200
        j = r.json()
        assert 30 <= j.get("score", 0) <= 100, f"score fuori range: {j.get('score')}"

    def test_timeline(self, api_client):
        r = api_client.get(f"{API}/timeline")
        assert r.status_code == 200

    def test_completion_robot_mode(self, api_client):
        # ottieni una task qualunque
        tasks = api_client.get(f"{API}/tasks").json()
        assert tasks, "Nessuna task disponibile"
        task_id = tasks[0]["id"]
        payload = {"task_id": task_id, "mode": "robot", "checklist_completed": []}
        r = api_client.post(f"{API}/completions", json=payload)
        assert r.status_code == 200, r.text
        # verify round-trip
        g = api_client.get(f"{API}/completions", params={"task_id": task_id})
        assert g.status_code == 200
        comps = g.json()
        assert any(c.get("mode") == "robot" for c in comps), f"mode=robot non presente: {comps}"
