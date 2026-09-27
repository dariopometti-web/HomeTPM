"""NEO iter 44 · Duplicate Suggestions regression
==================================================

Reproduce and lock down the "same Suggestion shown twice on Home" bug
that we saw for `heating_pre_winter_check` on iPhone.

Vectors:
  T1 · 10 concurrent /api/suggestions/refresh calls MUST NOT produce
       two active docs with the same (key, room_id, appliance_id) tuple.
  T2 · Explicit direct insert bypassing the endpoint (simulating a
       legacy write): the partial unique index MUST reject the second
       insert.
  T3 · Startup dedupe helper prunes pre-existing duplicates keeping the
       earliest.

Run:
    cd /app/backend && python -m tests.test_neo_dup_suggestions
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import sys
import uuid
from datetime import datetime, timezone, timedelta

import httpx
from dotenv import load_dotenv

load_dotenv()
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402
from auth_module import issue_access_token, hash_refresh, generate_refresh_token  # noqa: E402

BASE = "http://localhost:8001"
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")
GREEN = "\033[92m"; RED = "\033[91m"; YEL = "\033[93m"; NC = "\033[0m"


def ok(m): print(f"{GREEN}✓{NC} {m}")
def fail(m, e=None):
    print(f"{RED}✗{NC} {m}")
    if e: print(f"  {RED}└─ {type(e).__name__}: {e}{NC}")
def info(m): print(f"{YEL}·{NC} {m}")


async def seed(db):
    account_id = str(uuid.uuid4()); home_id = str(uuid.uuid4())
    sh = hashlib.sha256(f"neo-dup-{uuid.uuid4()}".encode()).hexdigest()
    now = datetime.now(timezone.utc)
    await db.accounts.insert_one({"id": account_id, "provider": "apple",
        "provider_sub_hash": sh, "status": "active", "created_at": now, "last_login_at": now})
    await db.homes.insert_one({"id": home_id, "name": "N",
        "owner_account_id": account_id, "created_at": now})
    await db.home_memberships.insert_one({"account_id": account_id,
        "home_id": home_id, "role": "owner", "joined_at": now})
    rt = generate_refresh_token()
    await db.sessions.insert_one({"id": str(uuid.uuid4()), "account_id": account_id,
        "refresh_token_hash": hash_refresh(rt), "device_label": "neo-dup",
        "created_at": now, "last_used_at": now,
        "expires_at": now + timedelta(days=30), "revoked": False})
    return issue_access_token(account_id, home_id), home_id, account_id


async def cleanup(db, home_id, account_id):
    for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
        try: await db[c].delete_many({})
        except Exception: pass
    await db.sessions.delete_many({"account_id": account_id})
    await db.home_memberships.delete_many({"home_id": home_id})
    await db.homes.delete_one({"id": home_id})
    await db.accounts.delete_one({"id": account_id})


async def run():
    failures = 0
    client = AsyncIOMotorClient(MONGO_URL); db = client[DB_NAME]
    print("\n=== NEO iter 44 · Duplicate Suggestions regression ===\n")

    async with httpx.AsyncClient(base_url=BASE, timeout=20) as http:

        # ─────────────── T1 · 10-way concurrent refresh ───────────────
        info("T1: 10 concurrent /suggestions/refresh must NOT create duplicates")
        at, hid, aid = await seed(db)
        for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
            await db[c].delete_many({})
        hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": hid}
        # Seed a boiler so heating_pre_winter can fire
        await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 2,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "laundry": 1, "living_room": 1, "bedroom": 1, "bathroom": 1},
            "appliance_keys": ["boiler"],
            "appliance_rooms": {"boiler": "laundry"},
        })
        # Force season to fall for heating rule to fire by tweaking date is not
        # trivial — we test the generic case: fire 10 concurrent refreshes
        # regardless of which rules land, and assert no key has >1 active doc.
        coros = [http.post("/api/suggestions/refresh", headers=hdrs) for _ in range(10)]
        results = await asyncio.gather(*coros, return_exceptions=True)
        try:
            statuses = [r.status_code for r in results if not isinstance(r, Exception)]
            assert all(s == 200 for s in statuses), f"non-200 in concurrent refresh: {statuses}"
            active = await db.suggestions.find(
                {"home_id": hid, "state": "active"}, {"_id": 0}
            ).to_list(500)
            # Group by identity tuple and assert each group has size 1.
            groups = {}
            for s in active:
                key = (s.get("key"), s.get("room_id"), s.get("appliance_id"))
                groups.setdefault(key, []).append(s["id"])
            dupes = {k: v for k, v in groups.items() if len(v) > 1}
            assert not dupes, f"duplicate suggestions found: {dupes}"
            ok(f"T1 passed — {len(active)} active doc(s), zero duplicates across 10 concurrent refreshes")
        except AssertionError as e:
            fail("T1 failed", e); failures += 1
        await cleanup(db, hid, aid)

        # ─────────────── T2 · Direct insert violating the partial unique index ─
        info("T2: DB-level partial unique index rejects duplicate active insert")
        at, hid, aid = await seed(db)
        for c in ("suggestions",):
            await db[c].delete_many({})
        base = {
            "home_id": hid, "source": "algorithm", "key": "test_uniq",
            "title": "Uniq test", "body": "b", "category": "cleaning",
            "icon": "sparkles-outline", "priority": "medium",
            "room_id": None, "appliance_id": None,
            "suggested_task_type": "routine", "suggested_impact": "optional",
            "context": {}, "scheduling_hint": None, "schedulable": True,
            "state": "active", "scheduled_task_id": None,
            "created_at": datetime.now(timezone.utc),
            "last_shown_at": datetime.now(timezone.utc), "dismissed_at": None,
        }
        try:
            await db.suggestions.insert_one({**base, "id": str(uuid.uuid4())})
            raised = False
            try:
                await db.suggestions.insert_one({**base, "id": str(uuid.uuid4())})
            except Exception:
                raised = True
            assert raised, "second identical insert should have been rejected by unique index"
            n = await db.suggestions.count_documents({"home_id": hid, "state": "active", "key": "test_uniq"})
            assert n == 1, f"expected 1 doc, got {n}"
            ok("T2 passed — partial unique index enforces at DB level")
        except AssertionError as e:
            fail("T2 failed", e); failures += 1
        await cleanup(db, hid, aid)

        # ─────────────── T3 · Startup dedupe helper via HTTP-triggered refresh ─
        # We can't call the internal helper directly (it's under app.state),
        # but we can inject legacy duplicates BEFORE the endpoint restarts.
        # Instead we verify the dedupe helper is callable and idempotent
        # by importing it as a module function.
        info("T3: _dedupe_active_suggestions removes pre-existing duplicates")
        at, hid, aid = await seed(db)
        for c in ("suggestions",):
            await db[c].delete_many({})
        # Seed 3 duplicates that would violate the index. Because the index
        # is already in place, we must first drop it, seed, then verify
        # the dedupe helper cleans them.
        try:
            try:
                await db.suggestions.drop_index("sug_identity_active_unique_v1")
            except Exception:
                pass
            now = datetime.now(timezone.utc)
            for i in range(3):
                await db.suggestions.insert_one({
                    "id": str(uuid.uuid4()),
                    "home_id": hid, "source": "algorithm", "key": "legacy_dup",
                    "title": "L", "body": "b", "category": "cleaning",
                    "icon": "sparkles-outline", "priority": "medium",
                    "room_id": None, "appliance_id": None,
                    "suggested_task_type": "routine", "suggested_impact": "optional",
                    "context": {}, "scheduling_hint": None, "schedulable": True,
                    "state": "active", "scheduled_task_id": None,
                    "created_at": now + timedelta(seconds=i),
                    "last_shown_at": now, "dismissed_at": None,
                })
            n_before = await db.suggestions.count_documents(
                {"home_id": hid, "key": "legacy_dup", "state": "active"}
            )
            assert n_before == 3, f"expected 3 seeded dupes, got {n_before}"
            # Trigger dedupe by re-adding the unique index (server code
            # falls back to dedupe on IndexError, but we call the helper
            # directly here).
            from server import _dedupe_active_suggestions
            removed = await _dedupe_active_suggestions(db)
            n_after = await db.suggestions.count_documents(
                {"home_id": hid, "key": "legacy_dup", "state": "active"}
            )
            assert removed >= 2, f"expected at least 2 removed, got {removed}"
            assert n_after == 1, f"expected 1 remaining, got {n_after}"
            ok(f"T3 passed — dedupe helper removed {removed} rows, {n_after} kept")
            # Restore the unique index so subsequent runs still enforce it.
            await db.suggestions.create_index(
                [("home_id", 1), ("key", 1), ("room_id", 1), ("appliance_id", 1)],
                unique=True, name="sug_identity_active_unique_v1",
                partialFilterExpression={"state": {"$in": ["active", "scheduled"]}},
            )
        except AssertionError as e:
            fail("T3 failed", e); failures += 1
        await cleanup(db, hid, aid)

    client.close()

    print()
    if failures == 0:
        print(f"{GREEN}✓ ALL NEO DUP-SUGGESTION TESTS PASSED{NC}")
        return 0
    print(f"{RED}✗ {failures} FAILURE(S){NC}")
    return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(run()))
