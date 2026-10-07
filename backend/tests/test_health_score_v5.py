"""Health Score V5 — scenario tests (Oct 2026).

Run:
    cd /app/backend && python -m pytest tests/test_health_score_v5.py -v
"""
from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")
sys.path.insert(0, "/app/backend")

from motor.motor_asyncio import AsyncIOMotorClient

MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")


def _now():
    return datetime.now(timezone.utc)


def _fresh_home_id() -> str:
    return f"health-v5-{uuid.uuid4().hex[:8]}"


async def _add_task(db, home_id: str, *, days_offset: int, impact: str = "core", category: str = "cleaning") -> str:
    tid = uuid.uuid4().hex
    # Anchor to today_start so (today_start - next_due).days is exactly
    # |days_offset| regardless of the current wall-clock time.
    n = _now()
    today_start = n.replace(hour=0, minute=0, second=0, microsecond=0)
    if days_offset < 0:
        nd = today_start + timedelta(days=days_offset)        # strictly N days ago at 00:00
    else:
        nd = today_start + timedelta(days=days_offset, hours=12)  # future, mid-day
    await db.tasks.insert_one({
        "id": tid, "home_id": home_id,
        "name": f"task-{tid[:6]}",
        "next_due": nd,
        "impact": impact,
        "category": category,
        "task_type": "routine",
        "created_at": n,
    })
    return tid


async def _add_insight(db, home_id: str, *, type_: str, priority: str = "medium",
                       task_id: str | None = None, reason_code: str = "unit_test"):
    await db.home_insights.insert_one({
        "id": uuid.uuid4().hex, "home_id": home_id,
        "identity": uuid.uuid4().hex,
        "type": type_, "priority": priority,
        "reason_code": reason_code,
        "state": "active",
        "task_id": task_id,
        "created_at": _now(), "updated_at": _now(),
    })


async def _add_room(db, home_id: str):
    await db.rooms.insert_one({"id": uuid.uuid4().hex, "home_id": home_id, "name": "r", "created_at": _now()})


async def _add_appliance(db, home_id: str):
    await db.appliances.insert_one({"id": uuid.uuid4().hex, "home_id": home_id,
                                    "name": "a", "category_key": "ac",
                                    "qr_token": uuid.uuid4().hex, "created_at": _now()})


async def _run_scenario(seed_coro):
    """Create fresh home + mongo client (bound to the current event loop), seed, compute."""
    import server
    home_id = _fresh_home_id()
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    try:
        # Point server's own `_raw_db` at this loop's client so the engine
        # uses the SAME event loop as the test (fixes "attached to a
        # different loop" from the module-level motor client).
        orig_raw = server._raw_db
        orig_scoped = server.db
        server._raw_db = db
        server.db = server._ScopedDB(db)
        tok = server._current_home_id.set(home_id)
        try:
            await seed_coro(db, home_id)
            return await server.compute_health_score()
        finally:
            server._current_home_id.reset(tok)
            server._raw_db = orig_raw
            server.db = orig_scoped
    finally:
        client.close()


# ── Scenarios ──────────────────────────────────────────────────────────────

def test_learning_empty_home():
    async def seed(db, hid): return None
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] is None
    assert r["status"] == "learning"
    assert r["score_null"] is True
    assert r["is_new_user"] is True
    assert r["version"] == "v5"


def test_learning_rooms_appliances_no_core():
    async def seed(db, hid):
        await _add_room(db, hid)
        await _add_appliance(db, hid)
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] is None
    assert r["status"] == "learning"


def test_core_future_only_is_100():
    async def seed(db, hid):
        await _add_task(db, hid, days_offset=+5)
        await _add_task(db, hid, days_offset=+10)
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 100
    assert r["status"] == "healthy"
    assert r["breakdown"]["overdue"]["count"] == 0


def test_one_core_1d():
    async def seed(db, hid): await _add_task(db, hid, days_offset=-1)
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 98
    assert r["status"] == "healthy"
    assert r["breakdown"]["overdue"]["by_severity"]["1d"] == 1


def test_one_core_5d():
    async def seed(db, hid): await _add_task(db, hid, days_offset=-5)
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 90
    assert r["status"] == "healthy"


def test_one_core_20d_is_attention():
    async def seed(db, hid): await _add_task(db, hid, days_offset=-20)
    r = asyncio.run(_run_scenario(seed))
    assert r["status"] == "attention", f"score={r['score']}"
    assert r["score"] < 75
    assert r["breakdown"]["overdue"]["by_severity"]["15plus"] == 1


def test_multi_overdue_mix_attention():
    async def seed(db, hid):
        for _ in range(3): await _add_task(db, hid, days_offset=-2)
        await _add_task(db, hid, days_offset=-8)
        await _add_task(db, hid, days_offset=-15)
    r = asyncio.run(_run_scenario(seed))
    assert r["status"] == "attention", f"score={r['score']}"
    assert r["breakdown"]["overdue"]["count"] == 5


def test_seven_core_15plus_critical():
    async def seed(db, hid):
        for _ in range(7): await _add_task(db, hid, days_offset=-20)
    r = asyncio.run(_run_scenario(seed))
    assert r["status"] == "critical", f"score={r['score']}"
    assert r["breakdown"]["overdue"]["deep_neglect_bump"] == 10
    assert r["breakdown"]["overdue"]["penalty"] <= 85.0


def test_one_insight_medium():
    async def seed(db, hid):
        await _add_task(db, hid, days_offset=+5)
        await _add_insight(db, hid, type_="maintenance_question", priority="medium")
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 94
    assert r["status"] == "healthy"
    assert r["breakdown"]["insights"]["by_priority"]["medium"] == 1


def test_one_insight_high():
    async def seed(db, hid):
        await _add_task(db, hid, days_offset=+5)
        await _add_insight(db, hid, type_="maintenance_question", priority="high")
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 82
    assert r["status"] == "healthy"


def test_overdue_plus_high_insight_is_attention():
    async def seed(db, hid):
        await _add_task(db, hid, days_offset=-4)
        await _add_task(db, hid, days_offset=-4)
        await _add_insight(db, hid, type_="maintenance_question", priority="high")
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 66
    assert r["status"] == "attention"


def test_enrichment_only_does_not_penalise():
    async def seed(db, hid):
        await _add_task(db, hid, days_offset=+5)
        for _ in range(5):
            await _add_insight(db, hid, type_="appliance_enrichment", priority="low", reason_code="appliance_missing_brand")
        await _add_insight(db, hid, type_="home_observation", priority="low", reason_code="welcome_watching")
        await _add_insight(db, hid, type_="home_observation", priority="medium", reason_code="bad_air_quality")
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 100
    assert r["breakdown"]["insights"]["count"] == 0


def test_legacy_is_suggestion_excluded():
    """Legacy `is_suggestion=True` task docs must NOT count as CORE overdue."""
    async def seed(db, hid):
        await _add_task(db, hid, days_offset=+5)
        for _ in range(10):
            tid = uuid.uuid4().hex
            n = _now()
            today_start = n.replace(hour=0, minute=0, second=0, microsecond=0)
            await db.tasks.insert_one({
                "id": tid, "home_id": hid, "name": f"sug-{tid[:4]}",
                "next_due": today_start - timedelta(days=20),
                "impact": "core", "category": "cleaning", "task_type": "routine",
                "is_suggestion": True,
                "created_at": n,
            })
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 100
    assert r["breakdown"]["overdue"]["count"] == 0


def test_stale_next_due_excluded():
    """A completed task whose next_due was never advanced is NOT overdue."""
    async def seed(db, hid):
        tid = uuid.uuid4().hex
        n = _now()
        today_start = n.replace(hour=0, minute=0, second=0, microsecond=0)
        await db.tasks.insert_one({
            "id": tid, "home_id": hid, "name": "clean",
            "next_due": today_start - timedelta(days=5),
            "last_completed_at": today_start - timedelta(days=2),
            "impact": "core", "category": "cleaning", "task_type": "routine",
            "created_at": n,
        })
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 100
    assert r["breakdown"]["overdue"]["count"] == 0
    assert r["breakdown"]["excluded"]["stale_next_due_dropped"] == 1


def test_duplicate_appliance_key_deduped():
    """Two CORE tasks sharing (appliance_id, key) collapse to one."""
    async def seed(db, hid):
        aid = uuid.uuid4().hex
        n = _now()
        today_start = n.replace(hour=0, minute=0, second=0, microsecond=0)
        base = {
            "home_id": hid, "name": "ac filter",
            "next_due": today_start - timedelta(days=10),
            "impact": "core", "category": "maintenance", "task_type": "maintenance",
            "appliance_id": aid, "key": "ac_filter_monthly",
        }
        await db.tasks.insert_one({**base, "id": uuid.uuid4().hex,
                                   "created_at": n - timedelta(days=60)})
        await db.tasks.insert_one({**base, "id": uuid.uuid4().hex,
                                   "created_at": n - timedelta(days=5)})
    r = asyncio.run(_run_scenario(seed))
    assert r["breakdown"]["overdue"]["count"] == 1
    assert r["breakdown"]["excluded"]["duplicates_dropped"] == 1


def test_archived_deleted_status_excluded():
    """Tasks flagged archived/deleted or with inactive status are excluded."""
    async def seed(db, hid):
        await _add_task(db, hid, days_offset=+5)
        n = _now()
        today_start = n.replace(hour=0, minute=0, second=0, microsecond=0)
        for flag in [{"archived": True}, {"deleted": True},
                     {"deleted_at": n}, {"status": "archived"}, {"state": "disabled"}]:
            await db.tasks.insert_one({
                "id": uuid.uuid4().hex, "home_id": hid, "name": "x",
                "next_due": today_start - timedelta(days=30),
                "impact": "core", "category": "cleaning", "task_type": "routine",
                "created_at": n, **flag,
            })
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 100
    assert r["breakdown"]["overdue"]["count"] == 0



def test_frequency_review_does_not_penalise():
    async def seed(db, hid):
        await _add_task(db, hid, days_offset=+5)
        for _ in range(3):
            await _add_insight(db, hid, type_="frequency_review", priority="medium", reason_code="task_postponed_often")
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 100


def test_optional_overdue_does_not_penalise():
    async def seed(db, hid):
        await _add_task(db, hid, days_offset=+5)
        for _ in range(10):
            await _add_task(db, hid, days_offset=-30, impact="optional")
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 100
    assert r["breakdown"]["overdue"]["count"] == 0


def test_catastrophic_clamps_to_zero():
    async def seed(db, hid):
        for _ in range(7): await _add_task(db, hid, days_offset=-30)
        for _ in range(3):
            await _add_insight(db, hid, type_="maintenance_question", priority="high")
        for _ in range(2):
            await _add_insight(db, hid, type_="seasonal_preparation", priority="medium")
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 0
    assert r["status"] == "critical"


def test_insight_pointing_to_overdue_task_is_suppressed():
    async def seed(db, hid):
        tid = await _add_task(db, hid, days_offset=-5)
        await _add_insight(db, hid, type_="maintenance_question", priority="high", task_id=tid)
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 90
    assert r["breakdown"]["insights"]["suppressed_by_overdue"] == 1
    assert r["breakdown"]["insights"]["count"] == 0


def test_no_consistency_bonus():
    async def seed(db, hid):
        tid = await _add_task(db, hid, days_offset=+5)
        for i in range(10):
            await db.completions.insert_one({
                "id": uuid.uuid4().hex, "home_id": hid,
                "task_id": tid, "completed_at": _now() - timedelta(hours=i),
            })
    r = asyncio.run(_run_scenario(seed))
    assert r["score"] == 100
    assert r["breakdown"]["consistency"]["bonus"] == 0.0
    assert r["breakdown"]["consistency"]["streak"] == 0
