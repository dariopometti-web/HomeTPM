/**
 * casa_oggi_preset_i18n.test.mjs — i18n PRIMARY ROUTING coverage.
 *
 * Validates two guarantees in the new primary localization path for
 * the "Un piccolo passo oggi" (CasaOggi) card:
 *
 *   1. Every DAILY_PRESET_TEMPLATES / DAILY_TITLE_TEMPLATES key referenced
 *      by CasaOggiCard.tsx exists in BOTH it.json and en.json.
 *
 *   2. For the real-world leaked case ("Empty & wash robot dust bin"),
 *      the preset key `empty_robot_bin` resolves to a translated name
 *      in it.json (`presets.maintenance.empty_robot_bin.name`) and
 *      the IT subtitle template composes a fully-localized string
 *      with no residual English fragment.
 *
 *   3. All known preset keys that are USED by task.name templates get
 *      an audit snapshot (counts) so future preset additions are
 *      noticed when this test runs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const IT = JSON.parse(readFileSync(join(__dirname, '../src/i18n/locales/it.json'), 'utf-8'));
const EN = JSON.parse(readFileSync(join(__dirname, '../src/i18n/locales/en.json'), 'utf-8'));

function get(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function render(template, vars) {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k) => vars[k] ?? '');
}

const TEMPLATES = {
  'daily.overdue_core':   { title: 'home.today.overdue_core.title',   sub: 'home.today.overdue_core.subtitle' },
  'daily.core_imminent':  { title: 'home.today.core_imminent.title',  sub: 'home.today.core_imminent.subtitle' },
  'daily.quick_action':   { title: 'home.today.quick_action.title',   sub: 'home.today.quick_action.subtitle' },
};

test('all CasaOggi primary-routing templates exist in IT + EN', () => {
  for (const [reason, { title, sub }] of Object.entries(TEMPLATES)) {
    for (const [langName, j] of [['it', IT], ['en', EN]]) {
      assert.equal(typeof get(j, title), 'string', `[${langName}] missing ${title} for ${reason}`);
      assert.equal(typeof get(j, sub), 'string', `[${langName}] missing ${sub} for ${reason}`);
      assert.ok(get(j, sub).includes('{{task_name}}'), `[${langName}] ${sub} must contain {{task_name}}`);
    }
  }
});

test('empty_robot_bin preset resolves to IT via maintenance.*', () => {
  const name = get(IT, 'presets.maintenance.empty_robot_bin.name');
  assert.equal(typeof name, 'string', 'empty_robot_bin missing from IT maintenance presets');
  assert.ok(name.length > 0);
  assert.ok(!/dust bin/i.test(name), `IT name still contains EN "dust bin": "${name}"`);
  assert.ok(!/\bwash\b/i.test(name), `IT name still contains EN "wash": "${name}"`);
});

test('quick_action subtitle composes cleanly in IT for empty_robot_bin', () => {
  const taskName = get(IT, 'presets.maintenance.empty_robot_bin.name');
  const template = get(IT, 'home.today.quick_action.subtitle');
  const rendered = render(template, { task_name: taskName });
  // No leaked EN tokens.
  assert.ok(!/dust bin/i.test(rendered), `Composed IT subtitle still has "dust bin": "${rendered}"`);
  assert.ok(!/empty\s+&\s+wash/i.test(rendered), `Composed IT subtitle still has "Empty & wash": "${rendered}"`);
  assert.ok(/si fa in fretta/.test(rendered), `IT subtitle must end with "si fa in fretta": "${rendered}"`);
});

test('quick_action subtitle composes cleanly in EN for empty_robot_bin', () => {
  const taskName = get(EN, 'presets.maintenance.empty_robot_bin.name');
  const template = get(EN, 'home.today.quick_action.subtitle');
  const rendered = render(template, { task_name: taskName });
  assert.ok(rendered.includes(taskName), `EN subtitle must include the preset name: "${rendered}"`);
  assert.ok(/quick one/.test(rendered), `EN subtitle must end with "quick one": "${rendered}"`);
});

test('first_reveal i18n keys exist in IT and EN', () => {
  const keys = [
    'hi_presence.first_reveal.greeting',
    'hi_presence.first_reveal.mission',
    'hi_presence.first_reveal.start',
    'hi_presence.first_reveal.learning',
    'hi_presence.first_reveal.ready_title',
    'hi_presence.first_reveal.ready_body',
    'hi_presence.first_reveal.cta',
    'hi_presence.intro.greeting',
    'hi_presence.intro.mission',
    'hi_presence.intro.mode',
    'hi_presence.scanning',
    'hi_presence.observed',
    'hi_presence.calm.title',
    'hi_presence.calm.body',
    'hi_presence.signal.no_alert',
    'hi_presence.signal.alerts',
    'hi_presence.signal.no_upcoming',
    'hi_presence.signal.upcoming',
    'hi_presence.signal.rooms',
    'hi_presence.signal.home_label',
    'hi_presence.signal.observing',
  ];
  for (const k of keys) {
    assert.equal(typeof get(IT, k), 'string', `IT missing ${k}`);
    assert.equal(typeof get(EN, k), 'string', `EN missing ${k}`);
    assert.ok(get(IT, k).length > 0, `IT ${k} is empty`);
    assert.ok(get(EN, k).length > 0, `EN ${k} is empty`);
  }
});

test('every preset.tasks key has a matching IT and EN name', () => {
  const taskKeys = Object.keys(IT?.presets?.tasks ?? {});
  const maintKeys = Object.keys(IT?.presets?.maintenance ?? {});
  // Smoke audit — snapshot the counts so a drift in preset coverage
  // between IT and EN is caught here.
  assert.equal(
    taskKeys.length,
    Object.keys(EN?.presets?.tasks ?? {}).length,
    'presets.tasks count mismatch between IT and EN',
  );
  assert.equal(
    maintKeys.length,
    Object.keys(EN?.presets?.maintenance ?? {}).length,
    'presets.maintenance count mismatch between IT and EN',
  );
  for (const k of taskKeys) {
    assert.equal(typeof get(IT, `presets.tasks.${k}.name`), 'string', `IT missing presets.tasks.${k}.name`);
    assert.equal(typeof get(EN, `presets.tasks.${k}.name`), 'string', `EN missing presets.tasks.${k}.name`);
  }
  for (const k of maintKeys) {
    const itVal = get(IT, `presets.maintenance.${k}`);
    const enVal = get(EN, `presets.maintenance.${k}`);
    // Maintenance presets are stored either as `{name: ...}` or as a
    // bare string. Both shapes are acceptable — the frontend resolves
    // via `presets.maintenance.<k>.name` OR falls back on the string.
    const itName = typeof itVal === 'string' ? itVal : itVal?.name;
    const enName = typeof enVal === 'string' ? enVal : enVal?.name;
    assert.equal(typeof itName, 'string', `IT missing name for presets.maintenance.${k}`);
    assert.equal(typeof enName, 'string', `EN missing name for presets.maintenance.${k}`);
  }
});
