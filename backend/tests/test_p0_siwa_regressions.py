"""
P0 SIWA multi-tenant regression suite (pytest wrapper around diag_siwa_flow).

Validates the fixes for:
  - /api/auth/refresh no-longer-crashing on tz-naive vs tz-aware datetimes
  - Motor client tz_aware=True (no downstream datetime crashes)
  - SIWA lifecycle: login → create-home → onboarding → CRUD
  - Multiple refresh rotations + reuse rejection
  - Cold-start recovery with expired AT + valid RT
  - Logout / delete-account
  - Cross-tenant isolation

Runs against the LIVE backend on http://localhost:8001, seeding fake Apple
accounts directly in Mongo (no real Apple JWKS involved).

Note: the tests are ORDERED — Account A/B state is shared via a session-scoped
fixture. Do NOT run in parallel (`-n` disabled).
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import uuid
from datetime import datetime, timedelta, timezone

import httpx
import jwt as pyjwt
import pytest
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")

import sys
sys.path.insert(0, "/app/backend")

from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402
from auth_module import (  # noqa: E402
    generate_refresh_token,
    hash_refresh,
    issue_access_token,
)

BASE = "http://localhost:8001"
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")
JWT_SECRET = os.environ["HOMETPM_JWT_SECRET"]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


async def _seed_account(db, label: str) -> str:
    acc_id = str(uuid.uuid4())
    sub = hashlib.sha256(f"TEST-apple-{label}-{uuid.uuid4()}".encode()).hexdigest()
    await db.accounts.insert_one({
        "id": acc_id,
        "provider": "apple",
        "provider_sub_hash": sub,
        "status": "active",
        "created_at": datetime.now(timezone.utc),
        "last_login_at": datetime.now(timezone.utc),
    })
    return acc_id


async def _seed_session(db, account_id: str) -> tuple[str, str]:
    at = issue_access_token(account_id, None)
    rt_raw = generate_refresh_token()
    await db.sessions.insert_one({
        "id": str(uuid.uuid4()),
        "account_id": account_id,
        "refresh_token_hash": hash_refresh(rt_raw),
        "device_label": "pytest",
        "created_at": datetime.now(timezone.utc),
        "last_used_at": datetime.now(timezone.utc),
        "expires_at": datetime.now(timezone.utc) + timedelta(days=30),
        "revoked": False,
    })
    return at, rt_raw


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture(scope="session")
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest.fixture(scope="session")
def db():
    client = AsyncIOMotorClient(MONGO_URL)
    yield client[DB_NAME]
    client.close()


@pytest.fixture(scope="session")
def http_client():
    with httpx.Client(base_url=BASE, timeout=15.0) as c:
        yield c


@pytest.fixture(scope="session")
def state():
    return {}


@pytest.fixture(scope="session", autouse=True)
def cleanup(state, db, event_loop):
    yield
    ids_a = state.get("acc_a")
    ids_b = state.get("acc_b")
    homes = [h for h in (state.get("home_a"), state.get("home_b")) if h]
    accs = [a for a in (ids_a, ids_b) if a]

    async def _do():
        if accs:
            await db.sessions.delete_many({"account_id": {"$in": accs}})
            await db.home_memberships.delete_many({"account_id": {"$in": accs}})
            await db.accounts.delete_many({"id": {"$in": accs}})
            await db.homes.delete_many({"owner_account_id": {"$in": accs}})
        if homes:
            for coll in ("tasks", "rooms", "appliances", "preferences", "subscriptions"):
                await db[coll].delete_many({"home_id": {"$in": homes}})

    event_loop.run_until_complete(_do())


# ---------------------------------------------------------------------------
# 1. SIWA lifecycle — Account A
# ---------------------------------------------------------------------------


class TestSIWALifecycleAccountA:

    def test_01_seed_account_a(self, db, state, event_loop):
        acc = event_loop.run_until_complete(_seed_account(db, "A"))
        at, rt = event_loop.run_until_complete(_seed_session(db, acc))
        state["acc_a"] = acc
        state["at_a"] = at
        state["rt_a"] = rt
        assert len(at) > 100

    def test_02_scoped_endpoint_without_home_returns_403(self, http_client, state):
        r = http_client.get("/api/rooms",
                            headers={"Authorization": f"Bearer {state['at_a']}"})
        assert r.status_code == 403, r.text

    def test_03_create_home_returns_new_access_token(self, http_client, state):
        r = http_client.post("/api/auth/homes",
                             json={"name": "TEST_Casa_A"},
                             headers={"Authorization": f"Bearer {state['at_a']}"})
        assert r.status_code == 200, r.text
        body = r.json()
        assert "home" in body and "access_token" in body
        state["home_a"] = body["home"]["id"]
        state["at_a"] = body["access_token"]
        assert len(state["at_a"]) > 100
        assert body["home"]["id"]

    def test_04_membership_row_created(self, db, state, event_loop):
        m = event_loop.run_until_complete(
            db.home_memberships.find_one({"account_id": state["acc_a"],
                                          "home_id": state["home_a"]}))
        assert m is not None
        assert m.get("role") == "owner"

    def test_05_onboarding_apply_persists_data(self, http_client, state):
        payload = {
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 2,
            "pet_counts": {"cats": 1, "dogs": 0}, "has_pets": True,
            "room_counts": {"kitchen": 1, "bedroom": 2,
                            "bathroom": 1, "living_room": 1},
            "appliance_keys": ["washer", "fridge"],
            "home_features": ["plants"], "language": "it",
            "location": {"lat": 45.46, "lon": 9.19,
                         "label": "Milano", "country_code": "IT"},
        }
        r = http_client.post("/api/onboarding/apply", json=payload,
                             headers={"Authorization": f"Bearer {state['at_a']}"})
        assert r.status_code == 200, r.text

    def test_06_preferences_location_persisted(self, http_client, state):
        r = http_client.get("/api/preferences",
                            headers={"Authorization": f"Bearer {state['at_a']}"})
        assert r.status_code == 200, r.text
        prefs = r.json()
        loc = prefs.get("location")
        assert loc, f"location missing: {prefs}"
        assert loc.get("label") == "Milano"
        assert loc.get("country_code") == "IT"
        assert abs(loc.get("lat") - 45.46) < 0.001

    def test_07_five_rooms_created_from_onboarding(self, http_client, state):
        r = http_client.get("/api/rooms",
                            headers={"Authorization": f"Bearer {state['at_a']}"})
        assert r.status_code == 200, r.text
        rooms = r.json()
        assert isinstance(rooms, list) and len(rooms) == 5, \
            f"expected 5 rooms, got {len(rooms)}"

    def test_08_post_new_room_no_403(self, http_client, state):
        r = http_client.post("/api/rooms",
                             json={"name": "TEST_Studio",
                                   "icon": "briefcase", "color": "#4CAF50"},
                             headers={"Authorization": f"Bearer {state['at_a']}"})
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("name") == "TEST_Studio"
        assert body.get("id")

    def test_09_refresh_returns_same_home_id(self, http_client, state):
        r = http_client.post("/api/auth/refresh",
                             json={"refresh_token": state["rt_a"]})
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["home_id"] == state["home_a"]
        assert body["account_id"] == state["acc_a"]
        state["at_a"] = body["access_token"]
        state["rt_a"] = body["refresh_token"]

    def test_10_get_rooms_after_refresh(self, http_client, state):
        r = http_client.get("/api/rooms",
                            headers={"Authorization": f"Bearer {state['at_a']}"})
        assert r.status_code == 200
        assert len(r.json()) == 6  # 5 onboarding + 1 studio


# ---------------------------------------------------------------------------
# 2. Cross-tenant isolation — Account B
# ---------------------------------------------------------------------------


class TestCrossTenantIsolation:

    def test_11_seed_account_b_and_home(self, db, http_client, state, event_loop):
        acc_b = event_loop.run_until_complete(_seed_account(db, "B"))
        at_b, rt_b = event_loop.run_until_complete(_seed_session(db, acc_b))
        state["acc_b"] = acc_b
        state["rt_b"] = rt_b
        r = http_client.post("/api/auth/homes",
                             json={"name": "TEST_Casa_B"},
                             headers={"Authorization": f"Bearer {at_b}"})
        assert r.status_code == 200, r.text
        state["home_b"] = r.json()["home"]["id"]
        state["at_b"] = r.json()["access_token"]

    def test_12_b_cannot_read_a_home_via_x_home_id(self, http_client, state):
        r = http_client.get("/api/rooms", headers={
            "Authorization": f"Bearer {state['at_b']}",
            "X-Home-Id": state["home_a"],
        })
        assert r.status_code == 403, r.text

    def test_13_b_sees_only_own_empty_room_list(self, http_client, state):
        r = http_client.get("/api/rooms",
                            headers={"Authorization": f"Bearer {state['at_b']}"})
        assert r.status_code == 200
        assert r.json() == []

    def test_14_b_subscription_status_is_free(self, http_client, state):
        r = http_client.get("/api/subscription/status",
                            headers={"Authorization": f"Bearer {state['at_b']}"})
        assert r.status_code == 200, r.text
        assert r.json().get("tier") == "free"


# ---------------------------------------------------------------------------
# 3. Refresh rotations & reuse rejection
# ---------------------------------------------------------------------------


class TestRefreshRotation:

    def test_15_three_consecutive_rotations(self, http_client, state):
        rt_curr = state["rt_a"]
        rotated = []
        for i in range(3):
            r = http_client.post("/api/auth/refresh",
                                 json={"refresh_token": rt_curr})
            assert r.status_code == 200, f"rotation {i+1}: {r.text}"
            rotated.append(rt_curr)
            rt_curr = r.json()["refresh_token"]
        state["rt_a"] = rt_curr
        state["_rotated_rts"] = rotated

    def test_16_rotated_tokens_rejected(self, http_client, state):
        for old in state["_rotated_rts"]:
            r = http_client.post("/api/auth/refresh",
                                 json={"refresh_token": old})
            assert r.status_code == 401, f"stale RT reuse should 401: {r.status_code}"

    def test_17_garbage_refresh_token_rejected(self, http_client):
        r = http_client.post("/api/auth/refresh",
                             json={"refresh_token": "not-a-real-token"})
        assert r.status_code == 401


# ---------------------------------------------------------------------------
# 4. Cold-start recovery: expired AT + valid RT
# ---------------------------------------------------------------------------


class TestColdStartRecovery:

    def test_18_expired_access_token_rejected(self, http_client, state):
        expired_at = pyjwt.encode({
            "iss": "hometpm", "sub": state["acc_a"],
            "home_id": state["home_a"],
            "iat": int(datetime.now(timezone.utc).timestamp()) - 3600,
            "exp": int(datetime.now(timezone.utc).timestamp()) - 60,
        }, JWT_SECRET, algorithm="HS256")
        r = http_client.get("/api/rooms",
                            headers={"Authorization": f"Bearer {expired_at}"})
        assert r.status_code == 401

    def test_19_refresh_recovers_session(self, http_client, state):
        r = http_client.post("/api/auth/refresh",
                             json={"refresh_token": state["rt_a"]})
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["account_id"] == state["acc_a"]
        assert body["home_id"] == state["home_a"]
        state["at_a"] = body["access_token"]
        state["rt_a"] = body["refresh_token"]

    def test_20_rooms_accessible_after_recovery(self, http_client, state):
        r = http_client.get("/api/rooms",
                            headers={"Authorization": f"Bearer {state['at_a']}"})
        assert r.status_code == 200


# ---------------------------------------------------------------------------
# 5. Logout
# ---------------------------------------------------------------------------


class TestLogout:

    def test_21_logout_invalidates_refresh(self, http_client, state):
        rt_to_kill = state["rt_a"]
        r = http_client.post("/api/auth/logout",
                             json={"refresh_token": rt_to_kill})
        assert r.status_code == 200
        r = http_client.post("/api/auth/refresh",
                             json={"refresh_token": rt_to_kill})
        assert r.status_code == 401


# ---------------------------------------------------------------------------
# 6. Delete account
# ---------------------------------------------------------------------------


class TestDeleteAccount:

    def test_22_delete_account_wipes_home_data(self, db, http_client,
                                               state, event_loop):
        at_new, rt_new = event_loop.run_until_complete(
            _seed_session(db, state["acc_a"]))
        r = http_client.delete("/api/auth/account",
                               headers={"Authorization": f"Bearer {at_new}"})
        assert r.status_code == 200, r.text

        remaining_rooms = event_loop.run_until_complete(
            db.rooms.count_documents({"home_id": state["home_a"]}))
        assert remaining_rooms == 0

        remaining_prefs = event_loop.run_until_complete(
            db.preferences.count_documents({"home_id": state["home_a"]}))
        assert remaining_prefs == 0

        state["_post_delete_rt"] = rt_new

    def test_23_refresh_after_delete_rejected(self, http_client, state):
        r = http_client.post("/api/auth/refresh",
                             json={"refresh_token": state["_post_delete_rt"]})
        assert r.status_code == 401

    def test_24_auth_me_on_deleted_account_rejected(self, db, http_client,
                                                    state, event_loop):
        at_ghost, _ = event_loop.run_until_complete(
            _seed_session(db, state["acc_a"]))
        r = http_client.get("/api/auth/me",
                            headers={"Authorization": f"Bearer {at_ghost}"})
        assert r.status_code == 401


# ---------------------------------------------------------------------------
# 7. Extra edge cases
# ---------------------------------------------------------------------------


class TestExtraHardening:

    def test_25_refresh_missing_body_rejected(self, http_client):
        r = http_client.post("/api/auth/refresh", json={})
        assert r.status_code in (400, 401, 422), r.status_code

    def test_26_no_auth_header_returns_401(self, http_client):
        r = http_client.get("/api/rooms")
        assert r.status_code == 401

    def test_27_malformed_bearer_returns_401(self, http_client):
        r = http_client.get("/api/rooms",
                            headers={"Authorization": "Bearer not-a-jwt"})
        assert r.status_code == 401

    def test_28_create_home_requires_auth(self, http_client):
        r = http_client.post("/api/auth/homes", json={"name": "TEST_x"})
        assert r.status_code == 401

    def test_29_onboarding_apply_requires_auth(self, http_client):
        r = http_client.post("/api/onboarding/apply", json={})
        assert r.status_code == 401

    def test_30_b_still_isolated_after_all_a_operations(self, http_client, state):
        """After A did delete-account, ensure B is completely untouched."""
        r = http_client.get("/api/rooms",
                            headers={"Authorization": f"Bearer {state['at_b']}"})
        assert r.status_code == 200
        assert r.json() == []
        r = http_client.get("/api/subscription/status",
                            headers={"Authorization": f"Bearer {state['at_b']}"})
        assert r.status_code == 200
        assert r.json().get("tier") == "free"
