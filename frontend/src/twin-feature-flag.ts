/**
 * Twin V2 feature flag — Session 5.
 *
 * Two layers of gating:
 *   1. Build-time: `EXPO_PUBLIC_TWIN_V2_ENABLED` env var (evaluated at bundle
 *      time). Defaults to OFF so a naked build never exposes the feature.
 *   2. Runtime: `__DEV__` short-circuit — in DEV builds the flag is ALWAYS
 *      considered ON so agents/testers can access it without touching .env.
 *
 * Consumers:
 *   • `(tabs)/my-home.tsx` — shows the "Casa 3D" entry only when ON.
 *   • The production route handlers under `/twin*` render a redirect to `/`
 *     when the flag is OFF (defence in depth vs. deep-links).
 */
export const TWIN_V2_ENABLED: boolean = (() => {
  // In dev we always allow the twin. Keeps the current QA path working while
  // production builds ship OFF by default.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const isDev = typeof (globalThis as any).__DEV__ !== 'undefined' && (globalThis as any).__DEV__;
  if (isDev) return true;
  const raw = process.env.EXPO_PUBLIC_TWIN_V2_ENABLED;
  if (!raw) return false;
  const v = String(raw).trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'on' || v === 'yes';
})();
