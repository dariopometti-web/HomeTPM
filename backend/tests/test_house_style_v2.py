"""House Style V2 — "preferenza non vincolante" (Nov 2026).

Verifica le invarianti dichiarate dalla spec HomeTPM 1.1 per lo stile della
casa:

  1. I quattro profili canonici vengono normalizzati correttamente e il
     mapping legacy (``relax``/``premium``) resta valido.
  2. ``recurrence_for_impact`` applica il moltiplicatore SOLO ai preset
     ``impact == "optional"``. Per CORE e manutenzioni restituisce la
     recurrence catalogo intatta (solo normalizzazione di forma).
  3. ``_pref_cleaning_level`` mappa i quattro profili in modo esplicito su
     ``essential / balanced / accurate`` senza fallback silenziosi al
     ``daily_pace``.
  4. ``scaled_recurrence`` resta disponibile per i call site OPTIONAL e
     conserva la monotonicità dei quattro multiplier.
  5. ``POST /api/preferences/rescale-recurrence`` è non-distruttivo:
     persiste solo il profilo e NON tocca alcun task esistente, qualunque
     ne sia l'``impact`` o la ``key``.

Run:
    cd /app/backend && python -m pytest tests/test_house_style_v2.py -v
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import sys
import uuid
from datetime import datetime, timezone

import pytest
import httpx
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")
sys.path.insert(0, "/app/backend")

from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402

import server  # noqa: E402

BASE = "http://localhost:8001"
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# Pure-function tests — no DB, no HTTP.
# ---------------------------------------------------------------------------
def test_normalize_profile_canonical_and_legacy():
    assert server.normalize_house_profile("minimalist") == "minimalist"
    assert server.normalize_house_profile("relaxed") == "relaxed"
    assert server.normalize_house_profile("balanced") == "balanced"
    assert server.normalize_house_profile("impeccable") == "impeccable"
    # Legacy aliases
    assert server.normalize_house_profile("relax") == "relaxed"
    assert server.normalize_house_profile("premium") == "impeccable"
    # None falls back to balanced (pre-existing contract — unknown strings
    # are passed through for backward compat and we do NOT widen the
    # function's behaviour here).
    assert server.normalize_house_profile(None) == "balanced"


def test_scaled_recurrence_monotonic_across_profiles():
    """Multiplier ordering must stay: impeccable < balanced < relaxed <= minimalist.
    (Lower interval == more frequent.) Checked on a weekly base so none of
    the clamps swallow the difference.
    """
    base = {"frequency": "weekly", "interval": 2}
    i_mini = server.scaled_recurrence(base, "minimalist")["interval"]
    i_relx = server.scaled_recurrence(base, "relaxed")["interval"]
    i_bal = server.scaled_recurrence(base, "balanced")["interval"]
    i_imp = server.scaled_recurrence(base, "impeccable")["interval"]
    assert i_imp <= i_bal <= i_relx <= i_mini
    # And the balanced case must preserve the catalog interval exactly.
    assert i_bal == 2


@pytest.mark.parametrize("profile", ["minimalist", "relaxed", "balanced", "impeccable"])
def test_recurrence_for_impact_core_is_untouched(profile):
    """CORE recurrences must come out of the helper identical to the base
    (shape-normalized, same freq, same interval) regardless of the profile."""
    base = {"frequency": "weekly", "interval": 2}
    out = server.recurrence_for_impact(base, profile, "core")
    assert out == {"frequency": "weekly", "interval": 2}


@pytest.mark.parametrize("profile", ["minimalist", "relaxed", "balanced", "impeccable"])
def test_recurrence_for_impact_maintenance_is_untouched(profile):
    """Maintenance tasks are tagged as CORE at every call site. We assert
    the same invariant for a monthly recurrence (common maintenance shape)."""
    base = {"frequency": "monthly", "interval": 6}
    out = server.recurrence_for_impact(base, profile, "core")
    assert out == {"frequency": "monthly", "interval": 6}


def test_recurrence_for_impact_optional_applies_multiplier():
    """OPTIONAL recurrences must go through the multiplier for non-balanced
    profiles (and still equal the base when profile == balanced)."""
    base = {"frequency": "weekly", "interval": 2}
    assert server.recurrence_for_impact(base, "balanced", "optional")["interval"] == 2
    assert server.recurrence_for_impact(base, "minimalist", "optional")["interval"] >= 2
    assert server.recurrence_for_impact(base, "impeccable", "optional")["interval"] <= 2


def test_cleaning_level_mapping_is_explicit_for_four_profiles():
    """House Style V2 explicit 4→3 mapping. We DELIBERATELY do NOT fall
    back to daily_pace for any of the four canonical values."""
    assert server._pref_cleaning_level({"house_profile": "minimalist"}) == "essential"
    assert server._pref_cleaning_level({"house_profile": "relaxed"}) == "essential"
    assert server._pref_cleaning_level({"house_profile": "balanced"}) == "balanced"
    assert server._pref_cleaning_level({"house_profile": "impeccable"}) == "accurate"
    # Explicit cleaning_level still wins over the profile.
    assert server._pref_cleaning_level({
        "house_profile": "impeccable", "cleaning_level": "essential",
    }) == "essential"
    # Legacy aliases project through normalize_house_profile.
    assert server._pref_cleaning_level({"house_profile": "relax"}) == "essential"
    assert server._pref_cleaning_level({"house_profile": "premium"}) == "accurate"


# ---------------------------------------------------------------------------
# HTTP integration — rescale endpoint is NON-destructive.
# ---------------------------------------------------------------------------
async def _mint_user(label: str):
    from auth_module import issue_access_token
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    account_id = str(uuid.uuid4())
    home_id = str(uuid.uuid4())
    n = _now()
    sub_hash = hashlib.sha256(f"hs-{label}-{account_id}".encode()).hexdigest()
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
    # Seed baseline preferences = balanced.
    await db.preferences.update_one(
        {"id": "singleton", "home_id": home_id},
        {"$set": {
            "id": "singleton", "home_id": home_id,
            "house_profile": "balanced", "updated_at": n, "created_at": n,
        }},
        upsert=True,
    )
    client.close()
    return issue_access_token(account_id, home_id), home_id, account_id


async def _cleanup_user(home_id: str, account_id: str):
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    for col in ["tasks", "rooms", "appliances", "preferences"]:
        await db[col].delete_many({"home_id": home_id})
    await db.homes.delete_one({"id": home_id})
    await db.home_memberships.delete_many({"account_id": account_id})
    await db.accounts.delete_one({"id": account_id})
    client.close()


async def _seed_tasks(home_id: str, *, specs):
    """Seed tasks directly so we can measure interval drift precisely.
    ``specs`` is a list of ``(key, impact, frequency, interval)`` tuples."""
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    ids = []
    for key, impact, freq, interval in specs:
        tid = uuid.uuid4().hex
        await db.tasks.insert_one({
            "id": tid, "home_id": home_id,
            "key": key, "name": key, "category": "cleaning",
            "icon": "sparkles-outline", "difficulty": "easy",
            "estimated_duration_min": 10,
            "recurrence": {"frequency": freq, "interval": interval},
            "impact": impact, "auto_generated": True,
            "task_type": "routine",
            "status": "scheduled",
            "created_at": _now(), "updated_at": _now(),
            "next_due": _now(),
        })
        ids.append((tid, impact, freq, interval))
    client.close()
    return ids


async def _read_task_intervals(home_id: str, ids):
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    out = {}
    for tid, _, _, _ in ids:
        doc = await db.tasks.find_one({"id": tid, "home_id": home_id}, {"_id": 0, "recurrence": 1})
        out[tid] = (doc or {}).get("recurrence", {}).get("interval")
    client.close()
    return out


def test_rescale_is_non_destructive_across_all_four_profiles():
    async def _go():
        token, home_id, account_id = await _mint_user("rescale")
        try:
            # Seed one task per impact class, with intervals that the LEGACY
            # (<=1.0) rescale would have mutated for any profile != balanced.
            ids = await _seed_tasks(home_id, specs=[
                ("core_weekly",  "core",     "weekly",  2),
                ("optional_wk",  "optional", "weekly",  2),
                ("maint_month",  "core",     "monthly", 6),
                ("maint_year",   "core",     "yearly",  1),
            ])
            before = await _read_task_intervals(home_id, ids)

            async with httpx.AsyncClient(base_url=BASE, timeout=20.0) as http:
                for prof in ("minimalist", "relaxed", "impeccable", "balanced"):
                    r = await http.post(
                        "/api/preferences/rescale-recurrence",
                        json={"house_profile": prof},
                        headers={"Authorization": f"Bearer {token}"},
                    )
                    assert r.status_code == 200, r.text
                    body = r.json()
                    # Contract: endpoint persists the profile and reports zero
                    # changes. We never mutate any task.
                    assert body.get("ok") is True
                    assert body.get("changed") == 0

                    after = await _read_task_intervals(home_id, ids)
                    assert after == before, (
                        f"Task intervals changed after rescale to {prof}: {before} -> {after}"
                    )

                # Final sanity: preferences doc now holds the LAST profile we
                # sent (balanced), proving the write-path still works.
                cli = AsyncIOMotorClient(MONGO_URL)
                prefs_doc = await cli[DB_NAME].preferences.find_one(
                    {"id": "singleton", "home_id": home_id}, {"_id": 0, "house_profile": 1},
                )
                cli.close()
                assert prefs_doc and prefs_doc.get("house_profile") == "balanced"
        finally:
            await _cleanup_user(home_id, account_id)

    asyncio.run(_go())


def test_rescale_requires_profile_field():
    async def _go():
        token, home_id, account_id = await _mint_user("rescale_bad")
        try:
            async with httpx.AsyncClient(base_url=BASE, timeout=10.0) as http:
                r = await http.post(
                    "/api/preferences/rescale-recurrence",
                    json={},
                    headers={"Authorization": f"Bearer {token}"},
                )
                assert r.status_code == 400
        finally:
            await _cleanup_user(home_id, account_id)

    asyncio.run(_go())
