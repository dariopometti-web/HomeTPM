"""
End-to-end regression script for Home Knowledge persistence + i18n lookup
(June 2026, HomeTPM 1.1 — Oct 2026 polish v5).

Follows the plain-script style used by the other backend regression files
(test_b7_progressive_knowledge.py, test_insight_dedup_and_autoclose.py)
so it can be executed from the shell without extra pytest plugins.

Covers the two root causes fixed in v5:

ROOT CAUSE 1 — PERSISTENCE
  The upsert in POST /household-context/{field_key} previously listed
  `last_answered_at` in both `$set` (for action=answer) and
  `$setOnInsert`, which Mongo rejects with error 40
  ("Updating the path 'X' would create a conflict"). Every FIRST save
  of a field returned 500 household_context_write_failed and the user
  saw an error alert.

ROOT CAUSE 2 — i18n LANGUAGE LOOKUP
  Both household_context endpoints filtered preferences by
  `{account_id: ...}`, which is not an indexed field on preferences
  (they're keyed by `{id: "singleton", home_id: ...}`). The lookup
  ALWAYS returned None and the backend fell back to Italian. EN users
  therefore received Italian display copy.

Both regressions are now fixed. The script drives the real HTTP API
with a HomeTPM-minted access token and asserts the full matrix.
Run: `python -m tests.test_home_knowledge_persistence_and_i18n`.
"""
import os
import sys
import time
import uuid
import asyncio

sys.path.insert(0, "/app/backend")

from dotenv import load_dotenv  # noqa: E402
load_dotenv("/app/backend/.env")

import httpx  # noqa: E402
from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402

from auth_module import issue_access_token  # noqa: E402

BASE = "http://localhost:8001/api"

PASS, FAIL = [], []


def ok(name):
    PASS.append(name)
    print(f"  ✓ {name}")


def fail(name, detail):
    FAIL.append((name, detail))
    print(f"  ✗ {name}: {detail}")


async def _seed(language: str):
    client = AsyncIOMotorClient(os.environ["MONGO_URL"])
    db = client[os.environ.get("DB_NAME", "test_database")]
    account_id = str(uuid.uuid4())
    home_id = str(uuid.uuid4())
    now = int(time.time())
    await db.accounts.insert_one({
        "id": account_id, "provider": "apple",
        "provider_sub_hash": f"test-{account_id}",
        "status": "active", "created_at": now, "last_login_at": now,
    })
    await db.homes.insert_one({
        "id": home_id, "name": "ReproHome",
        "owner_account_id": account_id, "created_at": now,
    })
    await db.home_memberships.insert_one({
        "account_id": account_id, "home_id": home_id,
        "role": "owner", "created_at": now,
    })
    room_id = str(uuid.uuid4())
    await db.rooms.insert_one({
        "id": room_id, "home_id": home_id,
        "name": "Soggiorno", "key": "living", "account_id": account_id,
    })
    await db.preferences.insert_one({
        "id": "singleton", "home_id": home_id, "language": language,
    })
    client.close()
    return account_id, home_id, room_id


async def _cleanup(account_id, home_id):
    client = AsyncIOMotorClient(os.environ["MONGO_URL"])
    db = client[os.environ.get("DB_NAME", "test_database")]
    await db.accounts.delete_many({"id": account_id})
    await db.homes.delete_many({"id": home_id})
    await db.home_memberships.delete_many({"account_id": account_id})
    await db.rooms.delete_many({"home_id": home_id})
    await db.preferences.delete_many({"home_id": home_id})
    await db.household_context.delete_many({"home_id": home_id})
    client.close()


def _headers(account_id, home_id):
    token = issue_access_token(account_id, home_id)
    return {"Authorization": f"Bearer {token}", "X-Home-Id": home_id}


async def t_first_save_and_update(account_id, home_id, c):
    name = "ROOT 1: first save returns 200 (no $set/$setOnInsert conflict)"
    headers = _headers(account_id, home_id)
    r = await c.post(
        f"{BASE}/household-context/heating_type", headers=headers,
        json={"action": "answer", "value": "radiators"},
    )
    if r.status_code != 200:
        fail(name, f"got {r.status_code} body={r.text[:120]}"); return
    ok(name)

    name = "ROOT 1: read-after-write surfaces the new value"
    r = await c.get(f"{BASE}/household-context", headers=headers)
    fields = {f["field_key"]: f for f in r.json()["fields"]}
    if fields["heating_type"]["state"] != "answered":
        fail(name, "state!=answered"); return
    if fields["heating_type"]["value"] != "radiators":
        fail(name, f"value!=radiators got {fields['heating_type']['value']}"); return
    ok(name)

    name = "ROOT 1: update A→B persists and A does NOT come back"
    r = await c.post(
        f"{BASE}/household-context/heating_type", headers=headers,
        json={"action": "answer", "value": "underfloor"},
    )
    if r.status_code != 200:
        fail(name, f"got {r.status_code}"); return
    r = await c.get(f"{BASE}/household-context", headers=headers)
    fields = {f["field_key"]: f for f in r.json()["fields"]}
    if fields["heating_type"]["value"] != "underfloor":
        fail(name, f"value!=underfloor got {fields['heating_type']['value']}"); return
    ok(name)


async def t_multi_choice_and_number(account_id, home_id, c):
    headers = _headers(account_id, home_id)
    name = "ROOT 1: list value (outdoor_spaces) persists"
    r = await c.post(
        f"{BASE}/household-context/outdoor_spaces", headers=headers,
        json={"action": "answer", "value": ["balcony", "garden"]},
    )
    if r.status_code != 200:
        fail(name, f"got {r.status_code}"); return
    ok(name)

    name = "ROOT 1: int value (winter_target_temp) persists"
    r = await c.post(
        f"{BASE}/household-context/winter_target_temp", headers=headers,
        json={"action": "answer", "value": 20},
    )
    if r.status_code != 200:
        fail(name, f"got {r.status_code}"); return
    r = await c.get(f"{BASE}/household-context", headers=headers)
    fields = {f["field_key"]: f for f in r.json()["fields"]}
    if fields["outdoor_spaces"]["value"] != ["balcony", "garden"]:
        fail(name, "outdoor_spaces mismatch"); return
    if fields["winter_target_temp"]["value"] != 20:
        fail(name, "winter_target_temp mismatch"); return
    ok(name)


async def t_lang_italian(account_id, home_id, c):
    headers = _headers(account_id, home_id)
    name = "ROOT 2: IT user receives Italian display_name + display_value"
    await c.post(
        f"{BASE}/household-context/heating_type", headers=headers,
        json={"action": "answer", "value": "radiators"},
    )
    r = await c.get(f"{BASE}/household-context", headers=headers)
    fields = {f["field_key"]: f for f in r.json()["fields"]}
    if fields["heating_type"]["display_name"] != "Tipo di riscaldamento":
        fail(name, f"display_name={fields['heating_type']['display_name']!r}"); return
    if fields["heating_type"]["display_value"] != "Termosifoni":
        fail(name, f"display_value={fields['heating_type']['display_value']!r}"); return
    ok(name)


async def t_lang_english(account_id, home_id, c):
    headers = _headers(account_id, home_id)
    name = "ROOT 2: EN user receives English display_name + display_value"
    await c.post(
        f"{BASE}/household-context/heating_type", headers=headers,
        json={"action": "answer", "value": "radiators"},
    )
    r = await c.get(f"{BASE}/household-context", headers=headers)
    fields = {f["field_key"]: f for f in r.json()["fields"]}
    if fields["heating_type"]["display_name"] != "Heating distribution":
        fail(name, f"display_name={fields['heating_type']['display_name']!r}"); return
    if fields["heating_type"]["display_value"] != "Radiators":
        fail(name, f"display_value={fields['heating_type']['display_value']!r}"); return
    ok(name)


async def t_canonical_stable_on_lang_flip(account_id, home_id, c):
    headers = _headers(account_id, home_id)
    name = "ROOT 2 inverse: canonical value is STABLE across language flip"
    await c.post(
        f"{BASE}/household-context/heating_type", headers=headers,
        json={"action": "answer", "value": "radiators"},
    )
    cli = AsyncIOMotorClient(os.environ["MONGO_URL"])
    db = cli[os.environ.get("DB_NAME", "test_database")]
    await db.preferences.update_one(
        {"home_id": home_id, "id": "singleton"},
        {"$set": {"language": "en-US"}},
    )
    cli.close()
    r = await c.get(f"{BASE}/household-context", headers=headers)
    fields = {f["field_key"]: f for f in r.json()["fields"]}
    if fields["heating_type"]["value"] != "radiators":
        fail(name, f"canonical value changed to {fields['heating_type']['value']!r}"); return
    if fields["heating_type"]["display_value"] != "Radiators":
        fail(name, f"display didn't flip to English: {fields['heating_type']['display_value']!r}"); return
    ok(name)


async def main():
    print("\n→ Testing Home Knowledge persistence + i18n (polish v5)")
    print("─" * 72)
    # --- block 1: IT user ---
    account_id, home_id, _room = await _seed("it-IT")
    try:
        async with httpx.AsyncClient(timeout=10.0) as c:
            await t_first_save_and_update(account_id, home_id, c)
            await t_multi_choice_and_number(account_id, home_id, c)
            await t_lang_italian(account_id, home_id, c)
            await t_canonical_stable_on_lang_flip(account_id, home_id, c)
    finally:
        await _cleanup(account_id, home_id)

    # --- block 2: EN user ---
    account_id, home_id, _room = await _seed("en-US")
    try:
        async with httpx.AsyncClient(timeout=10.0) as c:
            await t_lang_english(account_id, home_id, c)
    finally:
        await _cleanup(account_id, home_id)

    print("─" * 72)
    print(f"PASSED: {len(PASS)}    FAILED: {len(FAIL)}")
    if FAIL:
        for name, detail in FAIL:
            print(f"  ✗ {name}  —  {detail}")
        sys.exit(1)


if __name__ == "__main__":
    asyncio.run(main())
