"""HomeFlow iteration 8 backend tests.

Focus:
- Onboarding con IT + pet + rooms + appliances.
- Verifica che i pet task usino le CHIAVI BASE per la checklist:
    pet_clean_litter_box -> scoop_waste, replace_liner, wipe_edges
    pet_wash_pet_bowls   -> empty_bowls, wash_soap, dry_replace
    pet_clean_dog_bed    -> remove_cover, wash_cover, vacuum_pad, put_back
- Regressioni: dashboard, health-score (30-100), preferences persistenza.
"""
import os
import pytest
import requests

BASE_URL = (
    os.environ.get("EXPO_PUBLIC_BACKEND_URL")
    or os.environ.get("EXPO_BACKEND_URL")
)
if not BASE_URL:
    raise RuntimeError("EXPO_PUBLIC_BACKEND_URL non impostata")
BASE_URL = BASE_URL.rstrip("/")
API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def api_client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def onboarding_applied(api_client):
    payload = {
        "house_profile": "balanced",
        "daily_time_budget_min": 25,
        "household_size": 3,
        "pet_counts": {"cats": 2, "dogs": 1},
        "room_counts": {
            "kitchen": 1, "bathroom": 2, "bedroom": 3, "living_room": 1,
        },
        "appliance_keys": ["robot_vacuum", "washer", "fridge"],
        "language": "it",
    }
    r = api_client.post(f"{API}/onboarding/apply", json=payload)
    assert r.status_code == 200, r.text
    return r.json()


class TestOnboardingCounts:
    def test_tasks_and_rooms_and_appliances(self, onboarding_applied):
        data = onboarding_applied
        assert data.get("ok") is True
        assert data.get("tasks_count", 0) > 15, f"tasks_count={data.get('tasks_count')}"
        # rooms: 1+2+3+1 = 7
        assert len(data.get("rooms", [])) == 7, f"rooms={len(data.get('rooms', []))}"
        assert data.get("appliances_count") == 3


class TestPetChecklistBaseKeys:
    """La regressione principale di iter8: le chiavi checklist dei pet task
    devono essere quelle BASE ('scoop_waste', 'replace_liner', ...) e NON
    il vecchio pattern 'pet_clean_litter_box_scoop_waste'."""

    def _get_task_by_key(self, api_client, key):
        r = api_client.get(f"{API}/tasks")
        assert r.status_code == 200
        for t in r.json():
            if t.get("key") == key:
                return t
        return None

    def test_litter_box_checklist_base_keys(self, api_client, onboarding_applied):
        t = self._get_task_by_key(api_client, "pet_clean_litter_box")
        assert t is not None, "pet_clean_litter_box mancante"
        keys = [c.get("key") for c in t.get("checklist", [])]
        assert set(keys) == {"scoop_waste", "replace_liner", "wipe_edges"}, (
            f"chiavi checklist attese base, ricevute {keys}"
        )
        # Non deve contenere il pattern lungo del vecchio schema
        for k in keys:
            assert not k.startswith("pet_clean_litter_box_"), (
                f"chiave con pattern legacy: {k}"
            )

    def test_bowls_checklist_base_keys(self, api_client, onboarding_applied):
        t = self._get_task_by_key(api_client, "pet_wash_pet_bowls")
        assert t is not None, "pet_wash_pet_bowls mancante"
        keys = [c.get("key") for c in t.get("checklist", [])]
        assert set(keys) == {"empty_bowls", "wash_soap", "dry_replace"}, (
            f"attese base keys, ricevute {keys}"
        )
        for k in keys:
            assert not k.startswith("pet_wash_pet_bowls_"), k

    def test_dog_bed_checklist_base_keys(self, api_client, onboarding_applied):
        t = self._get_task_by_key(api_client, "pet_clean_dog_bed")
        assert t is not None, "pet_clean_dog_bed mancante"
        keys = [c.get("key") for c in t.get("checklist", [])]
        assert set(keys) == {"remove_cover", "wash_cover", "vacuum_pad", "put_back"}, (
            f"attese base keys, ricevute {keys}"
        )
        for k in keys:
            assert not k.startswith("pet_clean_dog_bed_"), k


class TestRegression:
    def test_dashboard(self, api_client, onboarding_applied):
        r = api_client.get(f"{API}/dashboard")
        assert r.status_code == 200
        j = r.json()
        # dashboard ritorna health_score, counts, today, overdue, upcoming
        assert "health_score" in j
        assert "counts" in j

    def test_health_score_range(self, api_client, onboarding_applied):
        r = api_client.get(f"{API}/health-score")
        assert r.status_code == 200
        s = r.json().get("score", 0)
        assert 30 <= s <= 100, f"score fuori range: {s}"

    def test_preferences_persistence(self, api_client, onboarding_applied):
        r = api_client.get(f"{API}/preferences")
        assert r.status_code == 200
        prefs = r.json()
        assert prefs.get("pet_counts") == {"cats": 2, "dogs": 1}
        rc = prefs.get("room_counts") or {}
        assert rc.get("kitchen") == 1
        assert rc.get("bathroom") == 2
        assert rc.get("bedroom") == 3
        assert rc.get("living_room") == 1
        assert prefs.get("house_profile") == "balanced"
        assert prefs.get("daily_time_budget_min") == 25
