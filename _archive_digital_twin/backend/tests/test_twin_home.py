"""
Backend tests — Digital Twin V2 / HomeConfiguration persistence (iter 36).

Covers:
  1. Anonymous rejection (401) on GET/PUT
  2. Invalid token → 401
  3. Missing config → 404 (`home_configuration_not_found`)
  4. First PUT creates (revision=1, no `home_id` leak in response)
  5. GET returns saved doc
  6. Update happy path (baseRevision matches → revision bumps, createdAt preserved)
  7. Revision conflict → 409 with `error=revision_conflict`, `serverRevision`, `current`
  8. No baseRevision → last-write-wins
  9. Cross-user isolation (CRITICAL security)
  10. Payload validation (empty homeName, floorCount out of range)
  11. DELETE endpoint

Run:  cd /app/backend && python -m pytest tests/test_twin_home.py -v \
        --junitxml=/app/test_reports/pytest/iter36_twin.xml
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import uuid
from datetime import datetime, timezone, timedelta

import pytest
import requests
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")

from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402
from auth_module import issue_access_token  # noqa: E402

BASE = os.environ.get("TWIN_TEST_BASE", "http://localhost:8001")
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")


# ─────────────────────────────────────────────────────────────────────────────
# DB helpers (sync wrappers around motor for simple fixtures)
# ─────────────────────────────────────────────────────────────────────────────
def _run(coro):
    return asyncio.get_event_loop().run_until_complete(coro)


async def _seed_account_home(label: str) -> tuple[str, str, str]:
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]

    account_id = str(uuid.uuid4())
    home_id = str(uuid.uuid4())
    sub_hash = hashlib.sha256(f"twin-{label}-{uuid.uuid4()}".encode()).hexdigest()

    await db.accounts.insert_one({
        "id": account_id, "provider": "apple",
        "provider_sub_hash": sub_hash, "status": "active",
        "created_at": datetime.now(timezone.utc),
        "last_login_at": datetime.now(timezone.utc),
    })
    await db.homes.insert_one({
        "id": home_id, "name": f"TEST_{label}",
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


async def _count_configs(home_ids: list[str]) -> int:
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    n = await db.home_configurations.count_documents(
        {"home_id": {"$in": home_ids}}
    )
    client.close()
    return n


async def _config_home_ids(home_ids: list[str]) -> list[str]:
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    docs = await db.home_configurations.find(
        {"home_id": {"$in": home_ids}}, {"_id": 0, "home_id": 1}
    ).to_list(length=100)
    client.close()
    return [d.get("home_id") for d in docs]


# ─────────────────────────────────────────────────────────────────────────────
# Session-scoped fixture: creates User A and User B once, cleans up at teardown.
# ─────────────────────────────────────────────────────────────────────────────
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


def _sample_config(name: str = "Casa A") -> dict:
    return {
        "config": {
            "homeName": name,
            "floorCount": 2,
            "rooms": [{
                "roomId": "r1", "presetId": "kitchen_03",
                "displayName": "Cucina", "floor": 0,
            }],
            "placements": None,
            "schemaVersion": 1,
        }
    }


# ─────────────────────────────────────────────────────────────────────────────
# TESTS
# ─────────────────────────────────────────────────────────────────────────────
class TestTwinHomeAuth:
    """Cases 1-2: authentication guardrails."""

    def test_get_anonymous_401(self):
        r = requests.get(f"{BASE}/api/twin/home", timeout=10)
        assert r.status_code == 401, r.text

    def test_put_anonymous_401(self):
        r = requests.put(f"{BASE}/api/twin/home", json=_sample_config(), timeout=10)
        assert r.status_code == 401, r.text

    def test_get_invalid_token_401(self):
        r = requests.get(
            f"{BASE}/api/twin/home",
            headers={"Authorization": "Bearer INVALID_TOKEN"}, timeout=10,
        )
        assert r.status_code == 401, r.text

    def test_put_invalid_token_401(self):
        r = requests.put(
            f"{BASE}/api/twin/home", json=_sample_config(),
            headers={"Authorization": "Bearer INVALID_TOKEN"}, timeout=10,
        )
        assert r.status_code == 401, r.text


class TestTwinHomeCRUD:
    """Cases 3-8: baseline CRUD + revision semantics for User A."""

    def test_03_missing_config_returns_404(self, users):
        r = requests.get(f"{BASE}/api/twin/home", headers=_h(users["A"]["token"]), timeout=10)
        assert r.status_code == 404, r.text
        body = r.json()
        assert body.get("detail") == "home_configuration_not_found", body

    def test_04_first_put_creates(self, users):
        r = requests.put(
            f"{BASE}/api/twin/home",
            json=_sample_config("Casa A"),
            headers=_h(users["A"]["token"]),
            timeout=10,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        cfg = body["config"]
        assert cfg["revision"] == 1
        assert cfg["homeName"] == "Casa A"
        assert "updatedAt" in cfg and cfg["updatedAt"]
        # ISO-8601 parseable
        datetime.fromisoformat(cfg["updatedAt"].replace("Z", "+00:00"))
        # Security: `home_id` MUST NOT be leaked in response
        assert "home_id" not in cfg, f"home_id leaked in response: {cfg}"
        # Remember createdAt for later assertion
        users["A"]["first_created_at"] = cfg["createdAt"]
        users["A"]["first_updated_at"] = cfg["updatedAt"]

    def test_05_second_get_returns_saved_doc(self, users):
        r = requests.get(f"{BASE}/api/twin/home", headers=_h(users["A"]["token"]), timeout=10)
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert cfg["revision"] == 1
        assert cfg["homeName"] == "Casa A"
        assert "home_id" not in cfg

    def test_06_update_with_matching_base_revision(self, users):
        # sleep 5ms via requests naturally — but ensure timestamps differ.
        import time
        time.sleep(0.01)
        payload = _sample_config("Casa A v2")
        payload["baseRevision"] = 1
        r = requests.put(
            f"{BASE}/api/twin/home", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert cfg["revision"] == 2
        assert cfg["homeName"] == "Casa A v2"
        # createdAt preserved
        assert cfg["createdAt"] == users["A"]["first_created_at"]
        # updatedAt strictly newer
        assert cfg["updatedAt"] > users["A"]["first_updated_at"], (
            cfg["updatedAt"], users["A"]["first_updated_at"]
        )

    def test_07_revision_conflict_returns_409(self, users):
        payload = _sample_config("Casa A ghost")
        payload["baseRevision"] = 999
        r = requests.put(
            f"{BASE}/api/twin/home", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 409, r.text
        detail = r.json().get("detail")
        assert isinstance(detail, dict), detail
        assert detail.get("error") == "revision_conflict"
        assert detail.get("serverRevision") == 2
        cur = detail.get("current")
        assert isinstance(cur, dict) and cur.get("revision") == 2
        assert cur.get("homeName") == "Casa A v2"
        assert "home_id" not in cur

    def test_08_no_base_revision_lww(self, users):
        # send WITHOUT baseRevision — must succeed and bump to 3
        payload = _sample_config("Casa A v3")
        # (no baseRevision key on purpose)
        r = requests.put(
            f"{BASE}/api/twin/home", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert cfg["revision"] == 3, cfg
        assert cfg["homeName"] == "Casa A v3"


class TestTwinCrossUserIsolation:
    """Case 9 — CRITICAL security test: strict per-home isolation."""

    def test_09a_user_b_get_returns_404_no_leak(self, users):
        r = requests.get(f"{BASE}/api/twin/home", headers=_h(users["B"]["token"]), timeout=10)
        assert r.status_code == 404, r.text  # must NOT see A's config
        assert r.json().get("detail") == "home_configuration_not_found"

    def test_09b_user_b_put_creates_independent_doc(self, users):
        r = requests.put(
            f"{BASE}/api/twin/home",
            json=_sample_config("Casa B"),
            headers=_h(users["B"]["token"]),
            timeout=10,
        )
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert cfg["revision"] == 1
        assert cfg["homeName"] == "Casa B"

    def test_09c_user_b_get_returns_own(self, users):
        r = requests.get(f"{BASE}/api/twin/home", headers=_h(users["B"]["token"]), timeout=10)
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert cfg["homeName"] == "Casa B"
        assert cfg["revision"] == 1

    def test_09d_user_a_data_unchanged(self, users):
        r = requests.get(f"{BASE}/api/twin/home", headers=_h(users["A"]["token"]), timeout=10)
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert cfg["homeName"] == "Casa A v3"
        assert cfg["revision"] == 3

    def test_09e_db_has_two_docs_correctly_scoped(self, users):
        home_ids = [users["A"]["home_id"], users["B"]["home_id"]]
        count = _run(_count_configs(home_ids))
        assert count == 2, f"expected 2 docs, got {count}"
        docs_home_ids = _run(_config_home_ids(home_ids))
        assert set(docs_home_ids) == set(home_ids), docs_home_ids


class TestTwinValidation:
    """Case 10 — payload validation."""

    def test_10a_empty_home_name(self, users):
        payload = _sample_config("Casa A")
        payload["config"]["homeName"] = ""
        r = requests.put(
            f"{BASE}/api/twin/home", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code in (400, 422), r.text

    def test_10b_floor_count_zero(self, users):
        payload = _sample_config("Casa A")
        payload["config"]["floorCount"] = 0
        r = requests.put(
            f"{BASE}/api/twin/home", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 422, r.text

    def test_10c_floor_count_too_large(self, users):
        payload = _sample_config("Casa A")
        payload["config"]["floorCount"] = 99
        r = requests.put(
            f"{BASE}/api/twin/home", json=payload,
            headers=_h(users["A"]["token"]), timeout=10,
        )
        assert r.status_code == 422, r.text


class TestTwinDelete:
    """Case 11 — DELETE + confirm A's data is preserved."""

    def test_11a_delete_user_b(self, users):
        r = requests.delete(f"{BASE}/api/twin/home", headers=_h(users["B"]["token"]), timeout=10)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("deleted", 0) >= 1

    def test_11b_user_b_get_after_delete_404(self, users):
        r = requests.get(f"{BASE}/api/twin/home", headers=_h(users["B"]["token"]), timeout=10)
        assert r.status_code == 404, r.text

    def test_11c_user_a_config_still_present(self, users):
        r = requests.get(f"{BASE}/api/twin/home", headers=_h(users["A"]["token"]), timeout=10)
        assert r.status_code == 200, r.text
        cfg = r.json()["config"]
        assert cfg["homeName"] == "Casa A v3"
        assert cfg["revision"] == 3
