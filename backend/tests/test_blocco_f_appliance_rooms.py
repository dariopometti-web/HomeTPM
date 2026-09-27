"""BLOCCO F integration tests · June 2026
========================================

Coverage for the onboarding appliance→room mapping introduced in
BLOCCO F. Two vectors:
  1. POST /api/onboarding/apply MUST honour `appliance_rooms` when
     provided (user override), and fall back to the legacy
     `default_room_key` heuristic when the map is absent or missing a
     specific appliance entry.
  2. An explicit empty string in `appliance_rooms[key]` means "user
     said unspecified" and MUST result in `appliance.room_id=None`
     WITHOUT falling back to the heuristic (regression protection: the
     old behaviour was to always fall back).

Onboarding-side navigation regressions (step ordering, magic-number
drift after inserting `appliance_rooms`) are covered by static analysis
below: we grep the frontend for surviving `step === N` / `step !== N`
literals that would have been the pre-refactor bug source.

Run:
    cd /app/backend && python -m tests.test_blocco_f_appliance_rooms
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import sys
import uuid
import re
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
    sub_hash = hashlib.sha256(f"blocco-f-{uuid.uuid4()}".encode()).hexdigest()
    now = datetime.now(timezone.utc)
    await db.accounts.insert_one({"id": account_id, "provider": "apple",
        "provider_sub_hash": sub_hash, "status": "active",
        "created_at": now, "last_login_at": now})
    await db.homes.insert_one({"id": home_id, "name": "F Test",
        "owner_account_id": account_id, "created_at": now})
    await db.home_memberships.insert_one({"account_id": account_id,
        "home_id": home_id, "role": "owner", "joined_at": now})
    rt = generate_refresh_token()
    await db.sessions.insert_one({"id": str(uuid.uuid4()),
        "account_id": account_id, "refresh_token_hash": hash_refresh(rt),
        "device_label": "f-test", "created_at": now, "last_used_at": now,
        "expires_at": now + timedelta(days=30), "revoked": False})
    return issue_access_token(account_id, home_id), home_id, account_id


async def cleanup(db, home_id, account_id):
    for c in ("rooms", "appliances", "tasks", "suggestions", "preferences",
              "completions", "consumables"):
        try: await db[c].delete_many({})
        except Exception: pass
    await db.sessions.delete_many({"account_id": account_id})
    await db.home_memberships.delete_many({"home_id": home_id})
    await db.homes.delete_one({"id": home_id})
    await db.accounts.delete_one({"id": account_id})


async def _get_appliance(http, hdrs, cat_key):
    r = await http.get("/api/appliances", headers=hdrs)
    for a in r.json():
        if a.get("category_key") == cat_key:
            return a
    return None


async def _get_room_by_key(http, hdrs, room_key):
    r = await http.get("/api/rooms", headers=hdrs)
    for room in r.json():
        # Room model uses `key` (not `room_key`) — the field carrying the
        # i18n preset id (kitchen, bathroom, laundry, …).
        if room.get("key") == room_key or room.get("room_key") == room_key:
            return room
    return None


async def run() -> int:
    failures = 0
    client = AsyncIOMotorClient(MONGO_URL); db = client[DB_NAME]
    print("\n=== BLOCCO F · appliance → room mapping ===\n")

    async with httpx.AsyncClient(base_url=BASE, timeout=20) as http:

        # =============================================================
        # Test 1 — Baseline: NO appliance_rooms → legacy heuristic wins
        # =============================================================
        info("T1: no appliance_rooms → legacy default_room_key mapping applied")
        at, home_id, acc_id = await seed(db)
        await db.rooms.delete_many({}); await db.appliances.delete_many({})
        await db.tasks.delete_many({}); await db.suggestions.delete_many({})
        hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": home_id}
        r = await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 2,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "bathroom": 1, "bedroom": 1,
                             "laundry": 1, "living_room": 1},
            "appliance_keys": ["washer", "dishwasher", "tv"],
        })
        try:
            assert r.status_code == 200, f"{r.status_code}: {r.text}"
            kitchen = await _get_room_by_key(http, hdrs, "kitchen")
            laundry = await _get_room_by_key(http, hdrs, "laundry")
            living  = await _get_room_by_key(http, hdrs, "living_room")
            washer = await _get_appliance(http, hdrs, "washer")
            dw     = await _get_appliance(http, hdrs, "dishwasher")
            tv     = await _get_appliance(http, hdrs, "tv")
            assert washer["room_id"] == laundry["id"], f"washer expected laundry, got {washer['room_id']}"
            assert dw["room_id"]     == kitchen["id"], f"dishwasher expected kitchen"
            assert tv["room_id"]     == living["id"],  f"tv expected living_room"
            ok("T1 passed — legacy heuristic still works")
        except AssertionError as e:
            fail("T1 failed", e); failures += 1
        await cleanup(db, home_id, acc_id)

        # =============================================================
        # Test 2 — User override: explicit appliance_rooms wins
        # =============================================================
        info("T2: explicit appliance_rooms overrides heuristic")
        at, home_id, acc_id = await seed(db)
        await db.rooms.delete_many({}); await db.appliances.delete_many({})
        hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": home_id}
        r = await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 2,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "bathroom": 1, "bedroom": 1},
            "appliance_keys": ["washer", "tv"],
            "appliance_rooms": {"washer": "bathroom", "tv": "bedroom"},
        })
        try:
            assert r.status_code == 200
            bath = await _get_room_by_key(http, hdrs, "bathroom")
            bed  = await _get_room_by_key(http, hdrs, "bedroom")
            washer = await _get_appliance(http, hdrs, "washer")
            tv = await _get_appliance(http, hdrs, "tv")
            assert washer["room_id"] == bath["id"], f"washer expected bathroom (user override)"
            assert tv["room_id"] == bed["id"], f"tv expected bedroom (user override)"
            ok("T2 passed — user override applied")
        except AssertionError as e:
            fail("T2 failed", e); failures += 1
        await cleanup(db, home_id, acc_id)

        # =============================================================
        # Test 3 — Empty string ("") = explicit "unspecified" (no fallback)
        # =============================================================
        info("T3: appliance_rooms['x']='' → appliance.room_id=None, no heuristic fallback")
        at, home_id, acc_id = await seed(db)
        await db.rooms.delete_many({}); await db.appliances.delete_many({})
        hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": home_id}
        r = await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 2,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "bathroom": 1, "bedroom": 1},
            "appliance_keys": ["washer"],
            "appliance_rooms": {"washer": ""},   # explicit unspecified
        })
        try:
            assert r.status_code == 200
            washer = await _get_appliance(http, hdrs, "washer")
            assert washer["room_id"] is None, f"expected None, got {washer['room_id']}"
            ok("T3 passed — explicit unspecified honoured")
        except AssertionError as e:
            fail("T3 failed", e); failures += 1
        await cleanup(db, home_id, acc_id)

        # =============================================================
        # Test 4 — Invalid room_key in mapping → fall back to heuristic
        # =============================================================
        info("T4: appliance_rooms points to non-existent room_key → heuristic fallback")
        at, home_id, acc_id = await seed(db)
        await db.rooms.delete_many({}); await db.appliances.delete_many({})
        hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": home_id}
        r = await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 2,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "bathroom": 1, "bedroom": 1},
            "appliance_keys": ["dishwasher"],
            "appliance_rooms": {"dishwasher": "nonexistent_room_key"},
        })
        try:
            assert r.status_code == 200
            kitchen = await _get_room_by_key(http, hdrs, "kitchen")
            dw = await _get_appliance(http, hdrs, "dishwasher")
            assert dw["room_id"] == kitchen["id"], f"expected fallback to kitchen, got {dw['room_id']}"
            ok("T4 passed — invalid room key falls back to heuristic")
        except AssertionError as e:
            fail("T4 failed", e); failures += 1
        await cleanup(db, home_id, acc_id)

        # =============================================================
        # Test 5 — Maintenance Task inherits appliance's room correctly
        # =============================================================
        info("T5: appliance's maintenance tasks inherit user-mapped room")
        at, home_id, acc_id = await seed(db)
        await db.rooms.delete_many({}); await db.appliances.delete_many({})
        await db.tasks.delete_many({})
        hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": home_id}
        r = await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 2,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "bathroom": 1, "bedroom": 1},
            "appliance_keys": ["dishwasher"],
            "appliance_rooms": {"dishwasher": "bathroom"},  # weird but explicit
        })
        try:
            assert r.status_code == 200
            bath = await _get_room_by_key(http, hdrs, "bathroom")
            dw = await _get_appliance(http, hdrs, "dishwasher")
            r_tasks = await http.get("/api/tasks", headers=hdrs, params={"appliance_id": dw["id"]})
            tasks = r_tasks.json()
            assert len(tasks) > 0, "dishwasher should produce maintenance tasks"
            for t in tasks:
                assert t["room_id"] == bath["id"], f"task room_id mismatch: {t['room_id']} vs {bath['id']}"
                assert t["appliance_id"] == dw["id"]
            ok(f"T5 passed — {len(tasks)} maintenance task(s) inherit bathroom room")
        except AssertionError as e:
            fail("T5 failed", e); failures += 1
        await cleanup(db, home_id, acc_id)

    client.close()

    # ------------------------------------------------------------------
    # Test 6 — Static regression: no surviving magic-number step ==/!= N
    # in the onboarding wizard. This intercepts the exact class of bug
    # the pre-BLOCCO F code had (numeric constants pinned to old indexes).
    # ------------------------------------------------------------------
    info("T6: onboarding.tsx has no surviving magic-number `step === N` / `step !== N`")
    ob_path = "/app/frontend/app/onboarding.tsx"
    try:
        with open(ob_path) as f:
            src = f.read()
        # Allow `step === TOTAL_STEPS - 1` and `step > 0` / `step < TOTAL_STEPS - 1`
        # since those are position-based (start/end), not identity-based.
        # Strip line comments before scanning so mentions inside JSDoc / // are ignored.
        stripped = re.sub(r"//.*$", "", src, flags=re.MULTILINE)
        stripped = re.sub(r"/\*.*?\*/", "", stripped, flags=re.DOTALL)
        offenders = re.findall(r"\bstep\s*(===|!==|==|!=)\s*\d+\b", stripped)
        assert not offenders, f"magic-number step comparisons found: {offenders}"
        # Also verify STEPS array + stepIdAt helper exist.
        assert "const STEPS:" in src, "STEPS constant missing"
        assert "stepIdAt(" in src, "stepIdAt helper missing"
        assert "'appliance_rooms'" in src, "BLOCCO F step id missing"
        ok("T6 passed — semantic step IDs, no magic-number drift risk")
    except AssertionError as e:
        fail("T6 failed", e); failures += 1

    print()
    if failures == 0:
        print(f"{GREEN}✓ ALL BLOCCO F TESTS PASSED{NC}")
        return 0
    print(f"{RED}✗ {failures} FAILURE(S){NC}")
    return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(run()))
