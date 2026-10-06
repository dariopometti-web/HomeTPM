/**
 * translate_task_name_resilience.test.mjs — covers the Oct 2026 polish v4
 * fix where `translateTaskName` now falls back to
 * `presets.maintenance.<key>.name` when the task key is unprefixed.
 *
 * Reproduces the real-world leak reported by TestFlight users:
 *   task = { key: "empty_robot_bin", name: "Empty & wash robot dust bin" }
 * Previously returned the raw EN name. Now returns the IT preset name.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const IT = JSON.parse(readFileSync(join(__dirname, '../src/i18n/locales/it.json'), 'utf-8'));
const EN = JSON.parse(readFileSync(join(__dirname, '../src/i18n/locales/en.json'), 'utf-8'));

function get(o, p) { return p.split('.').reduce((a, k) => a?.[k], o); }

// Re-implementation of translateTaskName() in pure JS so the test can run
// without bootstrapping i18next. Must stay in sync with
// `frontend/src/api.ts::translateTaskName`.
function translateTaskName(dict, task) {
  if (!task) return '';
  if (!task.key) return task.name;
  if (task.key.startsWith('maintenance.')) {
    const preset = task.key.slice('maintenance.'.length);
    return get(dict, `presets.maintenance.${preset}.name`) ?? task.name;
  }
  if (task.key.startsWith('pet_')) {
    const stripped = task.key.slice('pet_'.length);
    const localized = get(dict, `presets.tasks.${stripped}.name`);
    if (localized) return localized;
  }
  // Unprefixed-fallback: try tasks.* then maintenance.*
  const asTask = get(dict, `presets.tasks.${task.key}.name`);
  if (asTask) return asTask;
  const asMaint = get(dict, `presets.maintenance.${task.key}.name`);
  if (asMaint) return asMaint;
  return task.name;
}

test('IT: unprefixed maintenance preset key resolves correctly', () => {
  const task = { key: 'empty_robot_bin', name: 'Empty & wash robot dust bin' };
  const t = translateTaskName(IT, task);
  assert.equal(typeof t, 'string');
  assert.ok(!/dust bin/i.test(t), `IT leak detected: "${t}"`);
  assert.ok(!/\bwash\b/i.test(t), `IT leak detected: "${t}"`);
  assert.ok(t.length > 0);
});

test('EN: unprefixed maintenance preset key stays as EN name', () => {
  const task = { key: 'empty_robot_bin', name: 'Empty & wash robot dust bin' };
  const t = translateTaskName(EN, task);
  assert.equal(typeof t, 'string');
  assert.ok(t.length > 0);
});

test('IT: prefixed maintenance.* key still works', () => {
  const task = { key: 'maintenance.clean_washer_gasket', name: 'Clean washer gasket' };
  const t = translateTaskName(IT, task);
  assert.ok(!/\bwipe\b/i.test(t), `IT leak detected: "${t}"`);
  assert.ok(!/\bgasket\b/i.test(t), `IT leak detected: "${t}"`);
});

test('IT: regular task preset key still works', () => {
  const task = { key: 'wipe_kitchen_counters', name: 'Wipe kitchen counters' };
  const t = translateTaskName(IT, task);
  assert.ok(!/\bwipe\b/i.test(t), `IT leak detected: "${t}"`);
  assert.ok(!/\bcounter\b/i.test(t), `IT leak detected: "${t}"`);
});

test('IT: user-created task without key returns raw name', () => {
  const task = { key: null, name: 'La mia faccenda custom' };
  const t = translateTaskName(IT, task);
  assert.equal(t, 'La mia faccenda custom');
});

test('IT: unknown preset key gracefully falls back to raw name', () => {
  const task = { key: 'definitely_not_a_real_preset', name: 'Raw fallback' };
  const t = translateTaskName(IT, task);
  assert.equal(t, 'Raw fallback');
});

test('IT: pet_ prefix stripping still works', () => {
  // pet_cat_litter_full_maintenance → cat_litter_full_maintenance
  const task = { key: 'pet_cat_litter_full_maintenance', name: 'Clean cat litter fully' };
  const t = translateTaskName(IT, task);
  // Only assert the preset exists; if not present in IT, raw name is OK.
  const itName = get(IT, 'presets.tasks.cat_litter_full_maintenance.name');
  if (itName) {
    assert.equal(t, itName);
  } else {
    assert.equal(t, task.name);
  }
});
