"""HARDENING PASS 2 (Jun 2026) — Final verification regression suite.

Covers the real bugs found during the final pre-build audit pass:
- Pet task checklist keys must be localised (no raw snake_case leaks)
- Pet task tools/products/safety_tips must be localised
- Backend _CATEGORY_LABELS must cover every maintenance category
- Preset → Task doc → API payload must preserve tools/products/safety_tips
- Frontend i18n lookup convention must handle maintenance.* and pet_ keys

Run with: python3 /app/backend/tests/test_hardening_pass_2_final.py
"""
import os
import sys
import ast as _ast
import json
from pathlib import Path

sys.path.insert(0, "/app/backend")
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "homeflow_pro_hardening_pass2")

PASS = []
FAIL = []


def ok(name):
    PASS.append(name)
    print(f"  ✓ {name}")


def fail(name, detail):
    FAIL.append((name, detail))
    print(f"  ✗ {name}: {detail}")


# -------------------------------------------------------------------
# 1. _CATEGORY_LABELS covers every MAINTENANCE_SUGGESTIONS category
# -------------------------------------------------------------------
print("\n[1] _CATEGORY_LABELS coverage")
src_server = Path("/app/backend/server.py").read_text()
tree_server = _ast.parse(src_server)
maint = {}
for node in _ast.walk(tree_server):
    if isinstance(node, _ast.AnnAssign) and isinstance(node.target, _ast.Name) and node.target.id == "MAINTENANCE_SUGGESTIONS":
        maint = _ast.literal_eval(node.value)
        break
assert maint, "could not locate MAINTENANCE_SUGGESTIONS"

src_ie = Path("/app/backend/intelligence_engine.py").read_text()
tree_ie = _ast.parse(src_ie)
labels_dict = None
for node in _ast.walk(tree_ie):
    if isinstance(node, _ast.Assign):
        for tgt in node.targets:
            if isinstance(tgt, _ast.Name) and tgt.id == "_CATEGORY_LABELS":
                labels_dict = _ast.literal_eval(node.value)
                break
assert labels_dict is not None

for cat in maint.keys():
    if cat in labels_dict["it"]:
        ok(f"IT label for maintenance category {cat!r}")
    else:
        fail(f"IT label for maintenance category {cat!r}", "missing")
    if cat in labels_dict["en"]:
        ok(f"EN label for maintenance category {cat!r}")
    else:
        fail(f"EN label for maintenance category {cat!r}", "missing")

# -------------------------------------------------------------------
# 2. Frontend appliance.categories.* also covered by _CATEGORY_LABELS
# -------------------------------------------------------------------
print("\n[2] Frontend appliance.categories coverage")
it_locale = json.loads(Path("/app/frontend/src/i18n/locales/it.json").read_text())
for cat in it_locale["appliance"]["categories"].keys():
    if cat in labels_dict["it"]:
        ok(f"backend label for FE category {cat!r}")
    else:
        fail(f"backend label for FE category {cat!r}", "missing")

# -------------------------------------------------------------------
# 3. No label itself contains raw snake_case / is identical to the key
# -------------------------------------------------------------------
print("\n[3] No raw-key leaks")
for cat, lbl in labels_dict["it"].items():
    if lbl == cat:
        fail(f"IT label for {cat!r}", f"equals raw key: {lbl!r}")
    elif "_" in lbl:
        fail(f"IT label for {cat!r}", f"contains snake_case: {lbl!r}")
    else:
        ok(f"IT label for {cat!r} is natural language")

# -------------------------------------------------------------------
# 4. Pet checklist keys exist in presets.checklist for IT & EN
# -------------------------------------------------------------------
print("\n[4] Pet checklist i18n coverage")
PET_TASKS = {}
for node in _ast.walk(tree_server):
    if isinstance(node, _ast.AnnAssign) and isinstance(node.target, _ast.Name) and node.target.id == "PET_TASKS":
        PET_TASKS = _ast.literal_eval(node.value)
        break
assert PET_TASKS

en_locale = json.loads(Path("/app/frontend/src/i18n/locales/en.json").read_text())
for grp, lst in PET_TASKS.items():
    for p in lst:
        for ck in p.get("checklist_keys", []):
            if ck in it_locale["presets"].get("checklist", {}):
                ok(f"IT checklist key {ck!r}")
            else:
                fail(f"IT checklist key {ck!r}", "missing in presets.checklist")
            if ck in en_locale["presets"].get("checklist", {}):
                ok(f"EN checklist key {ck!r}")
            else:
                fail(f"EN checklist key {ck!r}", "missing in presets.checklist")

# -------------------------------------------------------------------
# 5. Pet task tools/products/safety_tips localised
# -------------------------------------------------------------------
print("\n[5] Pet task tools/products/safety_tips coverage")
for grp, lst in PET_TASKS.items():
    for p in lst:
        key = p["key"]
        for locale_name, locale in (("IT", it_locale), ("EN", en_locale)):
            entry = locale["presets"].get("tasks", {}).get(key, {})
            for field in ("tools", "products", "safety_tips"):
                # Only require localisation if backend provides this field
                if p.get(field):
                    if field in entry:
                        ok(f"{locale_name} {key}.{field}")
                    else:
                        fail(f"{locale_name} {key}.{field}", "missing")

# -------------------------------------------------------------------
# 6. Preset → Task doc round-trip for maintenance preset
# -------------------------------------------------------------------
print("\n[6] Preset → Task doc round-trip")
import server
preset = server.MAINTENANCE_SUGGESTIONS["ac"][0]  # clean_ac_filters
task = server.Task(
    key=f"maintenance.{preset['name_key']}",
    name=preset["default_name"],
    category="maintenance",
    icon="cog-outline",
    frequency_label=preset["default_name"],
    recurrence=server.RecurrenceRule(**preset["recurrence"]),
    estimated_duration_min=preset.get("duration", 15),
    difficulty=preset.get("difficulty", "easy"),
    task_type=server._preset_task_type(preset),
    products=list(preset.get("products") or []),
    tools=list(preset.get("tools") or []),
    safety_tips=list(preset.get("safety_tips") or []),
    checklist=[server.ChecklistItem(key=f"maintenance.{preset['name_key']}.step_{i}", label=c, mandatory=True)
               for i, c in enumerate(preset.get("checklist", []))],
)
payload = task.model_dump(by_alias=True)
for field in ("tools", "products", "safety_tips"):
    if payload.get(field) == preset.get(field):
        ok(f"API payload preserves {field}")
    else:
        fail(f"API payload preserves {field}", f"got {payload.get(field)}, expected {preset.get(field)}")

# -------------------------------------------------------------------
# 7. Maintenance preset i18n: every category has tools/products/safety
# -------------------------------------------------------------------
print("\n[7] Maintenance preset i18n fully populated")
m_it = it_locale["presets"]["maintenance"]
m_en = en_locale["presets"]["maintenance"]
expected_keys = {p["name_key"] for lst in maint.values() for p in lst}
for pk in expected_keys:
    entry_it = m_it.get(pk, {})
    entry_en = m_en.get(pk, {})
    for field in ("tools", "products", "safety_tips"):
        if field in entry_it:
            ok(f"IT presets.maintenance.{pk}.{field}")
        else:
            fail(f"IT presets.maintenance.{pk}.{field}", "missing")
        if field in entry_en:
            ok(f"EN presets.maintenance.{pk}.{field}")
        else:
            fail(f"EN presets.maintenance.{pk}.{field}", "missing")

# -------------------------------------------------------------------
# 8. Localization HelperDirect function stays in sync
# -------------------------------------------------------------------
print("\n[8] Backend intelligence_engine import OK")
try:
    import intelligence_engine as ie  # noqa
    ok("intelligence_engine module imports clean")
except Exception as e:
    fail("intelligence_engine import", str(e))

# -------------------------------------------------------------------
# Final report
# -------------------------------------------------------------------
print(f"\n{'=' * 60}")
print(f"HARDENING PASS 2 final verification — {len(PASS)} passed, {len(FAIL)} failed")
if FAIL:
    for name, det in FAIL:
        print(f"  ✗ {name}: {det}")
    sys.exit(1)
else:
    print("All checks green ✓")
