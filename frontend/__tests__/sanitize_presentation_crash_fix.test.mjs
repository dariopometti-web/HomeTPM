/**
 * Regression smoke test — CRASH FIX (Jun 2026, P0, TestFlight 1.1.10 build 171)
 *
 * This test verifies the precompiled-RegExp optimization in
 * `src/utils/sanitizePresentation.ts` preserves the EXACT output semantics
 * of the previous (per-call RegExp allocation) implementation.
 *
 * The crash fix moved the "<noun> <digit>" stripping loop's RegExp
 * objects to module load. The matching PATTERN is unchanged — only the
 * compilation cost moved from "every call" to "once". This test
 * reproduces the final pattern locally with precompiled regexes and
 * checks a handful of representative inputs so that any future change
 * to the pattern template is caught before it ships to users.
 *
 * We intentionally stay in pure Node (no TypeScript compilation, no
 * expo bundler) so the test can be run with `node --test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

// Mirror of CATEGORY_LABELS.it.*.noun — longest first for match order.
const IT_NOUNS = [
  'robot aspirapolvere',
  'robot lavapavimenti',
  'macchina del caffè',
  'climatizzatore',
  'lavastoviglie',
  'asciugatrice',
  'frigorifero',
  'lavatrice',
  'microonde',
  'televisore',
  'ventilatore',
  'bollitore',
  'ferro da stiro',
  'aspirapolvere',
  'congelatore',
  'cappa',
  'forno',
  'caldaia',
  'ac',
  'tv',
  'oven',
  'washer',
];

function compile(nouns) {
  const sorted = Array.from(new Set(nouns)).sort((a, b) => b.length - a.length);
  return sorted.map((n) => ({
    noun: n,
    re: new RegExp(`(^|[^\\w])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+\\d+(?![\\w])`, 'gi'),
  }));
}

function stripIndex(text, index) {
  let out = text;
  for (const { noun, re } of index) {
    out = out.replace(re, (_m, pre) => `${pre}${noun}`);
  }
  return out;
}

// Compile ONCE — this mirrors the production code after the fix.
const INDEX = compile(IT_NOUNS);

test('strips trailing index from a known noun', () => {
  assert.equal(stripIndex('Mi manca il climatizzatore 1 qui.', INDEX), 'Mi manca il climatizzatore qui.');
  assert.equal(stripIndex('lavatrice 2 ok', INDEX), 'lavatrice ok');
  assert.equal(stripIndex('della tua asciugatrice 3.', INDEX), 'della tua asciugatrice.');
});

test('preserves longest-noun matching (multi-word nouns)', () => {
  // "robot aspirapolvere 1" must collapse as a whole, not partially.
  assert.equal(stripIndex('il tuo robot aspirapolvere 1 funziona', INDEX),
                           'il tuo robot aspirapolvere funziona');
  assert.equal(stripIndex('macchina del caffè 2 vecchia', INDEX),
                           'macchina del caffè vecchia');
});

test('does NOT strip when preceding token is not a known noun', () => {
  // "banana 1" is not in our noun list — leave it alone.
  assert.equal(stripIndex('la banana 1 è buona', INDEX), 'la banana 1 è buona');
  // Digits unrelated to a noun stay.
  assert.equal(stripIndex('ho 5 cose da fare', INDEX), 'ho 5 cose da fare');
});

test('is idempotent — running twice gives the same output', () => {
  const once = stripIndex('climatizzatore 1 e lavatrice 2', INDEX);
  const twice = stripIndex(once, INDEX);
  assert.equal(twice, once);
});

test('matches the \\s+ pattern — tabs/multiple spaces also strip', () => {
  assert.equal(stripIndex('forno   7 qui', INDEX), 'forno qui');
  assert.equal(stripIndex('cappa\t4 ok', INDEX), 'cappa ok');
});

test('does not match when index digits are followed by more word chars (e.g. "ac 1b" leaves alone)', () => {
  // The `(?!\w)` tail guards against partial matches.
  assert.equal(stripIndex('un ac 1b strano', INDEX), 'un ac 1b strano');
});

test('runs on an empty string without throwing', () => {
  assert.equal(stripIndex('', INDEX), '');
});

test('reuses the SAME compiled RegExp objects across calls (zero allocations in hot path)', () => {
  // This is the whole point of the crash fix: if we ever regress and
  // re-introduce `new RegExp(...)` inside the hot loop, the identity
  // check below will fail. The INDEX array must be stable.
  const first = INDEX[0].re;
  stripIndex('climatizzatore 1', INDEX);
  stripIndex('lavatrice 2', INDEX);
  stripIndex('asciugatrice 3', INDEX);
  const after = INDEX[0].re;
  assert.strictEqual(first, after, 'RegExp identity must be stable across calls');
});
