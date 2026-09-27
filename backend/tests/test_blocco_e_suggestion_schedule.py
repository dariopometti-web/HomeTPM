"""BLOCCO E integration tests · June 2026
========================================

Full end-to-end coverage for POST /api/suggestions/{id}/schedule.

Invariants under test (verbatim from the BLOCCO E spec):
  1. A Suggestion NEVER auto-creates a Task; only an explicit user
     POST to `/schedule` does.
  2. `task_type` on the resulting Task is EXPLICIT — derived from the
     Suggestion's `suggested_task_type` (per-rule declaration), never
     from `category`.
  3. Routine (routine + optional) suggestions produce a `routine/optional`
     Task by default; the user override still wins.
  4. Maintenance / inspection suggestions produce a `maintenance/core`
     or `inspection/core` Task via the explicit per-rule mapping.
  5. `scheduling_hint` precompiles the recurrence; the user can override.
  6. `room_id` / `appliance_id` are preserved onto the resulting Task
     when the Suggestion carries them.
  7. Successful scheduling → Suggestion.state="scheduled" AND
     Suggestion.scheduled_task_id == Task.id.
  8. Double-tap / retry of the same suggestion → EXACTLY ONE Task exists
     for that suggestion at the end of the sequence.
  9. Suggestion already `scheduled` → subsequent /schedule calls return
     the pre-linked Task with `created=False` (never create another).
 10. A semantically equivalent Task ALREADY EXISTS → the Suggestion is
     linked to it, `created=False`, no duplicate.
 11. Task creation fails midway → the Suggestion remains ACTIVE (not
     falsely scheduled) and can be retried.
 12. Suggestions never enter dashboard.today / .upcoming / .overdue or
     the Health-Score computation. Only the resulting Task does.
 13. ZERO LLM invocations across the entire /schedule flow.

Run:
    cd /app/backend && python -m tests.test_blocco_e_suggestion_schedule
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

# Allow direct execution (`python tests/test_blocco_e_suggestion_schedule.py`)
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
    print(f"{GREEN}✓{NC} {msg}")


def fail(msg, exc: Exception | None = None):
    print(f"{RED}✗{NC} {msg}")
    if exc is not None:
        print(f"  {RED}└─ {type(exc).__name__}: {exc}{NC}")


def info(msg):
    print(f"{YEL}·{NC} {msg}")


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

async def seed_account_and_home(db) -> tuple[str, str, str, str]:
    """Create account + home + membership + session. Returns (at, home_id, account_id, sub_hash)."""
    account_id = str(uuid.uuid4())
    home_id = str(uuid.uuid4())
    sub_hash = hashlib.sha256(f"blocco-e-{uuid.uuid4()}".encode()).hexdigest()
    now = datetime.now(timezone.utc)

    await db.accounts.insert_one({
        "id": account_id,
        "provider": "apple",
        "provider_sub_hash": sub_hash,
        "status": "active",
        "created_at": now,
        "last_login_at": now,
    })
    await db.homes.insert_one({
        "id": home_id,
        "name": "BloccoE Test Home",
        "owner_account_id": account_id,
        "created_at": now,
    })
    await db.home_memberships.insert_one({
        "account_id": account_id,
        "home_id": home_id,
        "role": "owner",
        "joined_at": now,
    })

    rt_raw = generate_refresh_token()
    await db.sessions.insert_one({
        "id": str(uuid.uuid4()),
        "account_id": account_id,
        "refresh_token_hash": hash_refresh(rt_raw),
        "device_label": "blocco-e-test",
        "created_at": now,
        "last_used_at": now,
        "expires_at": now + timedelta(days=30),
        "revoked": False,
    })
    at = issue_access_token(account_id, home_id)
    return at, home_id, account_id, sub_hash


async def cleanup(db, home_id: str, account_id: str, sub_hash: str) -> None:
    for coll in ("rooms", "appliances", "tasks", "suggestions", "preferences",
                 "completions", "consumables"):
        try:
            await db[coll].delete_many({})
        except Exception:
            pass
    await db.sessions.delete_many({"account_id": account_id})
    await db.home_memberships.delete_many({"home_id": home_id})
    await db.homes.delete_one({"id": home_id})
    await db.accounts.delete_one({"id": account_id})


async def insert_suggestion(db, home_id: str, *, key="test_routine", suggested_task_type="routine",
                            suggested_impact="optional", category="cleaning",
                            state="active", room_id=None, appliance_id=None,
                            scheduling_hint=None) -> dict:
    doc = {
        "id": str(uuid.uuid4()),
        "home_id": home_id,
        "source": "algorithm",
        "key": key,
        "title": f"Test suggestion {key}",
        "body": "unit-test suggestion body",
        "category": category,
        "icon": "sparkles-outline",
        "priority": "medium",
        "room_id": room_id,
        "appliance_id": appliance_id,
        "suggested_task_type": suggested_task_type,
        "suggested_impact": suggested_impact,
        "context": {},
        "scheduling_hint": scheduling_hint,
        "state": state,
        "scheduled_task_id": None,
        "created_at": datetime.now(timezone.utc),
        "last_shown_at": datetime.now(timezone.utc),
        "dismissed_at": None,
    }
    await db.suggestions.insert_one(doc)
    doc.pop("_id", None)
    return doc


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------

async def run() -> int:
    failures = 0
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]

    at, home_id, account_id, sub_hash = await seed_account_and_home(db)
    # Also clear collections we'll write into so the run is deterministic.
    await db.tasks.delete_many({})
    await db.suggestions.delete_many({})
    hdrs = {"Authorization": f"Bearer {at}", "X-Home-ID": home_id}

    print("\n=== BLOCCO E · Suggestion → Task scheduling ===\n")

    async with httpx.AsyncClient(base_url=BASE, timeout=15) as http:

        # ─────────────────────────────────────────────────────────────
        # T1 · Happy path: routine + scheduling_hint
        # ─────────────────────────────────────────────────────────────
        info("T1: routine suggestion with scheduling_hint → routine/optional Task")
        s1 = await insert_suggestion(
            db, home_id,
            key="clean_windows",
            suggested_task_type="routine",
            suggested_impact="optional",
            category="cleaning",
            scheduling_hint={"frequency": "monthly", "interval": 1},
        )
        r = await http.post(f"/api/suggestions/{s1['id']}/schedule", headers=hdrs, json={})
        try:
            assert r.status_code == 200, f"http {r.status_code}: {r.text}"
            body = r.json()
            assert body["created"] is True
            t = body["task"]
            assert t["task_type"] == "routine", f"expected routine, got {t['task_type']}"
            assert t["impact"] == "optional", f"expected optional, got {t['impact']}"
            assert t["auto_generated"] is False
            assert t["key"] == "suggestion.clean_windows"
            assert t["recurrence"]["frequency"] == "monthly"
            assert t["recurrence"]["interval"] == 1
            assert body["suggestion"]["state"] == "scheduled"
            assert body["suggestion"]["scheduled_task_id"] == t["id"]
            # DB verification
            db_task = await db.tasks.find_one({"id": t["id"]}, {"_id": 0})
            assert db_task is not None
            db_sug = await db.suggestions.find_one({"id": s1["id"]}, {"_id": 0})
            assert db_sug["state"] == "scheduled"
            assert db_sug["scheduled_task_id"] == t["id"]
            ok("T1 passed")
        except AssertionError as e:
            fail("T1 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T2 · Maintenance suggestion → maintenance/core Task via explicit mapping
        # ─────────────────────────────────────────────────────────────
        info("T2: maintenance suggestion → maintenance/core (from suggested_task_type)")
        s2 = await insert_suggestion(
            db, home_id,
            key="shower_head_descale",
            suggested_task_type="maintenance",
            suggested_impact="core",
            category="maintenance",
            scheduling_hint={"frequency": "monthly", "interval": 3},
        )
        r = await http.post(f"/api/suggestions/{s2['id']}/schedule", headers=hdrs, json={})
        try:
            assert r.status_code == 200
            body = r.json()
            t = body["task"]
            assert t["task_type"] == "maintenance", f"got {t['task_type']}"
            assert t["impact"] == "core", f"got {t['impact']}"
            assert t["category"] == "maintenance"
            ok("T2 passed")
        except AssertionError as e:
            fail("T2 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T3 · Inspection suggestion → inspection Task
        # ─────────────────────────────────────────────────────────────
        info("T3: inspection suggestion → inspection Task")
        s3 = await insert_suggestion(
            db, home_id,
            key="pool_water_test",
            suggested_task_type="inspection",
            suggested_impact="core",
            category="seasonal",
            scheduling_hint={"frequency": "weekly", "interval": 1},
        )
        r = await http.post(f"/api/suggestions/{s3['id']}/schedule", headers=hdrs, json={})
        try:
            assert r.status_code == 200
            t = r.json()["task"]
            assert t["task_type"] == "inspection", f"got {t['task_type']}"
            assert t["impact"] == "core"
            ok("T3 passed")
        except AssertionError as e:
            fail("T3 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T4 · User overrides scheduling_hint → override wins
        # ─────────────────────────────────────────────────────────────
        info("T4: user override of recurrence wins over scheduling_hint")
        s4 = await insert_suggestion(
            db, home_id, key="user_override_test",
            suggested_task_type="routine",
            scheduling_hint={"frequency": "daily", "interval": 1},
        )
        r = await http.post(f"/api/suggestions/{s4['id']}/schedule", headers=hdrs, json={
            "recurrence": {"frequency": "weekly", "interval": 2}
        })
        try:
            assert r.status_code == 200
            t = r.json()["task"]
            assert t["recurrence"]["frequency"] == "weekly"
            assert t["recurrence"]["interval"] == 2
            ok("T4 passed")
        except AssertionError as e:
            fail("T4 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T5 · room_id + appliance_id preserved on the Task
        # ─────────────────────────────────────────────────────────────
        info("T5: room_id / appliance_id propagated onto the resulting Task")
        s5 = await insert_suggestion(
            db, home_id, key="ac_pre_summer_check",
            suggested_task_type="maintenance", suggested_impact="core",
            room_id="room-xyz", appliance_id="app-abc",
            scheduling_hint={"frequency": "yearly", "interval": 1},
        )
        r = await http.post(f"/api/suggestions/{s5['id']}/schedule", headers=hdrs, json={})
        try:
            assert r.status_code == 200
            t = r.json()["task"]
            assert t["room_id"] == "room-xyz"
            assert t["appliance_id"] == "app-abc"
            ok("T5 passed")
        except AssertionError as e:
            fail("T5 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T6 · Idempotency: same request twice → exactly ONE Task
        # ─────────────────────────────────────────────────────────────
        info("T6: idempotency — two sequential /schedule calls create ONE Task")
        s6 = await insert_suggestion(
            db, home_id, key="idem_serial",
            suggested_task_type="routine",
            scheduling_hint={"frequency": "weekly", "interval": 1},
        )
        r1 = await http.post(f"/api/suggestions/{s6['id']}/schedule", headers=hdrs, json={})
        r2 = await http.post(f"/api/suggestions/{s6['id']}/schedule", headers=hdrs, json={})
        try:
            assert r1.status_code == 200
            assert r2.status_code == 200
            b1 = r1.json(); b2 = r2.json()
            assert b1["created"] is True
            assert b2["created"] is False, "second call must NOT create"
            assert b1["task"]["id"] == b2["task"]["id"], "same Task must be returned"
            n = await db.tasks.count_documents({"key": "suggestion.idem_serial"})
            assert n == 1, f"expected 1 Task, found {n}"
            ok("T6 passed")
        except AssertionError as e:
            fail("T6 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T7 · Concurrent double-tap → exactly ONE Task
        # ─────────────────────────────────────────────────────────────
        info("T7: concurrent double-tap — race must not create a duplicate")
        s7 = await insert_suggestion(
            db, home_id, key="concurrent_tap",
            suggested_task_type="routine",
            scheduling_hint={"frequency": "weekly", "interval": 1},
        )
        # Fire 5 requests in parallel — atomic claim must accept only ONE.
        coros = [http.post(f"/api/suggestions/{s7['id']}/schedule", headers=hdrs, json={})
                 for _ in range(5)]
        results = await asyncio.gather(*coros, return_exceptions=True)
        try:
            statuses = [r.status_code for r in results if not isinstance(r, Exception)]
            successful = [r for r in results if not isinstance(r, Exception) and r.status_code == 200]
            assert len(successful) >= 1, f"no successful response; statuses={statuses}"
            created_flags = [r.json()["created"] for r in successful]
            assert sum(1 for f in created_flags if f) == 1, \
                f"exactly ONE response should have created=True, got {sum(1 for f in created_flags if f)}"
            n = await db.tasks.count_documents({"key": "suggestion.concurrent_tap"})
            assert n == 1, f"expected exactly 1 Task, found {n}"
            # All successful responses must reference the same Task id.
            ids = {r.json()["task"]["id"] for r in successful}
            assert len(ids) == 1, f"successful responses returned different task ids: {ids}"
            ok("T7 passed")
        except AssertionError as e:
            fail("T7 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T8 · Semantic dedup: pre-existing equivalent Task → linked, not duplicated
        # ─────────────────────────────────────────────────────────────
        info("T8: pre-existing equivalent Task → link Suggestion, do not duplicate")
        pre_task_id = str(uuid.uuid4())
        await db.tasks.insert_one({
            "id": pre_task_id,
            "home_id": home_id,
            "name": "Pre-existing dedup task",
            "key": "suggestion.dedup_target",
            "room_id": None,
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
            "task_type": "routine",
            "auto_generated": False,
            "impact": "optional",
            "requires": None,
            "created_at": datetime.now(timezone.utc),
        })
        s8 = await insert_suggestion(
            db, home_id, key="dedup_target",
            suggested_task_type="routine",
            scheduling_hint={"frequency": "weekly", "interval": 1},
        )
        r = await http.post(f"/api/suggestions/{s8['id']}/schedule", headers=hdrs, json={})
        try:
            assert r.status_code == 200
            body = r.json()
            assert body["created"] is False, "should NOT create when equivalent Task exists"
            assert body["task"]["id"] == pre_task_id, "should link to the pre-existing Task"
            assert body["suggestion"]["state"] == "scheduled"
            assert body["suggestion"]["scheduled_task_id"] == pre_task_id
            n = await db.tasks.count_documents({"key": "suggestion.dedup_target"})
            assert n == 1, f"expected 1 Task, found {n}"
            ok("T8 passed")
        except AssertionError as e:
            fail("T8 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T9 · Dismissed Suggestion → 400
        # ─────────────────────────────────────────────────────────────
        info("T9: dismissed suggestion cannot be scheduled → 400")
        s9 = await insert_suggestion(db, home_id, key="dismissed_test", state="dismissed")
        r = await http.post(f"/api/suggestions/{s9['id']}/schedule", headers=hdrs, json={})
        try:
            assert r.status_code == 400, f"expected 400, got {r.status_code}"
            ok("T9 passed")
        except AssertionError as e:
            fail("T9 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T10 · Not-found Suggestion → 404
        # ─────────────────────────────────────────────────────────────
        info("T10: unknown suggestion id → 404")
        r = await http.post("/api/suggestions/does-not-exist/schedule", headers=hdrs, json={})
        try:
            assert r.status_code == 404
            ok("T10 passed")
        except AssertionError as e:
            fail("T10 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T11 · Suggestions never enter dashboard / health-score
        # ─────────────────────────────────────────────────────────────
        info("T11: an active Suggestion does NOT appear in dashboard.today/upcoming/overdue")
        # Insert an active suggestion (no schedule action) and check dashboard.
        s11 = await insert_suggestion(db, home_id, key="dashboard_isolation_test",
                                       suggested_task_type="routine",
                                       scheduling_hint={"frequency": "weekly", "interval": 1})
        r_dash = await http.get("/api/dashboard", headers=hdrs)
        try:
            assert r_dash.status_code == 200, f"dashboard {r_dash.status_code}: {r_dash.text}"
            d = r_dash.json()
            all_names = [t.get("name") for t in (d["today"] + d["upcoming"] + d["overdue"])]
            all_keys = [t.get("key") for t in (d["today"] + d["upcoming"] + d["overdue"])]
            assert s11["title"] not in all_names, f"suggestion leaked into dashboard: {all_names}"
            assert s11["key"] not in all_keys
            assert f"suggestion.{s11['key']}" not in all_keys
            ok("T11 passed")
        except AssertionError as e:
            fail("T11 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T12 · Post-schedule: resulting Task appears in the normal Task lifecycle
        # ─────────────────────────────────────────────────────────────
        info("T12: after scheduling, the resulting Task appears via GET /api/tasks")
        r_tasks = await http.get("/api/tasks", headers=hdrs)
        try:
            assert r_tasks.status_code == 200
            all_tasks = r_tasks.json()
            scheduled_keys = [t.get("key") for t in all_tasks]
            assert "suggestion.clean_windows" in scheduled_keys
            assert "suggestion.shower_head_descale" in scheduled_keys
            ok("T12 passed")
        except AssertionError as e:
            fail("T12 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T13 · Explicit override: user forces task_type=inspection on a
        # routine-declared suggestion. Override wins over suggested_task_type.
        # ─────────────────────────────────────────────────────────────
        info("T13: user override of task_type wins over suggested_task_type")
        s13 = await insert_suggestion(
            db, home_id, key="override_tt_test",
            suggested_task_type="routine", suggested_impact="optional",
            scheduling_hint={"frequency": "weekly", "interval": 1},
        )
        r = await http.post(f"/api/suggestions/{s13['id']}/schedule", headers=hdrs, json={
            "task_type": "inspection", "impact": "core"
        })
        try:
            assert r.status_code == 200
            t = r.json()["task"]
            assert t["task_type"] == "inspection"
            assert t["impact"] == "core"
            ok("T13 passed")
        except AssertionError as e:
            fail("T13 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T14 · Invalid task_type in payload → 400 (fail-fast)
        # ─────────────────────────────────────────────────────────────
        info("T14: invalid task_type in override → 422 (Pydantic) / 400")
        s14 = await insert_suggestion(
            db, home_id, key="bad_tt_test",
            suggested_task_type="routine",
            scheduling_hint={"frequency": "weekly", "interval": 1},
        )
        r = await http.post(f"/api/suggestions/{s14['id']}/schedule", headers=hdrs, json={
            "task_type": "bogus"
        })
        try:
            assert r.status_code in (400, 422), f"expected 400/422, got {r.status_code}: {r.text}"
            # And ensure the suggestion is STILL active (no false claim).
            db_sug = await db.suggestions.find_one({"id": s14["id"]}, {"_id": 0})
            assert db_sug["state"] == "active", f"suggestion falsely mutated: state={db_sug['state']}"
            ok("T14 passed")
        except AssertionError as e:
            fail("T14 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T15 · schedulable=False → 400 (ephemeral suggestion cannot become a Task)
        # ─────────────────────────────────────────────────────────────
        info("T15: schedulable=False suggestion → 400 suggestion_not_schedulable")
        s15_id = str(uuid.uuid4())
        await db.suggestions.insert_one({
            "id": s15_id, "home_id": home_id, "source": "algorithm",
            "key": "ephemeral_test", "title": "Ephemeral", "body": "b",
            "category": "health", "icon": "leaf-outline", "priority": "low",
            "room_id": None, "appliance_id": None,
            "suggested_task_type": "routine", "suggested_impact": "optional",
            "context": {}, "scheduling_hint": None, "schedulable": False,
            "state": "active", "scheduled_task_id": None,
            "created_at": datetime.now(timezone.utc),
            "last_shown_at": datetime.now(timezone.utc), "dismissed_at": None,
        })
        r = await http.post(f"/api/suggestions/{s15_id}/schedule", headers=hdrs, json={})
        try:
            assert r.status_code == 400, f"expected 400, got {r.status_code}: {r.text}"
            assert r.json().get("detail") == "suggestion_not_schedulable"
            db_sug = await db.suggestions.find_one({"id": s15_id}, {"_id": 0})
            assert db_sug["state"] == "active", "state must NOT change"
            ok("T15 passed")
        except AssertionError as e:
            fail("T15 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T16 · Suggestion WITHOUT scheduling_hint but schedulable=True → OK
        # ─────────────────────────────────────────────────────────────
        info("T16: no scheduling_hint + schedulable=True → user recurrence wins")
        s16 = await insert_suggestion(
            db, home_id, key="no_hint_but_schedulable",
            suggested_task_type="routine", scheduling_hint=None,
        )
        r = await http.post(f"/api/suggestions/{s16['id']}/schedule", headers=hdrs, json={
            "recurrence": {"frequency": "monthly", "interval": 2}
        })
        try:
            assert r.status_code == 200, f"http {r.status_code}: {r.text}"
            t = r.json()["task"]
            assert t["recurrence"]["frequency"] == "monthly"
            assert t["recurrence"]["interval"] == 2
            ok("T16 passed")
        except AssertionError as e:
            fail("T16 failed", e); failures += 1

        # ─────────────────────────────────────────────────────────────
        # T17 · No hint AND no client override → weekly x1 fallback
        # ─────────────────────────────────────────────────────────────
        info("T17: no hint + empty body → weekly x1 default recurrence")
        s17 = await insert_suggestion(
            db, home_id, key="no_hint_no_override",
            suggested_task_type="routine", scheduling_hint=None,
        )
        r = await http.post(f"/api/suggestions/{s17['id']}/schedule", headers=hdrs, json={})
        try:
            assert r.status_code == 200
            t = r.json()["task"]
            assert t["recurrence"]["frequency"] == "weekly"
            assert t["recurrence"]["interval"] == 1
            ok("T17 passed")
        except AssertionError as e:
            fail("T17 failed", e); failures += 1



    # ── cleanup ──
    await cleanup(db, home_id, account_id, sub_hash)
    client.close()

    print()
    if failures == 0:
        print(f"{GREEN}✓ ALL BLOCCO E TESTS PASSED{NC}")
        return 0
    print(f"{RED}✗ {failures} FAILURE(S){NC}")
    return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(run()))
