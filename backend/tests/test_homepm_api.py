"""HomeFlow API tests - covers rooms, tasks, completions, dashboard, stats, floor, AI."""
import os
import pytest
import requests
from datetime import datetime, timezone

BASE = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://homeflow-pro.preview.emergentagent.com").rstrip("/")
API = f"{BASE}/api"


@pytest.fixture(scope="module")
def s():
    ses = requests.Session()
    ses.headers.update({"Content-Type": "application/json"})
    return ses


# --- Rooms ---
def test_rooms_seeded(s):
    r = s.get(f"{API}/rooms", timeout=20)
    assert r.status_code == 200
    rooms = r.json()
    names = {x["name"] for x in rooms}
    expected = {"Kitchen", "Bathroom", "Bedroom", "Living Room", "Laundry", "Garage", "Garden", "Balcony"}
    assert expected.issubset(names), f"Missing rooms: {expected - names}"
    for room in rooms:
        assert "id" in room and "_id" not in room


# --- Dashboard ---
def test_dashboard(s):
    r = s.get(f"{API}/dashboard", timeout=20)
    assert r.status_code == 200
    data = r.json()
    for k in ("today", "upcoming", "overdue", "counts", "health_score", "completion_pct"):
        assert k in data
    assert isinstance(data["health_score"], int)
    for k in ("today", "upcoming", "overdue", "total_tasks", "completed_last_7_days"):
        assert k in data["counts"]


# --- Tasks list + seeded ---
def test_tasks_seeded(s):
    r = s.get(f"{API}/tasks", timeout=20)
    assert r.status_code == 200
    tasks = r.json()
    assert len(tasks) >= 7
    t0 = tasks[0]
    assert "checklist" in t0 and "recurrence" in t0 and "room_id" in t0
    assert "_id" not in t0


# --- Task CRUD ---
class TestTaskCRUD:
    task_id = None

    def test_create(self, s):
        payload = {
            "name": "TEST_Task_Playwright",
            "frequency_label": "Weekly",
            "recurrence": {"frequency": "weekly", "interval": 1},
            "checklist": [{"label": "Step 1", "mandatory": True}, {"label": "Step 2", "mandatory": False}],
        }
        r = s.post(f"{API}/tasks", json=payload, timeout=20)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["name"] == "TEST_Task_Playwright"
        assert len(d["checklist"]) == 2
        assert d["recurrence"]["frequency"] == "weekly"
        TestTaskCRUD.task_id = d["id"]

    def test_get(self, s):
        assert TestTaskCRUD.task_id
        r = s.get(f"{API}/tasks/{TestTaskCRUD.task_id}", timeout=20)
        assert r.status_code == 200
        assert r.json()["name"] == "TEST_Task_Playwright"

    def test_patch(self, s):
        r = s.patch(f"{API}/tasks/{TestTaskCRUD.task_id}",
                    json={"name": "TEST_Task_Updated", "difficulty": "medium"}, timeout=20)
        assert r.status_code == 200
        d = r.json()
        assert d["name"] == "TEST_Task_Updated"
        assert d["difficulty"] == "medium"

    def test_completion(self, s):
        r = s.post(f"{API}/completions",
                   json={"task_id": TestTaskCRUD.task_id, "time_spent_min": 5}, timeout=20)
        assert r.status_code == 200
        comp = r.json()
        assert comp["task_id"] == TestTaskCRUD.task_id
        # next_due advanced
        r2 = s.get(f"{API}/tasks/{TestTaskCRUD.task_id}", timeout=20)
        assert r2.status_code == 200
        t = r2.json()
        assert t["last_completed_at"] is not None
        # next_due should be ~1 week in future
        nd = datetime.fromisoformat(t["next_due"].replace("Z", "+00:00"))
        now = datetime.now(timezone.utc)
        assert (nd - now).days >= 5

    def test_completions_list(self, s):
        r = s.get(f"{API}/completions?task_id={TestTaskCRUD.task_id}", timeout=20)
        assert r.status_code == 200
        arr = r.json()
        assert len(arr) >= 1
        assert arr[0]["task_id"] == TestTaskCRUD.task_id

    def test_delete(self, s):
        r = s.delete(f"{API}/tasks/{TestTaskCRUD.task_id}", timeout=20)
        assert r.status_code == 200
        r2 = s.get(f"{API}/tasks/{TestTaskCRUD.task_id}", timeout=20)
        assert r2.status_code == 404


# --- Stats ---
def test_stats(s):
    r = s.get(f"{API}/stats", timeout=20)
    assert r.status_code == 200
    d = r.json()
    for k in ("consistency_pct", "home_health_score", "completed_last_7_days",
              "completed_last_30_days", "missed_last_7_days"):
        assert k in d


# --- Floor recs ---
def test_floor_rec_ceramic(s):
    r = s.get(f"{API}/floor-recommendations/ceramic", timeout=20)
    assert r.status_code == 200
    d = r.json()
    for k in ("detergent", "water_amount", "mop_type", "robot_vacuum_compatible"):
        assert k in d
    assert d["robot_vacuum_compatible"] is True


def test_floor_rec_invalid(s):
    r = s.get(f"{API}/floor-recommendations/lava", timeout=20)
    assert r.status_code == 404


# --- AI tips (Claude Sonnet 4.5) ---
def test_ai_tips(s):
    # pick a seeded task
    tasks = s.get(f"{API}/tasks", timeout=20).json()
    tid = tasks[0]["id"]
    r = s.post(f"{API}/ai/tips", json={"task_id": tid, "floor_type": "ceramic"}, timeout=90)
    assert r.status_code == 200, r.text
    d = r.json()
    for k in ("detergent", "equipment", "estimated_time", "tips", "mistakes"):
        assert k in d
    assert isinstance(d["tips"], list)
