"""HomeTPM 1.1 · Integration test — house-scoped dedup with legacy records.

Simulates the physical-device failure mode: two `active` suggestion records
already exist for `heating_pre_winter_check` with DIFFERENT appliance_id
(boiler + fireplace) from an earlier deployment. On next `_persist_drafts`
run with the new scope-aware code, both legacy records must be retired to
`state="superseded"` and a single new house-scoped record must be created
(or the earliest retained if identity matches).

Runs against the real Mongo instance configured for the backend.
"""
from __future__ import annotations

import asyncio
import os
import sys
import uuid

sys.path.insert(0, "/app/backend")

from dotenv import load_dotenv
load_dotenv("/app/backend/.env")

import pytest
from motor.motor_asyncio import AsyncIOMotorClient


@pytest.mark.asyncio
async def test_house_scoped_dedup_retires_legacy():
    pytest.skip("Requires pytest-asyncio; use standalone runner at bottom of file instead.")


async def _run():
    from server import _persist_drafts, db as scoped_db  # noqa: F401
    from server import _raw_db as raw_db
    from suggestions_engine import SuggestionDraft
    home_id = f"pytest-1.1-dedup-{uuid.uuid4()}"

    # Seed two legacy `active` suggestions with the same key but different
    # appliance_id (boiler + fireplace). Both must be superseded on refresh.
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc)
    seed_docs = [
        {
            "id": f"sug-{uuid.uuid4()}",
            "home_id": home_id,
            "source": "algorithm",
            "key": "heating_pre_winter_check",
            "title": "Check your heating before it gets cold",
            "body": "Legacy record #1 attached to boiler.",
            "state": "active",
            "room_id": "r-laundry",
            "appliance_id": "app-boiler",
            "created_at": now,
            "last_shown_at": now,
        },
        {
            "id": f"sug-{uuid.uuid4()}",
            "home_id": home_id,
            "source": "algorithm",
            "key": "heating_pre_winter_check",
            "title": "Check your heating before it gets cold",
            "body": "Legacy record #2 attached to fireplace.",
            "state": "active",
            "room_id": "r-living",
            "appliance_id": "app-fireplace",
            "created_at": now,
            "last_shown_at": now,
        },
    ]
    await raw_db.suggestions.insert_many(seed_docs)

    # New draft from the fixed rule: house-scoped, room/appliance NULL.
    draft = SuggestionDraft(
        key="heating_pre_winter_check",
        title_en="Check your heating before it gets cold",
        body_en="…",
        category="seasonal",
        icon="flame-outline",
        priority="medium",
        appliance_id=None,
        room_id=None,
        scope="house",
        scheduling_hint={"frequency": "yearly", "interval": 1},
        cooldown_days=180,
        dismiss_cooldown_days=180,
        task_dedup_keys=["maintenance.heating_seasonal_check"],
    )

    # Run persist inside the scoped context so it filters by home_id.
    # We do this by temporarily attaching the request-local home_id via
    # the scope-context var used by home_scoped_db.
    from server import _current_home_id
    tok = _current_home_id.set(home_id)
    try:
        counters = await _persist_drafts([draft])
    finally:
        _current_home_id.reset(tok)

    # Assertions ------------------------------------------------------------
    # Both legacy actives must have been superseded.
    superseded = await raw_db.suggestions.count_documents({
        "home_id": home_id, "key": "heating_pre_winter_check",
        "state": "superseded",
    })
    active = await raw_db.suggestions.find({
        "home_id": home_id, "key": "heating_pre_winter_check",
        "state": "active",
    }).to_list(10)
    print("counters:", counters)
    print("superseded_count:", superseded)
    print("active_count:", len(active))
    assert superseded == 2, f"expected 2 superseded legacy records, got {superseded}"
    assert len(active) == 1, (
        f"expected exactly 1 active heating suggestion after dedup, got {len(active)}"
    )
    # The remaining active must have NULL identity (house-scoped).
    a = active[0]
    assert a.get("appliance_id") is None
    assert a.get("room_id") is None

    # Cleanup
    await raw_db.suggestions.delete_many({"home_id": home_id})


if __name__ == "__main__":
    asyncio.run(_run())
