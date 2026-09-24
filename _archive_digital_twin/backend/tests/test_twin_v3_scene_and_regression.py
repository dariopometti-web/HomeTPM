"""
Backend tests — Digital Twin V3 (HybridHome) + legacy regression (iter 38).

New tests:
  V3-1  GET /api/twin/v3/scene without auth → 401
  V3-2  PUT /api/twin/v3/scene without auth → 401
  V3-3  GET /api/twin/v3/scene with auth, no scene → 404
  V3-4  PUT creates scene, response echoes rooms/camera/updatedAt
  V3-5  GET returns saved scene, no _id / home_id leak
  V3-6  PUT again upserts (LWW)
  V3-7  Cross-user isolation (User B cannot read User A's scene)
  V3-8  Payload validation (empty variantId, out-of-range gridX)
  V3-9  DELETE endpoint

Legacy regression:
  R-1   GET /api/twin/home (V2) still works with auth
  R-2   GET /api/house-layout still works with auth
  R-3   /api/rooms, /api/tasks, /api/appliances, /api/preferences,
        /api/dashboard, /api/health-score all return 200 with auth

Run:  cd /app/backend && python -m pytest tests/test_twin_v3_scene_and_regression.py -v \
        --junitxml=/app/test_reports/pytest/iter38_v3.xml
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import time
import uuid
from datetime import datetime, timezone

import pytest
import requests
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")

from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402
from auth_module import issue_access_token  # noqa: E402

BASE = os.environ.get("TWIN_TEST_BASE", "http://localhost:8001")
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")


def _run(coro):
    return asyncio.get_event_loop().run_until_complete(coro)


async def _seed_account_home(label: str) -> tuple[str, str, str]:
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]

    account_id = str(uuid.uuid4())
    home_id = str(uuid.uuid4())
    sub_hash = hashlib.sha256(f"twin-v3-{label}-{uuid.uuid4()}".encode()).hexdigest()

    await db.accounts.insert_one({
        "id": account_id, "provider": "apple",
        "provider_sub_hash": sub_hash, "status": "active",
        "created_at": datetime.now(timezone.utc),
        "last_login_at": datetime.now(timezone.utc),
    })
    await db.homes.insert_one({
        "id": home_id, "name": f"TEST_V3_{label}",
        "owner_account_id": account_id,
        "created_at": datetime.now(timezone.utc),
    })
    await db.home_memberships.insert_one({
        "id": str(uuid.uuid4()),
        "account_id": account_id, "home_id": home_id,
        "role": "owner",
        "created_at": datetime.now(timezone.utc),
    })
    token = issue_access_token(account_id, home_id)
    client.close()
    return account_id, home_id, token


async def _cleanup(account_ids: list[str], home_ids: list[str]) -> None:
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    await db.sessions.delete_many({"account_id": {"$in": account_ids}})
    await db.home_memberships.delete_many({"account_id": {"$in": account_ids}})
    await db.homes.delete_many({"owner_account_id": {"$in": account_ids}})
    await db.accounts.delete_many({"id": {"$in": account_ids}})
    for coll in ("home_configurations", "twin_v3_scenes", "rooms",
                 "tasks", "appliances", "preferences", "house_layouts"):
        await db[coll].delete_many({"home_id": {"$in": home_ids}})
    client.close()


@pytest.fixture(scope="module")
def users():
    acc_a, home_a, tok_a = _run(_seed_account_home("A"))
    acc_b, home_b, tok_b = _run(_seed_account_home("B"))
    ctx = {
        "A": {"account_id": acc_a, "home_id": home_a, "token": tok_a},
        "B": {"account_id": acc_b, "home_id": home_b, "token": tok_b},
    }
    yield ctx
    _run(_cleanup([acc_a, acc_b], [home_a, home_b]))


def _h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}


def _sample_scene(variants: list[str] | None = None) -> dict:
    variants = variants or ["living_1x1", "kitchen_dining_2x1"]
    now_ms = int(time.time() * 1000)
    return {
        "version": "3.1",
        "rooms": [
            {
                "id": f"room-{i}",
                "variantId": v,
                "gridX": i,
                "gridY": 0,
                "createdAt": now_ms - i,
            }
            for i, v in enumerate(variants)
        ],
        "camera": {"x": 0, "y": 0, "zoom": 1.0},
        "updatedAt": now_ms,
    }


# ═══════════════════════════════════════════════════════════════════════
#  V3 SCENE — auth + CRUD
# ═══════════════════════════════════════════════════════════════════════
class TestV3SceneAuth:
    def test_v3_1_get_anonymous_401(self):
        r = requests.get(f"{BASE}/api/twin/v3/scene", timeout=10)
        assert r.status_code == 401, r.text

    def test_v3_2_put_anonymous_401(self):
        r = requests.put(f"{BASE}/api/twin/v3/scene", json=_sample_scene(), timeout=10)
        assert r.status_code == 401, r.text

    def test_v3_2b_delete_anonymous_401(self):
        r = requests.delete(f"{BASE}/api/twin/v3/scene", timeout=10)
        assert r.status_code == 401, r.text

    def test_v3_2c_invalid_bearer_401(self):
        r = requests.get(
            f"{BASE}/api/twin/v3/scene",
            headers={"Authorization": "Bearer INVALID"}, timeout=10,
        )
        assert r.status_code == 401, r.text


class TestV3SceneCRUD:
    def test_v3_3_missing_scene_returns_404(self, users):
        r = requests.get(
            f"{BASE}/api/twin/v3/scene",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 404, r.text
        assert r.json().get("detail") == "v3_scene_not_found"

    def test_v3_4_put_creates_scene(self, users):
        payload = _sample_scene(["living_1x1", "bathroom_1x1", "garden_2x2"])
        r = requests.put(
            f"{BASE}/api/twin/v3/scene", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        scene = r.json()["scene"]
        assert scene["version"] == "3.1"
        assert len(scene["rooms"]) == 3
        variant_ids = [r["variantId"] for r in scene["rooms"]]
        assert variant_ids == ["living_1x1", "bathroom_1x1", "garden_2x2"]
        assert scene["camera"]["zoom"] == 1.0
        assert "updatedAt" in scene and scene["updatedAt"] == payload["updatedAt"]
        # no leakage
        assert "home_id" not in scene
        assert "_id" not in scene

    def test_v3_5_get_returns_saved_scene(self, users):
        r = requests.get(
            f"{BASE}/api/twin/v3/scene",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        scene = r.json()["scene"]
        assert len(scene["rooms"]) == 3
        assert scene["rooms"][0]["variantId"] == "living_1x1"
        assert scene["rooms"][0]["gridX"] == 0
        assert scene["rooms"][0]["gridY"] == 0
        # createdAt on each room round-trips
        assert isinstance(scene["rooms"][0]["createdAt"], int)
        assert "home_id" not in scene
        assert "_id" not in scene

    def test_v3_6_put_upserts_lww(self, users):
        time.sleep(0.01)
        new_payload = _sample_scene(["kitchen_dining_2x1"])
        # bump updatedAt
        new_payload["camera"] = {"x": 100.5, "y": -50.0, "zoom": 2.0}
        r = requests.put(
            f"{BASE}/api/twin/v3/scene", json=new_payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        scene = r.json()["scene"]
        assert len(scene["rooms"]) == 1
        assert scene["rooms"][0]["variantId"] == "kitchen_dining_2x1"
        assert scene["camera"]["zoom"] == 2.0
        assert scene["camera"]["x"] == 100.5

        # verify GET returns overwritten scene
        r = requests.get(
            f"{BASE}/api/twin/v3/scene",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        cfg = r.json()["scene"]
        assert len(cfg["rooms"]) == 1


class TestV3CrossUserIsolation:
    def test_v3_7a_user_b_get_404(self, users):
        r = requests.get(
            f"{BASE}/api/twin/v3/scene",
            headers=_h(users["B"]["token"]), timeout=10,
        )
        assert r.status_code == 404, r.text

    def test_v3_7b_user_b_put_independent(self, users):
        payload = _sample_scene(["bedroom_1x1"])
        r = requests.put(
            f"{BASE}/api/twin/v3/scene", json=payload,
            headers=_h(users["B"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        assert len(r.json()["scene"]["rooms"]) == 1

    def test_v3_7c_user_a_data_unchanged(self, users):
        r = requests.get(
            f"{BASE}/api/twin/v3/scene",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200
        rooms = r.json()["scene"]["rooms"]
        assert len(rooms) == 1
        assert rooms[0]["variantId"] == "kitchen_dining_2x1"


class TestV3Validation:
    def test_v3_8a_room_id_empty(self, users):
        payload = _sample_scene()
        payload["rooms"][0]["id"] = ""
        r = requests.put(
            f"{BASE}/api/twin/v3/scene", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 422, r.text

    def test_v3_8b_variant_id_empty(self, users):
        payload = _sample_scene()
        payload["rooms"][0]["variantId"] = ""
        r = requests.put(
            f"{BASE}/api/twin/v3/scene", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 422, r.text

    def test_v3_8c_grid_x_out_of_range(self, users):
        payload = _sample_scene()
        payload["rooms"][0]["gridX"] = 9999
        r = requests.put(
            f"{BASE}/api/twin/v3/scene", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 422, r.text

    def test_v3_8d_camera_zoom_out_of_range(self, users):
        payload = _sample_scene()
        payload["camera"]["zoom"] = 10.0
        r = requests.put(
            f"{BASE}/api/twin/v3/scene", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 422, r.text


class TestV3Delete:
    def test_v3_9a_delete_user_b(self, users):
        r = requests.delete(
            f"{BASE}/api/twin/v3/scene",
            headers=_h(users["B"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        assert r.json().get("deleted", 0) >= 1

    def test_v3_9b_user_b_get_404_after_delete(self, users):
        r = requests.get(
            f"{BASE}/api/twin/v3/scene",
            headers=_h(users["B"]["token"]), timeout=10,
        )
        assert r.status_code == 404

    def test_v3_9c_user_a_still_present(self, users):
        r = requests.get(
            f"{BASE}/api/twin/v3/scene",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200
        assert len(r.json()["scene"]["rooms"]) == 1


# ═══════════════════════════════════════════════════════════════════════
#  LEGACY / CORE ENDPOINTS — regression smoke tests
# ═══════════════════════════════════════════════════════════════════════
class TestLegacyRegression:
    """Ensure V3 addition did not break V2 twin/home nor any core endpoint."""

    def test_r1_twin_home_v2_get(self, users):
        # V2 endpoint must still be reachable (returns 404 when nothing saved).
        r = requests.get(
            f"{BASE}/api/twin/home",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code in (200, 404), r.text

    def test_r1b_twin_home_v2_put_get_roundtrip(self, users):
        payload = {
            "config": {
                "homeName": "TEST_Regression",
                "floorCount": 1,
                "rooms": [{
                    "roomId": "r1", "presetId": "kitchen_03",
                    "displayName": "Cucina", "floor": 0,
                }],
                "schemaVersion": 1,
            }
        }
        r = requests.put(
            f"{BASE}/api/twin/home", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        assert r.json()["config"]["homeName"] == "TEST_Regression"

        r = requests.get(
            f"{BASE}/api/twin/home",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200
        assert r.json()["config"]["homeName"] == "TEST_Regression"

    def test_r2_house_layout_get(self, users):
        r = requests.get(
            f"{BASE}/api/house-layout",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        # 200 with empty layout OR 404 acceptable — must not 500/401
        assert r.status_code in (200, 404), r.text

    def test_r3_rooms_endpoint(self, users):
        r = requests.get(
            f"{BASE}/api/rooms",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        assert isinstance(r.json(), list)

    def test_r3b_tasks_endpoint(self, users):
        r = requests.get(
            f"{BASE}/api/tasks",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        assert isinstance(r.json(), list)

    def test_r3c_appliances_endpoint(self, users):
        r = requests.get(
            f"{BASE}/api/appliances",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        assert isinstance(r.json(), list)

    def test_r3d_preferences_endpoint(self, users):
        r = requests.get(
            f"{BASE}/api/preferences",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        assert isinstance(r.json(), dict)

    def test_r3e_dashboard_endpoint(self, users):
        r = requests.get(
            f"{BASE}/api/dashboard",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        assert isinstance(r.json(), dict)

    def test_r3f_health_score_endpoint(self, users):
        r = requests.get(
            f"{BASE}/api/health-score",
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert isinstance(body, dict)
