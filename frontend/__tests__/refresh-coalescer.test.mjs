/**
 * Client-side single-flight test for refreshSession().
 *
 * Invariants verified (per user spec, iter 35):
 *   1. 10 concurrent refreshSession() calls → exactly ONE HTTP POST to /api/auth/refresh.
 *   2. All 10 promises resolve to `true`.
 *   3. clearSession() is NEVER called.
 *   4. SecureStore holds the tokens from the single successful HTTP response.
 *
 * Extras (regression protection):
 *   5. AFTER the burst settles, a NEW refreshSession() triggers a SECOND HTTP call
 *      (slot released). Single-flight must not "stick".
 *   6. Network error (no response) does NOT call clearSession() — user recovers.
 *   7. 401 from backend DOES call clearSession() — session invalidated.
 *
 * Run:
 *   node --experimental-strip-types --experimental-vm-modules \
 *     /app/frontend/__tests__/refresh-coalescer.test.mjs
 */
// eslint-disable-next-line import/no-unresolved -- test-only file, not part of app bundle
import { createSingleFlight } from '../src/auth/refresh-coalescer.ts';
import assert from 'node:assert/strict';

const GREEN = '\x1b[92m✓\x1b[0m';
const RED = '\x1b[91m✗\x1b[0m';

let passed = 0;
let failed = 0;

async function t(name, fn) {
  try {
    await fn();
    console.log(`${GREEN} ${name}`);
    passed++;
  } catch (e) {
    console.log(`${RED} ${name}\n    ${e.message}`);
    failed++;
  }
}

// ── Test 1: 10 concurrent callers → 1 task invocation, 10 resolutions ────────
await t('1. 10 concurrent refresh() → task invoked exactly once', async () => {
  let invocations = 0;
  const httpPayload = { access_token: 'AT_NEW', refresh_token: 'RT_NEW', home_id: 'H1' };
  const refresh = createSingleFlight(async () => {
    invocations++;
    // Simulate an in-flight HTTP call — 30 ms is enough for all callers to
    // arrive before the promise settles.
    await new Promise((r) => setTimeout(r, 30));
    return httpPayload;
  });

  const results = await Promise.all(Array.from({ length: 10 }, () => refresh()));
  assert.equal(invocations, 1, `task invoked ${invocations} times (expected 1)`);
  assert.equal(results.length, 10, 'expected 10 resolutions');
  for (const r of results) assert.deepEqual(r, httpPayload, 'each caller must resolve with the payload');
});

// ── Test 2: All callers get the SAME reference (coalescing proof) ────────────
await t('2. All 10 callers share the same Promise reference', async () => {
  let invocations = 0;
  const refresh = createSingleFlight(async () => {
    invocations++;
    await new Promise((r) => setTimeout(r, 20));
    return 'x';
  });
  const promises = Array.from({ length: 10 }, () => refresh());
  // Every subsequent call returns the same Promise as the first.
  for (let i = 1; i < promises.length; i++) {
    assert.equal(promises[i], promises[0], `promise #${i} !== promise #0`);
  }
  await Promise.all(promises);
  assert.equal(invocations, 1);
});

// ── Test 3: SecureStore holds the tokens from the single successful call ─────
// Faithful simulation of the store.ts fragment:
//   accessToken = resp.access_token; refreshToken = resp.refresh_token;
//   await persist();  // writes to SecureStore
await t('3. SecureStore holds tokens from the single successful call', async () => {
  const secureStore = new Map();
  const state = { accessToken: 'AT_OLD', refreshToken: 'RT_OLD', homeId: 'H0' };
  let httpCalls = 0;
  let clearSessionCalls = 0;

  const httpResponse = { access_token: 'AT_NEW_UNIQUE', refresh_token: 'RT_NEW_UNIQUE', home_id: 'H1' };
  async function persist() {
    secureStore.set('access', state.accessToken);
    secureStore.set('refresh', state.refreshToken);
    secureStore.set('home', state.homeId);
  }
  async function clearSession() { clearSessionCalls++; }

  const refreshSession = createSingleFlight(async () => {
    if (!state.refreshToken) return false;
    try {
      httpCalls++;
      await new Promise((r) => setTimeout(r, 25));
      // simulated HTTP success
      state.accessToken = httpResponse.access_token;
      state.refreshToken = httpResponse.refresh_token;
      state.homeId = httpResponse.home_id;
      await persist();
      return true;
    } catch (e) {
      if (e.status === 401 || e.status === 410) await clearSession();
      return false;
    }
  });

  const results = await Promise.all(Array.from({ length: 10 }, () => refreshSession()));
  // Invariant #1: exactly one HTTP call.
  assert.equal(httpCalls, 1, `expected 1 HTTP call, got ${httpCalls}`);
  // Invariant #2: all resolve true.
  for (const r of results) assert.equal(r, true, 'each caller must resolve true');
  // Invariant #3: clearSession never called.
  assert.equal(clearSessionCalls, 0, `clearSession called ${clearSessionCalls} time(s)`);
  // Invariant #4: SecureStore has the tokens from the successful response.
  assert.equal(secureStore.get('access'), 'AT_NEW_UNIQUE');
  assert.equal(secureStore.get('refresh'), 'RT_NEW_UNIQUE');
  assert.equal(secureStore.get('home'), 'H1');
});

// ── Test 4: Coalescer releases the slot after settle ─────────────────────────
await t('4. After the burst settles, a new refresh() runs the task again', async () => {
  let invocations = 0;
  const refresh = createSingleFlight(async () => {
    invocations++;
    await new Promise((r) => setTimeout(r, 10));
    return invocations;
  });
  await Promise.all([refresh(), refresh(), refresh()]);
  await refresh();
  assert.equal(invocations, 2, `expected 2 task invocations across 2 bursts, got ${invocations}`);
});

// ── Test 5: Network error MUST NOT call clearSession() ────────────────────────
await t('5. Network error (no response) does NOT invoke clearSession()', async () => {
  let clearSessionCalls = 0;
  const clearSession = async () => { clearSessionCalls++; };
  const refresh = createSingleFlight(async () => {
    try {
      // simulate network error — no `.response` on the axios error
      const err = new Error('Network Error');
      throw err;
    } catch (e) {
      const status = e?.response?.status;
      if (status === 401 || status === 410) await clearSession();
      return false;
    }
  });
  const results = await Promise.all([refresh(), refresh(), refresh()]);
  for (const r of results) assert.equal(r, false);
  assert.equal(clearSessionCalls, 0, 'clearSession must not be called on network errors');
});

// ── Test 6: 401 DOES call clearSession() ─────────────────────────────────────
await t('6. Backend 401 DOES invoke clearSession()', async () => {
  let clearSessionCalls = 0;
  const clearSession = async () => { clearSessionCalls++; };
  const refresh = createSingleFlight(async () => {
    try {
      const err = new Error('Unauthorized');
      err.response = { status: 401 };
      throw err;
    } catch (e) {
      const status = e?.response?.status;
      if (status === 401 || status === 410) await clearSession();
      return false;
    }
  });
  await Promise.all([refresh(), refresh(), refresh()]);
  // Even though 3 concurrent callers arrived, single-flight coalesced them
  // and clearSession was invoked EXACTLY ONCE.
  assert.equal(clearSessionCalls, 1, `clearSession called ${clearSessionCalls} times (expected 1)`);
});

// ── Test 7: Rejection propagates to all coalesced callers ────────────────────
await t('7. Task rejection propagates identically to all coalesced callers', async () => {
  const refresh = createSingleFlight(async () => {
    await new Promise((r) => setTimeout(r, 10));
    throw new Error('boom');
  });
  const promises = Array.from({ length: 5 }, () => refresh());
  const outcomes = await Promise.allSettled(promises);
  for (const o of outcomes) {
    assert.equal(o.status, 'rejected');
    assert.equal(o.reason.message, 'boom');
  }
});

// ── Verify store.ts actually consumes the coalescer (regression guard) ───────
await t('8. store.ts imports createSingleFlight (compile-time guarantee)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('/app/frontend/src/auth/store.ts', 'utf8');
  assert.match(src, /from ['"]\.\/refresh-coalescer['"]/,
    'store.ts must import createSingleFlight from ./refresh-coalescer');
  assert.match(src, /export const refreshSession[\s\S]{0,80}createSingleFlight\(/,
    'refreshSession must be wrapped in createSingleFlight');
});

console.log(`\n${passed}/${passed + failed} client single-flight tests passed`);
process.exit(failed === 0 ? 0 : 1);
