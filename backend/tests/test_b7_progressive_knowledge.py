"""B7 Progressive Home Knowledge regression suite (Jun 2026).

Covers:
- household_context.validate_value() for all 6 fields (valid + invalid + canonical).
- select_progressive_candidate() priority order, cooldowns, state semantics.
- InsightContext integration — Family 7 picks the right field at the right rank.
- "cleared" → stays silent for the configured cooldown.
- "declined" → never asked again automatically.
- Home-level cooldown prevents consecutive progressive-knowledge cards.
- Localisation of question_copy and human_label_for_value for IT and EN.
"""
import os, sys
sys.path.insert(0, "/app/backend")
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "homeflow_pro_b7_tests")

from datetime import datetime, timezone, timedelta

PASS, FAIL = [], []
def ok(name): PASS.append(name); print(f"  ✓ {name}")
def fail(name, detail): FAIL.append((name, detail)); print(f"  ✗ {name}: {detail}")

import household_context as hc
import intelligence_engine as ie

now = datetime(2026, 10, 15, 12, 0, tzinfo=timezone.utc)  # autumn

# -------------------------------------------------------------------
# 1. Validator — happy path per field
# -------------------------------------------------------------------
print("\n[1] Validate values — happy path")
cases_ok = [
    ("most_used_room_id", "room-abc"),
    ("outdoor_spaces", ["balcony", "terrace"]),
    ("outdoor_spaces", ["none"]),
    ("daytime_home_presence", "often"),
    ("winter_target_temp", 20),
    ("home_ventilation_habit", "daily"),
    ("heating_type", "radiators"),
    ("heating_type", "underfloor"),
    ("heating_type", "fan_coil"),
    ("heating_type", "air_only"),
]
for fk, v in cases_ok:
    valid, canon = hc.validate_value(fk, v)
    if valid:
        ok(f"{fk}={v!r} → canonical={canon!r}")
    else:
        fail(f"{fk}={v!r}", f"should be valid, got {canon!r}")

# -------------------------------------------------------------------
# 2. Validator — invalid rejection
# -------------------------------------------------------------------
print("\n[2] Validate values — invalid rejection")
cases_bad = [
    ("most_used_room_id", None, "value_required"),
    ("most_used_room_id", "", "invalid_room_id"),
    ("outdoor_spaces", [], "invalid_outdoor_spaces"),
    ("outdoor_spaces", ["pool"], "invalid_outdoor_space_item"),
    ("daytime_home_presence", "nope", "invalid_daytime_home_presence"),
    ("winter_target_temp", 10, "winter_target_temp_out_of_range"),
    ("winter_target_temp", 25, "winter_target_temp_out_of_range"),
    ("winter_target_temp", "hot", "invalid_winter_target_temp"),
    ("home_ventilation_habit", "sometimes", "invalid_home_ventilation_habit"),
    ("heating_type", "boiler", "invalid_heating_type"),
    ("not_a_field", 1, "unknown_field_key"),
]
for fk, v, expected_err in cases_bad:
    valid, err = hc.validate_value(fk, v)
    if not valid and err == expected_err:
        ok(f"{fk}={v!r} rejected with {err!r}")
    else:
        fail(f"{fk}={v!r}", f"expected {expected_err!r}, got valid={valid} err={err!r}")

# -------------------------------------------------------------------
# 3. outdoor_spaces canonical form — "none" is mutually exclusive
# -------------------------------------------------------------------
print("\n[3] outdoor_spaces mutual exclusion")
valid, canon = hc.validate_value("outdoor_spaces", ["none", "balcony"])
if valid and canon == ["none"]:
    ok("none+balcony collapsed to ['none']")
else:
    fail("none-mutex", f"got valid={valid} canon={canon!r}")

valid, canon = hc.validate_value("outdoor_spaces", ["balcony", "balcony", "garden"])
if valid and canon == ["balcony", "garden"]:
    ok("duplicates collapsed")
else:
    fail("duplicates", f"got {canon!r}")

# -------------------------------------------------------------------
# 4. Progressive candidate — priority order
# -------------------------------------------------------------------
print("\n[4] select_progressive_candidate priority")
# All unknown, autumn+boiler → heating_type wins (highest priority)
pick = hc.select_progressive_candidate(
    rows_by_key={}, last_progressive_asked_at=None,
    season="autumn", appliance_categories={"boiler"}, rooms_count=3, now=now,
)
if pick == "heating_type":
    ok("autumn+boiler → heating_type")
else:
    fail("priority autumn+boiler", f"got {pick!r}")

# heating_type already answered → next priority: outdoor_spaces
pick = hc.select_progressive_candidate(
    rows_by_key={"heating_type": {"state": "answered", "dismissed_count": 0}},
    last_progressive_asked_at=None,
    season="autumn", appliance_categories={"boiler"}, rooms_count=3, now=now,
)
if pick == "outdoor_spaces":
    ok("heating_type answered → outdoor_spaces next")
else:
    fail("priority after heating answered", f"got {pick!r}")

# No heating generator + summer → outdoor_spaces wins (heating_type not contextual)
pick = hc.select_progressive_candidate(
    rows_by_key={}, last_progressive_asked_at=None,
    season="summer", appliance_categories=set(), rooms_count=1, now=now,
)
if pick == "outdoor_spaces":
    ok("summer+no-heating → outdoor_spaces")
else:
    fail("priority summer", f"got {pick!r}")

# -------------------------------------------------------------------
# 5. State semantics — declined, cleared, answered
# -------------------------------------------------------------------
print("\n[5] State semantics")
# Declined → never auto-asked again
rows = {k: {"state": "declined", "dismissed_count": 1} for k in hc.FIELD_KEYS}
pick = hc.select_progressive_candidate(
    rows_by_key=rows, last_progressive_asked_at=None,
    season="autumn", appliance_categories={"boiler"}, rooms_count=3, now=now,
)
if pick is None:
    ok("all declined → never asked again")
else:
    fail("declined-silent", f"got {pick!r}")

# Cleared → still silent for 90 days
rows = {
    "heating_type": {
        "state": "cleared",
        "dismissed_count": 0,
        "updated_at": now - timedelta(days=10),
    },
}
pick = hc.select_progressive_candidate(
    rows_by_key=rows, last_progressive_asked_at=None,
    season="autumn", appliance_categories={"boiler"}, rooms_count=3, now=now,
)
# heating_type should be silent (recently cleared), but outdoor_spaces still eligible
if pick == "outdoor_spaces":
    ok("cleared field waits 90d; next priority surfaces")
else:
    fail("cleared cooldown", f"got {pick!r}")

# Cleared > 90 days ago → eligible again
rows["heating_type"]["updated_at"] = now - timedelta(days=100)
pick = hc.select_progressive_candidate(
    rows_by_key=rows, last_progressive_asked_at=None,
    season="autumn", appliance_categories={"boiler"}, rooms_count=3, now=now,
)
if pick == "heating_type":
    ok("cleared field re-eligible after 90d")
else:
    fail("cleared re-eligible", f"got {pick!r}")

# -------------------------------------------------------------------
# 6. Home-level cooldown prevents consecutive asks
# -------------------------------------------------------------------
print("\n[6] Home-level 14-day cooldown")
pick = hc.select_progressive_candidate(
    rows_by_key={}, last_progressive_asked_at=now - timedelta(days=3),
    season="autumn", appliance_categories={"boiler"}, rooms_count=3, now=now,
)
if pick is None:
    ok("3d after last ask → no card (home cooldown)")
else:
    fail("home cooldown", f"got {pick!r}")

pick = hc.select_progressive_candidate(
    rows_by_key={}, last_progressive_asked_at=now - timedelta(days=20),
    season="autumn", appliance_categories={"boiler"}, rooms_count=3, now=now,
)
if pick == "heating_type":
    ok("20d after last ask → cooldown lifted")
else:
    fail("home cooldown lift", f"got {pick!r}")

# -------------------------------------------------------------------
# 7. Contextual gating — heating_type only when generator present
# -------------------------------------------------------------------
print("\n[7] Contextual gating")
pick = hc.select_progressive_candidate(
    rows_by_key={}, last_progressive_asked_at=None,
    season="winter", appliance_categories=set(), rooms_count=1, now=now,
)
# No heating generator → heating_type AND winter_target_temp both ineligible
# → first eligible: outdoor_spaces
if pick == "outdoor_spaces":
    ok("no heating generator → heating_type gated out")
else:
    fail("heating gate", f"got {pick!r}")

pick = hc.select_progressive_candidate(
    rows_by_key={}, last_progressive_asked_at=None,
    season="spring", appliance_categories={"boiler"}, rooms_count=1, now=now,
)
# Spring: heating_type ineligible (autumn/winter only). First eligible → outdoor_spaces
if pick == "outdoor_spaces":
    ok("spring → heating_type gated out seasonally")
else:
    fail("heating season gate", f"got {pick!r}")

# -------------------------------------------------------------------
# 8. Per-field cooldown
# -------------------------------------------------------------------
print("\n[8] Per-field 14-day cooldown")
rows = {
    "heating_type": {
        "state": "unknown",
        "dismissed_count": 0,
        "last_asked_at": now - timedelta(days=5),
    },
}
pick = hc.select_progressive_candidate(
    rows_by_key=rows, last_progressive_asked_at=None,
    season="autumn", appliance_categories={"boiler"}, rooms_count=3, now=now,
)
# heating_type still in per-field cooldown → next priority (outdoor_spaces)
if pick == "outdoor_spaces":
    ok("field in cooldown → next priority surfaces")
else:
    fail("field cooldown", f"got {pick!r}")

# dismissed_count >= 3 → never asked again
rows = {"heating_type": {"state": "unknown", "dismissed_count": 3, "last_asked_at": None}}
pick = hc.select_progressive_candidate(
    rows_by_key=rows, last_progressive_asked_at=None,
    season="autumn", appliance_categories={"boiler"}, rooms_count=1, now=now,
)
if pick == "outdoor_spaces":
    ok("dismissed_count=3 → field permanently silent")
else:
    fail("max dismissed", f"got {pick!r}")

# -------------------------------------------------------------------
# 9. Integration — InsightContext → Family 7 Daily Action
# -------------------------------------------------------------------
print("\n[9] Resolver → Family 7 progressive_knowledge")
ctx = ie.InsightContext(
    now=now, home_id="h1", user_id="u1",
    is_premium=False, season="autumn", weather_bucket="mild",
    appliances=[{"id": "a1", "category_key": "boiler"}],
    rooms=[{"id": "r1", "name": "Soggiorno"}, {"id": "r2", "name": "Cucina"}, {"id": "r3", "name": "Camera"}],
    tasks=[],
    recent_answered_insights=[],
    household_context_rows={},
    last_progressive_asked_at=None,
)
action = ie.select_daily_action(ctx, drafts=[], lang="it")
if action.family == "progressive_knowledge" and action.priority_rank == 7:
    ok(f"family=progressive_knowledge, rank=7, field={action.cta_action.get('target_id')!r}")
else:
    fail("resolver family", f"got family={action.family}, rank={action.priority_rank}")

if action.cta_action.get("type") == "open_knowledge_question":
    ok("cta_action type is open_knowledge_question")
else:
    fail("cta_action type", f"got {action.cta_action!r}")

if "Rispondi" in action.cta_label:
    ok("Italian CTA label")
else:
    fail("italian cta", f"got {action.cta_label!r}")

action_en = ie.select_daily_action(ctx, drafts=[], lang="en")
if action_en.cta_label == "Answer":
    ok("English CTA label")
else:
    fail("english cta", f"got {action_en.cta_label!r}")

# -------------------------------------------------------------------
# 10. Resolver respects safety > progressive_knowledge
# -------------------------------------------------------------------
print("\n[10] Priority — safety still wins over progressive_knowledge")
overdue_task = {
    "id": "t1", "name": "Scade subito", "impact": "core",
    "next_due": (now - timedelta(days=1)).isoformat(),
    "estimated_duration_min": 20,
}
ctx = ie.InsightContext(
    now=now, home_id="h1", user_id="u1",
    is_premium=False, season="autumn", weather_bucket="mild",
    appliances=[{"id": "a1", "category_key": "boiler"}],
    rooms=[{"id": "r1", "name": "Soggiorno"}, {"id": "r2", "name": "Cucina"}],
    tasks=[overdue_task],
    recent_answered_insights=[],
    household_context_rows={},
    last_progressive_asked_at=None,
)
action = ie.select_daily_action(ctx, drafts=[], lang="it")
if action.family == "safety":
    ok("safety overdue > progressive_knowledge")
else:
    fail("priority safety", f"got {action.family}")

# -------------------------------------------------------------------
# 11. Localisation — question_copy returns IT and EN strings
# -------------------------------------------------------------------
print("\n[11] Localisation")
for fk in hc.FIELD_KEYS:
    it = hc.question_copy(fk, "it")
    en = hc.question_copy(fk, "en")
    if it["title"] and en["title"] and it["subtitle"] != en["subtitle"]:
        ok(f"{fk} IT vs EN different")
    else:
        fail(f"{fk} localisation", f"it={it!r}, en={en!r}")

# human_label_for_value
tests = [
    ("outdoor_spaces", ["balcony", "terrace"], "it", "Balcone, Terrazzo"),
    ("outdoor_spaces", ["balcony", "terrace"], "en", "Balcony, Terrace"),
    ("daytime_home_presence", "often", "it", "Spesso"),
    ("heating_type", "radiators", "it", "Termosifoni"),
    ("winter_target_temp", 20, "it", "20 °C"),
    ("home_ventilation_habit", "daily", "it", "Ogni giorno"),
]
for fk, v, lang, expected in tests:
    got = hc.human_label_for_value(fk, v, lang)
    if got == expected:
        ok(f"human_label({fk}, {v!r}, {lang}) = {expected!r}")
    else:
        fail(f"human_label {fk}", f"expected {expected!r}, got {got!r}")

# -------------------------------------------------------------------
# 12. Validator for most_used_room_id strips whitespace
# -------------------------------------------------------------------
print("\n[12] Edge cases")
valid, canon = hc.validate_value("most_used_room_id", "  room-x  ")
if valid and canon == "room-x":
    ok("most_used_room_id trimmed")
else:
    fail("trim", f"got {canon!r}")

# -------------------------------------------------------------------
print(f"\n{'=' * 60}")
print(f"B7 Progressive Home Knowledge regression — {len(PASS)} passed, {len(FAIL)} failed")
if FAIL:
    for name, det in FAIL:
        print(f"  ✗ {name}: {det}")
    sys.exit(1)
else:
    print("All B7 checks green ✓")
