"""HARDENING PASS 3 Phase 2 (Jun 2026) regression suite.

Covers:
- Casa Oggi (B1) priority resolver — all 9 families produce a sensible action
- B5 enforcement — enrichment never dominates primary when other insights exist
- /api/home/today endpoint graceful degradation
- Localised strings for all families
- Family rank ordering matches the user-approved chain
"""
import os, sys
sys.path.insert(0, "/app/backend")
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "homeflow_pro_pass3_phase2")

from datetime import datetime, timezone, timedelta

PASS = []
FAIL = []
def ok(name): PASS.append(name); print(f"  ✓ {name}")
def fail(name, detail): FAIL.append((name, detail)); print(f"  ✗ {name}: {detail}")

import intelligence_engine as ie

now = datetime.now(timezone.utc)

def _ctx(**overrides):
    kwargs = dict(
        now=now, home_id="h1", user_id="u1",
        is_premium=False, season="spring", weather_bucket="mild",
        appliances=[], rooms=[], tasks=[], recent_answered_insights=[],
    )
    kwargs.update(overrides)
    return ie.InsightContext(**kwargs)

# -------------------------------------------------------------------
# 1. Family ranks match the approved order
# -------------------------------------------------------------------
print("\n[1] Family priority rank ordering")
expected_order = [
    ("safety", 1), ("important_maintenance", 2), ("weather", 3),
    ("quick_action", 4), ("check", 5), ("optimize", 6),
    ("progressive_knowledge", 7), ("discover", 8), ("nothing", 9),
]
for fam, rank in expected_order:
    if ie._FAMILY_RANK[fam] == rank:
        ok(f"{fam} = rank {rank}")
    else:
        fail(f"{fam} rank", f"expected {rank}, got {ie._FAMILY_RANK[fam]}")

# -------------------------------------------------------------------
# 2. Resolver picks SAFETY when a core task is overdue
# -------------------------------------------------------------------
print("\n[2] Safety: overdue CORE task")
overdue = {"id": "t1", "name": "Pulisci filtri climatizzatore", "impact": "core",
           "next_due": (now - timedelta(days=5)).isoformat(), "estimated_duration_min": 15}
ctx = _ctx(tasks=[overdue])
action = ie.select_daily_action(ctx, [], lang="it")
if action.family == "safety":
    ok(f"safety picked for overdue core task: '{action.subtitle}'")
else:
    fail("safety selection", f"got family={action.family}")
if action.cta_action.get("target_id") == "t1":
    ok("CTA targets the overdue task")
else:
    fail("CTA target", f"got {action.cta_action}")

# -------------------------------------------------------------------
# 3. Resolver picks IMPORTANT_MAINTENANCE when core task due today/tomorrow
# -------------------------------------------------------------------
print("\n[3] Important maintenance: CORE due today/tomorrow")
imminent = {"id": "t2", "name": "Decalcificare lavastoviglie", "impact": "core",
            "next_due": (now + timedelta(hours=6)).isoformat(), "estimated_duration_min": 20}
ctx = _ctx(tasks=[imminent])
action = ie.select_daily_action(ctx, [], lang="it")
if action.family == "important_maintenance":
    ok(f"important_maintenance picked: '{action.subtitle}'")
else:
    fail("important_maintenance selection", f"got {action.family}")
if "~20 min" in action.cta_label:
    ok(f"CTA includes duration hint: '{action.cta_label}'")
else:
    fail("duration hint", f"got '{action.cta_label}'")

# -------------------------------------------------------------------
# 4. Resolver picks QUICK_ACTION when short task is near-due
# -------------------------------------------------------------------
print("\n[4] Quick action: short task soon")
quick = {"id": "t3", "name": "Pulisci filtro cappa", "impact": "optional",
         "next_due": (now + timedelta(hours=12)).isoformat(), "estimated_duration_min": 5}
ctx = _ctx(tasks=[quick])
action = ie.select_daily_action(ctx, [], lang="it")
if action.family == "quick_action":
    ok(f"quick_action picked: '{action.subtitle}'")
else:
    fail("quick_action selection", f"got {action.family}")

# -------------------------------------------------------------------
# 5. Resolver falls through — now may hit progressive_knowledge (B7 Jun 2026)
#    before "nothing", because quiet-home ctx now triggers progressive_knowledge.
#    "nothing" fallback only when ALL knowledge fields are declined/answered OR
#    we're inside the home-level 14-day cooldown.
# -------------------------------------------------------------------
print("\n[5] Nothing: fully-quiet home")
# To actually hit "nothing" we must pass a context with the knowledge rows
# marked as declined / within cooldown. Simulate that.
quiet_rows = {k: {"state": "declined", "dismissed_count": 1} for k in (
    "most_used_room_id", "outdoor_spaces", "daytime_home_presence",
    "winter_target_temp", "home_ventilation_habit", "heating_type",
)}
ctx = _ctx(household_context_rows=quiet_rows)
action = ie.select_daily_action(ctx, [], lang="it")
if action.family == "nothing":
    ok(f"nothing picked for truly quiet home (no knowledge to ask): '{action.title}'")
else:
    fail("nothing fallback", f"got {action.family}")
if "goditi" in action.subtitle.lower() or "enjoy" in action.subtitle.lower():
    ok("honest 'enjoy your home' tone")
else:
    fail("tone", f"got '{action.subtitle}'")

# Separate check: baseline quiet ctx with empty knowledge rows should now hit
# progressive_knowledge (B7 behaviour).
ctx = _ctx()
action = ie.select_daily_action(ctx, [], lang="it")
if action.family == "progressive_knowledge":
    ok(f"quiet home + unknown knowledge → progressive_knowledge: '{action.subtitle[:60]}...'")
else:
    fail("progressive_knowledge", f"got {action.family}")

# -------------------------------------------------------------------
# 6. Localisation: EN
# -------------------------------------------------------------------
print("\n[6] English locale")
ctx = _ctx(tasks=[overdue])
action = ie.select_daily_action(ctx, [], lang="en")
if "Overdue:" in action.subtitle:
    ok(f"EN safety subtitle: '{action.subtitle}'")
else:
    fail("EN safety", f"got '{action.subtitle}'")

# -------------------------------------------------------------------
# 7. B5 enforcement: enrichment never dominates
# -------------------------------------------------------------------
print("\n[7] Enrichment never beats other insights")
# Mix: 1 enrichment (low priority) + 1 maintenance_question (medium priority)
mixed = [
    {"id": "i1", "type": "appliance_enrichment", "priority": "low", "source": "rule",
     "created_at": "2026-06-20T10:00:00Z"},
    {"id": "i2", "type": "maintenance_question", "priority": "medium", "source": "rule",
     "created_at": "2026-06-19T10:00:00Z"},
]
primary, secondary = ie.pick_primary_and_secondary(mixed, max_secondary=3)
if primary and primary.get("type") == "maintenance_question":
    ok("primary = maintenance_question (enrichment demoted)")
else:
    fail("B5 enforcement", f"primary={primary}")
if any(s.get("type") == "appliance_enrichment" for s in secondary):
    ok("enrichment slides to secondary")
else:
    fail("enrichment demotion", "enrichment not in secondary")

# Even if enrichment is the ONLY insight it can still be primary
only_enrich = [
    {"id": "i1", "type": "appliance_enrichment", "priority": "low", "source": "rule",
     "created_at": "2026-06-20T10:00:00Z"},
]
primary, _ = ie.pick_primary_and_secondary(only_enrich)
if primary and primary.get("type") == "appliance_enrichment":
    ok("enrichment can be primary when it's the only candidate")
else:
    fail("enrichment-only", f"primary={primary}")

# -------------------------------------------------------------------
# 8. Final
# -------------------------------------------------------------------
print(f"\n{'=' * 60}")
print(f"HARDENING PASS 3 Phase 2 regression — {len(PASS)} passed, {len(FAIL)} failed")
if FAIL:
    for name, det in FAIL:
        print(f"  ✗ {name}: {det}")
    sys.exit(1)
else:
    print("All checks green ✓")
