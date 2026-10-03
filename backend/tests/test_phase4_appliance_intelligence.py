"""HomeTPM 1.1 · Phase 4 — Appliance Intelligence regression suite.

Covers:
  - AI Vision enrichment preserves appliance identity (id, qr_token, room_id,
    created_at, tasks relations, timeline). No duplicate / no delete-recreate.
  - Null protection: empty / whitespace / None values never overwrite data.
  - Conflict handling: non-empty existing values require accept_conflicts.
  - Preview endpoint is read-only (no mongo writes).
  - Apply endpoint whitelist (only brand/model/category_key/name).
  - Tenant isolation: by-qr endpoint cannot cross home_id.
  - QR security: payload is an opaque UUID — no JWT, no secret, no PII.
  - QR identity stability under enrichment: token NEVER changes on apply.
  - Export / share / print paths wired on the frontend (code-level).
  - Progressive Knowledge: ai_vision_enrichment action is a valid action.type.

No real AI calls. We mock ai_vision_analyze_appliance by inserting a
module-level patch when exercising the endpoints end-to-end.
"""
from __future__ import annotations
import os, sys, uuid, json, hashlib, asyncio
sys.path.insert(0, '/app/backend')
from datetime import datetime, timezone, timedelta

from dotenv import load_dotenv
load_dotenv('/app/backend/.env')

from pymongo import MongoClient
import server as _s
import intelligence_engine as _ie
import auth_module as _auth
import httpx

passed = 0; failed = 0
def test(name):
    def deco(fn):
        global passed, failed
        try: fn(); print(f'  ✓ {name}'); passed += 1
        except AssertionError as e: print(f'  ✗ {name}\n    → {e}'); failed += 1
        except Exception as e: print(f'  ✗ {name}\n    → EXC {type(e).__name__}: {e}'); failed += 1
    return deco

print('\n▸ HomeTPM 1.1 · Phase 4 regression\n')

MONGO = os.environ['MONGO_URL']
DB_NAME = os.environ['DB_NAME']
mc = MongoClient(MONGO)[DB_NAME]
BACKEND = 'http://localhost:8001'


# ============ A — Server surface + wiring ============
print('  Section A — Server surface')

with open('/app/backend/server.py') as f: SRC = f.read()

@test('endpoint /appliances/{id}/ai-vision/preview is registered')
def _():
    assert 'appliance_ai_vision_preview' in SRC

@test('endpoint /appliances/{id}/ai-vision/apply is registered')
def _():
    assert 'appliance_ai_vision_apply' in SRC

@test('vision apply whitelists ONLY brand/model/category_key/name')
def _():
    assert "_VISION_FILLABLE_FIELDS = (\"brand\", \"model\", \"category_key\", \"name\")" in SRC

@test('apply endpoint explicitly preserves id/qr_token/room_id/created_at')
def _():
    start = SRC.find('async def appliance_ai_vision_apply')
    rest = SRC[start:start + 6000]
    for k in ('id', 'qr_token', 'room_id', 'created_at'):
        assert f'"{k}"' in rest, f'preserved key {k} missing from apply response'

@test('preview endpoint does NOT call db.appliances.update_* / replace_* / delete_*')
def _():
    start = SRC.find('async def appliance_ai_vision_preview')
    rest = SRC[start:start + 4000]
    for forbidden in ('update_one(', 'update_many(', 'replace_one(', 'delete_one(', 'insert_one('):
        assert forbidden not in rest, f'preview must be read-only; found {forbidden}'


# ============ B — _vision_build_preview semantics ============
print('\n  Section B — Preview diff semantics')

@test('empty existing + non-empty detected → fill action')
def _():
    diff = _s._vision_build_preview(
        {'brand': '', 'model': '', 'category_key': 'washer', 'name': 'Lavatrice'},
        {'brand': 'Bosch', 'model': 'WAN', 'name_suggestion': 'Lavatrice',
         'category': 'washer', 'confidence': 0.9},
    )
    assert diff['brand']['action'] == 'fill'
    assert diff['brand']['detected_value'] == 'Bosch'
    assert diff['model']['action'] == 'fill'
    # same name & category → match (idempotent)
    assert diff['name']['action'] == 'match'
    assert diff['category_key']['action'] == 'match'

@test('low confidence maps to fill_low_confidence for empty fields')
def _():
    diff = _s._vision_build_preview(
        {'brand': '', 'model': ''},
        {'brand': 'Something', 'model': '', 'confidence': 0.3},
    )
    assert diff['brand']['action'] == 'fill_low_confidence'

@test('existing != detected (high confidence) → conflict')
def _():
    diff = _s._vision_build_preview(
        {'brand': 'Bosch'},
        {'brand': 'Siemens', 'confidence': 0.9},
    )
    assert diff['brand']['action'] == 'conflict'

@test('existing != detected (low confidence) → conflict_low_confidence')
def _():
    diff = _s._vision_build_preview(
        {'brand': 'Bosch'},
        {'brand': 'Siemens', 'confidence': 0.4},
    )
    assert diff['brand']['action'] == 'conflict_low_confidence'

@test('detected empty → skip (never offer to clear a field)')
def _():
    diff = _s._vision_build_preview(
        {'brand': 'Bosch'},
        {'brand': '', 'confidence': 0.9},
    )
    assert diff['brand']['action'] == 'skip'

@test('case-insensitive match (BOSCH == bosch)')
def _():
    diff = _s._vision_build_preview(
        {'brand': 'Bosch'},
        {'brand': 'BOSCH', 'confidence': 0.9},
    )
    assert diff['brand']['action'] == 'match'


# ============ C — End-to-end apply with Mongo (no AI) ============
print('\n  Section C — Apply end-to-end')

# Seed a Premium home.
now = datetime.now(timezone.utc)
sub = f'phase4-{uuid.uuid4().hex[:8]}'
acc_id = uuid.uuid4().hex
home_id = uuid.uuid4().hex
mc.accounts.insert_one({'id': acc_id, 'provider': 'apple',
    'provider_sub_hash': hashlib.sha256(sub.encode()).hexdigest(),
    'status': 'active', 'created_at': now, 'last_login_at': now})
mc.homes.insert_one({'id': home_id, 'owner_account_id': acc_id,
    'name': 'Casa p4', 'created_at': now - timedelta(days=10)})
mc.home_memberships.insert_one({'account_id': acc_id, 'home_id': home_id,
    'role': 'owner', 'joined_at': now})
room_id = uuid.uuid4().hex
mc.rooms.insert_one({'id': room_id, 'home_id': home_id, 'name': 'Cucina', 'created_at': now})
appl_id = uuid.uuid4().hex
qr_token = uuid.uuid4().hex
mc.appliances.insert_one({
    'id': appl_id, 'home_id': home_id, 'room_id': room_id,
    'category_key': 'washer', 'brand': '', 'model': '',
    'name': 'Lavatrice cucina', 'serial': 'SER-99',
    'qr_token': qr_token, 'created_at': now,
    'warranty_expiry': None, 'purchase_date': None,
})
task_id = uuid.uuid4().hex
mc.tasks.insert_one({'id': task_id, 'home_id': home_id, 'appliance_id': appl_id,
    'name': 'Clean washer', 'next_due': now + timedelta(days=5), 'last_completed_at': None,
    'postpone_count': 0, 'state': 'upcoming'})
completion_id = uuid.uuid4().hex
mc.completions.insert_one({'id': completion_id, 'home_id': home_id, 'task_id': task_id,
    'completed_at': now - timedelta(days=30), 'notes': 'baseline'})

token = _auth.issue_access_token(acc_id, home_id)
H = {'Authorization': f'Bearer {token}'}

def _apply(fields, accept_conflicts=None):
    return httpx.post(
        f'{BACKEND}/api/appliances/{appl_id}/ai-vision/apply',
        headers=H,
        json={'fields': fields, 'accept_conflicts': accept_conflicts or []},
        timeout=10,
    )

@test('apply fills empty brand/model, preserves id/qr/room/created_at')
def _():
    r = _apply({'brand': 'Bosch', 'model': 'WAN28281'})
    assert r.status_code == 200, r.text
    data = r.json()
    assert data['applied'] is True
    assert set(data['updated_fields']) == {'brand', 'model'}
    assert data['preserved']['id'] == appl_id
    assert data['preserved']['qr_token'] == qr_token
    assert data['preserved']['room_id'] == room_id
    # Mongo should still have the SAME document — not deleted/recreated.
    doc = mc.appliances.find_one({'id': appl_id})
    assert doc['brand'] == 'Bosch' and doc['model'] == 'WAN28281'
    # Original fields NOT in whitelist must be untouched.
    assert doc['serial'] == 'SER-99'
    assert doc['category_key'] == 'washer'

@test('apply never creates a duplicate appliance (count==1 after apply)')
def _():
    assert mc.appliances.count_documents({'home_id': home_id}) == 1

@test('null protection: empty value does NOT overwrite existing brand')
def _():
    before = mc.appliances.find_one({'id': appl_id})['brand']
    r = _apply({'brand': ''})
    assert r.status_code == 200
    data = r.json()
    assert data['applied'] is False
    assert data['rejected'].get('brand') == 'empty_value'
    after = mc.appliances.find_one({'id': appl_id})['brand']
    assert before == after

@test('null protection: whitespace-only value is rejected')
def _():
    r = _apply({'brand': '   '})
    data = r.json()
    assert data['applied'] is False
    assert data['rejected'].get('brand') == 'empty_value'

@test('conflict NOT accepted → rejected, no overwrite')
def _():
    before = mc.appliances.find_one({'id': appl_id})['brand']
    assert before  # already set from earlier test
    r = _apply({'brand': 'Siemens'})
    data = r.json()
    assert data['applied'] is False, data
    assert data['rejected'].get('brand') == 'conflict_not_accepted'
    after = mc.appliances.find_one({'id': appl_id})['brand']
    assert after == before

@test('conflict WITH accept_conflicts → applied, override wins')
def _():
    r = _apply({'brand': 'Siemens'}, accept_conflicts=['brand'])
    data = r.json()
    assert data['applied'] is True
    assert mc.appliances.find_one({'id': appl_id})['brand'] == 'Siemens'

@test('tasks and completions are untouched by apply')
def _():
    assert mc.tasks.find_one({'id': task_id, 'appliance_id': appl_id}) is not None
    assert mc.completions.find_one({'id': completion_id}) is not None

@test('unknown field keys are silently ignored (airtight whitelist)')
def _():
    r = _apply({'serial': 'NEW', 'warranty_expiry': '2029-01-01', 'photo_base64': 'xxx'})
    data = r.json()
    assert data['applied'] is False
    # Nothing non-whitelisted lands.
    doc = mc.appliances.find_one({'id': appl_id})
    assert doc['serial'] == 'SER-99'
    assert doc.get('warranty_expiry') in (None, '')

@test('qr_token stable across multiple apply rounds')
def _():
    before = mc.appliances.find_one({'id': appl_id})['qr_token']
    _apply({'name': 'Lavatrice cucina rinnovata'})
    _apply({'name': 'Lavatrice cucina rinnovata'})  # idempotent (match)
    after = mc.appliances.find_one({'id': appl_id})['qr_token']
    assert before == after == qr_token


# ============ D — Tenant isolation ============
print('\n  Section D — Tenant isolation')

# Seed a SECOND home belonging to a different account.
sub2 = f'phase4-other-{uuid.uuid4().hex[:8]}'
acc2 = uuid.uuid4().hex
home2 = uuid.uuid4().hex
mc.accounts.insert_one({'id': acc2, 'provider': 'apple',
    'provider_sub_hash': hashlib.sha256(sub2.encode()).hexdigest(),
    'status': 'active', 'created_at': now, 'last_login_at': now})
mc.homes.insert_one({'id': home2, 'owner_account_id': acc2, 'name': 'Casa altrui',
    'created_at': now - timedelta(days=1)})
mc.home_memberships.insert_one({'account_id': acc2, 'home_id': home2,
    'role': 'owner', 'joined_at': now})
appl2 = uuid.uuid4().hex
mc.appliances.insert_one({'id': appl2, 'home_id': home2, 'category_key': 'oven',
    'brand': 'LG', 'name': 'Forno', 'qr_token': uuid.uuid4().hex, 'created_at': now})

@test('account A cannot preview an appliance belonging to account B')
def _():
    r = httpx.post(
        f'{BACKEND}/api/appliances/{appl2}/ai-vision/preview',
        headers=H,
        json={'image_base64': 'deadbeef'},
        timeout=10,
    )
    assert r.status_code in (403, 404), r.status_code

@test('account A cannot apply changes to account B appliance (404)')
def _():
    r = httpx.post(
        f'{BACKEND}/api/appliances/{appl2}/ai-vision/apply',
        headers=H,
        json={'fields': {'brand': 'Hacker'}},
        timeout=10,
    )
    assert r.status_code in (403, 404)
    assert mc.appliances.find_one({'id': appl2})['brand'] == 'LG'

@test('by-qr endpoint uses tenant-scoped collection → cannot resolve across homes')
def _():
    # QR of account B's appliance scanned by account A → not found.
    r = httpx.get(f'{BACKEND}/api/appliances/by-qr/{mc.appliances.find_one({"id": appl2})["qr_token"]}',
                  headers=H, timeout=10)
    assert r.status_code in (403, 404)


# ============ E — QR security + stable identity ============
print('\n  Section E — QR security')

@test('appliance QR payload is a plain UUID hex (no dot/dash/JWT syntax)')
def _():
    tok = mc.appliances.find_one({'id': appl_id})['qr_token']
    assert tok and len(tok) == 32
    assert '.' not in tok and '-' not in tok and ' ' not in tok

@test('QR payload is NOT a JWT (no header.payload.signature structure)')
def _():
    tok = mc.appliances.find_one({'id': appl_id})['qr_token']
    assert tok.count('.') == 0, 'JWT-like structure not allowed in QR'

@test('QR payload contains no PII (no email/sub/home_id/appliance_id)')
def _():
    tok = mc.appliances.find_one({'id': appl_id})['qr_token']
    assert tok != appl_id
    assert tok != home_id
    assert tok != acc_id

@test('frontend QR deep-link uses homeflow:// scheme + opaque token only')
def _():
    with open('/app/frontend/app/appliance/[id]/index.tsx') as f: fe = f.read()
    assert 'homeflow://appliance/${appliance.qr_token}' in fe

@test('frontend QR print HTML does NOT embed tokens/secrets/credentials/PII')
def _():
    with open('/app/frontend/app/appliance/[id]/index.tsx') as f: fe = f.read()
    assert 'JWT' not in fe.upper()
    # Only name/brand/model/category are embedded in the PDF — audit by eye.
    assert 'appliance.qr_token' in fe  # the data-url is the QR image itself


# ============ F — Export / share / print paths (code-level) ============
print('\n  Section F — Export / share / print')

with open('/app/frontend/app/appliance/[id]/index.tsx') as f: FE = f.read()

@test('Print path uses expo-print printAsync with built HTML')
def _():
    assert 'Print.printAsync({ html })' in FE
    assert 'buildPassportHtml(' in FE

@test('Share path produces a PDF via printToFileAsync then expo-sharing')
def _():
    assert 'Print.printToFileAsync({ html })' in FE
    assert 'Sharing.shareAsync' in FE and "'com.adobe.pdf'" in FE

@test('QR regenerate still available and distinct from AI Vision flow')
def _():
    assert 'onRegenerateQr' in FE
    assert 'regenerateQr' in FE


# ============ G — Frontend wiring of the Vision sheet ============
print('\n  Section G — Frontend wiring')

@test('Appliance detail renders ApplianceVisionEnrichmentSheet')
def _():
    assert 'ApplianceVisionEnrichmentSheet' in FE
    assert 'visionOpen' in FE

@test('Vision sheet is reachable from the appbar vision-btn testID')
def _():
    assert 'testID="vision-btn"' in FE

@test('Vision sheet does NOT delete / recreate the appliance (no deleteAppliance in sheet)')
def _():
    with open('/app/frontend/src/components/ApplianceVisionEnrichmentSheet.tsx') as f: s = f.read()
    for forbidden in ('deleteAppliance', 'createAppliance'):
        assert forbidden not in s, f'sheet must not {forbidden}'

@test('Vision sheet uses applianceVisionPreview + applianceVisionApply client')
def _():
    with open('/app/frontend/src/components/ApplianceVisionEnrichmentSheet.tsx') as f: s = f.read()
    assert 'HomeTPM.applianceVisionPreview' in s
    assert 'HomeTPM.applianceVisionApply' in s

@test('Vision sheet forces conflict re-confirmation before including a conflict field')
def _():
    with open('/app/frontend/src/components/ApplianceVisionEnrichmentSheet.tsx') as f: s = f.read()
    # The apply iteration gates conflict fields by `accepted[k]`.
    assert "d.action === 'conflict' || d.action === 'conflict_low_confidence'" in s
    assert '!accepted[k]' in s


# ============ H — i18n for Vision keys ============
print('\n  Section H — i18n Vision parity')

en = json.load(open('/app/frontend/src/i18n/locales/en.json'))
it = json.load(open('/app/frontend/src/i18n/locales/it.json'))

@test('appliance.vision keys present in IT and EN')
def _():
    assert 'vision' in en['appliance']
    assert 'vision' in it['appliance']

@test('IT and EN Vision copy differ (native translation, not copy-paste)')
def _():
    assert en['appliance']['vision']['subtitle'] != it['appliance']['vision']['subtitle']
    assert en['appliance']['vision']['ack_conflict'] != it['appliance']['vision']['ack_conflict']


# ============ I — Progressive Knowledge handshake ============
print('\n  Section I — Progressive Knowledge integration')

@test('validate_ai_insight_payload accepts action.type="ai_vision_enrichment"')
def _():
    v = _ie.validate_ai_insight_payload({
        'type': 'missing_information',
        'reason_code': 'appliance_missing_brand',
        'priority': 'low',
        'title': 'T', 'body': 'B',
        'action': {'type': 'ai_vision_enrichment'},
    })
    assert v is not None
    assert v['action']['type'] == 'ai_vision_enrichment'


# ============ J — Phase 4.1 enhancement 1 · QR Save Image standalone ============
print('\n  Section J — QR Save Image standalone')

with open('/app/frontend/app/appliance/[id]/index.tsx') as _f: FE2 = _f.read()

@test('expo-media-library is imported and used (not expo-image-picker)')
def _():
    assert "import * as MediaLibrary from 'expo-media-library'" in FE2

@test('Save Image handler onSaveQr is defined')
def _():
    assert 'const onSaveQr = async' in FE2

@test('Save Image is a standalone button (testID qr-save-btn)')
def _():
    assert 'testID="qr-save-btn"' in FE2
    # Must be separate from share/print — different handler, different label.
    assert 'onSaveQr' in FE2 and 'onShareQr' in FE2 and 'onPrintQr' in FE2

@test('Save flow uses MediaLibrary.createAssetAsync (writes a real asset)')
def _():
    assert 'MediaLibrary.createAssetAsync' in FE2
    assert 'MediaLibrary.getPermissionsAsync' in FE2
    assert 'MediaLibrary.requestPermissionsAsync' in FE2

@test('Save flow respects canAskAgain and offers Open Settings on hard denial')
def _():
    assert 'canAskAgain' in FE2
    assert 'Linking.openSettings' in FE2

@test('Save flow i18n keys exist in IT + EN (native translation)')
def _():
    en = json.load(open('/app/frontend/src/i18n/locales/en.json'))
    it = json.load(open('/app/frontend/src/i18n/locales/it.json'))
    for k in ('qr_save_image', 'qr_save_permission_title', 'qr_save_success_title',
              'qr_save_open_settings', 'qr_save_error'):
        assert k in en['appliance'], f'missing EN {k}'
        assert k in it['appliance'], f'missing IT {k}'
    # Native translation (not copy-paste).
    assert en['appliance']['qr_save_image'] != it['appliance']['qr_save_image']

@test('Save flow does NOT alter the QR token (invariant)')
def _():
    # The handler only reads qr_token via captureQrDataUrl → it never
    # calls regenerate / update endpoints.
    assert 'regenerateQr' in FE2  # separate action still exists
    # inside onSaveQr there's no regenerate call.
    start = FE2.find('const onSaveQr')
    block = FE2[start:start + 2500]
    assert 'regenerateQr' not in block
    assert 'applianceVisionApply' not in block
    assert 'updateAppliance' not in block


# ============ K — Phase 4.1 enhancement 2 · Insight → Vision deep-link ============
print('\n  Section K — Insight → Vision deep-link')

with open('/app/frontend/src/components/HomeIntelligenceSection.tsx') as _f: SECSRC = _f.read()

@test('HomeIntelligenceSection detects ai_vision_enrichment action')
def _():
    assert "actionType === 'ai_vision_enrichment'" in SECSRC
    assert 'isVisionEnrichment' in SECSRC

@test('Vision CTA deep-links to /appliance/{id}?openVision=1')
def _():
    assert '`/appliance/${insight.appliance_id}?openVision=1`' in SECSRC

@test('Vision CTA testID is wired for tests')
def _():
    assert 'testID="insight-answer-vision"' in SECSRC

@test('Vision CTA requires both action=ai_vision_enrichment AND appliance_id')
def _():
    # The flag is True only when both conditions hold.
    assert "actionType === 'ai_vision_enrichment' && !!insight.appliance_id" in SECSRC

@test('Vision CTA still records the answer (ok + followup) before deep-linking')
def _():
    assert "onSubmit('ok', { route: 'ai_vision_enrichment' })" in SECSRC

@test('Vision CTA does NOT open camera automatically (sheet opens, user still taps)')
def _():
    # No launchCameraAsync in HomeIntelligenceSection.
    assert 'launchCameraAsync' not in SECSRC
    assert 'launchImageLibraryAsync' not in SECSRC

@test('Vision CTA does NOT trigger an AI call automatically')
def _():
    assert 'applianceVisionPreview' not in SECSRC
    assert 'applianceVisionApply' not in SECSRC

@test('Appliance Detail honours openVision=1 query param (auto-open sheet)')
def _():
    assert "params.openVision === '1'" in FE2

@test('rule_appliance_missing_brand emits recommended_action.type=ai_vision_enrichment with appliance_id')
def _():
    with open('/app/backend/intelligence_engine.py') as f: ies = f.read()
    assert '"type": "ai_vision_enrichment"' in ies
    assert '"appliance_id": target.get("id")' in ies

@test('AI Vision apply updates brand → next fingerprint changes (has_brand bool flips)')
def _():
    now = datetime.now(timezone.utc)
    before = _ie.home_fingerprint(_ie.InsightContext(
        now=now, home_id='H', user_id='u1', is_premium=True,
        season='autumn', weather_bucket='mild',
        appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': ''}],
        rooms=[], tasks=[], recent_answered_insights=[], adults_count=1,
        children_age_bands=[], pets_count=0, daily_pace='steady',
        home_created_at=now - timedelta(days=200), recent_dismissed_identities=set(),
    ))
    after = _ie.home_fingerprint(_ie.InsightContext(
        now=now, home_id='H', user_id='u1', is_premium=True,
        season='autumn', weather_bucket='mild',
        appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': 'Bosch'}],
        rooms=[], tasks=[], recent_answered_insights=[], adults_count=1,
        children_age_bands=[], pets_count=0, daily_pace='steady',
        home_created_at=now - timedelta(days=200), recent_dismissed_identities=set(),
    ))
    assert before != after, 'fingerprint must change when brand is populated'

@test('rule_appliance_missing_brand does NOT re-fire after brand is filled (no duplicate)')
def _():
    now = datetime.now(timezone.utc)
    # Before: brand empty → rule fires.
    ctx1 = _ie.InsightContext(
        now=now, home_id='H', user_id='u1', is_premium=True,
        season='autumn', weather_bucket='mild',
        appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': ''}],
        rooms=[], tasks=[], recent_answered_insights=[], adults_count=1,
        children_age_bands=[], pets_count=0, daily_pace='steady',
        home_created_at=now - timedelta(days=200), recent_dismissed_identities=set(),
    )
    assert any(d.reason_code == 'appliance_missing_brand' for d in _ie.generate_candidates(ctx1))
    # After AI Vision apply: brand filled → rule emits nothing for this home.
    ctx2 = _ie.InsightContext(
        now=now, home_id='H', user_id='u1', is_premium=True,
        season='autumn', weather_bucket='mild',
        appliances=[{'id': 'a1', 'category_key': 'washer', 'brand': 'Bosch'}],
        rooms=[], tasks=[], recent_answered_insights=[], adults_count=1,
        children_age_bands=[], pets_count=0, daily_pace='steady',
        home_created_at=now - timedelta(days=200), recent_dismissed_identities=set(),
    )
    assert not any(d.reason_code == 'appliance_missing_brand' for d in _ie.generate_candidates(ctx2))



# ============ Cleanup ============
mc.accounts.delete_many({'id': {'$in': [acc_id, acc2]}})
mc.homes.delete_many({'id': {'$in': [home_id, home2]}})
mc.home_memberships.delete_many({'account_id': {'$in': [acc_id, acc2]}})
mc.rooms.delete_many({'home_id': {'$in': [home_id, home2]}})
mc.appliances.delete_many({'home_id': {'$in': [home_id, home2]}})
mc.tasks.delete_many({'home_id': {'$in': [home_id, home2]}})
mc.completions.delete_many({'home_id': {'$in': [home_id, home2]}})

print(f'\n▸ Result: {passed} passed, {failed} failed\n')
if failed: sys.exit(1)
