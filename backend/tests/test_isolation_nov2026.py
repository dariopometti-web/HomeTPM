"""Nov 2026 security hardening — isolation invariants.

Covers the four P0 fixes applied to backend/server.py:
  FIX 1  Whitelist is boundary-aware; /api/health-score is NOT exempted.
  FIX 2  _ScopedCollection fails CLOSED when no home scope is active.
  FIX 3  compute_health_score() refuses to run without active home scope.
  FIX 4  /api/debug/overdue-breakdown is strictly scoped and no longer
         counts tasks on other homes of the same account.

These tests run against the live backend (localhost:8001) via HTTP so they
exercise the real ASGI middleware stack and whitelist resolution.

Run:
    cd /app/backend && python -m pytest tests/test_isolation_nov2026.py -v
"""
from __future__ import annotations
import asyncio, os, sys, uuid, hashlib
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


# ─────────────────────────────────────────────────────────────────────────
# helpers
# ─────────────────────────────────────────────────────────────────────────

def _now():
    return datetime.now(timezone.utc)


async def _mint_user(label: str, with_tasks_offset_days: list[int] | None = None):
    """Create account + home + membership + seed tasks. Returns (token, home_id, account_id)."""
    from auth_module import issue_access_token
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    account_id = str(uuid.uuid4())
    home_id = str(uuid.uuid4())
    n = _now()
    today_start = n.replace(hour=0, minute=0, second=0, microsecond=0)
    sub_hash = hashlib.sha256(f"iso-{label}-{account_id}".encode()).hexdigest()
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
    for off in (with_tasks_offset_days or []):
        await db.tasks.insert_one({
            "id": uuid.uuid4().hex, "home_id": home_id,
            "name": f"task-{label}-{off}",
            "next_due": today_start + timedelta(days=off),
            "impact": "core", "category": "cleaning", "task_type": "routine",
            "created_at": n,
        })
    client.close()
    return issue_access_token(account_id, home_id), home_id, account_id


async def _cleanup_user(home_id: str, account_id: str):
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    for col in ["tasks", "rooms", "appliances", "completions", "home_insights"]:
        await db[col].delete_many({"home_id": home_id})
    await db.homes.delete_one({"id": home_id})
    await db.home_memberships.delete_many({"account_id": account_id})
    await db.accounts.delete_one({"id": account_id})
    client.close()


# ─────────────────────────────────────────────────────────────────────────
# FIX 1 — whitelist boundary-aware
# ─────────────────────────────────────────────────────────────────────────

def test_fix1_health_score_requires_auth():
    """/api/health-score must NOT be exempted by the whitelist anymore.

    Previously `path.startswith("/api/health")` let it through unauth'd.
    """
    async def _go():
        async with httpx.AsyncClient() as c:
            r = await c.get(f"{BASE}/api/health-score")
        assert r.status_code == 401, f"expected 401 for unauth; got {r.status_code} {r.text}"
    asyncio.run(_go())


def test_fix1_debug_overdue_requires_auth():
    async def _go():
        async with httpx.AsyncClient() as c:
            r = await c.get(f"{BASE}/api/debug/overdue-breakdown")
        assert r.status_code == 401
    asyncio.run(_go())


def test_fix1_apple_auth_still_open():
    """/api/auth/* must remain non-authenticated (login/refresh bootstrap)."""
    async def _go():
        async with httpx.AsyncClient() as c:
            # No bearer. Should NOT hit the "authentication required" 401.
            # Either it goes through to the handler (any 4xx/5xx) or returns
            # a 405 for wrong verb, but NEVER a middleware 401.
            r = await c.get(f"{BASE}/api/auth/me")
            # /me would need auth too (handler-level), so expect 401 but it
            # must come from the HANDLER semantics, not the middleware's
            # "authentication required" string.
            body = r.text
        assert "authentication required" not in body, body
    asyncio.run(_go())


def test_fix1_weather_search_still_open():
    async def _go():
        async with httpx.AsyncClient() as c:
            r = await c.get(f"{BASE}/api/weather/search", params={"q": "roma"})
        # 200 or 4xx from the handler, but middleware must not 401.
        assert r.status_code != 401 or "authentication required" not in r.text
    asyncio.run(_go())


def test_fix1_weather_generic_now_protected():
    """/api/weather (NOT /api/weather/search) MUST now require auth —
    the old whitelist left it exposed because of prefix-match."""
    async def _go():
        async with httpx.AsyncClient() as c:
            r = await c.get(f"{BASE}/api/weather")
        assert r.status_code in (401, 404), f"expected 401/404; got {r.status_code}"
    asyncio.run(_go())


# ─────────────────────────────────────────────────────────────────────────
# FIX 2 — _ScopedCollection fails CLOSED (unit-level, no HTTP)
# ─────────────────────────────────────────────────────────────────────────

def test_fix2_scoped_find_without_home_raises():
    import server
    async def _go():
        with pytest.raises(server.ScopeMissingError):
            # No _current_home_id set in this coroutine's ContextVar.
            await server.db.tasks.find_one({"id": "nope"})
    asyncio.run(_go())


def test_fix2_scoped_insert_without_home_raises():
    import server
    async def _go():
        with pytest.raises(server.ScopeMissingError):
            await server.db.tasks.insert_one({"id": uuid.uuid4().hex, "name": "x"})
    asyncio.run(_go())


def test_fix2_scoped_aggregate_without_home_raises():
    import server
    async def _go():
        with pytest.raises(server.ScopeMissingError):
            await server.db.tasks.aggregate([]).to_list(1)
    asyncio.run(_go())


def test_fix2_unscoped_raw_db_unaffected():
    """Non-scoped collections (accounts, sessions, home_memberships,
    homes) MUST remain usable with no active home scope — only the
    scoped collections fail closed."""
    import server
    async def _go():
        # home_memberships is NOT in SCOPED_COLLECTIONS → raw access OK.
        n = await server._raw_db.home_memberships.count_documents({})
        assert n >= 0
    asyncio.run(_go())


# ─────────────────────────────────────────────────────────────────────────
# FIX 3 — /api/health-score reads ONLY the current home
# ─────────────────────────────────────────────────────────────────────────

def test_fix3_health_score_is_strictly_scoped():
    async def _go():
        a_tok, a_home, a_acc = await _mint_user("A", with_tasks_offset_days=[-20, -20, -20, -20])  # 4 overdue
        b_tok, b_home, b_acc = await _mint_user("B", with_tasks_offset_days=[+5])                  # 0 overdue
        try:
            async with httpx.AsyncClient() as c:
                ra = await c.get(f"{BASE}/api/health-score", headers={"Authorization": f"Bearer {a_tok}"})
                rb = await c.get(f"{BASE}/api/health-score", headers={"Authorization": f"Bearer {b_tok}"})
            assert ra.status_code == 200, ra.text
            assert rb.status_code == 200, rb.text
            a = ra.json(); b = rb.json()
            # A sees its 4 overdue. B sees 0 — zero bleed-through.
            assert a["breakdown"]["overdue"]["count"] == 4, a
            assert b["breakdown"]["overdue"]["count"] == 0, b
            assert a["score"] != b["score"]
        finally:
            await _cleanup_user(a_home, a_acc)
            await _cleanup_user(b_home, b_acc)
    asyncio.run(_go())


def test_fix3_health_score_rejects_invalid_token():
    async def _go():
        async with httpx.AsyncClient() as c:
            r = await c.get(f"{BASE}/api/health-score",
                            headers={"Authorization": "Bearer not.a.jwt"})
        assert r.status_code in (401, 403)
    asyncio.run(_go())


def test_fix3_health_score_rejects_token_without_home_membership():
    """A JWT referencing a home that is NOT in home_memberships MUST be
    rejected with 403 (middleware's `Not a member of this home`)."""
    from auth_module import issue_access_token
    async def _go():
        # Fabricate a token with a totally fake home_id — the account
        # exists but has no membership for THAT home.
        a_tok, a_home, a_acc = await _mint_user("GHOST", with_tasks_offset_days=[+5])
        try:
            bad_tok = issue_access_token(a_acc, "nonexistent-home-" + uuid.uuid4().hex)
            async with httpx.AsyncClient() as c:
                r = await c.get(f"{BASE}/api/health-score",
                                headers={"Authorization": f"Bearer {bad_tok}"})
            assert r.status_code == 403, r.text
        finally:
            await _cleanup_user(a_home, a_acc)
    asyncio.run(_go())


# ─────────────────────────────────────────────────────────────────────────
# FIX 4 — debug endpoint is strictly scoped
# ─────────────────────────────────────────────────────────────────────────

def test_fix4_debug_endpoint_scoped_only_to_current_home():
    async def _go():
        a_tok, a_home, a_acc = await _mint_user("A4", with_tasks_offset_days=[-10, -10])
        b_tok, b_home, b_acc = await _mint_user("B4", with_tasks_offset_days=[+5, +5, +5])
        try:
            async with httpx.AsyncClient() as c:
                ra = await c.get(f"{BASE}/api/debug/overdue-breakdown",
                                 headers={"Authorization": f"Bearer {a_tok}"})
                rb = await c.get(f"{BASE}/api/debug/overdue-breakdown",
                                 headers={"Authorization": f"Bearer {b_tok}"})
            assert ra.status_code == 200, ra.text
            assert rb.status_code == 200, rb.text
            a = ra.json(); b = rb.json()
            # Each user sees ONLY their own home's totals.
            assert a["scope"]["active_home_id"] == a_home
            assert b["scope"]["active_home_id"] == b_home
            assert a["home"]["total_tasks"] == 2, a
            assert b["home"]["total_tasks"] == 3, b
            # The old `tasks_per_home_for_this_account` cross-home list
            # MUST be gone from the response.
            assert "tasks_per_home_for_this_account" not in a["scope"]
            assert "tasks_without_home_id_global" not in a["scope"]
        finally:
            await _cleanup_user(a_home, a_acc)
            await _cleanup_user(b_home, b_acc)
    asyncio.run(_go())


def test_fix4_debug_endpoint_shows_only_caller_memberships():
    """Membership enumeration MUST remain tied to the auth account.
    Account A can only see A's memberships, never B's."""
    async def _go():
        a_tok, a_home, a_acc = await _mint_user("A5", with_tasks_offset_days=[+5])
        b_tok, b_home, b_acc = await _mint_user("B5", with_tasks_offset_days=[+5])
        try:
            async with httpx.AsyncClient() as c:
                ra = await c.get(f"{BASE}/api/debug/overdue-breakdown",
                                 headers={"Authorization": f"Bearer {a_tok}"})
            a = ra.json()
            home_ids = {m["home_id"] for m in a["scope"]["account_memberships"]}
            assert home_ids == {a_home}, home_ids
            assert b_home not in home_ids
        finally:
            await _cleanup_user(a_home, a_acc)
            await _cleanup_user(b_home, b_acc)
    asyncio.run(_go())
