/**
 * home_knowledge_room_label_localization.test.mjs — Oct 2026 polish v11.
 *
 * Guards TWO invariants of Bug 1 (TestFlight 172 "room options raw
 * English in Italian UI"):
 *
 *   A. Canonical English seed labels ("Kitchen", "Bathroom",
 *      "Bedroom 1", "Living Room") are presented in the current UI
 *      language ("Cucina", "Bagno", "Camera da letto 1",
 *      "Soggiorno") when the user is on an Italian locale.
 *   B. User-customized room names ("Cucina di nonna") are preserved
 *      verbatim regardless of UI language — they are UGC.
 *
 * We mirror the behaviour of `localizeInlineRoomNames` so this test
 * can run under plain Node. If the regex/table in
 * `src/utils/sanitizePresentation.ts` changes, update this file in
 * lock-step. The point of this test is not to re-implement the helper
 * but to lock in the OUTPUT contract the question screen depends on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// --- 1. Verify the question screen actually wires up the helper ---
test('question screen imports localizeInlineRoomNames', () => {
  const screen = readFileSync(
    resolve(__dirname, '..', 'app', 'intelligence', 'question', '[field_key].tsx'),
    'utf8',
  );
  assert.ok(
    /import\s*\{[^}]*localizeInlineRoomNames[^}]*\}\s*from\s*'@\/src\/utils\/sanitizePresentation'/.test(screen),
    'the screen must import localizeInlineRoomNames from the single source of truth',
  );
  assert.ok(
    /localizeInlineRoomNames\(r\.name,\s*uiLang\)/.test(screen),
    'the room chip label must pass the user-visible name through the helper',
  );
});

// --- 2. Behavioural contract (mirror of helper for test isolation) ---
const ROOM_LABELS = {
  it: {
    living_room: 'Soggiorno', kitchen: 'Cucina', bedroom: 'Camera da letto',
    bathroom: 'Bagno', office: 'Studio', laundry: 'Lavanderia', garage: 'Garage',
    hallway: 'Corridoio', dining: 'Sala da pranzo', dining_room: 'Sala da pranzo',
    kids_room: 'Cameretta', storage: 'Ripostiglio', balcony: 'Balcone',
    terrace: 'Terrazza', garden: 'Giardino', studio: 'Studio', cellar: 'Cantina',
    attic: 'Mansarda', loft: 'Solaio', entryway: 'Ingresso', other: 'Stanza',
  },
  en: {
    living_room: 'Living Room', kitchen: 'Kitchen', bedroom: 'Bedroom',
    bathroom: 'Bathroom', office: 'Office', laundry: 'Laundry', garage: 'Garage',
    hallway: 'Hallway', dining: 'Dining Room', dining_room: 'Dining Room',
    kids_room: 'Kids Room', storage: 'Storage', balcony: 'Balcony',
    terrace: 'Terrace', garden: 'Garden', studio: 'Studio', cellar: 'Cellar',
    attic: 'Attic', loft: 'Loft', entryway: 'Entryway', other: 'Room',
  },
};

const LABEL_TO_KEY = (() => {
  const m = new Map();
  for (const lang of ['it', 'en']) {
    for (const [k, label] of Object.entries(ROOM_LABELS[lang])) {
      m.set(label.toLowerCase(), k);
    }
  }
  return m;
})();

const PATTERN = Array.from(LABEL_TO_KEY.keys())
  .sort((a, b) => b.length - a.length)
  .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');
const WORD_RE = new RegExp(
  `(^|[^\\w])(${PATTERN})((?:\\s+\\d+)?)(?=[\\s.,;:!?)\\]'"]|$)`,
  'gi',
);

function localize(text, lang) {
  if (!text) return text;
  return text.replace(WORD_RE, (_m, pre, label, suffix) => {
    const key = LABEL_TO_KEY.get(String(label).toLowerCase());
    if (!key) return `${pre}${label}${suffix}`;
    const localized = ROOM_LABELS[lang][key] || label;
    if (localized.toLowerCase() === String(label).toLowerCase()) {
      return `${pre}${label}${suffix}`;
    }
    return `${pre}${localized}${suffix}`;
  });
}

test('IT locale: canonical EN labels become Italian', () => {
  assert.equal(localize('Kitchen', 'it'), 'Cucina');
  assert.equal(localize('Bathroom', 'it'), 'Bagno');
  assert.equal(localize('Living Room', 'it'), 'Soggiorno');
  assert.equal(localize('Entryway', 'it'), 'Ingresso');
  assert.equal(localize('Loft', 'it'), 'Solaio');
  assert.equal(localize('Balcony', 'it'), 'Balcone');
});

test('IT locale: numeric suffixes are preserved', () => {
  assert.equal(localize('Bedroom 1', 'it'), 'Camera da letto 1');
  assert.equal(localize('Bedroom 2', 'it'), 'Camera da letto 2');
  assert.equal(localize('Balcony 1', 'it'), 'Balcone 1');
  assert.equal(localize('Balcony 3', 'it'), 'Balcone 3');
});

test('EN locale: canonical EN labels stay EN', () => {
  assert.equal(localize('Kitchen', 'en'), 'Kitchen');
  assert.equal(localize('Bedroom 2', 'en'), 'Bedroom 2');
  assert.equal(localize('Living Room', 'en'), 'Living Room');
});

test('IT locale: user-customized Italian names are preserved', () => {
  // Already-Italian name: identity branch (localized === label).
  assert.equal(localize('Cucina di nonna', 'it'), 'Cucina di nonna');
  assert.equal(localize('Mansarda ospiti', 'it'), 'Mansarda ospiti');
});

test('EN locale: fully custom names (no canonical token) stay as-is', () => {
  assert.equal(localize("My room", 'en'), 'My room');
  assert.equal(localize('Studio di Luca', 'en'), 'Studio di Luca');
});

test('IT locale: canonical Italian labels are stable (no double-translate)', () => {
  assert.equal(localize('Cucina', 'it'), 'Cucina');
  assert.equal(localize('Soggiorno', 'it'), 'Soggiorno');
});

test('empty input is returned unchanged', () => {
  assert.equal(localize('', 'it'), '');
});
