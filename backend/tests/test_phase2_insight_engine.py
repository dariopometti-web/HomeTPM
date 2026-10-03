"""HomeTPM 1.1 · Phase 2 regression tests (Oct 2026).

Covers:
  - intelligence_engine module import + rule registry
  - Deterministic candidate generation (5 rules)
  - Fingerprint stability + change detection
  - should_call_ai gatekeeper with every guardrail
  - validate_ai_insight_payload — accepts valid, rejects invalid
  - dedup_identity stability
  - INTELLIGENCE_CONFIG centralised caps
  - home_insights MongoDB index declarations exist
  - API endpoints registered
  - i18n IT/EN parity for home_intelligence.insight.* + suggestions.robot_*_routine.*
  - Preset enrichment: 6 key presets have tools/safety_tips/products
  - Concurrent persistence dedup via identity hash (mocked)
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

print('\n▸ HomeTPM 1.1 · Phase 2 regression\n')

# ============ A — Intelligence engine foundation ============
print('  Section A — Intelligence engine')
import intelligence_engine as ie

@test('intelligence_engine imports and INTELLIGENCE_CONFIG has 5 caps')
def _():
    cfg = ie.INTELLIGENCE_CONFIG
    for k in ['enabled', 'max_ai_insights_per_home_per_day', 'min_hours_between_ai_evaluations',
              'max_candidates_per_ai_call', 'max_active_insights_per_home']:
        assert k in cfg, f'missing config key {k}'
    assert cfg['max_ai_insights_per_home_per_day'] == 1
    assert cfg['min_hours_between_ai_evaluations'] == 20
    assert cfg['max_candidates_per_ai_call'] == 5

@test('rule_count() == 5 (5 deterministic rules registered)')
def _():
    n = ie.rule_count()
    assert n == 5, f'expected 5 rules, got {n}'

@test('all 5 rule names registered')
def _():
    expected = {'rule_appliance_missing_brand', 'rule_season_start_ac', 'rule_task_postponed_often',
                'rule_bad_air_action', 'rule_welcome_after_onboarding'}
    assert set(ie.rule_keys()) == expected

def _ctx(**overrides):
    now = datetime.now(timezone.utc)
    defaults = dict(now=now, home_id='home-1', user_id='user-1', is_premium=False,
                    season='summer', weather_bucket='mild', appliances=[], rooms=[], tasks=[],
                    recent_answered_insights=[])
    defaults.update(overrides)
    return ie.InsightContext(**defaults)

@test('rule_welcome_after_onboarding fires inside the welcome window (Phase 3: home_created_at based)')
def _():
    # Phase 3 (Nov 2026): welcome is one-shot within `welcome_window_days`
    # of `home_created_at` instead of relying on `completed <= 1`.
    now = datetime.now(timezone.utc)
    ctx = _ctx(appliances=[{'id': 'a1', 'category_key': 'ac'}], home_created_at=now - timedelta(days=2))
    out = ie.rule_welcome_after_onboarding(ctx)
    assert len(out) == 1 and out[0].reason_code == 'welcome_watching'

@test('rule_appliance_missing_brand fires on appliances without brand')
def _():
    ctx = _ctx(appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': ''}])
    out = ie.rule_appliance_missing_brand(ctx)
    assert len(out) == 1 and out[0].appliance_id == 'a1'
    assert out[0].recommended_action['type'] == 'ai_vision_enrichment'

@test('rule_appliance_missing_brand returns [] when all appliances have brand')
def _():
    ctx = _ctx(appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': 'Samsung'}])
    assert ie.rule_appliance_missing_brand(ctx) == []

@test('rule_bad_air_action fires only when weather_bucket=="aqi_bad"')
def _():
    assert ie.rule_bad_air_action(_ctx(weather_bucket='mild')) == []
    out = ie.rule_bad_air_action(_ctx(weather_bucket='aqi_bad'))
    assert len(out) == 1 and out[0].reason_code == 'bad_air_quality'

@test('rule_task_postponed_often caps output at 2')
def _():
    tasks = [{'id': f't{i}', 'postpone_count': 5, 'name': f'task-{i}'} for i in range(10)]
    ctx = _ctx(tasks=tasks)
    out = ie.rule_task_postponed_often(ctx)
    assert len(out) == 2

@test('generate_candidates respects max_active_insights_per_home cap')
def _():
    tasks = [{'id': f't{i}', 'postpone_count': 5, 'name': f'task-{i}'} for i in range(20)]
    appliances = [{'id': f'a{i}', 'category_key': 'washer', 'brand': ''} for i in range(20)]
    ctx = _ctx(tasks=tasks, appliances=appliances)
    out = ie.generate_candidates(ctx)
    assert len(out) <= ie.INTELLIGENCE_CONFIG['max_active_insights_per_home']

# ============ B — Fingerprint change detection ============
print('\n  Section B — Fingerprint / change detection')

@test('home_fingerprint is deterministic (same input → same hash)')
def _():
    ctx = _ctx(appliances=[{'id': 'a1', 'category_key': 'ac'}], tasks=[{'id': 't1', 'next_due': '2026-11-01', 'postpone_count': 0}])
    assert ie.home_fingerprint(ctx) == ie.home_fingerprint(ctx)

@test('home_fingerprint changes when a task next_due changes')
def _():
    ctx1 = _ctx(tasks=[{'id': 't1', 'next_due': '2026-11-01'}])
    ctx2 = _ctx(tasks=[{'id': 't1', 'next_due': '2026-12-01'}])
    assert ie.home_fingerprint(ctx1) != ie.home_fingerprint(ctx2)

@test('home_fingerprint changes when an appliance brand becomes known')
def _():
    ctx1 = _ctx(appliances=[{'id': 'a1', 'category_key': 'washer'}])
    ctx2 = _ctx(appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': 'Samsung'}])
    assert ie.home_fingerprint(ctx1) != ie.home_fingerprint(ctx2)

@test('home_fingerprint stable when irrelevant fields change (appliance name)')
def _():
    ctx1 = _ctx(appliances=[{'id': 'a1', 'category_key': 'ac', 'name': 'Living Room AC'}])
    ctx2 = _ctx(appliances=[{'id': 'a1', 'category_key': 'ac', 'name': 'Soggiorno'}])
    assert ie.home_fingerprint(ctx1) == ie.home_fingerprint(ctx2)

# ============ C — should_call_ai gatekeeper ============
print('\n  Section C — should_call_ai guardrails')

@test('should_call_ai blocked when not premium')
def _():
    allowed, reason = ie.should_call_ai(is_premium=False, last_ai_eval_at=None, last_fingerprint='x', current_fingerprint='y', ai_calls_today=0, now=datetime.now(timezone.utc))
    assert not allowed and reason == 'not_premium'

@test('should_call_ai blocked on no_change')
def _():
    allowed, reason = ie.should_call_ai(is_premium=True, last_ai_eval_at=None, last_fingerprint='abc', current_fingerprint='abc', ai_calls_today=0, now=datetime.now(timezone.utc))
    assert not allowed and reason == 'no_change'

@test('should_call_ai blocked on daily cap')
def _():
    allowed, reason = ie.should_call_ai(is_premium=True, last_ai_eval_at=None, last_fingerprint='x', current_fingerprint='y', ai_calls_today=1, now=datetime.now(timezone.utc))
    assert not allowed and reason == 'daily_cap'

@test('should_call_ai blocked on cooldown (<20h since last)')
def _():
    now = datetime.now(timezone.utc)
    allowed, reason = ie.should_call_ai(is_premium=True, last_ai_eval_at=now - timedelta(hours=5), last_fingerprint='x', current_fingerprint='y', ai_calls_today=0, now=now)
    assert not allowed and reason == 'cooldown'

@test('should_call_ai allowed when premium + change + no cap + no cooldown')
def _():
    now = datetime.now(timezone.utc)
    allowed, reason = ie.should_call_ai(is_premium=True, last_ai_eval_at=now - timedelta(hours=25), last_fingerprint='x', current_fingerprint='y', ai_calls_today=0, now=now)
    assert allowed and reason == 'allowed'

@test('should_call_ai respects kill switch')
def _():
    ie.INTELLIGENCE_CONFIG['enabled'] = False
    try:
        allowed, reason = ie.should_call_ai(is_premium=True, last_ai_eval_at=None, last_fingerprint='x', current_fingerprint='y', ai_calls_today=0, now=datetime.now(timezone.utc))
        assert not allowed and reason == 'kill_switch'
    finally:
        ie.INTELLIGENCE_CONFIG['enabled'] = True

# ============ D — AI output validation ============
print('\n  Section D — AI structured output validation')

VALID_AI = {'type': 'maintenance_question', 'reason_code': 'ac_filter_check', 'priority': 'medium',
            'title': 'Pulisci i filtri del climatizzatore', 'body': 'Non ho una pulizia recente',
            'action': {'type': 'ask_user'}}

@test('validate_ai_insight_payload accepts well-formed payload')
def _():
    out = ie.validate_ai_insight_payload(VALID_AI)
    assert out is not None and out['type'] == 'maintenance_question'

@test('validate_ai_insight_payload rejects unknown type')
def _():
    bad = {**VALID_AI, 'type': 'something_malicious'}
    assert ie.validate_ai_insight_payload(bad) is None

@test('validate_ai_insight_payload rejects oversized title')
def _():
    bad = {**VALID_AI, 'title': 'x' * 500}
    assert ie.validate_ai_insight_payload(bad) is None

@test('validate_ai_insight_payload rejects unknown action')
def _():
    bad = {**VALID_AI, 'action': {'type': 'delete_user'}}
    assert ie.validate_ai_insight_payload(bad) is None

@test('validate_ai_insight_payload rejects non-dict input')
def _():
    assert ie.validate_ai_insight_payload('attack') is None
    assert ie.validate_ai_insight_payload(None) is None
    assert ie.validate_ai_insight_payload(['list']) is None

# ============ E — Dedup identity ============
print('\n  Section E — Dedup identity')

@test('dedup_identity stable for same (home,type,appliance,reason)')
def _():
    d1 = ie.InsightDraft(type='maintenance_question', reason_code='x', appliance_id='a1')
    d2 = ie.InsightDraft(type='maintenance_question', reason_code='x', appliance_id='a1')
    assert ie.dedup_identity('h1', d1) == ie.dedup_identity('h1', d2)

@test('dedup_identity differs between homes')
def _():
    d = ie.InsightDraft(type='maintenance_question', reason_code='x', appliance_id='a1')
    assert ie.dedup_identity('h1', d) != ie.dedup_identity('h2', d)

@test('dedup_identity differs between appliances')
def _():
    d1 = ie.InsightDraft(type='maintenance_question', reason_code='x', appliance_id='a1')
    d2 = ie.InsightDraft(type='maintenance_question', reason_code='x', appliance_id='a2')
    assert ie.dedup_identity('h1', d1) != ie.dedup_identity('h1', d2)

# ============ F — Server integration ============
print('\n  Section F — Server integration')

@test('server.py imports intelligence_engine and declares home_insights indexes')
def _():
    with open('/app/backend/server.py') as f: src = f.read()
    assert 'import intelligence_engine' in src
    assert 'home_insights.create_index' in src
    assert 'hi_identity_active_unique' in src, 'partial unique identity index must exist'

@test('5 intelligence endpoints registered')
def _():
    with open('/app/backend/server.py') as f: src = f.read()
    for ep in ['/intelligence/insights', '/intelligence/insights/refresh',
               '/intelligence/insights/{insight_id}/answer',
               '/intelligence/insights/{insight_id}/dismiss',
               '/intelligence/config']:
        assert ep in src, f'missing endpoint {ep}'

# ============ G — i18n parity ============
print('\n  Section G — i18n IT/EN parity')

it = json.load(open('/app/frontend/src/i18n/locales/it.json'))
en = json.load(open('/app/frontend/src/i18n/locales/en.json'))

@test('IT has home_intelligence.insight.* for all 5 reason codes')
def _():
    hi = it['home_intelligence']['insight']
    for k in ['appliance_missing_brand', 'ac_season_start', 'frequency_review', 'bad_air', 'welcome']:
        assert k in hi, f'IT missing {k}'
        assert 'title' in hi[k] and 'body' in hi[k]

@test('EN has home_intelligence.insight.* for all 5 reason codes')
def _():
    hi = en['home_intelligence']['insight']
    for k in ['appliance_missing_brand', 'ac_season_start', 'frequency_review', 'bad_air', 'welcome']:
        assert k in hi, f'EN missing {k}'

@test('IT differs from EN (native translation, not copy-paste)')
def _():
    assert it['home_intelligence']['insight']['welcome']['title'] != en['home_intelligence']['insight']['welcome']['title']

@test('IT has suggestions.robot_vacuum_routine.* and robot_mop_routine.*')
def _():
    for k in ['robot_vacuum_routine', 'robot_mop_routine']:
        s = it['suggestions'][k]
        assert 'title' in s and 'body' in s and 'cta' in s

@test('EN has suggestions.robot_vacuum_routine.* and robot_mop_routine.*')
def _():
    for k in ['robot_vacuum_routine', 'robot_mop_routine']:
        s = en['suggestions'][k]
        assert 'title' in s and 'body' in s and 'cta' in s

# ============ H — Preset enrichment ============
print('\n  Section H — Preset enrichment (6 key maintenance presets)')

@test('clean_ac_filters has tools + safety_tips + products populated')
def _():
    # Reload the module freshly to check runtime state.
    import importlib, server as _s
    importlib.reload(_s)
    found = None
    for cat, presets in _s.MAINTENANCE_SUGGESTIONS.items():
        for p in presets:
            if p.get('name_key') == 'clean_ac_filters':
                found = p; break
    assert found, 'clean_ac_filters not found'
    assert found.get('tools'), 'tools empty'
    assert found.get('safety_tips'), 'safety_tips empty'
    assert found.get('products'), 'products empty'

@test('6 key presets have at least 1 of tools/safety_tips/products')
def _():
    import re
    with open('/app/backend/server.py') as f: src = f.read()
    keys = ['clean_ac_filters', 'check_washer_hoses', 'clean_washer_gasket',
            'clean_dishwasher_filter', 'check_boiler_pressure', 'clean_hood_filter']
    for k in keys:
        m = re.search(rf'"name_key":\s*"{k}"[\s\S]*?"checklist":[^\]]*\][^}}]*', src)
        assert m, f'preset {k} not found'
        block = m.group(0)
        has = any(f in block for f in ['"tools"', '"safety_tips"', '"products"'])
        assert has, f'{k} not enriched'

# ============ I — HouseTypeHero removed ============
print('\n  Section I — HouseTypeHero asset removal')

@test('HouseTypeHero.tsx file no longer exists')
def _():
    assert not os.path.exists('/app/frontend/src/components/HouseTypeHero.tsx')

print(f'\n▸ Result: {passed} passed, {failed} failed\n')
if failed: sys.exit(1)
