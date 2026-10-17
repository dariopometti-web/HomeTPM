// HomeTPM 1.1 — FASE 5 · Remote push registration (Emergent-managed).
//
// Separate from `./index.ts`, which handles LOCAL notifications scheduled
// on-device for task reminders. This file is the thin client layer for
// REMOTE pushes sent by the backend `send_push` relay when the proactive
// scheduler decides an Insight is worth a notification.
//
// Design notes
// ------------
//   - Native push token: fetched via `getDevicePushTokenAsync()` (NOT the
//     Expo push token). Emergent-managed push resolves user_id → device
//     tokens internally via SuprSend; we never store tokens on our DB.
//
//   - Permission request is CONTEXTUAL (not at app start). The caller
//     decides WHEN to prompt. See `maybeRegisterPushContextual()` below:
//     it checks state first and only prompts if we haven't already asked
//     recently.
//
//   - If permission is denied: we never spam the user. The weekly nudge
//     lives in `app/_layout.tsx` and offers an "Open Settings" CTA.
//
//   - Deep-link data arrives in the notification `data` payload. The
//     `app/_layout.tsx` tap handler reads `data.deeplink` and either
//     navigates in-app (expo-router) or opens an http URL via Linking.

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { storage } from '@/src/utils/storage';
import { api } from '@/src/api';

const LAST_REGISTER_KEY = 'homeflow.push.last_register_at';
const LAST_PROMPT_KEY = 'homeflow.push.last_prompt_at';
const LAST_TOKEN_KEY = 'homeflow.push.last_device_token';
// Minimum interval between re-registrations to avoid hammering the backend
// when the app is backgrounded/foregrounded frequently.
const REREGISTER_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
// Minimum interval between permission re-prompts after a soft reject.
const REPROMPT_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

export type RegisterResult = {
  registered: boolean;
  reason:
    | 'ok'
    | 'web_unsupported'
    | 'permission_denied'
    | 'cannot_ask_again'
    | 'no_token'
    | 'network_error'
    | 'relay_rejected'
    | 'throttled';
  deviceToken?: string;
};

async function readNum(key: string): Promise<number> {
  try {
    const raw = await storage.getItem<string>(key, '');
    return raw ? Number(raw) || 0 : 0;
  } catch {
    return 0;
  }
}

async function writeNum(key: string, v: number): Promise<void> {
  try { await storage.setItem(key, String(v)); } catch {}
}

export async function hasPushPermissionGranted(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status === 'granted';
  } catch {
    return false;
  }
}

export async function canPromptForPush(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status === 'granted') return false;
    if (perm.canAskAgain === false) return false;
    const last = await readNum(LAST_PROMPT_KEY);
    return Date.now() - last > REPROMPT_MIN_INTERVAL_MS;
  } catch {
    return false;
  }
}

/**
 * Core registration. Does NOT ask for permission unless `promptIfUndetermined`
 * is true. Idempotent: if the token hasn't changed and the last successful
 * registration is within `REREGISTER_MIN_INTERVAL_MS` it returns `throttled`
 * without hitting the network.
 */
export async function registerForPushAsync(opts?: {
  promptIfUndetermined?: boolean;
  force?: boolean;
}): Promise<RegisterResult> {
  if (Platform.OS === 'web') return { registered: false, reason: 'web_unsupported' };

  try {
    let perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') {
      if (!opts?.promptIfUndetermined) {
        return { registered: false, reason: perm.canAskAgain ? 'permission_denied' : 'cannot_ask_again' };
      }
      if (!perm.canAskAgain) {
        return { registered: false, reason: 'cannot_ask_again' };
      }
      await writeNum(LAST_PROMPT_KEY, Date.now());
      perm = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
      if (perm.status !== 'granted') {
        return { registered: false, reason: perm.canAskAgain ? 'permission_denied' : 'cannot_ask_again' };
      }
    }

    // Fetch native token (APNs on iOS, FCM on Android).
    let tokenResp: Notifications.DevicePushToken | null = null;
    try {
      tokenResp = await Notifications.getDevicePushTokenAsync();
    } catch {
      // On iOS Simulator / Android emulator without Google Play, this
      // throws. Not an error for the user.
      return { registered: false, reason: 'no_token' };
    }
    const token = tokenResp?.data;
    if (!token || typeof token !== 'string') {
      return { registered: false, reason: 'no_token' };
    }

    // Throttle: skip if same token was successfully registered recently.
    const lastToken = await storage.getItem<string>(LAST_TOKEN_KEY, '');
    const lastAt = await readNum(LAST_REGISTER_KEY);
    if (!opts?.force && token === lastToken && Date.now() - lastAt < REREGISTER_MIN_INTERVAL_MS) {
      return { registered: true, reason: 'throttled', deviceToken: token };
    }

    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    try {
      // HTTP 201 alone is NOT proof of registration: the backend returns
      // `registered: true` only when the push relay accepted the token.
      const res = await api.post<{ registered?: boolean }>('/register-push', { platform, device_token: token });
      if (res.data?.registered !== true) {
        // Do not persist throttle keys → the next Home open retries.
        return { registered: false, reason: 'relay_rejected', deviceToken: token };
      }
    } catch {
      // Transient failure — do NOT crash login. Next app open will retry.
      return { registered: false, reason: 'network_error', deviceToken: token };
    }
    await storage.setItem(LAST_TOKEN_KEY, token);
    await writeNum(LAST_REGISTER_KEY, Date.now());
    return { registered: true, reason: 'ok', deviceToken: token };
  } catch {
    return { registered: false, reason: 'network_error' };
  }
}

/**
 * Contextual entry point. Call this from a moment where the user has
 * clear intent — e.g. the first time Home Intelligence shows a useful
 * Insight, or after a successful onboarding completion. NEVER call this
 * at raw app launch.
 *
 * It silently skips when:
 *   - permission is already denied (`canAskAgain === false`),
 *   - we've prompted within the last 24 hours.
 *
 * It returns the result so the caller can log analytics.
 */
export async function maybeRegisterPushContextual(): Promise<RegisterResult> {
  if (Platform.OS === 'web') return { registered: false, reason: 'web_unsupported' };
  const already = await hasPushPermissionGranted();
  if (already) {
    // Already granted — just refresh the token (silent).
    return registerForPushAsync({ promptIfUndetermined: false });
  }
  const can = await canPromptForPush();
  if (!can) return { registered: false, reason: 'cannot_ask_again' };
  return registerForPushAsync({ promptIfUndetermined: true });
}
