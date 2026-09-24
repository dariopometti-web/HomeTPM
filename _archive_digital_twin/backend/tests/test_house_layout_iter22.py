"""Backend tests for the Digital Twin house-layout endpoints (Twin Editor v1 POC).

Covers the 8 behaviours in the review request:
1) GET /api/house-layout returns {placements: [], bbox, updated_at} on fresh account
2) PUT /api/house-layout with valid placements persists & echoes back
3) Unknown room_ids are silently dropped
4) Duplicate room_ids kept only once
5) w/h clamped to [1,6], rotation normalized mod 360
6) After DELETE /api/rooms/{id}, the placement for that room is filtered out on GET
7) bbox computed from placements
8) GET /api/preferences still works alongside house_layout
"""

import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "http://localhost:8001").rstrip("/")
API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def rooms(api):
    """Fetch existing rooms; the DB is seeded on backend start."""
    r = api.get(f"{API}/rooms", timeout=20)
    assert r.status_code == 200, r.text
    data = r.json()
    assert isinstance(data, list) and len(data) >= 3, "need at least 3 rooms to test layout"
    return data


def _reset_layout(api):
    """Clear the layout to a known state (empty)."""
    r = api.put(f"{API}/house-layout", json={"placements": []}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()


# ---------- Test 1: fresh (empty) GET ----------
class TestHouseLayoutFresh:
    def test_get_empty_layout_shape(self, api):
        _reset_layout(api)
        r = api.get(f"{API}/house-layout", timeout=20)
        assert r.status_code == 200, r.text
        data = r.json()
        assert "placements" in data and isinstance(data["placements"], list)
        assert data["placements"] == []
        assert "bbox" in data
        bbox = data["bbox"]
        assert set(bbox.keys()) == {"min_x", "min_y", "max_x", "max_y"}
        assert bbox == {"min_x": 0, "min_y": 0, "max_x": 0, "max_y": 0}
        assert "updated_at" in data  # may be None on first fresh call OR an iso string

    def test_no_mongo_id_leaked(self, api):
        r = api.get(f"{API}/house-layout", timeout=20)
        assert "_id" not in r.text


# ---------- Test 2: PUT persists valid placements ----------
class TestHouseLayoutPersist:
    def test_put_persists_placements(self, api, rooms):
        _reset_layout(api)
        payload = {
            "placements": [
                {"room_id": rooms[0]["id"], "gx": 0, "gy": 0, "w": 2, "h": 2, "rotation": 0},
                {"room_id": rooms[1]["id"], "gx": 2, "gy": 0, "w": 3, "h": 2, "rotation": 90},
                {"room_id": rooms[2]["id"], "gx": 0, "gy": 2, "w": 2, "h": 3, "rotation": 180},
            ]
        }
        r = api.put(f"{API}/house-layout", json=payload, timeout=20)
        assert r.status_code == 200, r.text
        data = r.json()
        assert len(data["placements"]) == 3
        room_ids = {p["room_id"] for p in data["placements"]}
        assert room_ids == {rooms[0]["id"], rooms[1]["id"], rooms[2]["id"]}

        # GET-after-PUT must return same
        r2 = api.get(f"{API}/house-layout", timeout=20)
        assert r2.status_code == 200
        got = r2.json()
        assert len(got["placements"]) == 3
        by_id = {p["room_id"]: p for p in got["placements"]}
        assert by_id[rooms[0]["id"]]["w"] == 2 and by_id[rooms[0]["id"]]["h"] == 2
        assert by_id[rooms[1]["id"]]["rotation"] == 90
        assert by_id[rooms[2]["id"]]["rotation"] == 180


# ---------- Test 3: unknown room_id silently dropped ----------
class TestHouseLayoutUnknownRoomDropped:
    def test_unknown_room_id_dropped(self, api, rooms):
        _reset_layout(api)
        payload = {
            "placements": [
                {"room_id": rooms[0]["id"], "gx": 0, "gy": 0, "w": 1, "h": 1, "rotation": 0},
                {"room_id": "nonexistent-room-id-xyz", "gx": 5, "gy": 5, "w": 2, "h": 2, "rotation": 0},
            ]
        }
        r = api.put(f"{API}/house-layout", json=payload, timeout=20)
        assert r.status_code == 200, r.text
        data = r.json()
        room_ids = [p["room_id"] for p in data["placements"]]
        assert rooms[0]["id"] in room_ids
        assert "nonexistent-room-id-xyz" not in room_ids
        assert len(data["placements"]) == 1


# ---------- Test 4: duplicate room_ids collapsed ----------
class TestHouseLayoutDedup:
    def test_duplicate_room_ids_deduped(self, api, rooms):
        _reset_layout(api)
        payload = {
            "placements": [
                {"room_id": rooms[0]["id"], "gx": 0, "gy": 0, "w": 1, "h": 1, "rotation": 0},
                {"room_id": rooms[0]["id"], "gx": 3, "gy": 3, "w": 2, "h": 2, "rotation": 90},
            ]
        }
        r = api.put(f"{API}/house-layout", json=payload, timeout=20)
        assert r.status_code == 200, r.text
        data = r.json()
        matching = [p for p in data["placements"] if p["room_id"] == rooms[0]["id"]]
        assert len(matching) == 1, "duplicate room_ids must be collapsed to one entry"


# ---------- Test 5: clamp w/h and mod rotation ----------
class TestHouseLayoutClampAndNormalize:
    def test_clamp_w_h_and_rotation(self, api, rooms):
        _reset_layout(api)
        payload = {
            "placements": [
                # w/h below min
                {"room_id": rooms[0]["id"], "gx": 0, "gy": 0, "w": 0, "h": -3, "rotation": 450},
                # w/h above max
                {"room_id": rooms[1]["id"], "gx": 0, "gy": 0, "w": 99, "h": 12, "rotation": -90},
            ]
        }
        r = api.put(f"{API}/house-layout", json=payload, timeout=20)
        assert r.status_code == 200, r.text
        data = r.json()
        by_id = {p["room_id"]: p for p in data["placements"]}

        p0 = by_id[rooms[0]["id"]]
        assert p0["w"] == 1 and p0["h"] == 1, "w/h must be clamped to at least 1"
        assert p0["rotation"] == 90, f"rotation 450 % 360 == 90, got {p0['rotation']}"

        p1 = by_id[rooms[1]["id"]]
        assert p1["w"] == 6 and p1["h"] == 6, "w/h must be clamped to at most 6"
        # -90 % 360 in Python is 270
        assert p1["rotation"] == 270, f"rotation -90 mod 360 == 270, got {p1['rotation']}"


# ---------- Test 6: rooms are source of truth (delete filters out placement) ----------
class TestHouseLayoutRoomsSourceOfTruth:
    def test_deleted_room_placement_dropped_on_read(self, api):
        # Create a fresh room specifically for this test so we can safely delete it
        create = api.post(
            f"{API}/rooms",
            json={"name": "TEST_temp_layout_room", "icon": "home-outline", "color": "#123456"},
            timeout=20,
        )
        assert create.status_code == 200, create.text
        temp_room = create.json()
        temp_id = temp_room["id"]

        # Also grab an existing seeded room so the layout isn't left empty
        seeded = api.get(f"{API}/rooms", timeout=20).json()
        other = next(r for r in seeded if r["id"] != temp_id)

        # PUT layout with both
        r = api.put(
            f"{API}/house-layout",
            json={
                "placements": [
                    {"room_id": temp_id, "gx": 0, "gy": 0, "w": 2, "h": 2, "rotation": 0},
                    {"room_id": other["id"], "gx": 3, "gy": 3, "w": 1, "h": 1, "rotation": 0},
                ]
            },
            timeout=20,
        )
        assert r.status_code == 200, r.text
        assert len(r.json()["placements"]) == 2

        # DELETE the temp room
        d = api.delete(f"{API}/rooms/{temp_id}", timeout=20)
        assert d.status_code == 200, d.text

        # GET the layout — the deleted room's placement must be filtered out
        g = api.get(f"{API}/house-layout", timeout=20)
        assert g.status_code == 200, g.text
        got = g.json()
        room_ids = [p["room_id"] for p in got["placements"]]
        assert temp_id not in room_ids, "deleted room must be filtered out on read"
        assert other["id"] in room_ids


# ---------- Test 7: bbox correctness ----------
class TestHouseLayoutBbox:
    def test_bbox_computed_from_placements(self, api, rooms):
        _reset_layout(api)
        payload = {
            "placements": [
                # room at (-2,-1) size 2x2  -> spans x[-2, 0], y[-1, 1]
                {"room_id": rooms[0]["id"], "gx": -2, "gy": -1, "w": 2, "h": 2, "rotation": 0},
                # room at (3,4) size 2x3    -> spans x[3, 5], y[4, 7]
                {"room_id": rooms[1]["id"], "gx": 3, "gy": 4, "w": 2, "h": 3, "rotation": 0},
                # room at (1,0) size 1x1
                {"room_id": rooms[2]["id"], "gx": 1, "gy": 0, "w": 1, "h": 1, "rotation": 0},
            ]
        }
        r = api.put(f"{API}/house-layout", json=payload, timeout=20)
        assert r.status_code == 200, r.text
        got = api.get(f"{API}/house-layout", timeout=20).json()
        bbox = got["bbox"]
        assert bbox["min_x"] == -2
        assert bbox["min_y"] == -1
        assert bbox["max_x"] == 5   # 3 + 2
        assert bbox["max_y"] == 7   # 4 + 3

    def test_bbox_zero_when_empty(self, api):
        _reset_layout(api)
        got = api.get(f"{API}/house-layout", timeout=20).json()
        assert got["bbox"] == {"min_x": 0, "min_y": 0, "max_x": 0, "max_y": 0}


# ---------- Test 8: preferences GET still works with house_layout stored ----------
class TestPreferencesStillWorks:
    def test_preferences_get_ok_with_layout(self, api, rooms):
        # Set a non-trivial layout first
        r = api.put(
            f"{API}/house-layout",
            json={"placements": [
                {"room_id": rooms[0]["id"], "gx": 0, "gy": 0, "w": 2, "h": 2, "rotation": 0},
            ]},
            timeout=20,
        )
        assert r.status_code == 200

        p = api.get(f"{API}/preferences", timeout=20)
        assert p.status_code == 200, p.text
        prefs = p.json()
        # Basic shape checks — should not blow up even though house_layout is now populated
        assert "house_profile" in prefs
        assert "daily_pace" in prefs
        assert "onboarding_completed" in prefs
        # Must not leak Mongo _id
        assert "_id" not in prefs
