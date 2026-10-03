"""
HomeTPM 1.1 — Phase 1 regression tests (Oct 2026).

Covers:
  - Household composition (adults_count, children_count, children_age_bands)
    with backward-compat for legacy household_size.
  - house_type deprecated from onboarding, still readable/writable via API.
  - Weather resilience: last_known_good served when provider fails.
  - Robot routine Suggestions (2 new rules fire when robot_type != "none").
  - Suggestions engine rule count = 17 (15 pre + 2 new).
"""
import os
import sys
sys.path.insert(0, '/app/backend')

from dataclasses import asdict
from datetime import datetime, timezone


def test(name):
    def deco(fn):
        try:
            fn()
            print(f'  ✓ {name}')
            return True
        except AssertionError as e:
            print(f'  ✗ {name}\n    → {e}')
            return False
        except Exception as e:
            print(f'  ✗ {name}\n    → EXCEPTION: {type(e).__name__}: {e}')
            return False
    return deco


results = []
print('\n▸ HomeTPM 1.1 · Phase 1 regression\n')

# ============ Section A — Preferences / Household model ============
print('  Section A — Household composition model')


@test('Preferences model accepts adults_count/children_count/children_age_bands')
def _():
    from server import Preferences
    p = Preferences(id='prefs',
                    adults_count=2,
                    children_count=1,
                    children_age_bands=['0-3'])
    assert p.adults_count == 2
    assert p.children_count == 1
    assert p.children_age_bands == ['0-3']


results.append(_)


@test('Preferences model backward-compat: new fields in PreferencesUpdate are optional')
def _():
    from server import PreferencesUpdate
    u = PreferencesUpdate()  # all optional
    assert u.adults_count is None
    assert u.children_count is None
    assert u.children_age_bands is None


results.append(_)


@test('OnboardingApply accepts adults_count/children_count/children_age_bands')
def _():
    from server import OnboardingApply
    o = OnboardingApply(
        adults_count=2,
        children_count=2,
        children_age_bands=['0-3', '4-10'],
    )
    assert o.adults_count == 2
    assert o.children_count == 2
    assert o.children_age_bands == ['0-3', '4-10']


results.append(_)


# ============ Section B — house_type preservation ============
print('\n  Section B — house_type deprecated but preserved')


@test('PreferencesUpdate still has house_type (backward-compat API)')
def _():
    from server import PreferencesUpdate
    u = PreferencesUpdate(house_type='apartment')
    assert u.house_type == 'apartment'


results.append(_)


@test('house_type endpoints exist in server.py')
def _():
    with open('/app/backend/server.py') as f:
        src = f.read()
    assert '/user/house-type' in src, '/user/house-type endpoint missing'
    assert 'async def read_house_type' in src
    assert 'async def update_house_type' in src


results.append(_)


# ============ Section C — Suggestions Engine ============
print('\n  Section C — Suggestions engine rules')


@test('rule_count() == 17 (15 pre + 2 robot routines)')
def _():
    import suggestions_engine
    n = suggestions_engine.rule_count()
    assert n == 17, f'expected 17 rules, got {n}'


results.append(_)


@test('rule_robot_vacuum_routine + rule_robot_mop_routine registered')
def _():
    import suggestions_engine
    keys = set(suggestions_engine.rule_keys())
    assert 'rule_robot_vacuum_routine' in keys
    assert 'rule_robot_mop_routine' in keys


results.append(_)


def _make_ctx(**overrides):
    from suggestions_engine import RuleContext, compute_season
    now = datetime.now(timezone.utc)
    defaults = dict(
        now=now,
        season=compute_season(now),
        weather=None,
        rooms=[],
        appliances=[],
        room_keys=set(),
        appliance_categories=set(),
        features=set(),
        pet_counts={'cats': 0, 'dogs': 0},
        cleaning_level='balanced',
        household_size=2,
        tasks=[],
    )
    defaults.update(overrides)
    return RuleContext(**defaults)


@test('rule_robot_vacuum_routine fires only when robot_type != "none"')
def _():
    import suggestions_engine as se
    ctx_none = _make_ctx(robot_type='none')
    assert se.rule_robot_vacuum_routine(ctx_none) == []
    ctx_vacuum = _make_ctx(robot_type='vacuum')
    out = se.rule_robot_vacuum_routine(ctx_vacuum)
    assert len(out) == 1
    assert out[0].key == 'robot_vacuum_routine'
    assert out[0].suggested_task_type == 'routine'
    assert out[0].suggested_impact == 'optional'
    assert out[0].scope == 'house'


results.append(_)


@test('rule_robot_mop_routine fires only when robot_type == "vacuum_mop"')
def _():
    import suggestions_engine as se
    ctx_vacuum_only = _make_ctx(robot_type='vacuum')
    assert se.rule_robot_mop_routine(ctx_vacuum_only) == []
    ctx_combo = _make_ctx(robot_type='vacuum_mop')
    out = se.rule_robot_mop_routine(ctx_combo)
    assert len(out) == 1
    assert out[0].key == 'robot_mop_routine'


results.append(_)


@test('Robot vacuum cadence boosts with young children (every 4d vs 7d)')
def _():
    import suggestions_engine as se
    ctx_normal = _make_ctx(robot_type='vacuum', children_count=0, children_age_bands=[])
    ctx_toddler = _make_ctx(robot_type='vacuum', children_count=1, children_age_bands=['0-3'])
    normal = se.rule_robot_vacuum_routine(ctx_normal)[0]
    toddler = se.rule_robot_vacuum_routine(ctx_toddler)[0]
    assert normal.context_snapshot['every_days'] == 7
    assert toddler.context_snapshot['every_days'] == 4


results.append(_)


@test('Robot vacuum cadence dampened with daily_pace="minimum"')
def _():
    import suggestions_engine as se
    ctx = _make_ctx(robot_type='vacuum', daily_pace='minimum')
    out = se.rule_robot_vacuum_routine(ctx)[0]
    assert out.context_snapshot['every_days'] == 10


results.append(_)


# ============ Section D — Weather resilience ============
print('\n  Section D — Weather last_known_good + concurrent dedup')


@test('weather._LKG dict exists and is populated by _cache_put')
def _():
    import weather
    weather._CACHE.clear()
    weather._LKG.clear()
    weather._cache_put('w:1.0:2.0:en', {'current': {'temp': 20}})
    assert 'w:1.0:2.0:en' in weather._LKG


results.append(_)


@test('weather._lkg_get returns value within 24h')
def _():
    import weather
    weather._LKG.clear()
    weather._cache_put('ckey', {'current': {'temp': 25}})
    got = weather._lkg_get('ckey')
    assert got is not None
    data, fetched_at = got
    assert data['current']['temp'] == 25
    assert fetched_at > 0


results.append(_)


@test('weather._INFLIGHT dict exists for concurrent dedup')
def _():
    import weather
    assert hasattr(weather, '_INFLIGHT')
    assert isinstance(weather._INFLIGHT, dict)


results.append(_)


# ============ Section E — Hero component existence ============
print('\n  Section E — HomeIntelligenceHero component')


@test('HomeIntelligenceHero.tsx exists and exports HeroState (Phase 3 semantic states)')
def _():
    p = '/app/frontend/src/components/HomeIntelligenceHero.tsx'
    assert os.path.exists(p)
    with open(p) as f:
        src = f.read()
    # Phase 3 (Nov 2026) replaced the legacy 'normal' / 'upcoming' / 'alert'
    # Hero state union with semantic states derived from the Insight engine:
    # 'calm' | 'maintenance' | 'attention' | 'observation' | 'question'.
    # The HeroState type is now imported from `@/src/api` rather than defined
    # in this file.
    assert "import type { HeroState" in src or "export type HeroState" in src
    # Must handle every Phase 3 state visually. The state names appear as
    # keys in a per-state map (icon/colour/period lookups) rather than as
    # quoted literals, so we search for the bare identifier.
    for s in ('calm', 'maintenance', 'attention', 'observation', 'question'):
        assert s in src, f'missing Hero state branch {s}'


results.append(_)


@test('HomeIntelligenceHero rendered in app/(tabs)/home.tsx')
def _():
    with open('/app/frontend/app/(tabs)/home.tsx') as f:
        src = f.read()
    assert '<HomeIntelligenceHero' in src
    # HouseTypeHero may still be referenced in comments but NOT as JSX/import.
    assert 'import HouseTypeHero' not in src, 'HouseTypeHero import still present in home.tsx'
    assert '<HouseTypeHero' not in src, 'HouseTypeHero still rendered as JSX in home.tsx'


results.append(_)


@test('my-home.tsx no longer imports HouseTypeHero')
def _():
    with open('/app/frontend/app/(tabs)/my-home.tsx') as f:
        src = f.read()
    assert 'import HouseTypeHero' not in src


results.append(_)


# ============ Section F — i18n keys ============
print('\n  Section F — i18n IT + EN coverage')


@test('IT has home_intelligence namespace with 3 hero states')
def _():
    import json
    d = json.load(open('/app/frontend/src/i18n/locales/it.json'))
    hi = d.get('home_intelligence', {}).get('hero', {})
    for state in ['normal', 'upcoming', 'alert']:
        assert state in hi, f'IT missing home_intelligence.hero.{state}'
        assert 'title' in hi[state]
        assert 'subtitle' in hi[state]


results.append(_)


@test('EN has home_intelligence namespace with 3 hero states')
def _():
    import json
    d = json.load(open('/app/frontend/src/i18n/locales/en.json'))
    hi = d.get('home_intelligence', {}).get('hero', {})
    for state in ['normal', 'upcoming', 'alert']:
        assert state in hi, f'EN missing home_intelligence.hero.{state}'
        assert 'title' in hi[state]
        assert 'subtitle' in hi[state]


results.append(_)


@test('IT has onboarding.household.adults/children/age_bands_label')
def _():
    import json
    d = json.load(open('/app/frontend/src/i18n/locales/it.json'))
    h = d.get('onboarding', {}).get('household', {})
    for k in ['adults', 'children', 'age_bands_label', 'age_band_0_3', 'age_band_4_10', 'age_band_11_17']:
        assert k in h, f'IT missing onboarding.household.{k}'


results.append(_)


@test('EN has onboarding.household.adults/children/age_bands_label')
def _():
    import json
    d = json.load(open('/app/frontend/src/i18n/locales/en.json'))
    h = d.get('onboarding', {}).get('household', {})
    for k in ['adults', 'children', 'age_bands_label', 'age_band_0_3', 'age_band_4_10', 'age_band_11_17']:
        assert k in h, f'EN missing onboarding.household.{k}'


results.append(_)


@test('IT and EN translations are different (not EN copy-paste in IT)')
def _():
    import json
    it = json.load(open('/app/frontend/src/i18n/locales/it.json'))
    en = json.load(open('/app/frontend/src/i18n/locales/en.json'))
    it_normal = it['home_intelligence']['hero']['normal']['title']
    en_normal = en['home_intelligence']['hero']['normal']['title']
    assert it_normal != en_normal, 'IT must be natively translated, not EN duplicate'
    it_adults = it['onboarding']['household']['adults']
    en_adults = en['onboarding']['household']['adults']
    assert it_adults.lower() != en_adults.lower(), 'IT adults must differ from EN adults'


results.append(_)


# ============ Section G — Onboarding step list ============
print('\n  Section G — Onboarding wizard no longer collects house_type')


@test('onboarding.tsx STEPS array does not include "house_type"')
def _():
    with open('/app/frontend/app/onboarding.tsx') as f:
        src = f.read()
    # Find the STEPS array literal
    import re
    m = re.search(r'const STEPS[^=]*=\s*\[([\s\S]*?)\];', src)
    assert m, 'STEPS array not found'
    block = m.group(1)
    # 'house_type' must not appear as a step id (comment references are fine
    # because they are stripped by the regex pattern search below).
    assert "id: 'house_type'" not in block, 'house_type step must be removed from STEPS'


results.append(_)


# ============ Summary ============
passed = sum(bool(r) for r in results)
total = len(results)
print(f'\n▸ Result: {passed}/{total} tests passed\n')
if passed < total:
    sys.exit(1)
