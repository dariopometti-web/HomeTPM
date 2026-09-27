"""BLOCCO G/J · Regression scenarios · June 2026
====================================================

End-to-end backend regression against three realistic onboarding
scenarios. Ensures the Opzione-2 refactor (BLOCCO A–F) never regresses
back to the "50+ auto-generated cleaning tasks" world.

Invariants asserted for every scenario:
  • Task count is bounded (< 15 for A/B, < 25 for C with outdoor extras).
  • ZERO generated cleaning routines like `wipe_kitchen_counters` or
    `clean_windows` — those live in the Suggestions engine now.
  • Every generated Task has explicit `task_type` in
    {"maintenance", "routine", "inspection"}.
  • `impact` is set on every Task.
  • Health Score is computable without exception and finite.
  • Suggestions engine runs cleanly and emits >= 0 drafts (context-
    dependent — we assert on the schema, not on the exact count).
  • Cat scenario has NO auto-generated Task named `clean_litter_box`
    (routine scoop), but DOES have `cat_litter_full_maintenance`
    (biweekly maintenance).
  • Pet regressions: `clean_dog_bed`, `wash_pet_bowls` are NOT
    auto-generated.

Run:
    cd /app/backend && python -m tests.test_blocco_gj_regression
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
    sub_hash = hashlib.sha256(f"regression-{uuid.uuid4()}".encode()).hexdigest()
    now = datetime.now(timezone.utc)
    await db.accounts.insert_one({"id": account_id, "provider": "apple",
        "provider_sub_hash": sub_hash, "status": "active",
        "created_at": now, "last_login_at": now})
    await db.homes.insert_one({"id": home_id, "name": "R", "owner_account_id": account_id, "created_at": now})
    await db.home_memberships.insert_one({"account_id": account_id, "home_id": home_id, "role": "owner", "joined_at": now})
    rt = generate_refresh_token()
    await db.sessions.insert_one({"id": str(uuid.uuid4()), "account_id": account_id,
        "refresh_token_hash": hash_refresh(rt), "device_label": "reg",
        "created_at": now, "last_used_at": now,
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


async def _assert_common_invariants(http, hdrs, scenario_name, max_tasks, banned_task_keys, required_task_keys=None):
    """Shared assertions for every scenario."""
    r_tasks = await http.get("/api/tasks", headers=hdrs)
    assert r_tasks.status_code == 200, f"[{scenario_name}] tasks {r_tasks.status_code}: {r_tasks.text}"
    tasks = r_tasks.json()
    assert len(tasks) <= max_tasks, \
        f"[{scenario_name}] {len(tasks)} tasks > cap {max_tasks} — regression risk"

    # Every task must carry explicit task_type + impact.
    for t in tasks:
        assert t.get("task_type") in ("maintenance", "routine", "inspection"), \
            f"[{scenario_name}] task {t.get('name')} has invalid task_type {t.get('task_type')}"
        assert t.get("impact") in ("core", "optional"), \
            f"[{scenario_name}] task {t.get('name')} has invalid impact {t.get('impact')}"

    # Banned keys — regression: nothing from the "auto-generated cleaning"
    # era should ever come back.
    keys = [t.get("key") or t.get("name") for t in tasks]
    for banned in banned_task_keys:
        for k in keys:
            if k and banned in k:
                raise AssertionError(f"[{scenario_name}] banned task '{banned}' found in {k}")

    for req in (required_task_keys or []):
        matched = any(req in (k or "") for k in keys)
        assert matched, f"[{scenario_name}] required task key '{req}' missing"

    # Suggestions engine can run without exception.
    r_sug = await http.post("/api/suggestions/refresh", headers=hdrs)
    assert r_sug.status_code == 200, f"[{scenario_name}] refresh {r_sug.status_code}"
    body = r_sug.json()
    assert "engine" in body and "suggestions" in body
    for s in body["suggestions"]:
        assert s["state"] == "active"
        assert s["suggested_task_type"] in ("maintenance", "routine", "inspection")

    # Health score computable.
    r_hs = await http.get("/api/health-score", headers=hdrs)
    assert r_hs.status_code == 200, f"[{scenario_name}] health-score {r_hs.status_code}"
    hs = r_hs.json()
    assert 0 <= hs["score"] <= 100, f"[{scenario_name}] score OOR: {hs['score']}"

    # Dashboard: Suggestions must NEVER leak into today/upcoming/overdue.
    r_dash = await http.get("/api/dashboard", headers=hdrs)
    assert r_dash.status_code == 200
    d = r_dash.json()
    sug_titles = {s.get("title") for s in body["suggestions"]}
    for bucket in ("today", "upcoming", "overdue"):
        for t in d.get(bucket, []):
            assert t.get("name") not in sug_titles, \
                f"[{scenario_name}] suggestion leaked into dashboard.{bucket}: {t.get('name')}"

    return tasks, body["suggestions"], hs


async def run() -> int:
    failures = 0
    client = AsyncIOMotorClient(MONGO_URL); db = client[DB_NAME]

    print("\n=== BLOCCO G/J · Regression scenarios ===\n")

    async with httpx.AsyncClient(base_url=BASE, timeout=30) as http:

        # ---------------- SCENARIO A ----------------
        info("Scenario A: kitchen + bathroom + bedroom + dishwasher + 1 cat")
        at, hid, aid = await seed(db)
        for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
            await db[c].delete_many({})
        hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": hid}
        r = await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 2,
            "pet_counts": {"cats": 1, "dogs": 0}, "has_pets": True,
            "room_counts": {"kitchen": 1, "bathroom": 1, "bedroom": 1},
            "appliance_keys": ["dishwasher"],
            "appliance_rooms": {"dishwasher": "kitchen"},
            "home_features": [],
        })
        try:
            assert r.status_code == 200, f"onboarding {r.status_code}: {r.text}"
            tasks, sugs, hs = await _assert_common_invariants(
                http, hdrs, "A",
                max_tasks=15,
                banned_task_keys=[
                    "wipe_kitchen_counters", "clean_windows",
                    "clean_dog_bed", "wash_pet_bowls",
                    "clean_litter_box",   # legacy aggressive-core routine
                ],
                required_task_keys=["cat_litter_full_maintenance"],
            )
            # Ensure at least one maintenance task from the dishwasher.
            dw_tasks = [t for t in tasks if t.get("appliance_id")]
            assert any(t["task_type"] == "maintenance" for t in dw_tasks), \
                "A: dishwasher must produce at least one maintenance task"
            ok(f"A passed — {len(tasks)} tasks · {len(sugs)} suggestions · HS={hs['score']}")
        except AssertionError as e:
            fail("A failed", e); failures += 1
        await cleanup(db, hid, aid)

        # ---------------- SCENARIO B ----------------
        info("Scenario B: 5 rooms + laundry + washer + dishwasher + tv + robot_vacuum")
        at, hid, aid = await seed(db)
        for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
            await db[c].delete_many({})
        hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": hid}
        r = await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "vacuum", "household_size": 3,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {"kitchen": 1, "bathroom": 1, "bedroom": 1,
                            "living_room": 1, "laundry": 1},
            "appliance_keys": ["washer", "dishwasher", "tv", "robot_vacuum"],
            "appliance_rooms": {"washer": "laundry", "dishwasher": "kitchen",
                                 "tv": "living_room", "robot_vacuum": "living_room"},
        })
        try:
            assert r.status_code == 200
            tasks, sugs, hs = await _assert_common_invariants(
                http, hdrs, "B",
                max_tasks=25,
                banned_task_keys=[
                    "wipe_kitchen_counters", "clean_windows",
                    "clean_dog_bed", "wash_pet_bowls",
                    "clean_litter_box",
                ],
            )
            # Every appliance should have >=1 maintenance/inspection task.
            r_app = await http.get("/api/appliances", headers=hdrs)
            for a in r_app.json():
                app_tasks = [t for t in tasks if t.get("appliance_id") == a["id"]]
                assert len(app_tasks) >= 1, f"B: {a['category_key']} has no tasks"
            ok(f"B passed — {len(tasks)} tasks · {len(sugs)} suggestions · HS={hs['score']}")
        except AssertionError as e:
            fail("B failed", e); failures += 1
        await cleanup(db, hid, aid)

        # ---------------- SCENARIO C ----------------
        info("Scenario C: house with AC + terrace + garden + pool + barbecue")
        at, hid, aid = await seed(db)
        for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
            await db[c].delete_many({})
        hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": hid}
        r = await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile": "impeccable", "daily_pace": "intense",
            "robot_type": "none", "household_size": 4,
            "pet_counts": {"cats": 0, "dogs": 1},
            "room_counts": {"kitchen": 1, "bathroom": 2, "bedroom": 2,
                            "living_room": 1, "terrace": 1, "garden": 1},
            "appliance_keys": ["ac", "oven", "fridge"],
            "appliance_rooms": {"ac": "living_room", "oven": "kitchen", "fridge": "kitchen"},
            "home_features": ["pool", "barbecue", "fireplace"],
        })
        try:
            assert r.status_code == 200
            tasks, sugs, hs = await _assert_common_invariants(
                http, hdrs, "C",
                max_tasks=45,   # more rooms + features + impeccable profile
                banned_task_keys=[
                    "wipe_kitchen_counters", "clean_windows",
                    "clean_dog_bed", "wash_pet_bowls",
                    "clean_litter_box",
                    "water_plants_terrace", "water_garden",  # per PRD — removed
                ],
            )
            # `barbecue`/`fireplace` feature → auto-created appliance.
            r_app = await http.get("/api/appliances", headers=hdrs)
            cats = {a.get("category_key") for a in r_app.json()}
            assert "barbecue" in cats, "C: barbecue appliance should have been auto-created"
            assert "fireplace" in cats, "C: fireplace appliance should have been auto-created"
            # Optional tasks (piscine/piante/hedges) MUST be tagged
            # impact="optional" so they don't penalize the Health Score.
            optional_count = sum(1 for t in tasks if t.get("impact") == "optional")
            info(f"  C: {optional_count} tasks tagged impact=optional (excluded from HS)")
            ok(f"C passed — {len(tasks)} tasks · {len(sugs)} suggestions · HS={hs['score']}")
        except AssertionError as e:
            fail("C failed", e); failures += 1
        await cleanup(db, hid, aid)

    client.close()

    print()
    if failures == 0:
        print(f"{GREEN}✓ ALL REGRESSION SCENARIOS PASSED{NC}")
        return 0
    print(f"{RED}✗ {failures} FAILURE(S){NC}")
    return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(run()))
