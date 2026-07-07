"""Fase 5 — Room Detail Editor + Preset Translations backend tests.

Covers:
- GET /api/room-presets/{room_key} for studio, cellar, unknown, and all new types.
- POST /api/rooms/{room_id}/add-preset (happy path + 404s).
- PATCH /api/rooms/{room_id} + GET /api/rooms roundtrip (icon/color/name).
- i18n static check: every preset key + checklist key has entries in
  presets.tasks.<key>.name / presets.checklist.<key> in both IT and EN.
"""
import json
import os
import re
from pathlib import Path

import pytest
import requests

BASE_URL = (os.environ.get('EXPO_PUBLIC_BACKEND_URL') or os.environ.get('EXPO_BACKEND_URL', 'http://localhost:8001')).rstrip('/')
API = f"{BASE_URL}/api"

I18N_DIR = Path('/app/frontend/src/i18n/locales')

# Full list of "new" room types shipped with Fase 5 that we want to guarantee
# have >=1 preset. Kitchen/bathroom/bedroom/living_room from earlier iterations
# are also asserted to still exist.
NEW_ROOM_TYPES = [
    'studio', 'cellar', 'attic', 'terrace', 'laundry', 'storage',
    'entryway', 'dining', 'garage', 'garden', 'balcony',
]
CORE_ROOM_TYPES = ['kitchen', 'bathroom', 'bedroom', 'living_room']


@pytest.fixture(scope='module')
def api_client():
    s = requests.Session()
    s.headers.update({'Content-Type': 'application/json'})
    yield s


@pytest.fixture(scope='module')
def i18n_it():
    return json.loads((I18N_DIR / 'it.json').read_text())


@pytest.fixture(scope='module')
def i18n_en():
    return json.loads((I18N_DIR / 'en.json').read_text())


# ---------- 1. Room presets endpoint ----------
class TestRoomPresetsEndpoint:
    def test_studio_has_expected_three_presets(self, api_client):
        r = api_client.get(f"{API}/room-presets/studio")
        assert r.status_code == 200
        data = r.json()
        assert data['room_key'] == 'studio'
        keys = [p['key'] for p in data['presets']]
        assert set(keys) == {'dust_studio_desk', 'vacuum_studio', 'organize_papers'}

    def test_cellar_has_three_presets(self, api_client):
        r = api_client.get(f"{API}/room-presets/cellar")
        assert r.status_code == 200
        keys = [p['key'] for p in r.json()['presets']]
        assert set(keys) == {'check_cellar_humidity', 'sweep_cellar', 'check_stored_items'}

    def test_unknown_type_returns_empty(self, api_client):
        r = api_client.get(f"{API}/room-presets/unknown_type")
        assert r.status_code == 200
        assert r.json()['presets'] == []

    @pytest.mark.parametrize('room_key', NEW_ROOM_TYPES + CORE_ROOM_TYPES)
    def test_every_room_type_has_presets(self, api_client, room_key):
        r = api_client.get(f"{API}/room-presets/{room_key}")
        assert r.status_code == 200
        presets = r.json()['presets']
        assert len(presets) >= 1, f"{room_key} has no presets"
        for p in presets:
            assert p['key'] and p['name'] and p['recurrence']
            assert 'checklist' in p


# ---------- 2. Room create + add-preset flow ----------
class TestAddPresetToRoom:
    _room_ids: list[str] = []

    @classmethod
    def teardown_class(cls):
        s = requests.Session()
        for rid in cls._room_ids:
            try:
                s.delete(f"{API}/rooms/{rid}")
            except Exception:
                pass

    def test_create_studio_then_add_preset_persists_task(self, api_client):
        # Create a fresh studio room
        r = api_client.post(f"{API}/rooms", json={
            'name': 'TEST_Fase5_Studio', 'key': 'studio',
            'icon': 'book-outline', 'color': '#5856D6',
        })
        assert r.status_code == 200
        room = r.json()
        self.__class__._room_ids.append(room['id'])
        # Studio autogenerates 3 tasks — get the current keys on room
        tasks_before = api_client.get(f"{API}/tasks?room_id={room['id']}").json()
        before_keys = {t['key'] for t in tasks_before}
        # Should include all 3 studio presets by default from generate_tasks_for_room
        assert before_keys.issuperset({'dust_studio_desk', 'vacuum_studio', 'organize_papers'})

        # Now create a *bare* room (no key) and add a preset to it explicitly
        r2 = api_client.post(f"{API}/rooms", json={'name': 'TEST_Fase5_Bare'})
        assert r2.status_code == 200
        bare = r2.json()
        self.__class__._room_ids.append(bare['id'])
        assert bare.get('generated_task_ids') == []

        add = api_client.post(f"{API}/rooms/{bare['id']}/add-preset", json={'key': 'dust_studio_desk'})
        assert add.status_code == 200, add.text
        created = add.json()
        assert created['key'] == 'dust_studio_desk'
        assert created['name'] == 'Dust desk & shelves'
        assert created['room_id'] == bare['id']
        # GET tasks and verify persistence
        tasks_after = api_client.get(f"{API}/tasks?room_id={bare['id']}").json()
        assert any(t['key'] == 'dust_studio_desk' for t in tasks_after)

    def test_add_preset_missing_key_returns_400(self, api_client):
        r = api_client.post(f"{API}/rooms", json={'name': 'TEST_Fase5_Missing'})
        rid = r.json()['id']
        self.__class__._room_ids.append(rid)
        bad = api_client.post(f"{API}/rooms/{rid}/add-preset", json={})
        assert bad.status_code == 400

    def test_add_preset_unknown_key_returns_404(self, api_client):
        r = api_client.post(f"{API}/rooms", json={'name': 'TEST_Fase5_UnknownK'})
        rid = r.json()['id']
        self.__class__._room_ids.append(rid)
        bad = api_client.post(f"{API}/rooms/{rid}/add-preset", json={'key': 'does_not_exist_xyz'})
        assert bad.status_code == 404

    def test_add_preset_unknown_room_returns_404(self, api_client):
        bad = api_client.post(f"{API}/rooms/nonexistent-uuid-xxx/add-preset", json={'key': 'sweep_cellar'})
        assert bad.status_code == 404


# ---------- 3. Room PATCH — name + icon + color ----------
class TestRoomPatch:
    _room_ids: list[str] = []

    @classmethod
    def teardown_class(cls):
        s = requests.Session()
        for rid in cls._room_ids:
            try:
                s.delete(f"{API}/rooms/{rid}")
            except Exception:
                pass

    def test_patch_persists_all_three_fields(self, api_client):
        r = api_client.post(f"{API}/rooms", json={'name': 'TEST_Fase5_PatchMe', 'key': 'studio'})
        rid = r.json()['id']
        self.__class__._room_ids.append(rid)

        patch = api_client.patch(f"{API}/rooms/{rid}", json={
            'name': 'Cucina Test', 'icon': 'bed-outline', 'color': '#AF52DE',
        })
        assert patch.status_code == 200
        updated = patch.json()
        assert updated['name'] == 'Cucina Test'
        assert updated['icon'] == 'bed-outline'
        assert updated['color'] == '#AF52DE'
        # key must be dropped on rename (per backend contract)
        assert updated.get('key') in (None, '')

        # GET /rooms shows the same values
        rooms = api_client.get(f"{API}/rooms").json()
        got = next(x for x in rooms if x['id'] == rid)
        assert got['name'] == 'Cucina Test'
        assert got['icon'] == 'bed-outline'
        assert got['color'] == '#AF52DE'


# ---------- 4. i18n static check: every preset key has translations ----------
def _deep_get(d, dotted):
    cur = d
    for part in dotted.split('.'):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


class TestI18nPresetKeys:
    def test_every_preset_task_and_checklist_has_it_and_en(self, api_client, i18n_it, i18n_en):
        missing_it_task, missing_en_task = [], []
        missing_it_ck, missing_en_ck = [], []
        for room_key in NEW_ROOM_TYPES + CORE_ROOM_TYPES:
            presets = api_client.get(f"{API}/room-presets/{room_key}").json()['presets']
            for p in presets:
                pk = p['key']
                if _deep_get(i18n_it, f'presets.tasks.{pk}.name') is None:
                    missing_it_task.append(pk)
                if _deep_get(i18n_en, f'presets.tasks.{pk}.name') is None:
                    missing_en_task.append(pk)
                for c in p.get('checklist', []):
                    ck = c.get('key')
                    if not ck:
                        continue
                    if _deep_get(i18n_it, f'presets.checklist.{ck}') is None:
                        missing_it_ck.append(f"{pk}/{ck}")
                    if _deep_get(i18n_en, f'presets.checklist.{ck}') is None:
                        missing_en_ck.append(f"{pk}/{ck}")
        msg = (
            f"Missing IT preset.tasks: {sorted(set(missing_it_task))}\n"
            f"Missing EN preset.tasks: {sorted(set(missing_en_task))}\n"
            f"Missing IT preset.checklist: {sorted(set(missing_it_ck))}\n"
            f"Missing EN preset.checklist: {sorted(set(missing_en_ck))}"
        )
        assert not (missing_it_task or missing_en_task or missing_it_ck or missing_en_ck), msg

    def test_new_room_i18n_keys_present(self, i18n_it, i18n_en):
        required = [
            'room.edit_title', 'room.name_label', 'room.icon_label',
            'room.suggested_activities', 'room.suggested_activities_sub', 'room.est_min',
        ]
        missing = []
        for lang, d in (('it', i18n_it), ('en', i18n_en)):
            for k in required:
                if _deep_get(d, k) is None:
                    missing.append(f'{lang}:{k}')
        assert not missing, f'Missing room.* i18n keys: {missing}'


# ---------- 5. Regression smoke ----------
class TestRegressionSmoke:
    def test_dashboard_still_ok(self, api_client):
        r = api_client.get(f"{API}/dashboard")
        assert r.status_code == 200
        d = r.json()
        for k in ('today', 'upcoming', 'overdue', 'counts', 'health_score', 'completion_pct'):
            assert k in d

    def test_insights_timeseries_still_ok(self, api_client):
        r = api_client.get(f"{API}/insights/timeseries?period=7d")
        assert r.status_code == 200
        assert 'buckets' in r.json()

    def test_appliance_brands_still_ok(self, api_client):
        r = api_client.get(f"{API}/appliance-brands/washer")
        assert r.status_code == 200
        assert len(r.json()['brands']) > 0
