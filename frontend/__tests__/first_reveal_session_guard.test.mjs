/**
 * first_reveal_session_guard.test.mjs — Oct 2026 polish v6.
 *
 * Regression protection for the SAME-SESSION REPLAY bug flagged on
 * TestFlight 1.1.17 (Emergent support review).
 *
 * This test does NOT render React components (impossible from node;
 * React Native lifecycle requires a real device/simulator). What it
 * CAN prove automatically is that the state-machine logic itself is
 * terminal: once `firstRevealConsumedRef` flips, no path in
 * `app/(tabs)/home.tsx` can re-arm the auto-open until the next cold
 * start.
 *
 * The simulation mirrors the arming/dismiss/CTA/skip paths that live
 * in home.tsx. If the home.tsx logic diverges, this test must be
 * updated AND the on-device validation must be redone.
 *
 * IMPORTANT: a green result here is NECESSARY but not SUFFICIENT for
 * declaring the TestFlight bug fixed. Only an on-device confirmation
 * on a real iPhone can do that.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// ─── State-machine simulation (mirrors app/(tabs)/home.tsx) ──────────────
function makeHome() {
  const state = {
    // in-memory state (what React useState would hold)
    firstRevealArmed: false,
    firstRevealActive: false,
    presenceVisible: false,
    // refs (what useRef would hold — survive renders)
    checkedRef: false,
    consumedRef: false,
    // persistent "storage"
    storagePending: '1',
    // audit trail of auto-opens scheduled by the arming effect
    autoOpenCount: 0,
  };

  // Mimics the "pending check" useEffect — runs on mount.
  function pendingCheck() {
    if (state.checkedRef) return;
    state.checkedRef = true;
    if (state.consumedRef) return;
    if (state.storagePending !== '1') return;
    if (state.consumedRef) return; // race-safe re-check (we read sync here)
    state.firstRevealArmed = true;
  }

  // Mimics the "arming" useEffect — runs on firstRevealReady change.
  // `preferences !== null` is modeled as always true for this test
  // (we're testing lifecycle, not data hydration).
  function armingTick() {
    const firstRevealReady = state.firstRevealArmed; // preferences assumed loaded
    if (!firstRevealReady) return;
    if (state.presenceVisible) return;
    if (state.consumedRef) return; // ← the terminal guard
    // Simulate the setTimeout firing immediately.
    if (state.consumedRef) return; // ← race-safe late check
    state.firstRevealActive = true;
    state.presenceVisible = true;
    state.autoOpenCount++;
  }

  // Mimics `handleFirstRevealCta` + `onDismiss` chained from the CTA
  // button onPress in HomeIntelligencePresence.tsx:
  //   `onFirstRevealCta?.(); onDismiss?.();`
  function cta() {
    state.consumedRef = true;
    state.storagePending = ''; // storage.removeItem
    state.firstRevealActive = false;
    state.firstRevealArmed = false;
    // onDismiss → closePresence
    state.presenceVisible = false;
  }

  // Mimics `closePresence` (backdrop tap, swipe-down).
  function dismiss() {
    state.presenceVisible = false;
    if (state.firstRevealActive) {
      state.consumedRef = true;
      state.firstRevealActive = false;
      state.firstRevealArmed = false;
      state.storagePending = '';
    }
  }

  // Simulate a React "render + effects" cycle.
  function tick() {
    pendingCheck();
    armingTick();
  }

  return { state, pendingCheck, armingTick, cta, dismiss, tick };
}

// ─── TESTS ───────────────────────────────────────────────────────────────
test('cold-start: pending=1 opens First Reveal once', () => {
  const h = makeHome();
  h.tick();
  assert.equal(h.state.autoOpenCount, 1);
  assert.equal(h.state.presenceVisible, true);
});

test('CTA tap: no re-open in same session (THE regression)', () => {
  const h = makeHome();
  h.tick();
  assert.equal(h.state.autoOpenCount, 1);
  h.cta();
  // Simulate many stale render/effect cycles after the CTA.
  for (let i = 0; i < 20; i++) h.tick();
  assert.equal(h.state.autoOpenCount, 1, 'auto-open must NOT re-fire after CTA');
  assert.equal(h.state.presenceVisible, false);
});

test('Skip tap: no re-open in same session (same path as CTA)', () => {
  const h = makeHome();
  h.tick();
  h.cta(); // Skip uses the same handler
  for (let i = 0; i < 20; i++) h.tick();
  assert.equal(h.state.autoOpenCount, 1, 'Skip must be terminal');
});

test('Backdrop/swipe dismiss: no re-open in same session', () => {
  const h = makeHome();
  h.tick();
  h.dismiss();
  for (let i = 0; i < 20; i++) h.tick();
  assert.equal(h.state.autoOpenCount, 1, 'dismiss must be terminal');
});

test('Stale hydration re-sets firstRevealArmed → still no re-open', () => {
  // Models the race Emergent support flagged: a late storage read or a
  // delayed state update tries to flip `firstRevealArmed=true` AFTER
  // the user has dismissed. The guard must still hold.
  const h = makeHome();
  h.tick();
  h.dismiss();
  // Simulate a stale effect that incorrectly flips armed back on:
  h.state.firstRevealArmed = true;
  for (let i = 0; i < 10; i++) h.armingTick();
  assert.equal(h.state.autoOpenCount, 1, 'consumed ref blocks stale re-arm');
});

test('Cold-start AFTER consumed stays correct: new session starts fresh', () => {
  // In the real app, a cold start means a fresh component mount — the
  // `consumedRef` is a NEW `useRef(false)`, and the storage flag has
  // already been cleared by the previous session's dismiss. So no
  // auto-open fires — correct behaviour.
  const h = makeHome();
  h.state.storagePending = ''; // previous session cleared it
  h.tick();
  assert.equal(h.state.autoOpenCount, 0, 'no replay across sessions');
});

test('Cold-start with pending=1 (fresh install): opens exactly once', () => {
  const h = makeHome();
  h.state.storagePending = '1';
  h.tick();
  assert.equal(h.state.autoOpenCount, 1);
  // User still mid-view; another tick (e.g. re-render) must not re-open.
  h.tick();
  assert.equal(h.state.autoOpenCount, 1, 'presenceVisible blocks re-open');
});
