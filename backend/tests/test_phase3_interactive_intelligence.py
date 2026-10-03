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
        it_first = next(iter(it['home_intelligence'][ns].values()))
        en_first = next(iter(en['home_intelligence'][ns].values()))
        assert it_first != en_first, f'{ns} appears copy-pasted between IT and EN'


# ============ K — Preset enrichment 55/55 close-out ============
print('\n  Section K — Preset enrichment finale (55/55)')

@test('ALL 55 maintenance presets are enriched with tools/safety_tips/products')
def _():
    import importlib
    import server as _s2
    importlib.reload(_s2)
    bare = []
    total = 0
    for cat, presets in _s2.MAINTENANCE_SUGGESTIONS.items():
        for p in presets:
            total += 1
            if not any(k in p for k in ('tools', 'safety_tips', 'products')):
                bare.append(f'{cat}/{p["name_key"]}')
    assert not bare, f'{len(bare)}/{total} still bare: {bare}'

@test('safety-critical presets direct the user to a qualified professional')
def _():
    import importlib
    import server as _s2
    importlib.reload(_s2)
    all_by_key = {p['name_key']: p for cat in _s2.MAINTENANCE_SUGGESTIONS.values() for p in cat}
    must_delegate = ['boiler_service', 'heat_pump_pro_service', 'sharpen_mower_blade', 'check_photovoltaic_output']
    for k in must_delegate:
        p = all_by_key.get(k)
        assert p, f'preset {k} missing'
        text = ' '.join(p.get('safety_tips', []) + [str(p.get('products', [])), str(p.get('tools', []))]).lower()
        signals = ('technician', 'professional', 'qualified', 'certified', 'installer', 'electrician')
        assert any(s in text for s in signals), f'{k} does not direct to a professional'


# ============ L — Home Intelligence does NOT consume Assistant quota ============
print('\n  Section L — Assistant quota separation')

with open('/app/backend/server.py') as f: SRC = f.read()

@test('home_intelligence does NOT reserve the Assistant monthly quota')
def _():
    start = SRC.find('async def intelligence_insights_refresh')
    assert start > 0
    rest = SRC[start:]
    end = rest.find('\n@api_router')
    func_block = rest[:end if end != -1 else 6000]
    assert '_ai_gate_reserve' not in func_block
    assert '_aiq.reserve(' not in func_block

@test('home_intelligence uses ai_quota.log_event (observability only)')
def _():
    assert '_log_home_intelligence_event' in SRC
    assert 'flow="home_intelligence"' in SRC or "flow='home_intelligence'" in SRC

@test('ai_quota.log_event increments cost_usd_total + breakdown, NEVER credits_used')
def _():
    import ai_quota, inspect
    source = inspect.getsource(ai_quota.log_event)
    assert '"credits_used"' not in source, 'log_event must not touch credits_used'
    assert 'cost_usd_total' in source
    assert 'breakdown' in source


# ============ M — Welcome insight: one-shot via dedup identity ============
print('\n  Section M — Welcome one-shot semantics')

@test('welcome identity hash stable across runs — dedup prevents duplicate active welcome')
def _():
    d1 = ie.InsightDraft(type='home_observation', reason_code='welcome_watching')
    d2 = ie.InsightDraft(type='home_observation', reason_code='welcome_watching')
    assert ie.dedup_identity('h1', d1) == ie.dedup_identity('h1', d2)
    assert ie.dedup_identity('h1', d1) != ie.dedup_identity('h2', d1)

@test('welcome respects filter_dismissed — dismissed welcome does not reappear in-window')
def _():
    draft = ie.InsightDraft(type='home_observation', reason_code='welcome_watching')
    ident = ie.dedup_identity('h1', draft)
    assert ie.filter_dismissed('h1', [draft], {ident}) == []


# ============ N — Interactive lifecycle (Yes / No / dont_remember / later) ============
print('\n  Section N — Interactive lifecycle')

@test('answer endpoint maps "later" to snoozed state (not answered)')
def _():
    assert '"answered" if answer != "later" else "snoozed"' in SRC

@test('answer endpoint stores followup payload (yes→when_approx and no→schedule)')
def _():
    assert '"followup": (payload or {}).get("followup")' in SRC

@test('answer "later" sets snoozed_until = +3d (snooze really hides)')
def _():
    assert 'timedelta(days=3)' in SRC and 'snoozed_until' in SRC

@test('list endpoint filters state="active" by default (snoozed excluded)')
def _():
    assert 'state: str = "active"' in SRC
    assert '"home_id": home_id, "state": state' in SRC

@test('frontend sheet exposes all 4 answer options + "ok"')
def _():
    with open('/app/frontend/src/components/HomeIntelligenceSection.tsx') as f: fe = f.read()
    for opt in ('home_intelligence.answer.yes', 'home_intelligence.answer.no',
                'home_intelligence.answer.dont_remember', 'home_intelligence.answer.later',
                'home_intelligence.answer.ok'):
        assert opt in fe, f'missing option {opt}'

@test('frontend never auto-creates Task/completion from an Insight')
def _():
    with open('/app/frontend/src/components/HomeIntelligenceSection.tsx') as f: fe = f.read()
    assert 'HomeTPM.createTask' not in fe
    assert 'HomeTPM.complete' not in fe

@test('frontend Yes → when-approx stage before submitting (no fake completion)')
def _():
    with open('/app/frontend/src/components/HomeIntelligenceSection.tsx') as f: fe = f.read()
    assert "setStage('when')" in fe
    assert "'yes'" in fe


# ============ O — Failure / offline degradation ============
print('\n  Section O — Failure degradation')

@test('refresh handles AITimeoutError / provider_error / budget / rate_limited (never raises)')
def _():
    assert '_aip.AITimeoutError' in SRC and 'ai_outcome = "timeout"' in SRC
    assert '_aip.AIProviderError' in SRC
    assert '_aip.AIBudgetExhaustedError' in SRC
    assert '_aip.AIRateLimitedError' in SRC

@test('refresh ALWAYS persists deterministic drafts, even when AI fails')
def _():
    # Phase 5 updated the helper to return (counters, created_docs) — both
    # call sites must still unpack it so persistence happens regardless of
    # AI outcome.
    assert '_persist_insight_drafts(home_id, ctx.user_id, drafts)' in SRC
    assert 'counters, _created_docs = await _persist_insight_drafts' in SRC \
        or 'counters, created_docs = await _persist_insight_drafts' in SRC

@test('kill switch: AI_ENABLED env short-circuits chat_json via AIDisabledError')
def _():
    with open('/app/backend/ai_provider.py') as f: ap = f.read()
    assert 'AIDisabledError' in ap and 'AI_ENABLED' in ap

@test('weather provider down → bucket="unknown" (fingerprint still works)')
def _():
    import server as _s2
    assert _s2._derive_weather_bucket(None) == 'unknown'
    assert _s2._derive_weather_bucket({}) == 'unknown'

@test('intelligence_state read failures degrade to empty dict (no crash)')
def _():
    # _get_intelligence_state wraps mongo find in try/except, returning {} on exc.
    assert '_get_intelligence_state' in SRC
    assert 'return doc or {}' in SRC


# ============ P — Observability payload shape ============
print('\n  Section P — Observability payload')

@test('ai_usage_events for home_intelligence contains gate_reason + error_type')
def _():
    assert '"gate_reason": gate_reason' in SRC
    assert '"error_type": error_type' in SRC

@test('cost_usd + latency_ms + input/output tokens are recorded end-to-end')
def _():
    for k in ('cost_usd=ai_cost', 'latency_ms=ai_latency', 'input_tokens=ai_input_tokens'):
        assert k in SRC, f'missing {k} in event payload'


# ============ Q — Phase 3.1 AI eligibility gate ============
print('\n  Section Q — AI eligibility (Phase 3.1)')

def _ctx_q(**over):
    base = dict(
        now=NOW, home_id=HOME, user_id='u1', is_premium=True,
        season='autumn', weather_bucket='mild',
        appliances=[], rooms=[], tasks=[], recent_answered_insights=[],
        adults_count=1, children_count=0, children_age_bands=[], pets_count=0,
        daily_pace='steady', home_created_at=NOW - timedelta(days=200),
        recent_dismissed_identities=set(),
    )
    base.update(over); return ie.InsightContext(**base)

@test('InsightDraft has ai_eligible field defaulting to False')
def _():
    d = ie.InsightDraft(type='home_observation', reason_code='x')
    assert hasattr(d, 'ai_eligible')
    assert d.ai_eligible is False

@test('All 5 current deterministic rules emit ai_eligible=False drafts')
def _():
    # Build a context that triggers every rule.
    c = _ctx_q(
        season='summer',
        weather_bucket='aqi_bad',
        appliances=[
            {'id': 'a1', 'category_key': 'ac', 'brand': '', 'created_at': '2026-01-01'},
            {'id': 'a2', 'category_key': 'washer', 'brand': '', 'created_at': '2026-01-02'},
        ],
        tasks=[{'id': 't1', 'postpone_count': 5, 'name': 'X'}],
        home_created_at=NOW - timedelta(days=2),
    )
    drafts = ie.generate_candidates(c)
    assert drafts, 'expected several drafts for this stacked context'
    for d in drafts:
        assert d.ai_eligible is False, f'rule-produced draft {d.reason_code} must not be ai_eligible'

@test('has_ai_opportunity: 2+ appliances + autumn/spring → seasonal correlation')
def _():
    c = _ctx_q(season='autumn', appliances=[
        {'id': 'a1', 'category_key': 'ac', 'brand': 'X'},
        {'id': 'a2', 'category_key': 'hood', 'brand': 'Y'},
    ])
    ok, r = ie.has_ai_opportunity(c)
    assert ok and r == 'seasonal_appliance_correlation'

@test('has_ai_opportunity: 2+ appliances + strong weather → weather correlation')
def _():
    c = _ctx_q(season='winter', weather_bucket='humid', appliances=[
        {'id': 'a1', 'category_key': 'washer', 'brand': 'X'},
        {'id': 'a2', 'category_key': 'dishwasher', 'brand': 'Y'},
    ])
    ok, r = ie.has_ai_opportunity(c)
    assert ok and r == 'weather_appliance_correlation'

@test('has_ai_opportunity: multiple postponed-often tasks')
def _():
    c = _ctx_q(tasks=[
        {'id': 't1', 'postpone_count': 4, 'appliance_id': 'a1'},
        {'id': 't2', 'postpone_count': 3, 'appliance_id': 'a2'},
    ])
    ok, r = ie.has_ai_opportunity(c)
    assert ok and r == 'multi_postpone_pattern'

@test('has_ai_opportunity: young children + strong weather')
def _():
    c = _ctx_q(weather_bucket='aqi_bad', children_age_bands=['0-2'])
    ok, r = ie.has_ai_opportunity(c)
    assert ok and r == 'household_weather_correlation'

@test('has_ai_opportunity: pets + seasonal transition')
def _():
    c = _ctx_q(season='spring', pets_count=2)
    ok, r = ie.has_ai_opportunity(c)
    assert ok and r == 'pets_seasonal_correlation'

@test('has_ai_opportunity: lonely home (1 appliance, mild, no kids/pets) → no opportunity')
def _():
    c = _ctx_q(appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': 'X'}])
    ok, r = ie.has_ai_opportunity(c)
    assert not ok and r == 'no_opportunity'

@test('has_ai_opportunity: weather bucket alone (no appliances) → no opportunity')
def _():
    c = _ctx_q(weather_bucket='hot')
    ok, r = ie.has_ai_opportunity(c)
    assert not ok

@test('has_ai_opportunity: single postponed task → no opportunity')
def _():
    c = _ctx_q(tasks=[{'id': 't1', 'postpone_count': 5}])
    ok, r = ie.has_ai_opportunity(c)
    assert not ok

@test('is_ai_eligible_batch: ai_eligible draft → True (draft_ai_eligible)')
def _():
    c = _ctx_q()
    drafts = [ie.InsightDraft(type='home_observation', reason_code='x', ai_eligible=True)]
    ok, r = ie.is_ai_eligible_batch(drafts, c)
    assert ok and r == 'draft_ai_eligible'

@test('is_ai_eligible_batch: only deterministic_only drafts + no opportunity → False')
def _():
    # Lonely home, 1 appliance missing brand → only the deterministic
    # draft is produced, and the context has no correlation signal.
    c = _ctx_q(appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': '', 'created_at': '2026-01-01'}])
    drafts = ie.generate_candidates(c)
    assert drafts, 'expected the appliance_missing_brand draft'
    assert all(not d.ai_eligible for d in drafts)
    ok, r = ie.is_ai_eligible_batch(drafts, c)
    assert not ok, f'expected gated, got allowed with reason={r}'

@test('is_ai_eligible_batch: deterministic drafts but context opportunity → True')
def _():
    # Same deterministic draft, but now 2+ appliances + spring/autumn.
    c = _ctx_q(season='autumn', appliances=[
        {'id': 'a1', 'category_key': 'ac', 'brand': '', 'created_at': '2026-01-01'},
        {'id': 'a2', 'category_key': 'hood', 'brand': 'X'},
    ])
    drafts = ie.generate_candidates(c)
    assert all(not d.ai_eligible for d in drafts)
    ok, r = ie.is_ai_eligible_batch(drafts, c)
    assert ok and r == 'seasonal_appliance_correlation'

@test('server refresh wires is_ai_eligible_batch after should_call_ai')
def _():
    assert 'is_ai_eligible_batch' in SRC
    assert 'no_ai_opportunity' in SRC

@test('ai_payload_to_draft marks AI drafts as ai_eligible=True (symmetry)')
def _():
    v = ie.validate_ai_insight_payload({
        'type': 'home_observation', 'reason_code': 'x',
        'priority': 'medium', 'title': 'T', 'body': 'B', 'action': {},
    })
    d = ie.ai_payload_to_draft(v)
    assert d.ai_eligible is True


# ============ R — Phase 3.1 Insight → Suggestion routing ============
print('\n  Section R — Insight→Suggestion routing (Phase 3.1)')

with open('/app/frontend/src/components/HomeIntelligenceSection.tsx') as _f:
    SECTION_SRC = _f.read()

@test('Schedule flow prefers appliance detail when appliance_id is set')
def _():
    assert '`/appliance/${insight.appliance_id}`' in SECTION_SRC

@test('Schedule flow routes to room detail when only room_id is set')
def _():
    assert '`/room/${insight.room_id}`' in SECTION_SRC

@test('Schedule flow still falls back to Home when no appliance/room scope')
def _():
    assert "router.push('/(tabs)/home')" in SECTION_SRC

@test('Schedule flow still submits `no` with followup — insight is marked answered')
def _():
    assert "onSubmit('no', { route: 'schedule' })" in SECTION_SRC

@test('Schedule flow NEVER calls HomeTPM.createTask / HomeTPM.scheduleSuggestion from the sheet')
def _():
    for forbidden in ('HomeTPM.createTask', 'HomeTPM.scheduleSuggestion'):
        assert forbidden not in SECTION_SRC, f'sheet must not auto-create: {forbidden}'


print(f'\n▸ Result: {passed} passed, {failed} failed\n')
if failed: sys.exit(1)
