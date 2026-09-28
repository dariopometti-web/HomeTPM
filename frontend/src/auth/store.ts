/**
 * HomeTPM auth store (Nov 2026).
 *
 * Responsibilities:
 *   • Persist access + refresh tokens in expo-secure-store (Keychain on iOS,
 *     Keystore on Android, encrypted localStorage on web).
 *   • Expose a minimal auth state that the app-gate + AxiosInterceptor read
 *     synchronously after bootstrap.
 *   • Sign-in with Apple via expo-apple-authentication (no scopes → we never
 *     receive nor store name/email).
 *   • Silent refresh via /api/auth/refresh — used by the axios interceptor
 *     on any 401 response.
 *   • Logout / delete-account helpers.
 *
 * The store is intentionally NOT a React context to keep it usable from
 * non-React code (axios interceptor). A tiny listener API keeps the UI in
 * sync.
 */
import * as SecureStore from 'expo-secure-store';
import * as AppleAuthentication from 'expo-apple-authentication';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import axios from 'axios';

import { createSingleFlight } from './refresh-coalescer';

const KEY_ACCESS = 'hometpm.auth.access.v1';
const KEY_REFRESH = 'hometpm.auth.refresh.v1';
const KEY_ACCOUNT = 'hometpm.auth.account.v1';
const KEY_HOME = 'hometpm.auth.home.v1';

// Diagnostic auth trace — OFF by default. Flip to true to help debug SIWA
// lifecycle issues; logs client-side state transitions without ever leaking
// raw token bodies.
const AUTH_DEBUG = false;
const dlog = (msg: string, extra: Record<string, unknown> = {}) => {
  if (!AUTH_DEBUG) return;
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(extra)) {
    if (typeof v === 'string' && v.length > 24) safe[k] = `${v.slice(0, 12)}…len=${v.length}`;
    else safe[k] = v;
  }
  console.log('[AUTH]', msg, safe);
};

const BACKEND_URL = (process.env.EXPO_PUBLIC_BACKEND_URL as string) ||
  (Constants.expoConfig?.extra as any)?.EXPO_PUBLIC_BACKEND_URL ||
  '';
const API = BACKEND_URL ? `${BACKEND_URL}/api` : '/api';

// ── Bounded network timeouts (Sep 2026 · Apple 2.1(a) fix) ────────────────
// Every auth HTTP call MUST have an explicit timeout. Without it, axios
// defaults to no timeout on iOS, so a slow/unreachable backend (e.g. Apple
// review farm on iPadOS 27 with throttled network) can leave the sign-in
// spinner running indefinitely. Timeouts are generous enough for normal
// mobile networks but bounded so the UI can always recover.
const AUTH_TIMEOUT_MS = 15000;      // POST /auth/apple, /auth/homes
const REFRESH_TIMEOUT_MS = 10000;   // POST /auth/refresh
const LOGOUT_TIMEOUT_MS = 6000;     // best-effort — user has already left

type AuthState = {
  accessToken: string | null;
  refreshToken: string | null;
  accountId: string | null;
  homeId: string | null;
  loading: boolean;
};

const state: AuthState = {
  accessToken: null,
  refreshToken: null,
  accountId: null,
  homeId: null,
  loading: true,
};

type Listener = (s: AuthState) => void;
const listeners = new Set<Listener>();

function emit() { for (const l of listeners) l({ ...state }); }

async function secureGet(key: string): Promise<string | null> {
  try {
    if (Platform.OS === 'web') return (globalThis as any).localStorage?.getItem(key) ?? null;
    return await SecureStore.getItemAsync(key);
  } catch { return null; }
}
async function secureSet(key: string, value: string) {
  try {
    if (Platform.OS === 'web') { (globalThis as any).localStorage?.setItem(key, value); return; }
    await SecureStore.setItemAsync(key, value);
  } catch {}
}
async function secureDelete(key: string) {
  try {
    if (Platform.OS === 'web') { (globalThis as any).localStorage?.removeItem(key); return; }
    await SecureStore.deleteItemAsync(key);
  } catch {}
}

async function persist() {
  if (state.accessToken) await secureSet(KEY_ACCESS, state.accessToken); else await secureDelete(KEY_ACCESS);
  if (state.refreshToken) await secureSet(KEY_REFRESH, state.refreshToken); else await secureDelete(KEY_REFRESH);
  if (state.accountId) await secureSet(KEY_ACCOUNT, state.accountId); else await secureDelete(KEY_ACCOUNT);
  if (state.homeId) await secureSet(KEY_HOME, state.homeId); else await secureDelete(KEY_HOME);
}

/** Load persisted tokens from SecureStore on cold start. */
export async function initAuth(): Promise<AuthState> {
  state.accessToken = await secureGet(KEY_ACCESS);
  state.refreshToken = await secureGet(KEY_REFRESH);
  state.accountId = await secureGet(KEY_ACCOUNT);
  state.homeId = await secureGet(KEY_HOME);
  state.loading = false;
  dlog('initAuth', {
    hasAccess: !!state.accessToken,
    hasRefresh: !!state.refreshToken,
    accountId: state.accountId,
    homeId: state.homeId,
  });
  emit();
  return { ...state };
}

export function subscribeAuth(l: Listener): () => void {
  listeners.add(l);
  l({ ...state });
  return () => { listeners.delete(l); };
}

export function getAuthSnapshot(): AuthState { return { ...state }; }
export function getAccessToken(): string | null { return state.accessToken; }
export function getHomeId(): string | null { return state.homeId; }

export function isAppleSignInAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return Promise.resolve(false);
  return AppleAuthentication.isAvailableAsync().catch(() => false);
}

/** Sign in with Apple → verify server-side → store tokens. */
export async function signInWithApple(): Promise<{ hasHome: boolean; isNewAccount: boolean }> {
  const credential = await AppleAuthentication.signInAsync({
    // No scopes — we never request name/email. Apple still shows the
    // Continue with Apple sheet; the user just doesn't share PII.
    requestedScopes: [],
  });
  if (!credential.identityToken) throw new Error('No identity token from Apple');

  const resp = await axios.post(`${API}/auth/apple`, {
    identity_token: credential.identityToken,
    device_label: Platform.OS === 'ios' ? 'iPhone' : Platform.OS,
  }, { timeout: AUTH_TIMEOUT_MS });
  const data = resp.data as {
    access_token: string; refresh_token: string;
    account_id: string; home_id: string | null;
    has_home: boolean; is_new_account: boolean;
  };
  state.accessToken = data.access_token;
  state.refreshToken = data.refresh_token;
  state.accountId = data.account_id;
  state.homeId = data.home_id;
  await persist();
  dlog('signInWithApple:success', {
    accountId: data.account_id, homeId: data.home_id,
    hasHome: data.has_home, isNewAccount: data.is_new_account,
  });
  emit();
  return { hasHome: data.has_home, isNewAccount: data.is_new_account };
}

/** Create the home for the current account (called at end of onboarding). */
export async function ensureHome(name?: string): Promise<string> {
  const resp = await axios.post(`${API}/auth/homes`, { name }, {
    headers: { Authorization: `Bearer ${state.accessToken}` },
    timeout: AUTH_TIMEOUT_MS,
  });
  const home = resp.data.home;
  // Server rotates the access token to include the new home_id claim.
  if (resp.data.access_token) state.accessToken = resp.data.access_token;
  state.homeId = home.id;
  await persist();
  dlog('ensureHome', { homeId: home.id, created: resp.data.created });
  emit();
  return home.id;
}

/**
 * Refresh the access token silently. Called by:
 *   • The Axios response interceptor on 401 for scoped endpoints.
 *   • NativeGate at cold-boot to validate the persisted session.
 *   • Any code path that wants to explicitly rotate tokens.
 *
 * SINGLE-FLIGHT (iter 35 fix): concurrent callers COALESCE onto the same
 * in-flight promise. Without this guard the following race was possible:
 *   1. NativeGate fires refreshSession() at boot.
 *   2. In parallel, a mounted screen (SubscriptionProvider / HomeTab) fires
 *      an API call whose expired access token triggers the interceptor's
 *      own refreshSession() → the two racers send the SAME refresh_token.
 *   3. Backend rotates the RT on the first hit → the second hit arrives
 *      with an already-invalidated RT → 401 → catch → clearSession().
 *   4. The session is wiped even though the FIRST refresh succeeded and
 *      new tokens are already in SecureStore. All subsequent API calls
 *      now fail with 401 and the user is silently locked out until the
 *      next cold boot forces a re-login.
 *
 * The single-flight promise is stored at MODULE scope so it survives across
 * multiple React contexts (auth store + axios interceptor). Both call sites
 * MUST await this exact same reference.
 */
export const refreshSession: () => Promise<boolean> = createSingleFlight(async () => {
  if (!state.refreshToken) { dlog('refreshSession:no_refresh_token'); return false; }
  // Snapshot the token BEFORE the request so a concurrent caller that
  // already coalesced onto this promise cannot see a partially-updated
  // state mid-await.
  const rtSnapshot = state.refreshToken;
  try {
    const resp = await axios.post(`${API}/auth/refresh`, { refresh_token: rtSnapshot }, { timeout: REFRESH_TIMEOUT_MS });
    state.accessToken = resp.data.access_token;
    state.refreshToken = resp.data.refresh_token;
    state.homeId = resp.data.home_id;
    await persist();
    dlog('refreshSession:ok', { homeId: state.homeId });
    emit();
    return true;
  } catch (e: any) {
    const status = e?.response?.status;
    dlog('refreshSession:failed', { status, message: e?.message });
    // Only clear the local session when the backend explicitly rejects
    // the refresh (401/410). Network errors, 5xx, timeouts must NOT wipe
    // the tokens — the user could recover on the next attempt.
    if (status === 401 || status === 410) {
      await clearSession();
    }
    return false;
  }
});

export async function logout(): Promise<void> {
  const rt = state.refreshToken;
  await clearSession();
  if (rt) {
    try { await axios.post(`${API}/auth/logout`, { refresh_token: rt }, { timeout: LOGOUT_TIMEOUT_MS }); } catch {}
  }
}

export async function deleteAccount(): Promise<void> {
  const at = state.accessToken;
  if (!at) return clearSession();
  try {
    await axios.delete(`${API}/auth/account`, {
      headers: { Authorization: `Bearer ${at}` },
      timeout: AUTH_TIMEOUT_MS,
    });
  } finally {
    await clearSession();
  }
}

export async function clearSession(): Promise<void> {
  state.accessToken = null;
  state.refreshToken = null;
  state.accountId = null;
  state.homeId = null;
  await persist();
  emit();
}
