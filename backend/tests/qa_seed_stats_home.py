"""QA seed — creates a fully-onboarded test home with realistic data
across multiple time windows so Statistics/HomeBrief/Suggestions can be
visually validated in the web preview.

Output: prints access_token, refresh_token, account_id, home_id to inject
into localStorage for the web build.

Run:
    cd /app/backend && python -m tests.qa_seed_stats_home
"""
from __future__ import annotations

import asyncio, hashlib, os, uuid
from datetime import datetime, timezone, timedelta

import httpx
from dotenv import load_dotenv
load_dotenv()

from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402
from auth_module import issue_access_token, hash_refresh, generate_refresh_token  # noqa: E402

BASE = "http://localhost:8001"
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")


async def seed_account(db) -> str:
    aid = str(uuid.uuid4())
    sub = hashlib.sha256(f"qa-{uuid.uuid4()}".encode()).hexdigest()
    await db.accounts.insert_one({
        "id": aid, "provider": "apple", "provider_sub_hash": sub,
        "created_at": datetime.now(timezone.utc),
        "last_login_at": datetime.now(timezone.utc), "status": "active",
    })
    return aid


async def seed_session(db, aid: str):
    at = issue_access_token(aid, None)
    rt = generate_refresh_token()
    await db.sessions.insert_one({
        "id": str(uuid.uuid4()), "account_id": aid,
        "refresh_token_hash": hash_refresh(rt), "device_label": "qa",
        "created_at": datetime.now(timezone.utc),
        "last_used_at": datetime.now(timezone.utc),
        "expires_at": datetime.now(timezone.utc) + timedelta(days=30),
        "revoked": False,
    })
    return at, rt


async def main():
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]

    aid = await seed_account(db)
    at0, rt = await seed_session(db, aid)

    async with httpx.AsyncClient(base_url=BASE, timeout=30) as http:
        # Create home
        r = await http.post("/api/auth/homes", json={"name": "Casa QA Statistics"},
                            headers={"Authorization": f"Bearer {at0}"})
        assert r.status_code == 200, r.text
        home_id = r.json()["home"]["id"]
        at = r.json()["access_token"]

        # Onboarding — realistic multi-appliance + baseline
        # NEO iter 44 payload
        now = datetime.now(timezone.utc)
        one_month_ago_iso = (now - timedelta(days=30)).date().isoformat()
        payload = {
            "house_profile": "balanced",
            "daily_pace": "steady",
            "robot_type": "none",
            "household_size": 3,
            "pet_counts": {"cats": 1, "dogs": 1},
            "has_pets": True,
            "room_counts": {
                "kitchen": 1, "bedroom": 2, "bathroom": 2,
                "living_room": 1, "laundry_room": 1,
            },
            "appliance_keys": ["ac", "washer", "dishwasher", "boiler", "fridge"],
            "appliance_counts": {
                "ac": 3, "washer": 1, "dishwasher": 1, "boiler": 1, "fridge": 1,
            },
            "appliance_instances": [
                {"category_key": "ac", "index": 0, "room_key": "living_room",
                 "last_maintenance_choice": "date",
                 "last_maintenance_date": one_month_ago_iso},
                {"category_key": "ac", "index": 1, "room_key": "bedroom",
                 "last_maintenance_choice": "recent"},
                {"category_key": "ac", "index": 2, "room_key": "bedroom",
                 "last_maintenance_choice": "never"},
                {"category_key": "washer", "index": 0, "room_key": "laundry_room",
                 "last_maintenance_choice": "recent"},
                {"category_key": "dishwasher", "index": 0, "room_key": "kitchen",
                 "last_maintenance_choice": "recent"},
                {"category_key": "boiler", "index": 0, "room_key": "bathroom",
                 "last_maintenance_choice": "date",
                 "last_maintenance_date": one_month_ago_iso},
                {"category_key": "fridge", "index": 0, "room_key": "kitchen"},
            ],
            "home_features": ["plants", "terrace"],
            "language": "it",
            "location": {"lat": 45.46, "lon": 9.19, "label": "Milano",
                         "country_code": "IT"},
        }
        r = await http.post("/api/onboarding/apply", json=payload,
                            headers={"Authorization": f"Bearer {at}"})
        assert r.status_code == 200, r.text
        applied = r.json()

        # Now populate realistic completions across last 60 days
        # Fetch all tasks
        r = await http.get("/api/tasks", headers={"Authorization": f"Bearer {at}"})
        tasks = r.json()
        print(f"seeded {len(tasks)} tasks")

        # Complete ~40% of tasks with staggered timestamps to give the
        # Statistics graphs real historical data.
        import random
        random.seed(42)
        completed_count = 0
        for i, t in enumerate(tasks[: int(len(tasks) * 0.55)]):
            # Pick a "completed_at" in the last 60 days, weighted recent.
            offset_days = random.randint(0, 59)
            completed_ts = now - timedelta(days=offset_days,
                                           hours=random.randint(6, 20))
            # Call POST /api/completions the same way the mobile app does.
            r = await http.post("/api/completions",
                                json={"task_id": t["id"]},
                                headers={"Authorization": f"Bearer {at}"})
            if r.status_code == 200:
                # Backdate the completion doc in Mongo so the Statistics
                # windows (7d/30d/60d) show a realistic spread instead of
                # every completion sitting at "now".
                await db.completions.update_one(
                    {"task_id": t["id"]},
                    {"$set": {"completed_at": completed_ts,
                              "created_at": completed_ts}},
                    upsert=False,
                )
                completed_count += 1
            else:
                if i == 0:
                    print(f"  completion HTTP {r.status_code}: {r.text[:200]}")
        print(f"backdated {completed_count} completions across 60d")

        # Also seed a few suggestions by hitting the refresh endpoint.
        r = await http.post("/api/suggestions/refresh", json={},
                            headers={"Authorization": f"Bearer {at}"})
        print(f"suggestions refresh → {r.status_code}")

        print()
        print("=" * 60)
        print("PASTE INTO BROWSER DevTools → Console:")
        print("=" * 60)
        keys = {
            "hometpm.auth.access.v1": at,
            "hometpm.auth.refresh.v1": rt,
            "hometpm.auth.account.v1": aid,
            "hometpm.auth.home.v1": home_id,
        }
        for k, v in keys.items():
            print(f"localStorage.setItem('{k}', '{v}');")
        print("location.reload();")
        print("=" * 60)
        print(f"\nAT={at}")
        print(f"RT={rt}")
        print(f"AID={aid}")
        print(f"HOME={home_id}")

    client.close()


if __name__ == "__main__":
    asyncio.run(main())
