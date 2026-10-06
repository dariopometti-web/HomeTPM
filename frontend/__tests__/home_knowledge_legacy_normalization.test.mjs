/**
 * Home Knowledge legacy-value normalization test (Oct 2026 v5).
 *
 * Mirrors the mapping table in `src/utils/homeKnowledgeOptions.ts` so it
 * can be executed under plain Node without a TS loader. If the mapping
 * in that file changes, update this file and verify the test still
 * reflects the production matrix.
 *
 * Guarantees:
 *   - Canonical option_key passes through unchanged.
 *   - Legacy raw English display labels normalize to canonical keys.
 *   - Legacy raw Italian display labels normalize to canonical keys.
 *   - Case-insensitive variants match.
 *   - Unknown free-text is NOT mangled (returns null).
 *   - Fields without an option taxonomy return null.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const COMPAT_MAP = {
  outdoor_spaces: {
    balcony: 'balcony', terrace: 'terrace', garden: 'garden', courtyard: 'courtyard', none: 'none',
    Balcony: 'balcony', Terrace: 'terrace', Garden: 'garden', Courtyard: 'courtyard', None: 'none',
    Balcone: 'balcony', Terrazzo: 'terrace', Giardino: 'garden', Cortile: 'courtyard', Nessuno: 'none',
  },
  daytime_home_presence: {
    rarely: 'rarely', some_hours: 'some_hours', often: 'often',
    Rarely: 'rarely', 'Some hours': 'some_hours', Often: 'often',
    'Quasi mai': 'rarely', 'Alcune ore': 'some_hours', Spesso: 'often',
  },
  home_ventilation_habit: {
    rarely: 'rarely', occasional: 'occasional', daily: 'daily',
    Rarely: 'rarely', Occasionally: 'occasional', Daily: 'daily',
    Raramente: 'rarely', 'Qualche volta': 'occasional', 'Ogni giorno': 'daily',
  },
  heating_type: {
    radiators: 'radiators', underfloor: 'underfloor', fan_coil: 'fan_coil',
    air_only: 'air_only', other: 'other', unknown: 'unknown',
    Radiators: 'radiators', Underfloor: 'underfloor', 'Fan coil': 'fan_coil',
    'Air only': 'air_only', Other: 'other', Unknown: 'unknown',
    Termosifoni: 'radiators', Pavimento: 'underfloor', Ventilconvettori: 'fan_coil',
    'Solo aria': 'air_only', Altro: 'other', 'Non so': 'unknown',
  },
};

function normalizeKnowledgeOption(field_key, raw) {
  if (!field_key || raw == null) return null;
  const map = COMPAT_MAP[field_key];
  if (!map) return null;
  if (Object.prototype.hasOwnProperty.call(map, raw)) return map[raw];
  const lower = String(raw).toLowerCase();
  for (const key of Object.keys(map)) {
    if (key.toLowerCase() === lower) return map[key];
  }
  return null;
}

test('canonical option_key passes through unchanged', () => {
  assert.equal(normalizeKnowledgeOption('heating_type', 'radiators'), 'radiators');
  assert.equal(normalizeKnowledgeOption('outdoor_spaces', 'balcony'), 'balcony');
  assert.equal(normalizeKnowledgeOption('daytime_home_presence', 'some_hours'), 'some_hours');
});

test('legacy raw English → canonical', () => {
  assert.equal(normalizeKnowledgeOption('heating_type', 'Radiators'), 'radiators');
  assert.equal(normalizeKnowledgeOption('outdoor_spaces', 'Balcony'), 'balcony');
  assert.equal(normalizeKnowledgeOption('home_ventilation_habit', 'Occasionally'), 'occasional');
  assert.equal(normalizeKnowledgeOption('heating_type', 'Fan coil'), 'fan_coil');
});

test('legacy raw Italian → canonical', () => {
  assert.equal(normalizeKnowledgeOption('heating_type', 'Termosifoni'), 'radiators');
  assert.equal(normalizeKnowledgeOption('heating_type', 'Pavimento'), 'underfloor');
  assert.equal(normalizeKnowledgeOption('outdoor_spaces', 'Giardino'), 'garden');
  assert.equal(normalizeKnowledgeOption('home_ventilation_habit', 'Qualche volta'), 'occasional');
});

test('case-insensitive fallback matches', () => {
  assert.equal(normalizeKnowledgeOption('heating_type', 'RADIATORS'), 'radiators');
  assert.equal(normalizeKnowledgeOption('outdoor_spaces', 'BALCONY'), 'balcony');
});

test('unknown free-text returns null (caller keeps the original)', () => {
  assert.equal(normalizeKnowledgeOption('outdoor_spaces', 'my-weird-value'), null);
});

test('fields without an option taxonomy return null', () => {
  assert.equal(normalizeKnowledgeOption('most_used_room_id', 'any-room-id-uuid'), null);
  assert.equal(normalizeKnowledgeOption('winter_target_temp', '20'), null);
});

test('defensive edges', () => {
  assert.equal(normalizeKnowledgeOption(undefined, 'balcony'), null);
  assert.equal(normalizeKnowledgeOption('heating_type', null), null);
});
