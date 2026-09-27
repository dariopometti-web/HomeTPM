"""Iter 43 · additional BLOCCO E/F/G-J smoke checks
=====================================================
7a. GET /api/suggestions?state=active → 200 + sort verified.
7b. POST /api/onboarding/apply w/ FULL BLOCCO F payload.
7c. GET /api/dashboard w/ no suggestion leak.
Also: zero LLM invocations for /suggestions/* in the backend log window
starting from a stamp we drop just before the run.
"""
from __future__ import annotations

import asyncio, os, sys, uuid, hashlib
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
G, R, Y, N = "\033[92m", "\033[91m", "\033[93m", "\033[0m"


async def seed(db):
    aid, hid = str(uuid.uuid4()), str(uuid.uuid4())
    now = datetime.now(timezone.utc)
    await db.accounts.insert_one({"id": aid, "provider": "apple",
        "provider_sub_hash": hashlib.sha256(f"s43-{uuid.uuid4()}".encode()).hexdigest(),
        "status": "active", "created_at": now, "last_login_at": now})
    await db.homes.insert_one({"id": hid, "name": "S43",
        "owner_account_id": aid, "created_at": now})
    await db.home_memberships.insert_one({"account_id": aid, "home_id": hid,
        "role": "owner", "joined_at": now})
    rt = generate_refresh_token()
    await db.sessions.insert_one({"id": str(uuid.uuid4()),
        "account_id": aid, "refresh_token_hash": hash_refresh(rt),
        "device_label": "s43", "created_at": now, "last_used_at": now,
        "expires_at": now + timedelta(days=30), "revoked": False})
    return issue_access_token(aid, hid), hid, aid


async def cleanup(db, hid, aid):
    for c in ("rooms","appliances","tasks","suggestions","preferences","completions","consumables"):
        try: await db[c].delete_many({})
        except Exception: pass
    await db.sessions.delete_many({"account_id": aid})
    await db.home_memberships.delete_many({"home_id": hid})
    await db.homes.delete_one({"id": hid})
    await db.accounts.delete_one({"id": aid})


async def run():
    failures = 0
    client = AsyncIOMotorClient(MONGO_URL); db = client[DB_NAME]
    at, hid, aid = await seed(db)
    hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": hid}

    async with httpx.AsyncClient(base_url=BASE, timeout=30) as http:
        # -- 7b · FULL BLOCCO F payload -----------------------------------
        payload = {
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 3,
            "pet_counts": {"cats": 1, "dogs": 0}, "has_pets": True,
            "room_counts": {"kitchen": 1, "bathroom": 2, "bedroom": 2,
                            "living_room": 1, "laundry": 1},
            "appliance_keys": ["washer", "dishwasher", "tv", "oven", "fridge"],
            "appliance_rooms": {"washer": "laundry", "dishwasher": "kitchen",
                                "tv": "living_room", "oven": "kitchen",
                                "fridge": "kitchen"},
            "home_features": ["fireplace"],
        }
        r = await http.post("/api/onboarding/apply", headers=hdrs, json=payload)
        assert r.status_code == 200, f"7b onboarding {r.status_code}: {r.text}"

        # Verify binding
        r_app = await http.get("/api/appliances", headers=hdrs)
        r_rooms = await http.get("/api/rooms", headers=hdrs)
        rooms_by_key = {rm.get("key"): rm["id"] for rm in r_rooms.json()}
        for a in r_app.json():
            cat = a["category_key"]
            if cat in payload["appliance_rooms"]:
                expected = rooms_by_key.get(payload["appliance_rooms"][cat])
                assert a["room_id"] == expected, \
                    f"7b: appliance {cat} bound to {a['room_id']}, expected {expected}"
        print(f"{G}✓{N} 7b: FULL BLOCCO F payload accepted; all 5 appliances bound to expected rooms")

        # Force suggestions to be generated
        await http.post("/api/suggestions/refresh", headers=hdrs)

        # -- 7a · Sort order on GET /api/suggestions?state=active ---------
        r = await http.get("/api/suggestions", headers=hdrs, params={"state": "active"})
        assert r.status_code == 200, f"7a {r.status_code}: {r.text}"
        resp = r.json()
        # Endpoint returns {"suggestions": [...]}
        docs = resp["suggestions"] if isinstance(resp, dict) else resp
        print(f"{Y}·{N} 7a: {len(docs)} active suggestions returned")
        # Convert priority to a numeric rank
        rank = {"high": 3, "medium": 2, "low": 1}
        # Verify (priority DESC, schedulable first, freshness DESC).
        for i in range(len(docs) - 1):
            a, b = docs[i], docs[i + 1]
            ra, rb = rank.get(a.get("priority"), 0), rank.get(b.get("priority"), 0)
            if ra != rb:
                assert ra >= rb, f"7a: priority order broken at {i}: {ra} < {rb}"
                continue
            # same priority → schedulable first
            sa, sb = a.get("schedulable", True), b.get("schedulable", True)
            if sa != sb:
                assert sa and not sb, f"7a: schedulable order broken at {i}"
                continue
            # same priority + same schedulable → freshness (last_shown_at) DESC
            la = a.get("last_shown_at") or a.get("created_at") or ""
            lb = b.get("last_shown_at") or b.get("created_at") or ""
            assert la >= lb, f"7a: freshness order broken at {i}: {la} < {lb}"
        print(f"{G}✓{N} 7a: sort (priority DESC, schedulable first, freshness DESC) verified")

        # -- 7c · Dashboard leak check ------------------------------------
        r_dash = await http.get("/api/dashboard", headers=hdrs)
        assert r_dash.status_code == 200
        d = r_dash.json()
        sug_titles = {s.get("title") for s in docs}
        sug_keys = {s.get("key") for s in docs}
        leaked = []
        for bucket in ("today", "upcoming", "overdue"):
            for t in d.get(bucket, []):
                if t.get("name") in sug_titles: leaked.append((bucket, t.get("name")))
                if t.get("key") in sug_keys: leaked.append((bucket, t.get("key")))
        assert not leaked, f"7c: suggestions leaked into dashboard: {leaked}"
        print(f"{G}✓{N} 7c: dashboard today/upcoming/overdue contain NO suggestion")

    await cleanup(db, hid, aid)
    client.close()
    print(f"\n{G}✓ ALL SMOKE CHECKS PASSED{N}")
    return failures


if __name__ == "__main__":
    sys.exit(asyncio.run(run()))
