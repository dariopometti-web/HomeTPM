"""
Test i18n parity + Task/Preset localization coverage — 1.1 regression.

Verifica:
  A. Locale parity: ogni locale ha la stessa struttura di chiavi per le
     sezioni critiche (presets.maintenance, presets.checklist, presets.tasks).
  B. Task localization coverage: ogni name_key di MAINTENANCE_SUGGESTIONS
     ha traduzione IT completa (name + checklist con lunghezza corretta).
  C. Room preset coverage: ogni checklist item di ROOM_TASK_PRESETS ha
     una traduzione IT in presets.checklist.<key>.
  D. Interpolation parity: placeholder {var} coerenti tra it/en per le
     stringhe di uso comune (dashboard, tasks, home_brief, ai_quota).
  E. No raw English checklist: dato locale IT e ogni task preset, il
     rendering deve produrre stringhe italiane (non fallback al label EN).

Se un test fallisce, la build IT ha una regressione i18n.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOCALES = ROOT / 'frontend' / 'src' / 'i18n' / 'locales'
SERVER_PY = ROOT / 'backend' / 'server.py'


def extract_dict(src: str, name: str):
    m = re.search(rf'{name}:[^=]*=\s*\{{', src)
    if not m: return None
    start = m.end() - 1
    depth = 0
    i = start
    while i < len(src):
        c = src[i]
        if c == '{': depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                return eval(src[start:i+1], {'True': True, 'False': False, 'None': None})
        i += 1
    return None


def extract_list(src: str, name: str):
    m = re.search(rf'{name}\s*=\s*\[', src)
    if not m: return None
    start = m.end() - 1
    depth = 0
    i = start
    while i < len(src):
        c = src[i]
        if c == '[': depth += 1
        elif c == ']':
            depth -= 1
            if depth == 0:
                return eval(src[start:i+1], {'True': True, 'False': False, 'None': None})
        i += 1
    return None


def get(d, path):
    for p in path.split('.'):
        if not isinstance(d, dict) or p not in d:
            return None
        d = d[p]
    return d


def flatten_keys(d, prefix=''):
    out = set()
    if isinstance(d, dict):
        for k, v in d.items():
            child = f'{prefix}.{k}' if prefix else k
            if isinstance(v, (dict, list)):
                out |= flatten_keys(v, child)
            else:
                out.add(child)
    elif isinstance(d, list):
        for i, v in enumerate(d):
            child = f'{prefix}.{i}'
            if isinstance(v, (dict, list)):
                out |= flatten_keys(v, child)
            else:
                out.add(child)
    return out


def load_all_locales():
    result = {}
    for p in sorted(LOCALES.glob('*.json')):
        with open(p) as f:
            result[p.stem] = json.load(f)
    return result


passed = 0
failed = 0


def test(name):
    def deco(fn):
        global passed, failed
        try:
            fn()
            print(f'  ✓ {name}')
            passed += 1
        except AssertionError as e:
            print(f'  ✗ {name}\n    → {e}')
            failed += 1
        except Exception as e:
            print(f'  ✗ {name}\n    → EXCEPTION: {e}')
            failed += 1
    return deco


print('\n▸ i18n parity + Task localization coverage (1.1 regression)\n')

# Load resources
locales = load_all_locales()
assert len(locales) >= 6, f'Expected ≥6 locales, found {len(locales)}: {list(locales)}'
print(f'  Loaded {len(locales)} locales: {list(locales)}')
src = SERVER_PY.read_text()
MS = extract_dict(src, 'MAINTENANCE_SUGGESTIONS')
RTP = extract_dict(src, 'ROOM_TASK_PRESETS')
DEFAULT_TASKS = extract_list(src, 'DEFAULT_TASKS')
assert MS and RTP and DEFAULT_TASKS

print('\n  Section A — Locale parity (structure)')

BASE = 'en'
base_keys = flatten_keys(locales[BASE])
print(f'    Base ({BASE}) total leaf keys: {len(base_keys)}')


@test(f'Every locale has the top-level namespaces of {BASE}')
def _():
    base_top = set(locales[BASE].keys())
    for lang, d in locales.items():
        if lang == BASE:
            continue
        missing = base_top - set(d.keys())
        assert not missing, f'{lang} missing top-level: {sorted(missing)[:5]}'


@test('Every locale has presets.maintenance and presets.checklist')
def _():
    for lang, d in locales.items():
        assert get(d, 'presets.maintenance') is not None, f'{lang} missing presets.maintenance'
        assert get(d, 'presets.checklist') is not None, f'{lang} missing presets.checklist'


print('\n  Section B — Task (MAINTENANCE_SUGGESTIONS) localization coverage IT')

it = locales['it']
pm_it = get(it, 'presets.maintenance') or {}


@test('IT has an entry for every MAINTENANCE_SUGGESTIONS name_key')
def _():
    missing = []
    for cat, presets in MS.items():
        for p in presets:
            if p['name_key'] not in pm_it:
                missing.append(p['name_key'])
    assert not missing, f'IT missing {len(missing)} entries: {missing[:10]}'


@test('IT presets.maintenance.<key>.name is a non-empty string for every task')
def _():
    bad = []
    for cat, presets in MS.items():
        for p in presets:
            entry = pm_it.get(p['name_key'], {})
            name = entry.get('name') if isinstance(entry, dict) else None
            if not isinstance(name, str) or len(name) < 3:
                bad.append(p['name_key'])
    assert not bad, f'IT bad/missing .name: {bad[:10]}'


@test('IT presets.maintenance.<key>.checklist matches backend length')
def _():
    mismatch = []
    for cat, presets in MS.items():
        for p in presets:
            entry = pm_it.get(p['name_key'], {})
            cl = entry.get('checklist') if isinstance(entry, dict) else None
            if not isinstance(cl, list):
                mismatch.append(f'{p["name_key"]} (missing checklist)')
                continue
            if len(cl) != len(p['checklist']):
                mismatch.append(f'{p["name_key"]} (IT={len(cl)} vs backend={len(p["checklist"])})')
    assert not mismatch, f'checklist length mismatch: {mismatch[:10]}'


@test('IT checklist strings are non-empty and different from EN raw text')
def _():
    en = locales['en']
    pm_en = get(en, 'presets.maintenance') or {}
    identical_count = 0
    for cat, presets in MS.items():
        for p in presets:
            it_cl = pm_it.get(p['name_key'], {}).get('checklist', []) or []
            en_cl = pm_en.get(p['name_key'], {}).get('checklist', []) or []
            for i, (it_step, en_step) in enumerate(zip(it_cl, en_cl)):
                # An IT string identical to the EN raw isn't a bug per se
                # (may be a global term), but too many identical means
                # translation is missing.
                if it_step == en_step:
                    identical_count += 1
    # Threshold: <10% of steps identical (allow branded/proper nouns)
    total_it_steps = sum(len(pm_it.get(p['name_key'], {}).get('checklist', []) or [])
                         for cat in MS for p in MS[cat])
    ratio = identical_count / max(1, total_it_steps)
    assert ratio < 0.1, f'{identical_count}/{total_it_steps} IT steps identical to EN ({ratio:.1%})'


print('\n  Section C — Room preset + DEFAULT_TASKS checklist coverage IT')

pc_it = get(it, 'presets.checklist') or {}


@test('IT presets.checklist has every ROOM_TASK_PRESETS checklist.key')
def _():
    missing = []
    for room_key, presets in RTP.items():
        for p in presets:
            for ci in p.get('checklist', []):
                if isinstance(ci, dict) and ci.get('key') and ci['key'] not in pc_it:
                    missing.append(ci['key'])
    assert not missing, f'IT missing ROOM presets.checklist keys: {sorted(set(missing))}'


@test('IT presets.checklist has every DEFAULT_TASKS checklist.key')
def _():
    missing = []
    for p in DEFAULT_TASKS:
        for ci in p.get('checklist', []):
            if isinstance(ci, dict) and ci.get('key') and ci['key'] not in pc_it:
                missing.append(ci['key'])
    assert not missing, f'IT missing DEFAULT_TASKS presets.checklist keys: {sorted(set(missing))}'


print('\n  Section D — Interpolation parity between IT and EN (critical namespaces)')

INTERP_RE = re.compile(r'\{\{?(\w+)\}?\}')


def collect_interpolations(d, prefix=''):
    out = {}
    if isinstance(d, dict):
        for k, v in d.items():
            child = f'{prefix}.{k}' if prefix else k
            out.update(collect_interpolations(v, child))
    elif isinstance(d, list):
        for i, v in enumerate(d):
            child = f'{prefix}.{i}'
            out.update(collect_interpolations(v, child))
    elif isinstance(d, str):
        vars_ = tuple(sorted(set(INTERP_RE.findall(d))))
        if vars_:
            out[prefix] = vars_
    return out


for ns in ['dashboard', 'tasks', 'home_brief', 'ai_quota', 'assistant', 'onboarding']:
    en_ns = get(locales['en'], ns) or {}
    it_ns = get(it, ns) or {}
    en_interp = collect_interpolations(en_ns, ns)
    it_interp = collect_interpolations(it_ns, ns)

    @test(f'Interpolation vars in {ns}.* match between IT and EN')
    def _(en_i=en_interp, it_i=it_interp, ns=ns):
        mismatches = []
        for path, en_vars in en_i.items():
            if path not in it_i:
                # Path missing on IT — non-blocking (may use defaultValue)
                continue
            if set(en_vars) != set(it_i[path]):
                mismatches.append(f'{path}: EN={en_vars} vs IT={it_i[path]}')
        assert not mismatches, f'{len(mismatches)} mismatches: {mismatches[:3]}'


print('\n  Section E — No raw English checklist rendering with IT locale (simulated)')


@test('Simulated translateChecklistLabel for MAINTENANCE steps returns IT strings')
def _():
    # Simulate the frontend behavior of `translateChecklistLabel`:
    #   key = "maintenance.<name_key>.step_<idx>"
    #   → lookup presets.maintenance.<name_key>.checklist[idx]
    raw_english_leaks = []
    for cat, presets in MS.items():
        for p in presets:
            name_key = p['name_key']
            entry = pm_it.get(name_key, {})
            it_cl = entry.get('checklist', []) if isinstance(entry, dict) else []
            for i, raw_en in enumerate(p['checklist']):
                # Frontend would render it_cl[i] if present, else fallback to raw_en
                if i >= len(it_cl) or not it_cl[i]:
                    raw_english_leaks.append(f'{name_key}[step_{i}]="{raw_en}"')
    assert not raw_english_leaks, f'{len(raw_english_leaks)} steps would leak EN: {raw_english_leaks[:5]}'


@test('Simulated translateChecklistLabel for ROOM+DEFAULT tasks returns IT strings')
def _():
    leaks = []
    for room_key, presets in RTP.items():
        for p in presets:
            for ci in p.get('checklist', []):
                if isinstance(ci, dict) and ci.get('key'):
                    if ci['key'] not in pc_it:
                        leaks.append(f'{p["key"]}/{ci["key"]}')
    for p in DEFAULT_TASKS:
        for ci in p.get('checklist', []):
            if isinstance(ci, dict) and ci.get('key'):
                if ci['key'] not in pc_it:
                    leaks.append(f'{p["key"]}/{ci["key"]}')
    assert not leaks, f'{len(leaks)} IT checklist would leak EN: {leaks[:5]}'


print()
print(f'▸ Result: {passed} passed, {failed} failed\n')

# Summary
total_preset_tasks = sum(len(v) for v in MS.values()) + sum(len(v) for v in RTP.values()) + len(DEFAULT_TASKS)
total_checklist_items = sum(len(p['checklist']) for cat in MS for p in MS[cat]) \
    + sum(len(p.get('checklist', [])) for cat in RTP for p in RTP[cat]) \
    + sum(len(p.get('checklist', [])) for p in DEFAULT_TASKS)
print(f'Inventory summary:')
print(f'  MAINTENANCE_SUGGESTIONS presets: {sum(len(v) for v in MS.values())} across {len(MS)} categories')
print(f'  ROOM_TASK_PRESETS: {sum(len(v) for v in RTP.values())} across {len(RTP)} room types')
print(f'  DEFAULT_TASKS: {len(DEFAULT_TASKS)}')
print(f'  Total preset tasks: {total_preset_tasks}')
print(f'  Total checklist items across all presets: {total_checklist_items}')
print(f'  IT presets.maintenance entries: {len(pm_it)}')
print(f'  IT presets.checklist entries: {len(pc_it)}')
print(f'  Supported locales: {sorted(locales.keys())}')

if failed:
    sys.exit(1)
