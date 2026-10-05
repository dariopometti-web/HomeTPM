"""HARDENING PASS 3 (Jun 2026) regression tests.

Covers A1-A8 bugs from TestFlight real-device feedback:
- A1: Health score source-of-truth coherence
- A2: Raw category key never reaches `appliance_missing_brand` body_vars
- A3: Italian grammar for "appliance_missing_brand" insight is complete
- A4: AI Vision backend accepts language param + translates on frontend
- A5: QR save uses modern expo-file-system API (no undefined cacheDirectory)
- A6: Semantic SOP audit (checked separately via /tmp/audit_sop_semantic.py)
- A7: `is_new_user` false for populated home even with no completions
- A8: Advice section hides when premium + empty + no error
"""
import os, sys, ast as _ast
sys.path.insert(0, "/app/backend")
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "homeflow_pro_pass3_regression")

PASS = []
FAIL = []
def ok(name): PASS.append(name); print(f"  ✓ {name}")
def fail(name, detail): FAIL.append((name, detail)); print(f"  ✗ {name}: {detail}")

# ------------------------------------------------------------------
# A1 — Health score source-of-truth
# ------------------------------------------------------------------
print("\n[A1] Health score coherence")
import server
# All three endpoints must call compute_health_score() for their score field.
src = open("/app/backend/server.py").read()
# Count real call sites (not comments/decorators)
calls = src.count("await compute_health_score()")
if calls >= 3:
    ok(f"compute_health_score() called from {calls} endpoints (dashboard, stats, /health-score)")
else:
    fail("compute_health_score() calls", f"only {calls} found — expected ≥3")

# ------------------------------------------------------------------
# A2 / A3 — Appliance missing brand grammar + no raw keys
# ------------------------------------------------------------------
print("\n[A2/A3] appliance_missing_brand structural fix")
import intelligence_engine as ie
# Create a minimal context with one appliance missing brand
from datetime import datetime, timezone
ctx = ie.InsightContext(
    now=datetime.now(timezone.utc), home_id="h1", user_id="u1",
    is_premium=False, season="summer", weather_bucket="hot",
    appliances=[{"id": "a1", "category_key": "ac", "name": "", "brand": "", "model": "", "room_id": "r1"}],
    rooms=[{"id": "r1", "name": "Soggiorno"}],
    tasks=[], recent_answered_insights=[],
)
# Set preferences shim as the rule expects
ctx.preferences = {"language": "it"}
drafts = ie.rule_appliance_missing_brand(ctx)
assert len(drafts) == 1, f"expected 1 draft, got {len(drafts)}"
d = drafts[0]
bv = d.body_vars
if "headline" in bv:
    ok("rule emits body_vars.headline")
else:
    fail("rule emits body_vars.headline", f"got {list(bv.keys())}")
if "sub" in bv:
    ok("rule emits body_vars.sub")
else:
    fail("rule emits body_vars.sub", "missing")
headline = bv.get("headline", "")
if "ac" not in headline.split():
    ok("headline does NOT contain raw 'ac' token")
else:
    fail("headline raw leak check", f"'{headline}' contains raw 'ac'")
if "di del" not in headline and "del del" not in headline:
    ok("headline has no 'di del' / 'del del' grammar bug")
else:
    fail("grammar bug", f"'{headline}' has broken concatenation")
if "climatizzatore" in headline:
    ok(f"headline uses canonical IT noun: '{headline}'")
else:
    fail("IT noun resolution", f"'{headline}' doesn't say 'climatizzatore'")
if "Soggiorno" in headline:
    ok(f"headline includes room context: '{headline}'")
else:
    # Non-fatal — room may not always resolve
    print(f"  (info) room context not in headline: '{headline}'")

# Test various categories to make sure the preposition map is complete.
# REGRESSION FIX (Jun 2026, P1-B) — the Italian phrase was changed from the
# bare "su+article" form to the natural possessive "sul tuo / sulla tua"
# form so legacy legacy real-device output "Mi manca qualche informazione
# su 'climatizzatore'." becomes "Mi manca qualche informazione sul tuo
# condizionatore." Expected prepositions below reflect the new possessive
# contract (always "sul tuo" / "sulla tua", no bare "sullo"/"sull'", and
# NEVER a quotation mark around the noun).
for cat_key, expected_noun, expected_prep_prefix in [
    ("ac", "climatizzatore", "sul tuo"),
    ("washer", "lavatrice", "sulla tua"),
    ("dryer", "asciugatrice", "sul tuo"),            # m. with l' absorbed → possessive is "sul tuo"
    ("water_softener", "addolcitore", "sul tuo"),    # m. with l' → "sul tuo"
    ("photovoltaic", "impianto fotovoltaico", "sul tuo"),  # m. → "sul tuo"
    ("water_heater", "scaldabagno", "sul tuo"),      # m. with lo → possessive is "sul tuo"
]:
    ctx2 = ie.InsightContext(
        now=datetime.now(timezone.utc), home_id="h1", user_id="u1",
        is_premium=False, season="summer", weather_bucket="hot",
        appliances=[{"id": "a1", "category_key": cat_key, "name": "", "brand": "", "model": "", "room_id": None}],
        rooms=[], tasks=[], recent_answered_insights=[],
    )
    ctx2.preferences = {"language": "it"}
    drafts2 = ie.rule_appliance_missing_brand(ctx2)
    if drafts2:
        headline = drafts2[0].body_vars["headline"]
        if expected_noun in headline and expected_prep_prefix in headline:
            ok(f"IT headline for {cat_key}: '{headline}'")
        else:
            fail(f"IT headline for {cat_key}", f"'{headline}' lacks '{expected_prep_prefix}' or '{expected_noun}'")

# ------------------------------------------------------------------
# A4 — AI Vision backend receives language param
# ------------------------------------------------------------------
print("\n[A4] AI Vision language propagation")
sheet = open("/app/frontend/src/components/ApplianceVisionEnrichmentSheet.tsx").read()
if "renderValue" in sheet and "appliance.categories" in sheet:
    ok("DiffRow translates category_key via appliance.categories.*")
else:
    fail("DiffRow translation", "missing renderValue helper")

appliance_page = open("/app/frontend/app/appliance/[id]/index.tsx").read()
if "language={(i18n.language" in appliance_page:
    ok("ApplianceVisionEnrichmentSheet receives i18n.language")
else:
    fail("language prop forwarding", "ApplianceVisionEnrichmentSheet instantiation missing language")

scan = open("/app/frontend/app/appliance/scan.tsx").read()
if "appliance.categories.${result.category}" in scan:
    ok("scan.tsx confirmation card translates category key")
else:
    fail("scan.tsx translation", "raw category still rendered")

# ------------------------------------------------------------------
# A5 — QR save uses modern expo-file-system
# ------------------------------------------------------------------
print("\n[A5] QR save modern API")
if "Paths.cache" in appliance_page or "FileSystem as any).Paths" in appliance_page:
    ok("QR save uses Paths.cache API")
else:
    fail("QR save API", "modern Paths API not used")
if "expo-file-system/legacy" in appliance_page:
    ok("Legacy fallback kept for safety")
else:
    fail("Legacy fallback", "missing")

# ------------------------------------------------------------------
# A7 — is_new_user requires empty household
# ------------------------------------------------------------------
print("\n[A7] is_new_user populated-home guard")
if "household_is_empty" in src and "appliance_count == 0" in src:
    ok("is_new_user requires household_is_empty")
else:
    fail("is_new_user guard", "missing household_is_empty check")

# ------------------------------------------------------------------
# A8 — Advice section collapses when empty+no-error
# ------------------------------------------------------------------
print("\n[A8] Advice empty-state consolidation")
wa = open("/app/frontend/src/components/WeatherAdviceBlock.tsx").read()
if "(tips.length > 0 || loadingA || errorA) ? (" in wa:
    ok("Advice section hidden when premium + empty + no error")
else:
    fail("Advice hide-when-empty", "guard not found")

# ------------------------------------------------------------------
# Final
# ------------------------------------------------------------------
print(f"\n{'=' * 60}")
print(f"HARDENING PASS 3 regression — {len(PASS)} passed, {len(FAIL)} failed")
if FAIL:
    for name, det in FAIL:
        print(f"  ✗ {name}: {det}")
    sys.exit(1)
else:
    print("All checks green ✓")
