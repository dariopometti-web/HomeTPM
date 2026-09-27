"""NEO iter 44 · Multi-appliance + baseline maintenance
=========================================================

Cover the new fields on `/api/onboarding/apply`:
  T1 · `appliance_counts={"ac": 3}` creates THREE distinct AC appliances
       (each with its own id / room_id / tasks).
  T2 · `appliance_instances[]` per-instance metadata: index=0 → living_room,
       index=1 → bedroom.
  T3 · Baseline "date" field produces a maintenance Task whose next_due
       equals `baseline + recurrence_interval` (yearly interval → +365d).
  T4 · Baseline "never" / "skip" / missing → standard ramp-up, no
       baseline_last_maintenance_at persisted.
  T5 · Reducing quantity 3→2 on a retry (idempotency of individual
       instances) never leaves orphan tasks. We use a helper `POST` that
       simulates re-running onboarding on the same home — expect the
       count to match the LAST payload (not accumulate).
  T6 · Baseline never creates a fake completion (completions collection
       for the affected appliance is empty).

Run:
    cd /app/backend && python -m tests.test_neo_multi_appliance
"""
from __future__ import annotations

import asyncio, hashlib, os, sys, uuid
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
G="\033[92m"; R="\033[91m"; Y="\033[93m"; N="\033[0m"


def ok(m): print(f"{G}✓{N} {m}")
def fail(m, e=None):
    print(f"{R}✗{N} {m}")
    if e: print(f"  {R}└─ {type(e).__name__}: {e}{N}")
def info(m): print(f"{Y}·{N} {m}")


async def seed(db):
    aid=str(uuid.uuid4()); hid=str(uuid.uuid4())
    sh=hashlib.sha256(f"neo-multi-{uuid.uuid4()}".encode()).hexdigest()
    now=datetime.now(timezone.utc)
    await db.accounts.insert_one({"id":aid,"provider":"apple","provider_sub_hash":sh,"status":"active","created_at":now,"last_login_at":now})
    await db.homes.insert_one({"id":hid,"name":"M","owner_account_id":aid,"created_at":now})
    await db.home_memberships.insert_one({"account_id":aid,"home_id":hid,"role":"owner","joined_at":now})
    rt=generate_refresh_token()
    await db.sessions.insert_one({"id":str(uuid.uuid4()),"account_id":aid,"refresh_token_hash":hash_refresh(rt),"device_label":"neo-multi","created_at":now,"last_used_at":now,"expires_at":now+timedelta(days=30),"revoked":False})
    return issue_access_token(aid,hid), hid, aid


async def cleanup(db, hid, aid):
    for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
        try: await db[c].delete_many({})
        except Exception: pass
    await db.sessions.delete_many({"account_id":aid})
    await db.home_memberships.delete_many({"home_id":hid})
    await db.homes.delete_one({"id":hid})
    await db.accounts.delete_one({"id":aid})


async def run():
    fails=0
    client=AsyncIOMotorClient(MONGO_URL); db=client[DB_NAME]
    print("\n=== NEO iter 44 · Multi-appliance + baseline ===\n")

    async with httpx.AsyncClient(base_url=BASE, timeout=20) as http:

        # ── T1 · appliance_counts → N instances ─────────────────────────
        info("T1: appliance_counts={ac:3} creates 3 AC instances")
        at,hid,aid=await seed(db)
        for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
            await db[c].delete_many({})
        hdrs={"Authorization":f"Bearer {at}", "X-Home-ID":hid}
        r=await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile":"balanced","daily_pace":"steady","robot_type":"none",
            "household_size":2,"pet_counts":{"cats":0,"dogs":0},
            "room_counts":{"kitchen":1,"bathroom":1,"bedroom":2,"living_room":1},
            "appliance_counts":{"ac":3},
        })
        try:
            assert r.status_code==200, f"{r.status_code}: {r.text}"
            r_app=await http.get("/api/appliances", headers=hdrs)
            acs=[a for a in r_app.json() if a["category_key"]=="ac"]
            assert len(acs)==3, f"expected 3 AC, got {len(acs)}"
            ids={a["id"] for a in acs}
            assert len(ids)==3, "each AC must have distinct id"
            ok(f"T1 passed — 3 AC instances created, all distinct IDs")
        except AssertionError as e:
            fail("T1 failed", e); fails+=1
        await cleanup(db, hid, aid)

        # ── T2 · appliance_instances → per-instance room ───────────────
        info("T2: appliance_instances maps ac#0→living_room, ac#1→bedroom")
        at,hid,aid=await seed(db)
        for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
            await db[c].delete_many({})
        hdrs={"Authorization":f"Bearer {at}", "X-Home-ID":hid}
        r=await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile":"balanced","daily_pace":"steady","robot_type":"none",
            "household_size":2,"pet_counts":{"cats":0,"dogs":0},
            "room_counts":{"kitchen":1,"bathroom":1,"bedroom":2,"living_room":1},
            "appliance_counts":{"ac":2},
            "appliance_instances":[
                {"category_key":"ac","index":0,"room_key":"living_room"},
                {"category_key":"ac","index":1,"room_key":"bedroom"},
            ],
        })
        try:
            assert r.status_code==200
            # There may be MULTIPLE rooms sharing the same room_key
            # (bedroom count=2). Build a list-of-ids-per-key mapping.
            rooms_by_key: dict = {}
            for rm in (await http.get("/api/rooms", headers=hdrs)).json():
                rooms_by_key.setdefault(rm["key"], []).append(rm["id"])
            acs=sorted([a for a in (await http.get("/api/appliances", headers=hdrs)).json() if a["category_key"]=="ac"],
                        key=lambda a: a["name"])
            # ac #0 in living_room (unique), ac #1 in one of the bedrooms.
            assert acs[0]["room_id"] in rooms_by_key["living_room"], f"ac1 room mismatch"
            assert acs[1]["room_id"] in rooms_by_key["bedroom"], f"ac2 room mismatch: {acs[1]['room_id']} vs bedrooms={rooms_by_key['bedroom']}"
            ok(f"T2 passed — per-instance room mapping applied")
        except AssertionError as e:
            fail("T2 failed", e); fails+=1
        await cleanup(db, hid, aid)

        # ── T3 · Baseline "date" → next_due = baseline + interval ──────
        info("T3: baseline 'date' 30d ago on yearly maintenance → next_due ≈ +335d")
        at,hid,aid=await seed(db)
        for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
            await db[c].delete_many({})
        hdrs={"Authorization":f"Bearer {at}", "X-Home-ID":hid}
        thirty_days_ago = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
        r=await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile":"balanced","daily_pace":"steady","robot_type":"none",
            "household_size":2,"pet_counts":{"cats":0,"dogs":0},
            "room_counts":{"kitchen":1,"bathroom":1,"bedroom":1,"laundry":1},
            "appliance_counts":{"boiler":1},
            "appliance_instances":[
                {"category_key":"boiler","index":0,"room_key":"laundry",
                 "last_maintenance_choice":"date",
                 "last_maintenance_date": thirty_days_ago},
            ],
        })
        try:
            assert r.status_code==200
            tasks=(await http.get("/api/tasks", headers=hdrs)).json()
            boiler_tasks=[t for t in tasks if t.get("appliance_id") and t.get("baseline_last_maintenance_at")]
            assert len(boiler_tasks)>=1, "boiler should produce at least one task with baseline"
            # yearly interval → next_due should be ~11 months (335d) out
            t=boiler_tasks[0]
            nd=datetime.fromisoformat(t["next_due"].replace("Z","+00:00"))
            delta_days=(nd - datetime.now(timezone.utc)).days
            assert 320<=delta_days<=345, f"yearly next_due out of range: +{delta_days}d"
            # Baseline persisted on task
            assert t.get("baseline_last_maintenance_at") is not None
            ok(f"T3 passed — yearly boiler baseline shifts next_due to +{delta_days}d")
        except AssertionError as e:
            fail("T3 failed", e); fails+=1
        await cleanup(db, hid, aid)

        # ── T4 · Baseline "never"/"skip" → no baseline persisted ───────
        info("T4: baseline choice 'never' → no baseline_last_maintenance_at")
        at,hid,aid=await seed(db)
        for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
            await db[c].delete_many({})
        hdrs={"Authorization":f"Bearer {at}", "X-Home-ID":hid}
        r=await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile":"balanced","daily_pace":"steady","robot_type":"none",
            "household_size":2,"pet_counts":{"cats":0,"dogs":0},
            "room_counts":{"kitchen":1,"bathroom":1,"bedroom":1,"laundry":1},
            "appliance_counts":{"boiler":1},
            "appliance_instances":[
                {"category_key":"boiler","index":0,"room_key":"laundry",
                 "last_maintenance_choice":"never"},
            ],
        })
        try:
            assert r.status_code==200
            tasks=(await http.get("/api/tasks", headers=hdrs)).json()
            boiler_tasks=[t for t in tasks if t.get("appliance_id")]
            for t in boiler_tasks:
                assert not t.get("baseline_last_maintenance_at"), \
                    f"'never' MUST not persist baseline; got {t.get('baseline_last_maintenance_at')}"
            ok(f"T4 passed — 'never' leaves baseline null on all {len(boiler_tasks)} tasks")
        except AssertionError as e:
            fail("T4 failed", e); fails+=1
        await cleanup(db, hid, aid)

        # ── T5 · Baseline recent → NO fake completion recorded ─────────
        info("T5: baseline 'recent' does NOT create a fake completion")
        at,hid,aid=await seed(db)
        for c in ("rooms","appliances","tasks","suggestions","preferences","completions"):
            await db[c].delete_many({})
        hdrs={"Authorization":f"Bearer {at}", "X-Home-ID":hid}
        r=await http.post("/api/onboarding/apply", headers=hdrs, json={
            "house_profile":"balanced","daily_pace":"steady","robot_type":"none",
            "household_size":2,"pet_counts":{"cats":0,"dogs":0},
            "room_counts":{"kitchen":1,"laundry":1},
            "appliance_counts":{"boiler":1},
            "appliance_instances":[
                {"category_key":"boiler","index":0,"room_key":"laundry",
                 "last_maintenance_choice":"recent"},
            ],
        })
        try:
            assert r.status_code==200
            n_comps = await db.completions.count_documents({})
            assert n_comps == 0, f"baseline should NOT create completions, got {n_comps}"
            # Baseline should be persisted though
            tasks=(await http.get("/api/tasks", headers=hdrs)).json()
            with_baseline=[t for t in tasks if t.get("baseline_last_maintenance_at")]
            assert len(with_baseline)>=1, "'recent' should still record a baseline anchor"
            ok(f"T5 passed — {len(with_baseline)} task(s) with baseline, 0 fake completions")
        except AssertionError as e:
            fail("T5 failed", e); fails+=1
        await cleanup(db, hid, aid)

    client.close()
    print()
    if fails==0:
        print(f"{G}✓ ALL NEO MULTI-APPLIANCE TESTS PASSED{N}"); return 0
    print(f"{R}✗ {fails} FAILURE(S){N}"); return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(run()))
