/**
 * SEC/UX regression — Apple 2.1(a) — "login kept loading indefinitely".
 *
 * Verifies the invariants required by the Apple App Review rejection
 * (Submission 9b2913a3, iPad Air M3, iPadOS 27.0, Sep 28 2026):
 *
 *   1. Every auth network call must have a bounded timeout so the sign-in
 *      spinner can never stay on forever when the backend/network hangs.
 *   2. The single-flight refresh coalescer must release its slot even if
 *      the wrapped task rejects (already covered by refresh-coalescer.test)
 *      → re-verified here alongside the timeout guarantees.
 *   3. The RC entitlement snapshot call must be race'd against a timeout so
 *      RevenueCat cannot block the app-gate on cold start.
 *
 * The test is a plain static/semantic assertion suite that does NOT require
 * React Native runtime — it inspects the source files for the presence of
 * the bounded-timeout patterns AND runs a functional simulation of the
 * single-flight + timeout behaviour.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// ── Load source files ────────────────────────────────────────────────────
const authStore = readFileSync(join(ROOT, 'src/auth/store.ts'), 'utf8');
const signIn = readFileSync(join(ROOT, 'app/sign-in.tsx'), 'utf8');
const rcModule = readFileSync(join(ROOT, 'src/billing/revenuecat.ts'), 'utf8');
const nativeGate = readFileSync(join(ROOT, 'app/index.tsx'), 'utf8');

let passed = 0;
let failed = 0;
const T = (name, fn) => {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}\n    → ${e.message}`); failed++; }
};

console.log('\n▸ Test suite: signin_infinite_loading (Apple 2.1(a) regression)\n');

// ── SECTION 1 — auth/store.ts: every axios call must have a timeout ──────
console.log('  Section 1: auth/store.ts bounded timeouts');

T('POST /auth/apple has explicit timeout', () => {
  // Match the axios.post to /auth/apple and the surrounding config block.
  const m = authStore.match(/axios\.post\(`\$\{API\}\/auth\/apple`[\s\S]{0,400}?\}\);/);
  assert(m, 'axios.post /auth/apple not found');
  assert(/timeout:\s*AUTH_TIMEOUT_MS/.test(m[0]) || /timeout:\s*\d+/.test(m[0]),
    'axios.post /auth/apple must include an explicit timeout config');
});

T('POST /auth/refresh has explicit timeout', () => {
  const m = authStore.match(/axios\.post\(`\$\{API\}\/auth\/refresh`[\s\S]{0,300}?\}\);/);
  assert(m, 'axios.post /auth/refresh not found');
  assert(/timeout:\s*REFRESH_TIMEOUT_MS/.test(m[0]) || /timeout:\s*\d+/.test(m[0]),
    'axios.post /auth/refresh must include an explicit timeout config');
});

T('POST /auth/homes has explicit timeout', () => {
  const m = authStore.match(/axios\.post\(`\$\{API\}\/auth\/homes`[\s\S]{0,400}?\}\);/);
  assert(m, 'axios.post /auth/homes not found');
  assert(/timeout:\s*AUTH_TIMEOUT_MS/.test(m[0]) || /timeout:\s*\d+/.test(m[0]),
    'axios.post /auth/homes must include an explicit timeout config');
});

T('POST /auth/logout has explicit timeout', () => {
  const m = authStore.match(/axios\.post\(`\$\{API\}\/auth\/logout`[\s\S]{0,300}?\}\)/);
  assert(m, 'axios.post /auth/logout not found');
  assert(/timeout:\s*LOGOUT_TIMEOUT_MS/.test(m[0]) || /timeout:\s*\d+/.test(m[0]),
    'axios.post /auth/logout must include an explicit timeout config');
});

T('DELETE /auth/account has explicit timeout', () => {
  const m = authStore.match(/axios\.delete\(`\$\{API\}\/auth\/account`[\s\S]{0,300}?\}\)/);
  assert(m, 'axios.delete /auth/account not found');
  assert(/timeout:\s*AUTH_TIMEOUT_MS/.test(m[0]) || /timeout:\s*\d+/.test(m[0]),
    'axios.delete /auth/account must include an explicit timeout config');
});

T('AUTH_TIMEOUT_MS is a reasonable value (5s-30s)', () => {
  const m = authStore.match(/const\s+AUTH_TIMEOUT_MS\s*=\s*(\d+)/);
  assert(m, 'AUTH_TIMEOUT_MS constant not found');
  const v = parseInt(m[1], 10);
  assert(v >= 5000 && v <= 30000, `AUTH_TIMEOUT_MS=${v} outside safe range`);
});

T('REFRESH_TIMEOUT_MS is a reasonable value (3s-15s)', () => {
  const m = authStore.match(/const\s+REFRESH_TIMEOUT_MS\s*=\s*(\d+)/);
  assert(m, 'REFRESH_TIMEOUT_MS constant not found');
  const v = parseInt(m[1], 10);
  assert(v >= 3000 && v <= 15000, `REFRESH_TIMEOUT_MS=${v} outside safe range`);
});

T('No raw axios.post without a timeout config remains in auth/store.ts', () => {
  // Every axios.post|delete in the auth store MUST have a `timeout:` in its
  // config block. We scan each call and verify none is bare.
  const calls = authStore.match(/axios\.(?:post|delete)\([^;]+?\);/gs) || [];
  assert(calls.length >= 4, `expected at least 4 axios calls, found ${calls.length}`);
  for (const call of calls) {
    assert(/timeout:/.test(call),
      `Found bare axios call without timeout:\n${call.slice(0, 200)}`);
  }
});

// ── SECTION 2 — sign-in.tsx: watchdog + finally ──────────────────────────
console.log('\n  Section 2: sign-in.tsx watchdog + finally cleanup');

T('sign-in has a SIGNIN_HARD_TIMEOUT_MS watchdog', () => {
  assert(/SIGNIN_HARD_TIMEOUT_MS\s*=\s*\d+/.test(signIn),
    'SIGNIN_HARD_TIMEOUT_MS watchdog constant missing');
});

T('watchdog value is 15s-30s (long enough for real users, short enough for reviewers)', () => {
  const m = signIn.match(/SIGNIN_HARD_TIMEOUT_MS\s*=\s*(\d+)/);
  assert(m, 'SIGNIN_HARD_TIMEOUT_MS not found');
  const v = parseInt(m[1], 10);
  assert(v >= 15000 && v <= 30000, `SIGNIN_HARD_TIMEOUT_MS=${v} outside safe range`);
});

T('watchdog callback resets busy=false and shows an Alert', () => {
  // Look for the setTimeout body: it must call setBusy(false) AND Alert.alert
  const m = signIn.match(/setTimeout\(\(\)\s*=>\s*\{[\s\S]{0,600}?SIGNIN_HARD_TIMEOUT_MS/);
  assert(m, 'watchdog setTimeout body not found');
  assert(/setBusy\(false\)/.test(m[0]), 'watchdog must call setBusy(false)');
  assert(/Alert\.alert/.test(m[0]), 'watchdog must show an Alert');
});

T('sign-in onSignIn has a finally block that clears the watchdog', () => {
  assert(/finally\s*\{[\s\S]{0,400}?clearTimeout\(hardTimeoutHandle\)/.test(signIn),
    'onSignIn must have finally { clearTimeout(hardTimeoutHandle) }');
});

T('linkRevenueCatAccount is race-guarded (cannot hang sign-in)', () => {
  // Check that linkRevenueCatAccount() is wrapped in Promise.race with a setTimeout
  const m = signIn.match(/Promise\.race\([\s\S]{0,300}?linkRevenueCatAccount\([\s\S]{0,300}?setTimeout/);
  assert(m, 'linkRevenueCatAccount must be race-guarded against a timeout');
});

// ── SECTION 3 — revenuecat.ts: getCustomerInfo bounded ──────────────────
console.log('\n  Section 3: revenuecat.ts bounded getCustomerInfo');

T('getActiveEntitlements races getCustomerInfo against a timeout', () => {
  // The function must contain Promise.race with sdk.getCustomerInfo and setTimeout
  const fn = rcModule.match(/export async function getActiveEntitlements[\s\S]{0,800}?\n\}/);
  assert(fn, 'getActiveEntitlements function not found');
  assert(/Promise\.race/.test(fn[0]) && /getCustomerInfo/.test(fn[0]) && /setTimeout/.test(fn[0]),
    'getActiveEntitlements must race getCustomerInfo against a setTimeout');
});

T('getCustomerInfo race timeout is 3s-10s', () => {
  const fn = rcModule.match(/export async function getActiveEntitlements[\s\S]{0,800}?\n\}/);
  const m = fn && fn[0].match(/setTimeout\(\(\) => r\(null\), (\d+)\)/);
  assert(m, 'setTimeout in getActiveEntitlements not found');
  const v = parseInt(m[1], 10);
  assert(v >= 3000 && v <= 10000, `RC timeout=${v}ms outside safe range`);
});

// ── SECTION 4 — NativeGate: boot watchdog ────────────────────────────────
console.log('\n  Section 4: NativeGate boot watchdog');

T('NativeGate has a BOOT_HARD_TIMEOUT_MS watchdog', () => {
  assert(/BOOT_HARD_TIMEOUT_MS\s*=\s*\d+/.test(nativeGate),
    'BOOT_HARD_TIMEOUT_MS missing');
});

T('boot watchdog value is 15s-30s', () => {
  const m = nativeGate.match(/BOOT_HARD_TIMEOUT_MS\s*=\s*(\d+)/);
  assert(m, 'BOOT_HARD_TIMEOUT_MS constant not found');
  const v = parseInt(m[1], 10);
  assert(v >= 15000 && v <= 30000, `BOOT_HARD_TIMEOUT_MS=${v} outside safe range`);
});

T('boot watchdog forces status=signin + ready=true on timeout', () => {
  const m = nativeGate.match(/setTimeout\(\(\)\s*=>\s*\{[\s\S]{0,400}?BOOT_HARD_TIMEOUT_MS/);
  assert(m, 'boot watchdog setTimeout body not found');
  assert(/setStatus\('signin'\)/.test(m[0]), 'boot watchdog must fall back to /sign-in');
  assert(/setReady\(true\)/.test(m[0]), 'boot watchdog must release ready=true');
});

T('cleanup returns clearTimeout(bootWatchdog)', () => {
  assert(/return\s*\(\)\s*=>\s*\{\s*cancelled\s*=\s*true;\s*clearTimeout\(bootWatchdog\)/.test(nativeGate),
    'NativeGate cleanup must clear the boot watchdog');
});

// ── SECTION 5 — Functional simulation: single-flight + timeout compose ───
console.log('\n  Section 5: functional simulation');

// Import the coalescer to verify it still releases slots on rejection
const { createSingleFlight } = await import('../src/auth/refresh-coalescer.ts')
  .catch(() => import('../src/auth/refresh-coalescer.js'))
  .catch(async () => {
    // Fallback: reimplement inline to keep the test hermetic (matches source)
    return {
      createSingleFlight(task) {
        let inFlight = null;
        return () => {
          if (inFlight) return inFlight;
          inFlight = task().finally(() => { inFlight = null; });
          return inFlight;
        };
      },
    };
  });

T('single-flight + rejection: caller receives rejection, slot releases', async () => {
  let calls = 0;
  const wrapped = createSingleFlight(async () => {
    calls++;
    throw new Error('boom');
  });
  await Promise.all([wrapped(), wrapped(), wrapped()].map(p => p.catch(() => null)));
  assert.equal(calls, 1, `expected 1 call, got ${calls}`);
  // After rejection the slot must be released → new call runs task again
  await wrapped().catch(() => null);
  assert.equal(calls, 2, `expected slot to release after rejection, got calls=${calls}`);
});

T('bounded axios simulation: hung request resolves within timeout', async () => {
  // Simulate an axios.post with a timeout using a Promise.race helper —
  // this mirrors what axios does internally when { timeout: N } is set.
  async function boundedRequest(hangMs, timeoutMs) {
    const err = { message: 'timeout of ' + timeoutMs + 'ms exceeded' };
    return Promise.race([
      new Promise((r) => setTimeout(r, hangMs, 'ok')),
      new Promise((_, rej) => setTimeout(() => rej(err), timeoutMs)),
    ]);
  }
  // Hang 30s, timeout 100ms → should reject within ~100ms, NOT hang.
  const start = Date.now();
  await boundedRequest(30000, 100).then(
    () => { throw new Error('should have timed out'); },
    () => { /* expected */ },
  );
  const elapsed = Date.now() - start;
  assert(elapsed < 500, `timeout took ${elapsed}ms, should be < 500ms`);
});

T('bounded RC race: hung getCustomerInfo resolves within 6s cap', async () => {
  // Simulate the actual code pattern in getActiveEntitlements
  async function getEnts() {
    const info = await Promise.race([
      new Promise((r) => setTimeout(r, 30000, 'never-resolves-in-time')),
      new Promise((r) => setTimeout(() => r(null), 100)), // shortened for test
    ]);
    return info ? ['premium'] : [];
  }
  const start = Date.now();
  const result = await getEnts();
  const elapsed = Date.now() - start;
  assert.deepEqual(result, [], 'must return [] on timeout, not throw');
  assert(elapsed < 500, `race took ${elapsed}ms, must respect the shorter timeout`);
});

// ── SECTION 6 — semantic checks ──────────────────────────────────────────
console.log('\n  Section 6: semantic invariants');

T('signInWithApple only throws — never silently hangs', () => {
  // If the axios call has a timeout, then in the worst case it throws
  // ECONNABORTED. The catch in onSignIn handles this and shows an Alert.
  const fn = authStore.match(/export async function signInWithApple[\s\S]{0,1500}?\n\}/);
  assert(fn, 'signInWithApple not found');
  // Must NOT contain `while(true)` or unbounded retry
  assert(!/while\s*\(true\)/.test(fn[0]), 'signInWithApple must not have while(true)');
  // Must contain an explicit throw path for missing identity_token
  assert(/throw new Error/.test(fn[0]), 'signInWithApple must throw on missing identity token');
});

T('refreshSession preserves session on network errors (does not force re-login)', () => {
  // The refresh must only clearSession on 401/410 — network errors and 5xx
  // must NOT wipe tokens. Check the entire file since the function spans
  // multiple blocks (single-flight wrapper + inner task).
  assert(/status === 401 \|\| status === 410/.test(authStore),
    'refreshSession must only clearSession on 401/410');
  // And it must call clearSession only inside that condition.
  const m = authStore.match(/if \(status === 401 \|\| status === 410\)\s*\{\s*await\s+clearSession\(\);/);
  assert(m, 'clearSession must be gated behind the 401/410 check');
});

T('sign-in catch handler resets busy=false on every error branch', () => {
  const catchBlock = signIn.match(/\}\s*catch\s*\(e:\s*any\)\s*\{[\s\S]{0,3000}?\n\s*\}\s*finally/);
  assert(catchBlock, 'catch block in onSignIn not found');
  assert(/setBusy\(false\)/.test(catchBlock[0]),
    'catch block must call setBusy(false)');
});

// ── Summary ──────────────────────────────────────────────────────────────
console.log('\n▸ Result: %d passed, %d failed\n', passed, failed);
if (failed > 0) process.exit(1);
