"""BLOCCO E · Adversarial regression tests (Iter 42)
=====================================================

Extra hardening beyond the 14 canonical scenarios in
`test_blocco_e_suggestion_schedule.py`. These tests target the exact bugs
fixed in this iteration (silent maintenance→routine downgrade, non-atomic
suggestion↔task transition):

  4a · POST /schedule with EMPTY body {} on a *maintenance* suggestion →
       resulting Task MUST have task_type="maintenance" and impact="core".
  4b · 10 concurrent POST /schedule on the same active suggestion (via
       asyncio.gather) → EXACTLY 1 Task exists at the end.
  4c · Atomic rollback — simulate a Task insert failure via a DB-level
       unique-index conflict and verify the Suggestion state is reverted
       to "active" so the user can retry.

Run:
    cd /app/backend && python -m tests.test_blocco_e_adversarial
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
from auth_module import (  # noqa: E402
    issue_access_token,
    hash_refresh,
    generate_refresh_token,
)

BASE = "http://localhost:8001"
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")
GREEN = "\033[92m"; RED = "\033[91m"; YEL = "\033[93m"; NC = "\033[0m"


def ok(msg):
    print(f"{GREEN}\u2713{NC} {msg}")


def fail(msg, exc=None):
    print(f"{RED}\u2717{NC} {msg}")
    if exc is not None:
        print(f"  {RED}\u2514\u2500 {type(exc).__name__}: {exc}{NC}")


def info(msg):
    print(f"{YEL}\u00b7{NC} {msg}")


async def seed_account_and_home(db):
    account_id = str(uuid.uuid4())
    home_id = str(uuid.uuid4())
    sub_hash = hashlib.sha256(f"blocco-e-adv-{uuid.uuid4()}".encode()).hexdigest()
    now = datetime.now(timezone.utc)
    await db.accounts.insert_one({
        "id": account_id, "provider": "apple",
        "provider_sub_hash": sub_hash, "status": "active",
        "created_at": now, "last_login_at": now,
    })
    await db.homes.insert_one({
        "id": home_id, "name": "Adversarial Home",
        "owner_account_id": account_id, "created_at": now,
    })
    await db.home_memberships.insert_one({
        "account_id": account_id, "home_id": home_id,
        "role": "owner", "joined_at": now,
    })
    rt_raw = generate_refresh_token()
    await db.sessions.insert_one({
        "id": str(uuid.uuid4()), "account_id": account_id,
        "refresh_token_hash": hash_refresh(rt_raw), "device_label": "adv",
        "created_at": now, "last_used_at": now,
        "expires_at": now + timedelta(days=30), "revoked": False,
    })
    return issue_access_token(account_id, home_id), home_id, account_id, sub_hash


async def cleanup(db, home_id, account_id):
    for coll in ("rooms", "appliances", "tasks", "suggestions",
                 "preferences", "completions", "consumables"):
        try:
            await db[coll].delete_many({})
        except Exception:
            pass
    await db.sessions.delete_many({"account_id": account_id})
    await db.home_memberships.delete_many({"home_id": home_id})
    await db.homes.delete_one({"id": home_id})
    await db.accounts.delete_one({"id": account_id})


async def insert_suggestion(db, home_id, *, key, suggested_task_type,
                             suggested_impact, category="maintenance",
                             state="active", room_id=None,
                             appliance_id=None, scheduling_hint=None):
    doc = {
        "id": str(uuid.uuid4()), "home_id": home_id, "source": "algorithm",
        "key": key, "title": f"Adv suggestion {key}",
        "body": "adversarial suggestion body", "category": category,
        "icon": "sparkles-outline", "priority": "medium",
        "room_id": room_id, "appliance_id": appliance_id,
        "suggested_task_type": suggested_task_type,
        "suggested_impact": suggested_impact,
        "context": {}, "scheduling_hint": scheduling_hint,
        "state": state, "scheduled_task_id": None,
        "created_at": datetime.now(timezone.utc),
        "last_shown_at": datetime.now(timezone.utc),
        "dismissed_at": None,
    }
    await db.suggestions.insert_one(doc)
    doc.pop("_id", None)
    return doc


async def run() -> int:
    failures = 0
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]

    await db.tasks.delete_many({})
    await db.suggestions.delete_many({})

    at, home_id, account_id, _ = await seed_account_and_home(db)
    hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": home_id}

    print("\n=== BLOCCO E · Adversarial regression ===\n")

    async with httpx.AsyncClient(base_url=BASE, timeout=30) as http:

        # ── 4a · Empty body on maintenance suggestion ─────────────────
        info("4a: empty body {} on maintenance suggestion → maintenance/core Task")
        s = await insert_suggestion(
            db, home_id, key="adv_maint_empty_body",
            suggested_task_type="maintenance", suggested_impact="core",
            scheduling_hint={"frequency": "monthly", "interval": 3},
        )
        r = await http.post(f"/api/suggestions/{s['id']}/schedule",
                            headers=hdrs, json={})
        try:
            assert r.status_code == 200, f"http {r.status_code}: {r.text}"
            t = r.json()["task"]
            assert t["task_type"] == "maintenance", \
                f"REGRESSION: empty body silently downgraded to {t['task_type']}"
            assert t["impact"] == "core", \
                f"REGRESSION: empty body silently downgraded to {t['impact']}"
            assert t["category"] == "maintenance"
            db_task = await db.tasks.find_one({"id": t["id"]}, {"_id": 0})
            assert db_task["task_type"] == "maintenance"
            assert db_task["impact"] == "core"
            ok("4a passed — empty body preserves maintenance/core")
        except AssertionError as e:
            fail("4a failed", e); failures += 1

        # ── 4b · 10 concurrent /schedule → exactly 1 Task ─────────────
        info("4b: 10 concurrent /schedule → MongoDB tasks count == 1")
        s2 = await insert_suggestion(
            db, home_id, key="adv_concurrent_10",
            suggested_task_type="routine", suggested_impact="optional",
            scheduling_hint={"frequency": "weekly", "interval": 1},
        )
        coros = [http.post(f"/api/suggestions/{s2['id']}/schedule",
                           headers=hdrs, json={}) for _ in range(10)]
        results = await asyncio.gather(*coros, return_exceptions=True)
        try:
            statuses = [
                (r.status_code if not isinstance(r, Exception) else "EXC")
                for r in results
            ]
            successful = [
                r for r in results
                if not isinstance(r, Exception) and r.status_code == 200
            ]
            assert len(successful) >= 1, f"no success; statuses={statuses}"
            created = [r.json()["created"] for r in successful]
            assert sum(1 for c in created if c) == 1, \
                f"exactly ONE created=True expected, got {sum(1 for c in created if c)}"
            n = await db.tasks.count_documents({"key": "suggestion.adv_concurrent_10"})
            assert n == 1, f"expected exactly 1 Task in DB, found {n}"
            ids = {r.json()["task"]["id"] for r in successful}
            assert len(ids) == 1, \
                f"successful responses returned different task ids: {ids}"
            ok(f"4b passed — 10 concurrent → 1 Task ({len(successful)} 200 OK, statuses={statuses})")
        except AssertionError as e:
            fail("4b failed", e); failures += 1

        # ── 4c · Atomic rollback on task-insert failure ───────────────
        info("4c: task insert fails → Suggestion.state stays 'active' (rollback)")
        # Strategy: create a MongoDB unique index on tasks.key, prepopulate
        # a task with that key BUT a different room_id so the endpoint's
        # dedup query (which includes room_id) MISSES the pre-existing
        # task. The subsequent db.tasks.insert_one will then trigger a
        # DuplicateKeyError on the shared key, forcing the rollback path.
        index_name = None
        try:
            index_name = await db.tasks.create_index("key", unique=True)
        except Exception as e:
            info(f"skipping 4c — could not create unique index: {e}")
            index_name = None

        if index_name is not None:
            try:
                # Prepopulate a task with the collision key, but with a
                # room_id the suggestion does NOT carry, so dedup misses.
                collision_key = "suggestion.adv_rollback_test"
                await db.tasks.insert_one({
                    "id": str(uuid.uuid4()),
                    "home_id": home_id,
                    "name": "collision-seed",
                    "key": collision_key,
                    "room_id": "collision-room",
                    "appliance_id": None,
                    "category": "cleaning",
                    "icon": "sparkles-outline",
                    "frequency_label": "weekly x1",
                    "recurrence": {"frequency": "weekly", "interval": 1},
                    "estimated_duration_min": 15,
                    "difficulty": "easy",
                    "products": [], "tools": [], "safety_tips": [], "checklist": [],
                    "notes": None,
                    "next_due": datetime.now(timezone.utc) + timedelta(days=7),
                    "last_completed_at": None,
                    "robot_capability": None,
                    "execution_mode": "manual",
                    "postpone_count": 0, "last_postponed_at": None,
                    "task_type": "routine", "auto_generated": False,
                    "impact": "optional", "requires": None,
                    "created_at": datetime.now(timezone.utc),
                })
                s3 = await insert_suggestion(
                    db, home_id, key="adv_rollback_test",
                    suggested_task_type="routine", suggested_impact="optional",
                    room_id="target-room",  # different from collision-room
                    scheduling_hint={"frequency": "weekly", "interval": 1},
                )
                r = await http.post(f"/api/suggestions/{s3['id']}/schedule",
                                    headers=hdrs, json={})
                # Should fail with 500 (task_creation_failed)
                assert r.status_code == 500, \
                    f"expected 500 rollback, got {r.status_code}: {r.text}"
                body = r.json()
                assert body.get("detail") == "task_creation_failed", \
                    f"unexpected detail: {body}"

                # Suggestion MUST still be active after rollback.
                db_sug = await db.suggestions.find_one({"id": s3["id"]}, {"_id": 0})
                assert db_sug is not None
                assert db_sug["state"] == "active", \
                    f"ROLLBACK BROKEN: state={db_sug['state']}, expected active"
                assert db_sug.get("scheduled_task_id") in (None, ), \
                    f"ROLLBACK BROKEN: scheduled_task_id={db_sug.get('scheduled_task_id')}"

                # Retry after cleanup — remove the unique index and confirm
                # the same suggestion can now succeed.
                await db.tasks.drop_index(index_name)
                index_name = None
                r_retry = await http.post(
                    f"/api/suggestions/{s3['id']}/schedule",
                    headers=hdrs, json={},
                )
                assert r_retry.status_code == 200, \
                    f"retry after rollback failed: {r_retry.status_code}: {r_retry.text}"
                assert r_retry.json()["created"] is True
                ok("4c passed — rollback preserves 'active', retry succeeds")
            except AssertionError as e:
                fail("4c failed", e); failures += 1
            finally:
                if index_name is not None:
                    try:
                        await db.tasks.drop_index(index_name)
                    except Exception:
                        pass
        else:
            info("4c skipped (index setup failed)")

    await cleanup(db, home_id, account_id)
    client.close()

    print()
    if failures == 0:
        print(f"{GREEN}\u2713 ALL ADVERSARIAL CHECKS PASSED{NC}")
        return 0
    print(f"{RED}\u2717 {failures} ADVERSARIAL FAILURE(S){NC}")
    return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(run()))
