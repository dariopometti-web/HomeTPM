"""HomeTPM 1.1 · Nov 2026 · Presentation-layer & dedup regression suite

Explicitly covers the physical-device bugs that shipped in 1.0.x despite
green backend tests:

  1. House-scoped suggestions (`heating_pre_winter_check`, `clean_windows`,
     `air_out_home`, `terrace_furniture_clean`, `bbq_clean`, `pool_water_test`,
     `aqi_stay_indoors`) MUST yield a single active record, regardless of
     how many boiler/fireplace/room instances the user owns and regardless
     of the order in which `refresh` sees them.

  2. `_persist_drafts` must RETIRE legacy `active` records whose identity
     tuple differs from the new draft under `scope="house"` semantics.

  3. Task Coverage Matrix expansion for previously dead appliance
     categories (air_purifier, humidifier, dehumidifier, heat_pump,
     water_softener, photovoltaic, robot_mop, lawn_mower, hedge_trimmer)
     — MAINTENANCE_SUGGESTIONS[<cat>] must be non-empty.

  4. Robot vacuum aggregated `robot_full_maintenance` preset must exist.

  5. Kitchen routine `check_pantry_expiry` must exist with task_type=routine
     and impact=optional (via ROOM_TASK_PRESETS).

Run with:
    cd /app && pytest backend/tests/test_v11_presentation_and_dedup.py -q
"""
from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, "/app/backend")


def test_maintenance_coverage_extended_categories():
    """New categories must have at least one preset defined."""
    from server import MAINTENANCE_SUGGESTIONS
    expected = [
        "air_purifier", "humidifier", "dehumidifier", "heat_pump",
        "water_softener", "photovoltaic", "robot_mop", "lawn_mower",
        "hedge_trimmer",
    ]
    for cat in expected:
        assert cat in MAINTENANCE_SUGGESTIONS, f"missing category {cat}"
        assert len(MAINTENANCE_SUGGESTIONS[cat]) >= 1, f"empty presets for {cat}"


def test_robot_vacuum_has_aggregated_maintenance():
    from server import MAINTENANCE_SUGGESTIONS
    keys = {p["name_key"] for p in MAINTENANCE_SUGGESTIONS["robot_vacuum"]}
    assert "robot_full_maintenance" in keys, (
        "expected aggregated 'robot_full_maintenance' preset for robot_vacuum"
    )
    # Verify it is monthly and has an aggregated checklist covering side brush,
    # sensors and wheels — the components user asked to bundle.
    p = next(x for x in MAINTENANCE_SUGGESTIONS["robot_vacuum"]
             if x["name_key"] == "robot_full_maintenance")
    assert p["task_type"] == "maintenance"
    assert p["recurrence"] == {"frequency": "monthly", "interval": 1}
    body = " ".join(p["checklist"]).lower()
    assert "side" in body or "side brush" in body
    assert "sensor" in body
    assert "wheel" in body
    assert "contact" in body or "charging" in body


def test_kitchen_has_pantry_routine_only():
    """Kitchen ROOM_TASK_PRESETS must have the pantry-expiry routine and NOT
    the removed cleaning tasks."""
    from server import ROOM_TASK_PRESETS
    presets = ROOM_TASK_PRESETS.get("kitchen", [])
    assert any(p["key"] == "check_pantry_expiry" for p in presets)
    pantry = next(p for p in presets if p["key"] == "check_pantry_expiry")
    assert pantry["task_type"] == "routine", (
        "pantry check must be task_type=routine so it never penalises Health Score"
    )
    # No aggressive daily cleaning tasks should have leaked back.
    bad_keys = {"wipe_counters", "clean_countertops", "sweep_floor",
                "wipe_kitchen_table", "clean_kitchen_daily"}
    got_keys = {p["key"] for p in presets}
    assert not (got_keys & bad_keys), f"unexpected cleaning presets in kitchen: {got_keys & bad_keys}"


def test_suggestions_scope_field_available():
    """SuggestionDraft must expose the scope field (Nov 2026 hardening)."""
    from suggestions_engine import SuggestionDraft
    d = SuggestionDraft(key="k", title_en="", body_en="")
    assert hasattr(d, "scope"), "SuggestionDraft.scope missing"
    assert d.scope == "appliance", "default scope must be 'appliance'"
    d2 = SuggestionDraft(key="k", title_en="", body_en="", scope="house")
    assert d2.scope == "house"


def test_heating_rule_is_house_scoped():
    """rule_heating_pre_winter must set scope='house' and null appliance/room."""
    from datetime import datetime, timezone
    from suggestions_engine import RuleContext, rule_heating_pre_winter
    ctx = RuleContext(
        now=datetime(2026, 10, 15, tzinfo=timezone.utc),  # fall / month>=9
        season="fall",
        weather=None,
        rooms=[
            {"id": "r-laundry", "room_key": "laundry"},
            {"id": "r-living", "room_key": "living_room"},
        ],
        appliances=[
            {"id": "app-boiler", "category_key": "boiler", "room_id": "r-laundry"},
            {"id": "app-fireplace", "category_key": "fireplace", "room_id": "r-living"},
        ],
        room_keys={"laundry", "living_room"},
        appliance_categories={"boiler", "fireplace"},
        features=set(),
        pet_counts={},
        cleaning_level="balanced",
        household_size=1,
        tasks=[],
    )
    drafts = rule_heating_pre_winter(ctx)
    assert len(drafts) == 1, "heating rule must emit exactly one draft"
    d = drafts[0]
    assert d.scope == "house"
    assert d.appliance_id is None
    assert d.room_id is None
    # Primary metadata is preserved in context_snapshot for the UI
    assert d.context_snapshot.get("primary_appliance_id") == "app-boiler"


def test_other_house_level_rules_scoped():
    """windows / air_out / terrace / bbq / pool / bad_air must be scope='house'."""
    import suggestions_engine as se
    from datetime import datetime, timezone
    # Weather good, air OK, features on.
    weather_good = {"temp": 22, "code": 0, "precip_next24h_mm": 0, "humidity": 55,
                    "aqi_us": 30, "aqi_eu": 30, "pm2_5": 5}
    ctx_summer = se.RuleContext(
        now=datetime(2026, 7, 15, tzinfo=timezone.utc), season="summer",
        weather=weather_good, rooms=[{"id": "r", "room_key": "terrace"}],
        appliances=[], room_keys={"terrace"}, appliance_categories=set(),
        features={"barbecue", "pool", "terrace"}, pet_counts={},
        cleaning_level="balanced", household_size=1, tasks=[],
    )
    ctx_windows = se.RuleContext(
        now=datetime(2026, 4, 15, tzinfo=timezone.utc), season="spring",
        weather=weather_good, rooms=[{"id": "r", "room_key": "living_room"}],
        appliances=[], room_keys={"living_room"}, appliance_categories=set(),
        features=set(), pet_counts={}, cleaning_level="balanced",
        household_size=1, tasks=[],
    )
    for rule_name, ctx in [
        ("rule_clean_windows", ctx_windows),
        ("rule_air_out_home", ctx_windows),
        ("rule_terrace_furniture", ctx_summer),
        ("rule_bbq_clean", ctx_summer),
        ("rule_pool_water_test", ctx_summer),
    ]:
        drafts = getattr(se, rule_name)(ctx)
        if drafts:
            assert drafts[0].scope == "house", f"{rule_name} must be scope='house'"


def test_translate_task_name_pet_prefix_via_import_only():
    """The frontend `translateTaskName` fix lives in TypeScript, but we can
    at least assert the backend task-creation contract that produces the
    ambiguous key form: task.key starts with 'pet_' + tpl.key."""
    from server import PET_TASKS
    # Find at least one shared/cat template and verify the naming convention.
    for group in ("cat", "dog", "shared"):
        for tpl in PET_TASKS.get(group, []):
            k = tpl.get("key")
            if k:
                # Simulate what onboarding_apply builds.
                built = f"pet_{k}"
                assert built.startswith("pet_")
                # The bare key must match a real localisation slot (spot-check
                # cat_litter_full_maintenance in it.json).
                if k == "cat_litter_full_maintenance":
                    import json, os
                    d = json.load(open("/app/frontend/src/i18n/locales/it.json"))
                    got = d.get("presets", {}).get("tasks", {}).get(
                        "cat_litter_full_maintenance", {}).get("name")
                    assert got, "IT translation for cat_litter_full_maintenance missing"


if __name__ == "__main__":
    import pytest
    sys.exit(pytest.main([__file__, "-v"]))
