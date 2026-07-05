"""HomeFlow Block 1: Health Score v2, Appliance CRUD, Maintenance suggestions, category, reset-demo."""
import os
import pytest
import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"


@pytest.fixture(scope="module")
def s():
    ses = requests.Session()
    ses.headers.update({"Content-Type": "application/json"})
    return ses


# ---------- Health Score v2 ----------
def test_health_score_shape(s):
    r = s.get(f"{API}/health-score", timeout=20)
    assert r.status_code == 200
    d = r.json()
    assert "score" in d and isinstance(d["score"], int)
    assert 0 <= d["score"] <= 100
    assert d["weights"] == {"cleaning": 40, "maintenance": 40, "consistency": 20}
    for k in ("cleaning", "maintenance", "consistency"):
        assert k in d["breakdown"]
        assert "score" in d["breakdown"][k]
    for k in ("reasons_up", "reasons_down", "tips"):
        assert k in d and isinstance(d[k], list)


# ---------- Reset Demo ----------
def test_reset_demo_reseeds(s):
    r = s.post(f"{API}/admin/reset-demo", timeout=30)
    assert r.status_code == 200
    assert r.json().get("ok") is True

    rooms = s.get(f"{API}/rooms", timeout=20).json()
    assert len(rooms) == 8, f"Expected 8 rooms after reset, got {len(rooms)}"
    tasks = s.get(f"{API}/tasks", timeout=20).json()
    assert len(tasks) >= 7, f"Expected >=7 tasks after reset, got {len(tasks)}"


def test_seeded_task_categories(s):
    tasks = s.get(f"{API}/tasks", timeout=20).json()
    hvac = [t for t in tasks if t["name"] == "Replace HVAC Filter"]
    assert hvac, "Seeded 'Replace HVAC Filter' task missing"
    assert hvac[0]["category"] == "maintenance"
    others = [t for t in tasks if t["name"] != "Replace HVAC Filter"]
    for t in others:
        assert t.get("category") == "cleaning", f"{t['name']} category = {t.get('category')}"


# ---------- Maintenance suggestions ----------
@pytest.mark.parametrize("cat", ["ac", "washer", "dishwasher", "coffee", "robot_vacuum", "boiler"])
def test_maintenance_suggestions_nonempty(s, cat):
    r = s.get(f"{API}/maintenance-suggestions/{cat}", timeout=20)
    assert r.status_code == 200
    d = r.json()
    assert d["category_key"] == cat
    assert isinstance(d["suggestions"], list) and len(d["suggestions"]) >= 1
    first = d["suggestions"][0]
    assert "checklist" in first and isinstance(first["checklist"], list) and len(first["checklist"]) >= 1
    assert "recurrence" in first and "frequency" in first["recurrence"]


def test_maintenance_suggestions_other_empty(s):
    r = s.get(f"{API}/maintenance-suggestions/other", timeout=20)
    assert r.status_code == 200
    assert r.json()["suggestions"] == []


# ---------- Appliance CRUD ----------
class TestApplianceCRUD:
    app_id = None
    room_id = None
    task_id = None

    def test_create(self, s):
        rooms = s.get(f"{API}/rooms", timeout=20).json()
        TestApplianceCRUD.room_id = rooms[0]["id"]
        payload = {"name": "TEST_Washer", "category_key": "washer",
                   "brand": "Bosch", "model": "W-100", "room_id": TestApplianceCRUD.room_id}
        r = s.post(f"{API}/appliances", json=payload, timeout=20)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["name"] == "TEST_Washer"
        assert d["category_key"] == "washer"
        assert d["brand"] == "Bosch"
        assert "_id" not in d
        TestApplianceCRUD.app_id = d["id"]

    def test_list_contains(self, s):
        r = s.get(f"{API}/appliances", timeout=20)
        assert r.status_code == 200
        ids = {a["id"] for a in r.json()}
        assert TestApplianceCRUD.app_id in ids

    def test_get(self, s):
        r = s.get(f"{API}/appliances/{TestApplianceCRUD.app_id}", timeout=20)
        assert r.status_code == 200
        assert r.json()["name"] == "TEST_Washer"

    def test_patch(self, s):
        r = s.patch(f"{API}/appliances/{TestApplianceCRUD.app_id}",
                    json={"model": "W-200"}, timeout=20)
        assert r.status_code == 200
        assert r.json()["model"] == "W-200"

    def test_task_with_category_and_appliance(self, s):
        payload = {
            "name": "TEST_MaintTask",
            "category": "maintenance",
            "appliance_id": TestApplianceCRUD.app_id,
            "room_id": TestApplianceCRUD.room_id,
            "frequency_label": "Monthly",
            "recurrence": {"frequency": "monthly", "interval": 1},
            "checklist": [{"label": "Step1", "mandatory": True}],
        }
        r = s.post(f"{API}/tasks", json=payload, timeout=20)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["category"] == "maintenance"
        assert d["appliance_id"] == TestApplianceCRUD.app_id
        TestApplianceCRUD.task_id = d["id"]

        # Filter by category
        rc = s.get(f"{API}/tasks?category=maintenance", timeout=20).json()
        assert TestApplianceCRUD.task_id in {t["id"] for t in rc}
        # Filter by appliance_id
        ra = s.get(f"{API}/tasks?appliance_id={TestApplianceCRUD.app_id}", timeout=20).json()
        assert TestApplianceCRUD.task_id in {t["id"] for t in ra}

    def test_delete_detaches_tasks(self, s):
        r = s.delete(f"{API}/appliances/{TestApplianceCRUD.app_id}", timeout=20)
        assert r.status_code == 200
        # Appliance gone
        r2 = s.get(f"{API}/appliances/{TestApplianceCRUD.app_id}", timeout=20)
        assert r2.status_code == 404
        # Task should still exist, but appliance_id detached
        rt = s.get(f"{API}/tasks/{TestApplianceCRUD.task_id}", timeout=20)
        assert rt.status_code == 200
        assert rt.json().get("appliance_id") in (None, "")
        # Cleanup
        s.delete(f"{API}/tasks/{TestApplianceCRUD.task_id}", timeout=20)
