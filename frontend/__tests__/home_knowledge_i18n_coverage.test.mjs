/**
 * Home Knowledge i18n coverage test (Oct 2026 v5).
 *
 * Verifies that every canonical field_key AND every canonical option_key
 * used by the Home Knowledge feature has a stable i18n key in BOTH
 * `it.json` and `en.json`. A failure here would allow a raw canonical
 * token (e.g. "balcony", "radiators") to leak into the UI.
 *
 * The canonical taxonomy mirrors `backend/household_context.py`.
 */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const localesDir = resolve(__dirname, '..', 'src', 'i18n', 'locales');

const it = JSON.parse(readFileSync(resolve(localesDir, 'it.json'), 'utf8'));
const en = JSON.parse(readFileSync(resolve(localesDir, 'en.json'), 'utf8'));

const FIELDS = {
  most_used_room_id: { options: null },
  outdoor_spaces: { options: ['balcony', 'terrace', 'garden', 'courtyard', 'none'] },
  daytime_home_presence: { options: ['rarely', 'some_hours', 'often'] },
  winter_target_temp: { options: null },
  home_ventilation_habit: { options: ['rarely', 'occasional', 'daily'] },
  heating_type: { options: ['radiators', 'underfloor', 'fan_coil', 'air_only', 'other', 'unknown'] },
};

function assertStrings(bundle, locale) {
  const hk = bundle.home_knowledge;
  assert.ok(hk, `${locale}: home_knowledge section missing`);
  for (const key of ['eyebrow', 'decline', 'save', 'range_hint']) {
    assert.equal(typeof hk[key], 'string', `${locale}: home_knowledge.${key} missing`);
    assert.ok(hk[key].length > 0, `${locale}: home_knowledge.${key} empty`);
  }
  for (const [fk, cfg] of Object.entries(FIELDS)) {
    const f = hk.fields?.[fk];
    assert.ok(f, `${locale}: home_knowledge.fields.${fk} missing`);
    assert.equal(typeof f.display_name, 'string', `${locale}: ${fk}.display_name missing`);
    assert.equal(typeof f.question, 'string', `${locale}: ${fk}.question missing`);
    if (cfg.options) {
      for (const opt of cfg.options) {
        const label = f.options?.[opt];
        assert.equal(typeof label, 'string', `${locale}: ${fk}.options.${opt} missing`);
        assert.ok(label.length > 0, `${locale}: ${fk}.options.${opt} empty`);
      }
    }
  }
  // Status copy
  for (const s of ['declined', 'cleared', 'unknown']) {
    assert.equal(typeof hk.statuses?.[s], 'string', `${locale}: statuses.${s} missing`);
  }
}

assertStrings(it, 'it');
assertStrings(en, 'en');

// Make sure IT and EN values are actually different (no accidental copy).
assert.notEqual(it.home_knowledge.fields.heating_type.options.radiators,
                en.home_knowledge.fields.heating_type.options.radiators,
                'IT and EN radiators label should differ');
assert.notEqual(it.home_knowledge.fields.outdoor_spaces.options.balcony,
                en.home_knowledge.fields.outdoor_spaces.options.balcony,
                'IT and EN balcony label should differ');
assert.notEqual(it.home_knowledge.fields.heating_type.display_name,
                en.home_knowledge.fields.heating_type.display_name,
                'IT and EN heating display name should differ');

console.log('OK — home_knowledge i18n coverage complete for IT and EN.');
console.log('  Fields covered:', Object.keys(FIELDS).join(', '));
console.log('  Total option labels verified per locale:',
            Object.values(FIELDS)
              .map(c => c.options?.length || 0)
              .reduce((a, b) => a + b, 0));
