/**
 * Pure single-flight promise coalescer.
 *
 * Wrap an async task so that concurrent callers share the SAME in-flight
 * promise. When the task resolves (or rejects) the slot is released so the
 * NEXT genuine call performs a fresh invocation.
 *
 * Zero dependencies → unit-testable in plain Node without React Native or
 * Expo shims. Used by the auth store's refreshSession() to guarantee that
 * NativeGate + Axios interceptor + any other caller trigger at most ONE
 * /api/auth/refresh HTTP request per token expiry.
 *
 * Design contract (verified in /app/frontend/__tests__/refresh-coalescer.test.mjs):
 *   1. N concurrent callers → task() is invoked EXACTLY ONCE.
 *   2. All N callers resolve with the same return value.
 *   3. If the task throws, all N callers observe the same rejection.
 *   4. After the task settles, the coalescer releases; a fresh call runs
 *      task() again.
 */
export function createSingleFlight<T>(task: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null;
  return () => {
    if (inFlight) return inFlight;
    inFlight = task().finally(() => { inFlight = null; });
    return inFlight;
  };
}
