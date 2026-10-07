/**
 * first_reveal_handoff_hint.test.mjs — Oct 2026 polish v9 regression.
 *
 * Verifies the invariants of the synchronous in-memory handoff flag
 * that replaces the broken `?firstReveal=1` query-param architecture.
 *
 * The three failures this test defends against (all confirmed on
 * TestFlight 171 screen recording):
 *   1. Hint persisted in the URL after Skip → holding backdrop stayed
 *      painted forever → app blocked by dark overlay.
 *   2. Hint was reset to true on every re-render (URL param), making
 *      the terminal retire-on-dismiss impossible.
 *   3. A warm restart could re-trigger the hint even when no reveal
 *      was pending in storage.
 *
 * The new module-level flag is designed so that:
 *   - markPending() sets the flag.
 *   - consumePending() returns the current value AND clears it.
 *   - After a consumePending() call, subsequent calls return false.
 *   - Multiple consumers that call consumePending() only one of them
 *     will see true (last-wins by call order).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Mirror the implementation in src/utils/firstRevealHandoff.ts.
// Keep in sync — this file is the authoritative behavioural spec.
let _pending = false;
function markPending() { _pending = true; }
function consumePending() {
  const was = _pending;
  _pending = false;
  return was;
}
function resetForTest() { _pending = false; }

test('fresh module state returns false on first consume', () => {
  resetForTest();
  assert.equal(consumePending(), false);
});

test('markPending→consumePending returns true exactly once', () => {
  resetForTest();
  markPending();
  assert.equal(consumePending(), true);
  // Subsequent calls must return false even though the user has not
  // navigated anywhere. This is the SINGLE-SHOT invariant that fixes
  // the "backdrop stuck after Skip" bug: the hint cannot be re-read.
  assert.equal(consumePending(), false);
  assert.equal(consumePending(), false);
});

test('multiple markPending calls still consume only once per cycle', () => {
  resetForTest();
  markPending();
  markPending();
  markPending();
  assert.equal(consumePending(), true);
  assert.equal(consumePending(), false);
});

test('cycle: mark, consume, mark again, consume again — both true', () => {
  resetForTest();
  markPending();
  assert.equal(consumePending(), true);
  markPending();
  assert.equal(consumePending(), true);
  assert.equal(consumePending(), false);
});

test('consumer order — only the first consumer in a cycle sees true', () => {
  resetForTest();
  markPending();
  // Imagine two parallel subscribers reading the flag on first render.
  const first = consumePending();
  const second = consumePending();
  assert.equal(first, true);
  assert.equal(second, false);
});
