"""
Backend tests — Digital Twin V2 iter 37 preflight.

Focus on NEW schema fields promoted in Session 6:
  A. `linkedRoomId` on UserRoomPayload (optional, round-trip)
  B. `floorLabels` on HomeConfigPayload (order-preserving round-trip)

Auth simulation uses the same helper pattern as test_twin_home.py.

Run:
  cd /app/backend && python -m pytest \
      tests/test_twin_iter37_linked_room_and_floor_labels.py -v \
      --junitxml=/app/test_reports/pytest/iter37_twin_new_fields.xml
"""
from __future__ import annotations

import asyncio
import hashlib
import os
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
    sub_hash = hashlib.sha256(f"twin37-{label}-{uuid.uuid4()}".encode()).hexdigest()
    await db.accounts.insert_one({
        "id": account_id, "provider": "apple",
        "provider_sub_hash": sub_hash, "status": "active",
        "created_at": datetime.now(timezone.utc),
        "last_login_at": datetime.now(timezone.utc),
    })
    await db.homes.insert_one({
        "id": home_id, "name": f"TEST_iter37_{label}",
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
    await db.home_configurations.delete_many({"home_id": {"$in": home_ids}})
    client.close()


@pytest.fixture(scope="module")
def user():
    acc, home, tok = _run(_seed_account_home("U"))
    yield {"account_id": acc, "home_id": home, "token": tok}
    _run(_cleanup([acc], [home]))


def _h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}


# ─────────────────────────────────────────────────────────────────────────
# A. linkedRoomId field
# ─────────────────────────────────────────────────────────────────────────
class TestLinkedRoomIdField:
    """UserRoomPayload.linkedRoomId (Optional[str])."""

    def test_A1_missing_linked_room_id_accepted(self, user):
        payload = {
            "config": {
                "homeName": "Casa iter37",
                "floorCount": 1,
                "rooms": [{
                    "roomId": "r1", "presetId": "kitchen_03",
                    "displayName": "Cucina", "floor": 0,
                    # no linkedRoomId key at all
                }],
                "schemaVersion": 1,
            }
        }
        r = requests.put(f"{BASE}/api/twin/home", json=payload,
                         headers=_h(user["token"]), timeout=10)
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert len(cfg["rooms"]) == 1
        room = cfg["rooms"][0]
        # Absent OR explicit null — both accepted per spec
        assert room.get("linkedRoomId") in (None, ), room

    def test_A2_round_trip_linked_room_id(self, user):
        payload = {
            "config": {
                "homeName": "Casa iter37",
                "floorCount": 1,
                "rooms": [{
                    "roomId": "r1", "presetId": "kitchen_03",
                    "displayName": "Cucina", "floor": 0,
                    "linkedRoomId": "abc-123",
                }],
                "schemaVersion": 1,
            },
            "baseRevision": 1,
        }
        r = requests.put(f"{BASE}/api/twin/home", json=payload,
                         headers=_h(user["token"]), timeout=10)
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert cfg["rooms"][0].get("linkedRoomId") == "abc-123", cfg["rooms"][0]

        # Explicit GET → still there
        rg = requests.get(f"{BASE}/api/twin/home",
                          headers=_h(user["token"]), timeout=10)
        assert rg.status_code == 200, rg.text
        cfg2 = rg.json()["config"]
        assert cfg2["rooms"][0].get("linkedRoomId") == "abc-123"
        assert cfg2["revision"] == 2

    def test_A3_multi_room_mixed_linked_room_ids(self, user):
        payload = {
            "config": {
                "homeName": "Casa iter37",
                "floorCount": 2,
                "rooms": [
                    {"roomId": "r1", "presetId": "kitchen_03",
                     "displayName": "Cucina", "floor": 0,
                     "linkedRoomId": "link-1"},
                    {"roomId": "r2", "presetId": "bath_01",
                     "displayName": "Bagno", "floor": 0},
                    {"roomId": "r3", "presetId": "bed_02",
                     "displayName": "Camera", "floor": 1,
                     "linkedRoomId": "link-3"},
                    {"roomId": "r4", "presetId": "living_01",
                     "displayName": "Soggiorno", "floor": 0,
                     "linkedRoomId": None},
                ],
                "schemaVersion": 1,
            },
            "baseRevision": 2,
        }
        r = requests.put(f"{BASE}/api/twin/home", json=payload,
                         headers=_h(user["token"]), timeout=10)
        assert r.status_code == 200, r.text

        rg = requests.get(f"{BASE}/api/twin/home",
                          headers=_h(user["token"]), timeout=10)
        assert rg.status_code == 200, rg.text
        rooms = rg.json()["config"]["rooms"]
        assert len(rooms) == 4
        by_id = {r["roomId"]: r for r in rooms}
        assert by_id["r1"].get("linkedRoomId") == "link-1"
        assert by_id["r2"].get("linkedRoomId") in (None,)
        assert by_id["r3"].get("linkedRoomId") == "link-3"
        assert by_id["r4"].get("linkedRoomId") in (None,)


# ─────────────────────────────────────────────────────────────────────────
# B. floorLabels field
# ─────────────────────────────────────────────────────────────────────────
class TestFloorLabelsField:
    """HomeConfigPayload.floorLabels: order-preserving round-trip."""

    def test_B1_round_trip_floor_labels_order(self, user):
        labels = ["Piano terra", "Mansarda", "Taverna"]
        payload = {
            "config": {
                "homeName": "Casa iter37",
                "floorCount": 3,
                "floorLabels": labels,
                "rooms": [],
                "schemaVersion": 1,
            },
            "baseRevision": 3,
        }
        r = requests.put(f"{BASE}/api/twin/home", json=payload,
                         headers=_h(user["token"]), timeout=10)
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert cfg["floorLabels"] == labels, cfg["floorLabels"]

        rg = requests.get(f"{BASE}/api/twin/home",
                          headers=_h(user["token"]), timeout=10)
        assert rg.status_code == 200, rg.text
        cfg2 = rg.json()["config"]
        assert cfg2["floorLabels"] == labels, cfg2["floorLabels"]

    def test_B2_missing_floor_labels_defaults_empty(self, user):
        payload = {
            "config": {
                "homeName": "Casa iter37",
                "floorCount": 1,
                "rooms": [],
                "schemaVersion": 1,
            }
        }
        # No baseRevision → last-write-wins.
        r = requests.put(f"{BASE}/api/twin/home", json=payload,
                         headers=_h(user["token"]), timeout=10)
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        # server normalises to [] when None
        assert cfg.get("floorLabels") == [], cfg.get("floorLabels")
