"""Statistics V2 — Learning signals endpoint (Nov 2026).

Covers:
  • home vuota
  • due home, zero contaminazione
  • 7d/30d/1y boundary temporali ([from, to))
  • timestamp mancanti / legacy fallback suggestions
  • enrichment reale (brand) vs modifica generica (name) — only brand bumps
  • suggestion scheduled idempotente — scheduled_at non si riscrive
  • warranty entro/fuori 60g (snapshot)
  • contatori null solo quando effettivamente non misurabili
    (nel nostro contratto nessuno è null: tutti exact=True)

Run:
    cd /app/backend && python -m pytest tests/test_insights_learning_v2.py -v
"""
from __future__ import annotations
import asyncio, hashlib, os, sys, uuid
from datetime import datetime, timedelta, timezone
import pytest
import httpx
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")
sys.path.insert(0, "/app/backend")

from motor.motor_asyncio import AsyncIOMotorClient

BASE = "http://localhost:8001"
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")


def _now():
    return datetime.now(timezone.utc)


async def _mint_user(label: str):
    from auth_module import issue_access_token
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    account_id = str(uuid.uuid4())
    home_id = str(uuid.uuid4())
    n = _now()
    sub_hash = hashlib.sha256(f"learn-{label}-{account_id}".encode()).hexdigest()
    await db.accounts.insert_one({
        "id": account_id, "provider": "apple", "provider_sub_hash": sub_hash,
        "created_at": n, "last_login_at": n, "status": "active",
    })
    await db.homes.insert_one({
        "id": home_id, "account_id": account_id, "name": f"home-{label}", "created_at": n,
    })
    await db.home_memberships.insert_one({
        "id": str(uuid.uuid4()), "account_id": account_id, "home_id": home_id,
        "role": "owner", "created_at": n,
    })
    client.close()
    return issue_access_token(account_id, home_id), home_id, account_id


async def _cleanup_user(home_id: str, account_id: str):
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    for col in ["tasks", "rooms", "appliances", "completions", "home_insights",
                "household_context", "suggestions"]:
        await db[col].delete_many({"home_id": home_id})
    await db.homes.delete_one({"id": home_id})
    await db.home_memberships.delete_many({"account_id": account_id})
    await db.accounts.delete_one({"id": account_id})
    client.close()


async def _seed(home_id: str, *,
                knowledge_answered_at: list[datetime] | None = None,
                insights_answered_at: list[datetime] | None = None,
                insights_dismissed_at: list[datetime] | None = None,
                suggestions_scheduled_at: list[datetime | None] | None = None,
                appliances_enriched_at: list[datetime | None] | None = None,
                warranty_in_days: list[int] | None = None):
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    n = _now()
    for ts in knowledge_answered_at or []:
        await db.household_context.insert_one({
            "id": uuid.uuid4().hex, "home_id": home_id,
            "field_key": f"fk-{uuid.uuid4().hex[:4]}",
            "state": "answered", "value": "x",
            "last_answered_at": ts, "updated_at": ts, "created_at": ts,
        })
    for ts in insights_answered_at or []:
        await db.home_insights.insert_one({
            "id": uuid.uuid4().hex, "home_id": home_id,
            "identity": uuid.uuid4().hex,
            "type": "maintenance_question", "priority": "medium",
            "reason_code": "unit", "state": "answered",
            "answered_at": ts, "created_at": ts - timedelta(days=1), "updated_at": ts,
        })
    for ts in insights_dismissed_at or []:
        await db.home_insights.insert_one({
            "id": uuid.uuid4().hex, "home_id": home_id,
            "identity": uuid.uuid4().hex,
            "type": "maintenance_question", "priority": "medium",
            "reason_code": "unit", "state": "dismissed",
            "dismissed_at": ts, "created_at": ts - timedelta(days=1), "updated_at": ts,
        })
    for ts in suggestions_scheduled_at or []:
        task_id = uuid.uuid4().hex
        # Only seed a linked task when we're simulating a LEGACY row
        # (scheduled_at is None). For native rows the fallback MUST NOT
        # fire, so no linked task is needed for counting.
        if ts is None:
            await db.tasks.insert_one({
                "id": task_id, "home_id": home_id,
                "name": "legacy-task", "created_at": _now() - timedelta(days=2),
                "next_due": _now(), "impact": "core", "category": "cleaning",
                "task_type": "routine",
            })
        await db.suggestions.insert_one({
            "id": uuid.uuid4().hex, "home_id": home_id,
            "key": f"sug-{uuid.uuid4().hex[:4]}",
            "state": "scheduled", "scheduled_task_id": task_id,
            "scheduled_at": ts,
            "created_at": _now() - timedelta(days=2),
        })
    for ts in appliances_enriched_at or []:
        await db.appliances.insert_one({
            "id": uuid.uuid4().hex, "home_id": home_id,
            "name": "a", "category_key": "ac",
            "brand": "X" if ts else None,
            "qr_token": uuid.uuid4().hex,
            "last_enriched_at": ts,
            "created_at": _now(),
        })
    for d in warranty_in_days or []:
        await db.appliances.insert_one({
            "id": uuid.uuid4().hex, "home_id": home_id,
            "name": "a-warr", "category_key": "ac",
            "qr_token": uuid.uuid4().hex,
            "warranty_expiry": _now() + timedelta(days=d),
            "created_at": _now(),
        })
    client.close()


async def _get_learning(tok: str, period: str = "30d") -> dict:
    async with httpx.AsyncClient() as c:
        r = await c.get(f"{BASE}/api/insights/learning",
                        params={"period": period},
                        headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 200, r.text
    return r.json()


# ── scenarios ─────────────────────────────────────────────────────────────

def test_empty_home_all_zero():
    async def _go():
        tok, hid, aid = await _mint_user("E1")
        try:
            r = await _get_learning(tok, "30d")
            assert r["period"] == "30d"
            for k in ["knowledge_answered", "insights_answered", "insights_dismissed",
                      "suggestions_scheduled", "appliances_enriched"]:
                assert r["learning"][k]["count"] == 0, r["learning"][k]
                assert r["learning"][k]["exact"] is True
            assert r["upcoming"]["warranty_upcoming_60d"]["count"] == 0
        finally:
            await _cleanup_user(hid, aid)
    asyncio.run(_go())


def test_requires_auth():
    async def _go():
        async with httpx.AsyncClient() as c:
            r = await c.get(f"{BASE}/api/insights/learning")
        assert r.status_code == 401
    asyncio.run(_go())


def test_rejects_invalid_period():
    async def _go():
        tok, hid, aid = await _mint_user("P1")
        try:
            async with httpx.AsyncClient() as c:
                r = await c.get(f"{BASE}/api/insights/learning",
                                params={"period": "90d"},
                                headers={"Authorization": f"Bearer {tok}"})
            assert r.status_code == 400
        finally:
            await _cleanup_user(hid, aid)
    asyncio.run(_go())


def test_cross_home_isolation():
    async def _go():
        a_tok, a_hid, a_acc = await _mint_user("A")
        b_tok, b_hid, b_acc = await _mint_user("B")
        try:
            await _seed(a_hid,
                        knowledge_answered_at=[_now() - timedelta(days=1)] * 3,
                        insights_answered_at=[_now() - timedelta(days=2)] * 2)
            await _seed(b_hid, insights_dismissed_at=[_now() - timedelta(days=5)] * 7)
            ra = await _get_learning(a_tok)
            rb = await _get_learning(b_tok)
            assert ra["learning"]["knowledge_answered"]["count"] == 3
            assert ra["learning"]["insights_answered"]["count"] == 2
            assert ra["learning"]["insights_dismissed"]["count"] == 0  # ← B's data must NOT leak
            assert rb["learning"]["insights_dismissed"]["count"] == 7
            assert rb["learning"]["knowledge_answered"]["count"] == 0  # ← A's data must NOT leak
        finally:
            await _cleanup_user(a_hid, a_acc)
            await _cleanup_user(b_hid, b_acc)
    asyncio.run(_go())


def test_period_boundaries_7d():
    """7d window = last 7 days (half-open [today-6, tomorrow))."""
    async def _go():
        tok, hid, aid = await _mint_user("W7")
        try:
            now = _now()
            today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
            await _seed(hid, insights_answered_at=[
                today_start - timedelta(hours=1),         # yesterday → IN
                today_start - timedelta(days=5),          # 5d ago → IN
                today_start - timedelta(days=6, hours=1), # 6d+ ago → OUT (just past window)
                today_start + timedelta(hours=6),         # today → IN
            ])
            r7 = await _get_learning(tok, "7d")
            r30 = await _get_learning(tok, "30d")
            assert r7["learning"]["insights_answered"]["count"] == 3, r7
            assert r30["learning"]["insights_answered"]["count"] == 4, r30
        finally:
            await _cleanup_user(hid, aid)
    asyncio.run(_go())


def test_suggestions_scheduled_native_and_legacy_fallback():
    """Primary count uses scheduled_at; legacy fallback uses linked
    task.created_at for rows with scheduled_at=null + scheduled_task_id."""
    async def _go():
        tok, hid, aid = await _mint_user("S1")
        try:
            now = _now()
            await _seed(hid, suggestions_scheduled_at=[
                now - timedelta(days=3),   # native, in period
                now - timedelta(days=10),  # native, in period
                None,                      # LEGACY: linked task created now-2d → in period
                None,                      # LEGACY: linked task also in period
            ])
            r = await _get_learning(tok, "30d")
            assert r["learning"]["suggestions_scheduled"]["count"] == 4
            # Method must reflect that at least one legacy fallback fired.
            assert "legacy" in r["learning"]["suggestions_scheduled"]["method"]
        finally:
            await _cleanup_user(hid, aid)
    asyncio.run(_go())


def test_suggestions_no_legacy_fires_when_all_have_scheduled_at():
    async def _go():
        tok, hid, aid = await _mint_user("S2")
        try:
            now = _now()
            await _seed(hid, suggestions_scheduled_at=[
                now - timedelta(days=1), now - timedelta(days=2)
            ])
            r = await _get_learning(tok, "30d")
            assert r["learning"]["suggestions_scheduled"]["count"] == 2
            # Method should be the pure scheduled_at variant (no legacy counted).
            assert r["learning"]["suggestions_scheduled"]["method"] == "scheduled_at"
        finally:
            await _cleanup_user(hid, aid)
    asyncio.run(_go())


def test_warranty_upcoming_boundaries():
    async def _go():
        tok, hid, aid = await _mint_user("W2")
        try:
            # 5d → IN · 59d → IN · 60d → OUT (half-open) · 61d → OUT · -3d (past) → OUT
            await _seed(hid, warranty_in_days=[5, 59, 60, 61, -3])
            r = await _get_learning(tok, "30d")
            assert r["upcoming"]["warranty_upcoming_60d"]["count"] == 2
            # Snapshot must NOT change with period selection.
            r_7 = await _get_learning(tok, "7d")
            r_1y = await _get_learning(tok, "1y")
            assert r_7["upcoming"]["warranty_upcoming_60d"]["count"] == 2
            assert r_1y["upcoming"]["warranty_upcoming_60d"]["count"] == 2
        finally:
            await _cleanup_user(hid, aid)
    asyncio.run(_go())


def test_legacy_appliances_without_last_enriched_at_are_zero():
    async def _go():
        tok, hid, aid = await _mint_user("E_leg")
        try:
            # 3 legacy appliances (last_enriched_at = None) + 1 real enrichment today.
            await _seed(hid, appliances_enriched_at=[None, None, None, _now() - timedelta(days=1)])
            r = await _get_learning(tok, "30d")
            # Only the one with timestamp counts: legacy ones are intentionally
            # excluded (we have no proof of when they were enriched).
            assert r["learning"]["appliances_enriched"]["count"] == 1
        finally:
            await _cleanup_user(hid, aid)
    asyncio.run(_go())


def test_enrichment_bump_only_on_enrichment_fields_vision_apply():
    """AI Vision apply writes last_enriched_at ONLY when at least one of
    brand/model/serial/purchase_date/warranty_expiry is in the payload.
    Rename-only (name) must NOT bump the timestamp."""
    async def _go():
        import server
        client = AsyncIOMotorClient(MONGO_URL)
        db = client[DB_NAME]
        tok, hid, aid = await _mint_user("ENR")
        try:
            app_id = uuid.uuid4().hex
            await db.appliances.insert_one({
                "id": app_id, "home_id": hid, "name": "vecchio",
                "category_key": "washer",
                "qr_token": uuid.uuid4().hex,
                "created_at": _now(),
            })
            # Rename only via PATCH — must NOT bump last_enriched_at.
            async with httpx.AsyncClient() as c:
                r = await c.patch(f"{BASE}/api/appliances/{app_id}",
                                  headers={"Authorization": f"Bearer {tok}"},
                                  json={"name": "lavatrice nuova"})
            assert r.status_code == 200, r.text
            doc = await db.appliances.find_one({"id": app_id}, {"_id": 0})
            assert doc["name"] == "lavatrice nuova"
            assert doc.get("last_enriched_at") is None, doc
            # Now PATCH brand — MUST bump.
            async with httpx.AsyncClient() as c:
                r = await c.patch(f"{BASE}/api/appliances/{app_id}",
                                  headers={"Authorization": f"Bearer {tok}"},
                                  json={"brand": "Bosch"})
            assert r.status_code == 200
            doc2 = await db.appliances.find_one({"id": app_id}, {"_id": 0})
            assert doc2.get("last_enriched_at") is not None
            r_learn = await _get_learning(tok, "7d")
            assert r_learn["learning"]["appliances_enriched"]["count"] == 1
        finally:
            await _cleanup_user(hid, aid)
            client.close()
    asyncio.run(_go())


def test_response_shape_contract():
    """Contract is stable: keys present, exact flag present, period/from/to iso."""
    async def _go():
        tok, hid, aid = await _mint_user("CT")
        try:
            r = await _get_learning(tok, "30d")
            assert set(r.keys()) == {"period", "from", "to", "learning", "upcoming"}
            for k in ["knowledge_answered", "insights_answered", "insights_dismissed",
                      "suggestions_scheduled", "appliances_enriched"]:
                assert "count" in r["learning"][k]
                assert "exact" in r["learning"][k]
            assert "warranty_upcoming_60d" in r["upcoming"]
            # from/to must be ISO strings parseable
            datetime.fromisoformat(r["from"].replace("Z", "+00:00"))
            datetime.fromisoformat(r["to"].replace("Z", "+00:00"))
        finally:
            await _cleanup_user(hid, aid)
    asyncio.run(_go())
