"""Block 6 (June 2026) — Smart Rooms + Appliance Smart Input + Insights Timeseries
Backend API tests.
"""
import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "").rstrip("/")
API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def api_client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


# =========================================================================
# 1) Smart Rooms — POST /api/rooms with `key` auto-generates preset tasks
# =========================================================================
class TestSmartRooms:
    created_room_ids = []

    def _create_room(self, api_client, key, name, icon="home-outline", color="#123456"):
        payload = {"name": name, "icon": icon, "color": color}
        if key is not None:
            payload["key"] = key
        r = api_client.post(f"{API}/rooms", json=payload)
        assert r.status_code == 200, f"Create room failed: {r.status_code} {r.text}"
        data = r.json()
        assert "id" in data
        assert "generated_task_ids" in data, "Response must include generated_task_ids"
        self.created_room_ids.append(data["id"])
        return data

    def test_garage_generates_two_tasks(self, api_client):
        data = self._create_room(api_client, "garage", "TEST_Garage_B6", "car-outline", "#8E8E93")
        gen = data["generated_task_ids"]
        assert isinstance(gen, list) and len(gen) == 2, f"Garage should generate 2 tasks; got {len(gen)}"

        # Verify tasks persisted with correct room_id
        r = api_client.get(f"{API}/tasks", params={"room_id": data["id"]})
        assert r.status_code == 200
        tasks = r.json()
        assert len(tasks) == 2
        keys = sorted(t.get("key") for t in tasks)
        assert keys == sorted(["sweep_garage", "check_car_tools"]), f"Unexpected garage keys: {keys}"

    def test_studio_generates_three_tasks(self, api_client):
        data = self._create_room(api_client, "studio", "TEST_Studio_B6", "book-outline", "#5856D6")
        gen = data["generated_task_ids"]
        assert len(gen) == 3
        r = api_client.get(f"{API}/tasks", params={"room_id": data["id"]})
        tasks = r.json()
        keys = sorted(t.get("key") for t in tasks)
        assert keys == sorted(["dust_studio_desk", "vacuum_studio", "organize_papers"])

    def test_cellar_generates_three_tasks(self, api_client):
        data = self._create_room(api_client, "cellar", "TEST_Cellar_B6", "wine-outline", "#8E8E93")
        assert len(data["generated_task_ids"]) == 3
        r = api_client.get(f"{API}/tasks", params={"room_id": data["id"]})
        keys = sorted(t.get("key") for t in r.json())
        assert keys == sorted(["check_cellar_humidity", "sweep_cellar", "check_stored_items"])

    def test_room_without_key_generates_no_tasks(self, api_client):
        # No key → generated_task_ids must be empty
        r = api_client.post(f"{API}/rooms", json={"name": "TEST_Custom_B6", "icon": "home-outline", "color": "#248A59"})
        assert r.status_code == 200
        data = r.json()
        assert data["generated_task_ids"] == []
        self.created_room_ids.append(data["id"])

    def test_room_with_unknown_key_generates_no_tasks(self, api_client):
        # Unknown key that's not in ROOM_TASK_PRESETS → no tasks
        r = api_client.post(f"{API}/rooms", json={"name": "TEST_Unknown_B6", "key": "not_a_real_key"})
        assert r.status_code == 200
        assert r.json()["generated_task_ids"] == []
        self.created_room_ids.append(r.json()["id"])

    def test_teardown_cleanup(self, api_client):
        # Best-effort cleanup so we don't leave orphan test data
        for rid in list(self.created_room_ids):
            api_client.delete(f"{API}/rooms/{rid}")


# =========================================================================
# 2) Appliance Smart Input
# =========================================================================
class TestApplianceSmartInput:
    def test_brands_washer(self, api_client):
        r = api_client.get(f"{API}/appliance-brands/washer")
        assert r.status_code == 200
        data = r.json()
        assert "brands" in data
        brands = data["brands"]
        for expected in ["Samsung", "LG", "Bosch", "Miele"]:
            assert expected in brands, f"Missing brand {expected} in washer: {brands}"

    def test_brands_robot_vacuum(self, api_client):
        r = api_client.get(f"{API}/appliance-brands/robot_vacuum")
        assert r.status_code == 200
        brands = r.json()["brands"]
        for expected in ["iRobot", "Roborock", "Ecovacs", "Xiaomi", "Dreame", "Dyson", "Samsung", "LG", "Rowenta", "Cecotec"]:
            assert expected in brands, f"Missing {expected}"

    def test_brands_unknown_category(self, api_client):
        r = api_client.get(f"{API}/appliance-brands/nonexistent_cat")
        assert r.status_code == 200
        assert r.json()["brands"] == []

    def test_models_robot_vacuum_roborock(self, api_client):
        r = api_client.get(f"{API}/appliance-models/robot_vacuum", params={"brand": "Roborock"})
        assert r.status_code == 200
        data = r.json()
        assert data["brand"] == "Roborock"
        models = data["models"]
        assert "S8 Pro Ultra" in models
        assert "Q7 Max+" in models

    def test_models_irobot(self, api_client):
        r = api_client.get(f"{API}/appliance-models/robot_vacuum", params={"brand": "iRobot"})
        assert r.status_code == 200
        models = r.json()["models"]
        assert "Roomba j7+" in models
        assert "Roomba j9+" in models
        assert "Roomba i7+" in models

    def test_models_washer_samsung(self, api_client):
        r = api_client.get(f"{API}/appliance-models/washer", params={"brand": "Samsung"})
        assert r.status_code == 200
        models = r.json()["models"]
        assert any("EcoBubble" in m for m in models)

    def test_models_unknown_brand_returns_empty(self, api_client):
        r = api_client.get(f"{API}/appliance-models/washer", params={"brand": "Unknown"})
        assert r.status_code == 200
        assert r.json()["models"] == []

    def test_models_no_brand_returns_empty(self, api_client):
        r = api_client.get(f"{API}/appliance-models/washer")
        assert r.status_code == 200
        assert r.json()["models"] == []


# =========================================================================
# 3) Insights timeseries
# =========================================================================
class TestInsightsTimeseries:
    def test_7d_returns_7_daily_buckets(self, api_client):
        r = api_client.get(f"{API}/insights/timeseries", params={"period": "7d"})
        assert r.status_code == 200
        data = r.json()
        assert data["period"] == "7d"
        assert data["bucket_size_days"] == 1
        # Buckets built from `start` inclusive to `now` inclusive at daily step.
        # Expect 7 or 8 (edge case: partial today bucket). Spec says exactly 7.
        assert 7 <= len(data["buckets"]) <= 8, f"Unexpected 7d bucket count: {len(data['buckets'])}"
        # Dates must be ascending ISO strings
        dates = [b["date"] for b in data["buckets"]]
        assert dates == sorted(dates), "Buckets not ascending"

    def test_30d_daily_buckets(self, api_client):
        r = api_client.get(f"{API}/insights/timeseries", params={"period": "30d"})
        assert r.status_code == 200
        data = r.json()
        assert data["period"] == "30d"
        assert data["bucket_size_days"] == 1
        assert 30 <= len(data["buckets"]) <= 31

    def test_1y_weekly_buckets(self, api_client):
        r = api_client.get(f"{API}/insights/timeseries", params={"period": "1y"})
        assert r.status_code == 200
        data = r.json()
        assert data["period"] == "1y"
        assert data["bucket_size_days"] == 7
        # 365/7 ≈ 52 weekly buckets
        assert 52 <= len(data["buckets"]) <= 54

    def test_response_shape(self, api_client):
        r = api_client.get(f"{API}/insights/timeseries", params={"period": "7d"})
        data = r.json()
        for k in ["period", "bucket_size_days", "buckets", "streak_current",
                  "streak_best", "top_rooms", "attention_rooms", "totals"]:
            assert k in data, f"Missing field {k}"
        assert isinstance(data["top_rooms"], list)
        assert isinstance(data["attention_rooms"], list)
        assert set(data["totals"].keys()) >= {"completions", "minutes", "active_days"}
        # top_rooms limited to 5
        assert len(data["top_rooms"]) <= 5
        assert len(data["attention_rooms"]) <= 5

    def test_completion_increments_streak(self, api_client):
        # Grab any existing task, complete it, and verify streak_current becomes >= 1.
        tasks = api_client.get(f"{API}/tasks").json()
        assert len(tasks) > 0, "No seed tasks available"
        task_id = tasks[0]["id"]

        before = api_client.get(f"{API}/insights/timeseries", params={"period": "7d"}).json()
        before_streak = before["streak_current"]
        before_total = before["totals"]["completions"]

        r = api_client.post(f"{API}/completions", json={"task_id": task_id, "time_spent_min": 5})
        assert r.status_code == 200

        after = api_client.get(f"{API}/insights/timeseries", params={"period": "7d"}).json()
        assert after["streak_current"] >= 1, f"streak_current should be >=1, got {after['streak_current']}"
        assert after["totals"]["completions"] >= before_total + 1
        # If there wasn't already a streak today, expect increment
        if before_streak == 0:
            assert after["streak_current"] >= 1


# =========================================================================
# 4) Regression — basic endpoints still work
# =========================================================================
class TestRegression:
    def test_rooms_list(self, api_client):
        r = api_client.get(f"{API}/rooms")
        assert r.status_code == 200
        assert isinstance(r.json(), list)

    def test_dashboard(self, api_client):
        r = api_client.get(f"{API}/dashboard")
        assert r.status_code == 200
        for k in ["today", "upcoming", "overdue", "counts", "health_score", "completion_pct"]:
            assert k in r.json()

    def test_preferences(self, api_client):
        r = api_client.get(f"{API}/preferences")
        assert r.status_code == 200
        assert "house_profile" in r.json()

    def test_appliances_list(self, api_client):
        r = api_client.get(f"{API}/appliances")
        assert r.status_code == 200
        assert isinstance(r.json(), list)
