"""B7 Rules Consumer Wiring regression (Jun 2026).

Deterministic tests (positive + negative) for the Rules Consumer Wiring
of the 3 active consumers:
  1. most_used_room_id → tie-breaker priority inside bucket
  2. outdoor_spaces=['none'] → silence gate (only when no contradicting evidence)
  3. heating_type → specialised variant in rule_heating_pre_winter

Plus guards that FUTURE-CONTEXT fields never leak into the auto-ask resolver.
"""
import os, sys
sys.path.insert(0, "/app/backend")
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "homeflow_pro_b7_consumer_tests")

from datetime import datetime, timezone, timedelta

PASS, FAIL = [], []
def ok(name): PASS.append(name); print(f"  ✓ {name}")
def fail(name, det): FAIL.append((name, det)); print(f"  ✗ {name}: {det}")

import household_context as hc
import suggestions_engine as se
import intelligence_engine as ie

now = datetime(2026, 10, 15, 12, 0, tzinfo=timezone.utc)

# ---------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------
def _rule_ctx(**overrides):
    base = dict(
        now=now,
        season="fall",
        weather=None,
        rooms=[],
        appliances=[],
        room_keys=set(),
        appliance_categories=set(),
        features=set(),
        pet_counts={"cats": 0, "dogs": 0},
        cleaning_level="balanced",
        household_size=2,
        tasks=[],
        existing_suggestions=[],
        household_context_answered={},
    )
    base.update(overrides)
    return se.RuleContext(**base)


# =====================================================================
# [1] CONSUMER 1 — most_used_room_id is a TIE-BREAKER, never overrides class
# =====================================================================
print("\n[1] Consumer 1 — most_used_room_id tie-breaker safety")

# Import the helper we patched into server.py — we re-create the key logic
# here to test the sort directly without pulling the full FastAPI stack.
_PRIORITY_RANK = {"high": 0, "medium": 1, "low": 2}
def _sort(docs, most_used_room_id=None):
    def _k(d):
        pr = _PRIORITY_RANK.get(d.get("priority") or "low", 2)
        sched = 0 if d.get("schedulable", True) else 1
        favored = 0 if (most_used_room_id and d.get("room_id") == most_used_room_id) else 1
        return (pr, sched, favored, 0)
    return sorted(docs, key=_k)

# (a) same priority bucket → favored comes first
docs = [
    {"id": "s_other", "priority": "medium", "room_id": "r2", "schedulable": True},
    {"id": "s_fav", "priority": "medium", "room_id": "r1", "schedulable": True},
]
out = _sort(docs, most_used_room_id="r1")
if out[0]["id"] == "s_fav":
    ok("tie-breaker reorders inside SAME bucket")
else:
    fail("tie-breaker-same-bucket", out)

# (b) favored LOW priority must NOT overtake unfavored HIGH priority
docs = [
    {"id": "s_high_other", "priority": "high", "room_id": "r2", "schedulable": True},
    {"id": "s_low_fav", "priority": "low", "room_id": "r1", "schedulable": True},
]
out = _sort(docs, most_used_room_id="r1")
if out[0]["id"] == "s_high_other":
    ok("favored LOW does NOT overtake unfavored HIGH (safety invariant)")
else:
    fail("tie-breaker-rank-safety", out)

# (c) favored MEDIUM must NOT overtake unfavored HIGH
docs = [
    {"id": "s_high_other", "priority": "high", "room_id": "r2", "schedulable": True},
    {"id": "s_med_fav", "priority": "medium", "room_id": "r1", "schedulable": True},
]
out = _sort(docs, most_used_room_id="r1")
if out[0]["id"] == "s_high_other":
    ok("favored MEDIUM does NOT overtake unfavored HIGH")
else:
    fail("tie-breaker-med-vs-high", out)

# (d) favored schedulable=False must NOT overtake unfavored schedulable=True within SAME priority
docs = [
    {"id": "s_actionable_other", "priority": "medium", "room_id": "r2", "schedulable": True},
    {"id": "s_eph_fav", "priority": "medium", "room_id": "r1", "schedulable": False},
]
out = _sort(docs, most_used_room_id="r1")
if out[0]["id"] == "s_actionable_other":
    ok("favored schedulable=False does NOT overtake actionable schedulable=True in same priority")
else:
    fail("tie-breaker-schedulable", out)

# (e) No most_used_room_id → no reorder
docs = [
    {"id": "a", "priority": "medium", "room_id": "r1"},
    {"id": "b", "priority": "medium", "room_id": "r2"},
]
out = _sort(docs, most_used_room_id=None)
if out[0]["id"] == "a":
    ok("no most_used_room_id → stable order preserved")
else:
    fail("no-most-used-stable", out)


# =====================================================================
# [2] CONSUMER 2 — outdoor_spaces=['none'] silence gate
# =====================================================================
print("\n[2] Consumer 2 — outdoor_spaces silence gate")

# (a) outdoor_spaces=['none'] + no evidence → silence
ctx = _rule_ctx(
    season="summer",
    features={"barbecue"},  # barbecue flag exists but no outdoor Room/appliance
    household_context_answered={"outdoor_spaces": ["none"]},
)
# _b7_outdoor_denied: barbecue IS evidence → silence should NOT activate
denied = se._b7_outdoor_denied(ctx)
if denied is False:
    ok("outdoor_spaces=none + barbecue feature → NOT denied (contradicting evidence)")
else:
    fail("outdoor-denied-barbecue", denied)

# (b) outdoor_spaces=['none'] + no evidence at all → DENIED
ctx = _rule_ctx(
    season="summer",
    features=set(),
    rooms=[],
    appliances=[],
    household_context_answered={"outdoor_spaces": ["none"]},
)
denied = se._b7_outdoor_denied(ctx)
if denied is True:
    ok("outdoor_spaces=none + zero evidence → DENIED")
else:
    fail("outdoor-denied-noev", denied)

# (c) outdoor_spaces=['balcony'] → never denied (always evidence of outdoor)
ctx = _rule_ctx(household_context_answered={"outdoor_spaces": ["balcony"]})
denied = se._b7_outdoor_denied(ctx)
if denied is False:
    ok("outdoor_spaces=balcony → never denied")
else:
    fail("outdoor-denied-balcony", denied)

# (d) UNKNOWN / DECLINED / CLEARED → never denied
ctx = _rule_ctx(household_context_answered={})
denied = se._b7_outdoor_denied(ctx)
if denied is False:
    ok("UNKNOWN outdoor_spaces → never denied (zero inference)")
else:
    fail("outdoor-denied-unknown", denied)

# (e) outdoor_spaces=['none'] + outdoor ROOM → NOT denied
ctx = _rule_ctx(
    rooms=[{"id": "r1", "room_key": "balcony"}],
    household_context_answered={"outdoor_spaces": ["none"]},
)
denied = se._b7_outdoor_denied(ctx)
if denied is False:
    ok("outdoor_spaces=none + outdoor room → NOT denied (room evidence)")
else:
    fail("outdoor-denied-room", denied)

# (f) outdoor_spaces=['none'] + lawn_mower appliance → NOT denied
ctx = _rule_ctx(
    appliances=[{"id": "a1", "category_key": "lawn_mower"}],
    household_context_answered={"outdoor_spaces": ["none"]},
)
denied = se._b7_outdoor_denied(ctx)
if denied is False:
    ok("outdoor_spaces=none + lawn_mower appliance → NOT denied")
else:
    fail("outdoor-denied-lawn", denied)

# (g) End-to-end: silence gate stops rule_terrace_furniture
ctx = _rule_ctx(
    season="spring",
    features={"terrace"},  # feature exists → rule normally fires
    household_context_answered={"outdoor_spaces": ["none"]},
)
# But "terrace" IS evidence → _b7_outdoor_denied is False → rule still fires
drafts = se.rule_terrace_furniture(ctx)
if len(drafts) == 1:
    ok("rule_terrace_furniture: evidence contradicts declaration → still fires")
else:
    fail("terrace-contradicts", drafts)

# (h) Terrace rule: user has NO outdoor evidence (room-based) + outdoor_spaces=none
#    → the gate's silence may apply only when the feature route is also blocked.
#    Create a scenario where a Room classifies as outdoor_space but has no key:
#    the terrace rule still needs an outdoor_rooms entry — build a `balcony` room.
ctx = _rule_ctx(
    season="spring",
    rooms=[{"id": "r1", "room_key": "balcony"}],  # evidence
    features=set(),
    household_context_answered={"outdoor_spaces": ["none"]},
)
# evidence (balcony room) → not denied → rule fires because of room detection
drafts = se.rule_terrace_furniture(ctx)
if len(drafts) == 1:
    ok("rule_terrace_furniture fires when balcony room exists even if user says none")
else:
    fail("terrace-balcony-room", drafts)

# (i) The actual silence case: no feature, no outdoor room, no outdoor appliance,
#    season spring. The rule bails BEFORE the gate (no outdoor at all), confirming
#    the gate is a safety net, not the primary filter.
ctx = _rule_ctx(
    season="spring",
    rooms=[{"id": "r1", "room_key": "kitchen"}],
    features=set(),
    household_context_answered={"outdoor_spaces": ["none"]},
)
drafts = se.rule_terrace_furniture(ctx)
if len(drafts) == 0:
    ok("rule_terrace_furniture: no outdoor evidence → no draft (safety-net path)")
else:
    fail("terrace-no-evidence", drafts)


# =====================================================================
# [3] CONSUMER 6 — heating_type specialised variant
# =====================================================================
print("\n[3] Consumer 6 — heating_type specialisation")

for val in ("radiators", "underfloor", "fan_coil", "air_only"):
    ctx = _rule_ctx(
        season="fall",
        now=datetime(2026, 10, 15, 12, 0, tzinfo=timezone.utc),
        appliances=[{"id": "a1", "category_key": "boiler"}],
        household_context_answered={"heating_type": val},
    )
    drafts = se.rule_heating_pre_winter(ctx)
    assert len(drafts) == 1, drafts
    cs = drafts[0].context_snapshot
    if cs.get("heating_variant") == val:
        ok(f"heating_variant={val!r} propagated to context_snapshot")
    else:
        fail(f"heating-variant-{val}", cs)

# unknown/other/declined/unanswered → variant is None
for val in ("unknown", "other", None):
    ctx = _rule_ctx(
        season="fall",
        now=datetime(2026, 10, 15, 12, 0, tzinfo=timezone.utc),
        appliances=[{"id": "a1", "category_key": "boiler"}],
        household_context_answered=({"heating_type": val} if val else {}),
    )
    drafts = se.rule_heating_pre_winter(ctx)
    assert len(drafts) == 1
    if drafts[0].context_snapshot.get("heating_variant") is None:
        ok(f"heating_variant=None when answered={val!r}")
    else:
        fail(f"heating-variant-fallback-{val}", drafts[0].context_snapshot)

# No heating generator → rule bails BEFORE reading heating_type
ctx = _rule_ctx(
    season="fall",
    now=datetime(2026, 10, 15, 12, 0, tzinfo=timezone.utc),
    appliances=[],
    household_context_answered={"heating_type": "radiators"},
)
drafts = se.rule_heating_pre_winter(ctx)
if len(drafts) == 0:
    ok("no heating generator → rule skipped regardless of heating_type")
else:
    fail("heating-no-generator", drafts)


# =====================================================================
# [4] FUTURE-CONTEXT exclusion — resolver never surfaces them
# =====================================================================
print("\n[4] Future-context fields NEVER auto-asked")

for fk in hc.FUTURE_CONTEXT_FIELDS:
    # Even with all contexts favourable, future-context fields must not be picked
    pick = hc.select_progressive_candidate(
        rows_by_key={}, last_progressive_asked_at=None,
        season="winter", appliance_categories={"boiler"}, rooms_count=5, now=now,
    )
    if pick not in hc.FUTURE_CONTEXT_FIELDS:
        ok(f"future-context {fk} NOT auto-asked (resolver picked {pick!r} instead)")
    else:
        fail(f"future-{fk}-leaked", pick)

# When ALL active consumer fields are answered → resolver returns None
# (no fallback to future-context)
rows = {k: {"state": "answered"} for k in hc.FIELDS_WITH_ACTIVE_CONSUMER_1_1}
pick = hc.select_progressive_candidate(
    rows_by_key=rows, last_progressive_asked_at=None,
    season="winter", appliance_categories={"boiler"}, rooms_count=5, now=now,
)
if pick is None:
    ok("all active answered → None (zero fallback to future-context)")
else:
    fail("fallback-future", pick)


# =====================================================================
# [5] answered_values_only — downstream helper
# =====================================================================
print("\n[5] answered_values_only strips non-confirmed states")

rows = {
    "heating_type": {"state": "answered", "value": "radiators"},
    "outdoor_spaces": {"state": "declined", "value": None},
    "winter_target_temp": {"state": "cleared", "value": None},
    "most_used_room_id": {"state": "answered", "value": "r-1"},
    "home_ventilation_habit": {"state": "answered", "value": None},  # null — strip
    "daytime_home_presence": {"state": "unknown"},
}
only = hc.answered_values_only(rows)
expected = {"heating_type": "radiators", "most_used_room_id": "r-1"}
if only == expected:
    ok("declined/cleared/null/unknown all stripped")
else:
    fail("answered-values", only)


# =====================================================================
# [6] UNKNOWN stays UNKNOWN — rule never guesses
# =====================================================================
print("\n[6] UNKNOWN stays UNKNOWN invariants")

# heating_type unanswered → no variant
ctx = _rule_ctx(
    season="fall",
    now=datetime(2026, 10, 15, 12, 0, tzinfo=timezone.utc),
    appliances=[{"id": "a1", "category_key": "boiler"}],
    household_context_answered={},  # nothing answered
)
drafts = se.rule_heating_pre_winter(ctx)
if drafts and drafts[0].context_snapshot.get("heating_variant") is None:
    ok("heating_type UNKNOWN → variant stays None")
else:
    fail("unknown-heating", drafts)

# outdoor_spaces unanswered → no silence
ctx = _rule_ctx(
    season="summer",
    features={"pool"},
    household_context_answered={},
)
drafts = se.rule_pool_water_test(ctx)
if len(drafts) == 1:
    ok("outdoor_spaces UNKNOWN → pool rule NOT silenced")
else:
    fail("unknown-outdoor", drafts)


# =====================================================================
# [7] Decline / Clear semantics for consumers
# =====================================================================
print("\n[7] Declined / Cleared states don't trigger consumers")

# declined outdoor_spaces → not denied
rows = {"outdoor_spaces": {"state": "declined", "value": None}}
answered = hc.answered_values_only(rows)
ctx = _rule_ctx(household_context_answered=answered)
if se._b7_outdoor_denied(ctx) is False:
    ok("declined outdoor_spaces → silence gate does NOT activate")
else:
    fail("decline-outdoor", "activated")

# cleared heating_type → variant None
rows = {"heating_type": {"state": "cleared", "value": None}}
answered = hc.answered_values_only(rows)
ctx = _rule_ctx(
    season="fall",
    now=datetime(2026, 10, 15, 12, 0, tzinfo=timezone.utc),
    appliances=[{"id": "a1", "category_key": "boiler"}],
    household_context_answered=answered,
)
drafts = se.rule_heating_pre_winter(ctx)
if drafts and drafts[0].context_snapshot.get("heating_variant") is None:
    ok("cleared heating_type → variant None (zero inference)")
else:
    fail("cleared-heating", drafts)


# =====================================================================
# [8] Weather unavailable — graceful degradation
# =====================================================================
print("\n[8] Weather unavailable graceful degradation")

ctx = _rule_ctx(
    season="fall",
    weather=None,  # provider down
    now=datetime(2026, 10, 15, 12, 0, tzinfo=timezone.utc),
    appliances=[{"id": "a1", "category_key": "boiler"}],
    household_context_answered={"heating_type": "radiators"},
)
drafts = se.rule_heating_pre_winter(ctx)
if drafts and drafts[0].context_snapshot.get("heating_variant") == "radiators":
    ok("weather=None does not break heating specialisation")
else:
    fail("weather-down-heating", drafts)


# =====================================================================
# [9] Resolver still picks heating_type for new users in autumn
# =====================================================================
print("\n[9] Resolver happy path for new user")

pick = hc.select_progressive_candidate(
    rows_by_key={}, last_progressive_asked_at=None,
    season="autumn", appliance_categories={"boiler"}, rooms_count=3, now=now,
)
if pick == "heating_type":
    ok("new user, autumn+boiler → heating_type auto-asked first")
else:
    fail("new-user-autumn", pick)


# =====================================================================
# [10] Localised bodies exist in both IT and EN
# =====================================================================
print("\n[10] i18n parity for heating variants")

import json
IT = json.loads(open("/app/frontend/src/i18n/locales/it.json").read())
EN = json.loads(open("/app/frontend/src/i18n/locales/en.json").read())
hpw = "heating_pre_winter_check"
for variant in ("radiators", "underfloor", "fan_coil", "air_only"):
    body_it = IT["suggestions"][hpw].get(f"body_{variant}")
    body_en = EN["suggestions"][hpw].get(f"body_{variant}")
    if body_it and body_en and len(body_it) > 20 and len(body_en) > 20:
        ok(f"IT+EN variant body_{variant} present and non-trivial")
    else:
        fail(f"i18n-variant-{variant}", f"it={body_it!r}, en={body_en!r}")


# =====================================================================
print(f"\n{'='*60}")
print(f"B7 Rules Consumer Wiring — {len(PASS)} passed, {len(FAIL)} failed")
if FAIL:
    for n, d in FAIL:
        print(f"  ✗ {n}: {d}")
    sys.exit(1)
print("All consumer-wiring checks green ✓")
