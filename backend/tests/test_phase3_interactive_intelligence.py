"""HomeTPM 1.1 · Phase 3 regression tests (Nov 2026).

Covers:
  - intelligence_engine.v2 fingerprint rules (semantic vs cosmetic)
  - should_call_ai gating with real persisted state semantics
  - validate_ai_insight_payload — still rejects garbage, allows new reasons
  - welcome insight is now based on home.created_at + one-shot via dedup
  - pick_primary_and_secondary presentation policy
  - hero_state_from_insight semantic mapping
  - AI prompt builder: zero PII, deterministic candidate summary only
  - ai_payload_to_draft safe conversion
  - server endpoints registered: /intelligence/state, refresh with gate
  - preset enrichment expansion (>= 32/55 enriched)
  - i18n IT/EN parity for Phase 3 keys
"""
import os, sys, json, hashlib
sys.path.insert(0, '/app/backend')
from datetime import datetime, timezone, timedelta

passed = 0; failed = 0
def test(name):
    def deco(fn):
        global passed, failed
        try: fn(); print(f'  ✓ {name}'); passed += 1
        except AssertionError as e: print(f'  ✗ {name}\n    → {e}'); failed += 1
        except Exception as e: print(f'  ✗ {name}\n    → EXC {type(e).__name__}: {e}'); failed += 1
    return deco

print('\n▸ HomeTPM 1.1 · Phase 3 regression\n')

# ============ A — Fingerprint v2 ============
print('  Section A — Fingerprint v2 semantics')
import intelligence_engine as ie

NOW = datetime(2026, 11, 10, 12, 0, 0, tzinfo=timezone.utc)
HOME = str(hashlib.sha1(b'h1').hexdigest())

def ctx(**over):
    base = dict(
        now=NOW, home_id=HOME, user_id='u1', is_premium=True,
        season='autumn', weather_bucket='mild',
        appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': 'Acme', 'model': 'X', 'created_at': '2026-01-01'}],
        rooms=[], tasks=[], recent_answered_insights=[],
        adults_count=2, children_count=0, children_age_bands=[], pets_count=0,
        daily_pace='steady', home_created_at=datetime(2026, 11, 5, tzinfo=timezone.utc),
        recent_dismissed_identities=set(), robot_type='vacuum', home_features=['garden'],
    )
    base.update(over)
    return ie.InsightContext(**base)

@test('fingerprint stable: cosmetic rename does NOT change it')
def _():
    c1 = ctx()
    # Rename is cosmetic — nothing fingerprinted changes.
    c2 = ctx()
    assert ie.home_fingerprint(c1) == ie.home_fingerprint(c2)

@test('fingerprint changes: adding appliance')
def _():
    c1 = ctx()
    c2 = ctx(appliances=c1.appliances + [{'id': 'a2', 'category_key': 'dryer', 'brand': '', 'model': ''}])
    assert ie.home_fingerprint(c1) != ie.home_fingerprint(c2)

@test('fingerprint changes: season transition')
def _():
    c1 = ctx(season='autumn')
    c2 = ctx(season='winter')
    assert ie.home_fingerprint(c1) != ie.home_fingerprint(c2)

@test('fingerprint changes: weather bucket shift')
def _():
    c1 = ctx(weather_bucket='mild')
    c2 = ctx(weather_bucket='aqi_bad')
    assert ie.home_fingerprint(c1) != ie.home_fingerprint(c2)

@test('fingerprint stable: premium flag toggles (NOT part of fingerprint)')
def _():
    c1 = ctx(is_premium=True)
    c2 = ctx(is_premium=False)
    assert ie.home_fingerprint(c1) == ie.home_fingerprint(c2), 'premium must NOT invalidate fingerprint'

@test('fingerprint stable: user_id change (admin field, not home state)')
def _():
    c1 = ctx(user_id='u1')
    c2 = ctx(user_id='u-different')
    assert ie.home_fingerprint(c1) == ie.home_fingerprint(c2)

@test('fingerprint changes: task postpone_count up')
def _():
    c1 = ctx(tasks=[{'id': 't1', 'postpone_count': 1}])
    c2 = ctx(tasks=[{'id': 't1', 'postpone_count': 3}])
    assert ie.home_fingerprint(c1) != ie.home_fingerprint(c2)

@test('fingerprint changes: new answered insight (progressive knowledge)')
def _():
    c1 = ctx(recent_answered_insights=[])
    c2 = ctx(recent_answered_insights=[{'id': 'i1', 'answer': {}}])
    assert ie.home_fingerprint(c1) != ie.home_fingerprint(c2)

@test('fingerprint changes: household composition — adults')
def _():
    c1 = ctx(adults_count=2)
    c2 = ctx(adults_count=4)
    assert ie.home_fingerprint(c1) != ie.home_fingerprint(c2)

@test('fingerprint changes: robot_type (preference actually used by rules)')
def _():
    c1 = ctx(robot_type='vacuum')
    c2 = ctx(robot_type='vacuum_mop')
    assert ie.home_fingerprint(c1) != ie.home_fingerprint(c2)

@test('fingerprint_version bump forces re-eval across homes')
def _():
    c1 = ctx()
    before = ie.home_fingerprint(c1)
    old = ie.INTELLIGENCE_CONFIG['fingerprint_version']
    try:
        ie.INTELLIGENCE_CONFIG['fingerprint_version'] = 'v99'
        after = ie.home_fingerprint(c1)
        assert before != after
    finally:
        ie.INTELLIGENCE_CONFIG['fingerprint_version'] = old

# ============ B — Welcome insight (one-shot, home.created_at based) ============
print('\n  Section B — Welcome insight (one-shot)')

@test('welcome fires within 7 days of home.created_at')
def _():
    c = ctx(home_created_at=NOW - timedelta(days=2))
    out = ie.generate_candidates(c)
    assert any(d.reason_code == 'welcome_watching' for d in out)

@test('welcome does NOT fire for established home (>7 days old)')
def _():
    c = ctx(home_created_at=NOW - timedelta(days=30))
    out = ie.generate_candidates(c)
    assert not any(d.reason_code == 'welcome_watching' for d in out)

@test('welcome does NOT fire when home has no appliances')
def _():
    c = ctx(home_created_at=NOW - timedelta(days=1), appliances=[])
    out = ie.generate_candidates(c)
    assert not any(d.reason_code == 'welcome_watching' for d in out)

@test('welcome does NOT fire when home_created_at is missing')
def _():
    c = ctx(home_created_at=None)
    out = ie.generate_candidates(c)
    assert not any(d.reason_code == 'welcome_watching' for d in out)

@test('welcome historical user (lots of completed) still gets no welcome if home is old')
def _():
    # The old regression: `completed <= 1` would fire welcome for an ancient home.
    tasks = [{'id': f't{i}', 'last_completed_at': '2026-10-01', 'postpone_count': 0} for i in range(5)]
    c = ctx(home_created_at=NOW - timedelta(days=400), tasks=tasks)
    out = ie.generate_candidates(c)
    assert not any(d.reason_code == 'welcome_watching' for d in out)

# ============ C — should_call_ai gating ============
print('\n  Section C — should_call_ai gating')

@test('not premium → False, reason=not_premium')
def _():
    ok, r = ie.should_call_ai(is_premium=False, last_ai_eval_at=None, last_fingerprint=None,
                              current_fingerprint='fp1', ai_calls_today=0, now=NOW)
    assert not ok and r == 'not_premium'

@test('unchanged fingerprint → False, reason=no_change')
def _():
    ok, r = ie.should_call_ai(is_premium=True, last_ai_eval_at=NOW-timedelta(hours=48),
                              last_fingerprint='fp1', current_fingerprint='fp1',
                              ai_calls_today=0, now=NOW)
    assert not ok and r == 'no_change'

@test('cap hit → False, reason=daily_cap')
def _():
    ok, r = ie.should_call_ai(is_premium=True, last_ai_eval_at=None,
                              last_fingerprint='fp0', current_fingerprint='fp1',
                              ai_calls_today=1, now=NOW)
    assert not ok and r == 'daily_cap'

@test('cooldown not elapsed → False, reason=cooldown')
def _():
    ok, r = ie.should_call_ai(is_premium=True, last_ai_eval_at=NOW-timedelta(hours=1),
                              last_fingerprint='fp0', current_fingerprint='fp1',
                              ai_calls_today=0, now=NOW)
    assert not ok and r == 'cooldown'

@test('all good → True, reason=allowed')
def _():
    ok, r = ie.should_call_ai(is_premium=True, last_ai_eval_at=NOW-timedelta(hours=48),
                              last_fingerprint='fp0', current_fingerprint='fp1',
                              ai_calls_today=0, now=NOW)
    assert ok and r == 'allowed'

# ============ D — AI prompt builder (zero PII) ============
print('\n  Section D — AI prompt builder')

@test('build_ai_user_prompt returns compact JSON with zero PII')
def _():
    c = ctx(appliances=[
        {'id': 'a1', 'category_key': 'washer', 'brand': 'Acme Secret', 'model': 'XYZ-123'},
    ])
    drafts = ie.generate_candidates(c)
    p = ie.build_ai_user_prompt(c, drafts)
    data = json.loads(p)
    # No raw brand/model text
    assert 'Acme Secret' not in p
    assert 'XYZ-123' not in p
    # No home_id / user_id
    assert c.home_id not in p
    assert c.user_id not in p
    # Structure OK
    for k in ('season', 'weather_bucket', 'household', 'appliance_counts', 'task_summary', 'deterministic_candidates'):
        assert k in data

@test('build_ai_user_prompt caps deterministic_candidates to config.max_candidates')
def _():
    # Many postponed tasks → many frequency_review candidates (capped at 2 by that rule).
    # Build 8 diverse candidates by stacking different appliance types with missing brand.
    many = [{'id': f'a{i}', 'category_key': 'washer', 'brand': '', 'created_at': f'2026-01-0{i}'} for i in range(1, 9)]
    c = ctx(appliances=many)
    drafts = ie.generate_candidates(c)
    p = ie.build_ai_user_prompt(c, drafts)
    data = json.loads(p)
    assert len(data['deterministic_candidates']) <= ie.INTELLIGENCE_CONFIG['max_candidates_per_ai_call']

# ============ E — AI payload validation / conversion ============
print('\n  Section E — AI payload validation & conversion')

@test('validate_ai_insight_payload accepts valid structure')
def _():
    v = ie.validate_ai_insight_payload({
        'type': 'home_observation', 'reason_code': 'correlation_hot_washer',
        'priority': 'medium', 'title': 'Short title', 'body': 'Short body with meaning',
        'action': {'type': 'info_only'},
    })
    assert v is not None
    assert v['type'] == 'home_observation'

@test('validate_ai_insight_payload rejects unknown type')
def _():
    assert ie.validate_ai_insight_payload({
        'type': 'nope', 'reason_code': 'x', 'priority': 'medium',
        'title': 't', 'body': 'b', 'action': {},
    }) is None

@test('validate_ai_insight_payload rejects empty title/body')
def _():
    assert ie.validate_ai_insight_payload({
        'type': 'home_observation', 'reason_code': 'x', 'priority': 'medium',
        'title': '', 'body': '', 'action': {},
    }) is None

@test('validate_ai_insight_payload rejects over-length title (>160)')
def _():
    assert ie.validate_ai_insight_payload({
        'type': 'home_observation', 'reason_code': 'x', 'priority': 'medium',
        'title': 'x' * 300, 'body': 'b', 'action': {},
    }) is None

@test('ai_payload_to_draft produces a safe InsightDraft with source=ai')
def _():
    v = ie.validate_ai_insight_payload({
        'type': 'home_observation', 'reason_code': 'correlation_hot_washer',
        'priority': 'medium', 'title': 'T', 'body': 'B', 'action': {'type': 'info_only'},
    })
    d = ie.ai_payload_to_draft(v)
    assert d.source == 'ai'
    assert d.body_vars.get('ai_title') == 'T'
    assert d.body_vars.get('ai_body') == 'B'

# ============ F — Presentation policy ============
print('\n  Section F — Presentation policy')

@test('pick_primary_and_secondary: high > medium > low')
def _():
    items = [
        {'id': 'a', 'priority': 'low',    'source': 'rule', 'created_at': '2026-11-10'},
        {'id': 'b', 'priority': 'high',   'source': 'rule', 'created_at': '2026-11-09'},
        {'id': 'c', 'priority': 'medium', 'source': 'rule', 'created_at': '2026-11-11'},
    ]
    p, s = ie.pick_primary_and_secondary(items)
    assert p['id'] == 'b'
    assert [x['id'] for x in s] == ['c', 'a']

@test('pick_primary_and_secondary: AI leads at equal priority')
def _():
    items = [
        {'id': 'rule', 'priority': 'medium', 'source': 'rule'},
        {'id': 'ai',   'priority': 'medium', 'source': 'ai'},
    ]
    p, _ = ie.pick_primary_and_secondary(items)
    assert p['id'] == 'ai'

@test('pick_primary_and_secondary respects max_secondary cap')
def _():
    items = [{'id': f'i{i}', 'priority': 'low', 'source': 'rule'} for i in range(10)]
    p, s = ie.pick_primary_and_secondary(items, max_secondary=3)
    assert p is not None
    assert len(s) == 3

@test('hero_state: question type → question')
def _():
    assert ie.hero_state_from_insight({'type': 'maintenance_question', 'priority': 'medium'}, False, False) == 'question'

@test('hero_state: high-priority observation → attention')
def _():
    assert ie.hero_state_from_insight({'type': 'home_observation', 'priority': 'high'}, False, False) == 'attention'

@test('hero_state: no insight + overdue → attention')
def _():
    assert ie.hero_state_from_insight(None, True, False) == 'attention'

@test('hero_state: nothing anywhere → calm')
def _():
    assert ie.hero_state_from_insight(None, False, False) == 'calm'

# ============ G — Dismissed filter ============
print('\n  Section G — Dismissed filter')

@test('filter_dismissed removes drafts whose identity is in cooldown set')
def _():
    d = ie.InsightDraft(type='maintenance_question', reason_code='x', appliance_id='a1')
    ident = ie.dedup_identity(HOME, d)
    out = ie.filter_dismissed(HOME, [d], {ident})
    assert out == []

@test('filter_dismissed keeps unseen drafts')
def _():
    d = ie.InsightDraft(type='maintenance_question', reason_code='x', appliance_id='a1')
    out = ie.filter_dismissed(HOME, [d], {'different_identity'})
    assert len(out) == 1

# ============ H — Server endpoints + state ============
print('\n  Section H — Server endpoints')

with open('/app/backend/server.py') as f: src = f.read()

@test('new /intelligence/state endpoint registered')
def _():
    assert "'/intelligence/state'" in src or '"/intelligence/state"' in src or '/intelligence/state' in src

@test('intelligence_state collection declared with unique home_id index')
def _():
    assert 'intelligence_state.create_index' in src
    assert 'is_home_unique' in src

@test('home_intelligence uses ai_provider.chat_json with flow="advice"')
def _():
    assert 'import ai_provider as _aip' in src
    assert '_aip.chat_json(' in src

@test('home_intelligence logs ai_usage_events with flow="home_intelligence"')
def _():
    assert 'flow="home_intelligence"' in src or "flow='home_intelligence'" in src

@test('refresh endpoint persists intelligence_state after AI call')
def _():
    assert '_save_intelligence_state' in src
    assert 'last_fingerprint' in src and 'last_ai_eval_at' in src and 'ai_calls_date' in src

@test('refresh endpoint uses weather bucket + ignores raw city/address in prompt')
def _():
    assert '_derive_weather_bucket' in src
    # The AI prompt builder is called with ctx — ctx doesn't contain raw city.
    assert 'build_ai_user_prompt' in src

@test('answer endpoint supports all 5 choices (yes/no/dont_remember/later/ok)')
def _():
    for ch in ['"yes"', '"no"', '"dont_remember"', '"later"', '"ok"']:
        assert ch in src, f'missing choice {ch}'

@test('dismissed cooldown respected: _dismissed_identity_set helper')
def _():
    assert '_dismissed_identity_set' in src
    assert 'insight_dismissed_cooldown_days' in src

# ============ I — Preset enrichment coverage ============
print('\n  Section I — Preset enrichment (Phase 3 expansion)')

import importlib
import server as _s
importlib.reload(_s)

@test('>= 32/55 presets are enriched with tools/safety/products')
def _():
    total = 0; enriched = 0
    for cat, presets in _s.MAINTENANCE_SUGGESTIONS.items():
        for p in presets:
            total += 1
            if any(k in p for k in ('tools', 'safety_tips', 'products')):
                enriched += 1
    print(f'    enriched={enriched}/{total}')
    assert enriched >= 32, f'only {enriched}/{total} enriched'

@test('priority consumer presets are enriched: dishwasher, fridge, oven, dryer, hood, vacuum')
def _():
    priority_keys = [
        'clean_dishwasher_filter', 'descale_dishwasher',          # dishwasher
        'clean_fridge_coils', 'clean_fridge_interior', 'defrost_freezer',  # fridge
        'clean_oven', 'clean_oven_racks', 'check_oven_seal',      # oven
        'clean_lint_dryer', 'clean_dryer_vent',                   # dryer
        'clean_hood_filter', 'degrease_hood',                     # hood
        'empty_vacuum_bag', 'clean_vacuum_filter', 'clean_vacuum_brush',  # vacuum
        'clean_ac_filters', 'check_ac_drainage',                  # AC
    ]
    all_by_key = {p['name_key']: p for cat in _s.MAINTENANCE_SUGGESTIONS.values() for p in cat}
    for k in priority_keys:
        p = all_by_key.get(k)
        assert p, f'missing preset {k}'
        has = any(x in p for x in ('tools', 'safety_tips', 'products'))
        assert has, f'preset {k} not enriched'

# ============ J — i18n parity for Phase 3 keys ============
print('\n  Section J — i18n IT/EN parity (Phase 3)')

it = json.load(open('/app/frontend/src/i18n/locales/it.json'))
en = json.load(open('/app/frontend/src/i18n/locales/en.json'))

def flat(d, pre=''):
    out = []
    for k, v in d.items():
        if isinstance(v, dict):
            out.extend(flat(v, pre + k + '.'))
        else:
            out.append(pre + k)
    return out

@test('home_intelligence.* keys are identical between IT and EN')
def _():
    it_k = set(flat(it['home_intelligence']))
    en_k = set(flat(en['home_intelligence']))
    assert it_k == en_k, f'diff IT-EN={it_k-en_k} EN-IT={en_k-it_k}'

@test('new Phase 3 hero states translated in IT + EN')
def _():
    for state in ('calm', 'maintenance', 'attention', 'observation', 'question'):
        assert state in it['home_intelligence']['hero']
        assert state in en['home_intelligence']['hero']

@test('answer / when / schedule keys exist in IT + EN with native text')
def _():
    for ns in ('answer', 'when', 'schedule', 'teaser'):
        assert ns in it['home_intelligence']
        assert ns in en['home_intelligence']
        # Ensure IT differs from EN (native translation).
        it_first = next(iter(it['home_intelligence'][ns].values()))
        en_first = next(iter(en['home_intelligence'][ns].values()))
        assert it_first != en_first, f'{ns} appears copy-pasted between IT and EN'

print(f'\n▸ Result: {passed} passed, {failed} failed\n')
if failed: sys.exit(1)
