import { Stack, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useRef, useState } from "react";
import { Alert, Linking, LogBox, Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import * as Notifications from "expo-notifications";

import { useIconFonts } from "@/src/hooks/use-icon-fonts";
import { initI18n, default as i18n } from "@/src/i18n";
import { ThemeProvider, useTheme } from "@/src/theme-context";
import { SubscriptionProvider } from "@/src/subscription-context";
import { storage } from "@/src/utils/storage";

LogBox.ignoreAllLogs(true);
SplashScreen.preventAutoHideAsync();

// ─────────────────────────────────────────────────────────────────────────
// FASE 5 · Push notifications — module-scope wiring.
// These two calls MUST run before any component mounts so remote pushes
// delivered while the app is suspended render correctly on first wake-up.
// Guarded with `Platform.OS !== 'web'` because every expo-notifications
// native API crashes on web.
// ─────────────────────────────────────────────────────────────────────────
if (Platform.OS !== "web") {
  // Foreground display behavior: banner + sound, no auto-badging. We keep
  // badges off because HomeTPM does not currently maintain an unread
  // count — adding one would require backend bookkeeping we don't need.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      // Legacy fields kept for older SDKs — harmless when ignored.
      shouldShowAlert: true,
    } as any),
  });
}

if (Platform.OS === "android") {
  // Create the primary channel at module scope so the Android system has
  // it registered before the first push payload arrives. Changing this
  // channel's `sound` later requires creating a NEW channel ID — see
  // handleContract note in push.ts.
  Notifications.setNotificationChannelAsync("default", {
    name: "HomeTPM",
    importance: Notifications.AndroidImportance.HIGH,
    sound: "default",
  }).catch(() => {});
  // Reuse the existing "homeflow-reminders" channel for scheduled task
  // reminders (local notifications). Owned by src/notifications/index.ts
  // but we create it here too so a cold push can route there if ever
  // requested by the backend.
  Notifications.setNotificationChannelAsync("homeflow-reminders", {
    name: "Home reminders",
    importance: Notifications.AndroidImportance.HIGH,
    sound: "default",
    vibrationPattern: [0, 200, 100, 200],
  }).catch(() => {});
}

// Local storage keys for push-related state.
const PUSH_NUDGE_LAST_KEY = "homeflow.push.nudge_at";
const PENDING_INSIGHT_KEY = "homeflow.push.pending_insight_id";

// Minimum interval between nudges when the user has denied permission.
const PUSH_NUDGE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function routeFromNotificationData(data: Record<string, unknown> | null | undefined): string | null {
  if (!data || typeof data !== "object") return null;
  const link = (data as any).deeplink || (data as any).action_url;
  if (typeof link === "string" && link.length > 0) return link;
  const insightId = (data as any).insight_id;
  if (typeof insightId === "string" && insightId.length > 0) {
    return `/intelligence/insight/${insightId}`;
  }
  return null;
}

/**
 * Deep-link routing contract (FASE 5):
 *   - `/intelligence/insight/<id>`  → open Home tab, mark `pending_insight_id`
 *     in storage; the Home screen's HomeIntelligenceSection reads it on mount
 *     and opens the matching Insight sheet.
 *   - `/appliance/<id>`             → native appliance detail route.
 *   - Any http(s) URL                → external browser via Linking.
 */
async function dispatchDeepLink(router: ReturnType<typeof useRouter>, url: string): Promise<void> {
  try {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      await Linking.openURL(url);
      return;
    }
    // Normalize leading slash.
    const normalized = url.startsWith("/") ? url : `/${url}`;
    const INSIGHT_RE = /^\/intelligence\/insight\/([A-Za-z0-9_-]+)/;
    const m = normalized.match(INSIGHT_RE);
    if (m) {
      try { await storage.setItem(PENDING_INSIGHT_KEY, m[1]); } catch {}
      router.replace("/(tabs)" as any);
      return;
    }
    router.push(normalized as any);
  } catch {
    // Fallback: open Home tab so the user is never stranded.
    try { router.replace("/(tabs)" as any); } catch {}
  }
}

export default function RootLayout() {
  const [loaded, error] = useIconFonts();
  const [i18nReady, setI18nReady] = useState(false);
  const router = useRouter();
  const coldStartHandledRef = useRef(false);

  useEffect(() => { initI18n().finally(() => setI18nReady(true)); }, []);

  useEffect(() => {
    if ((loaded || error) && i18nReady) SplashScreen.hideAsync();
  }, [loaded, error, i18nReady]);

  // FASE 5 — Notification tap handlers (warm + cold-start).
  useEffect(() => {
    if (Platform.OS === "web") return;

    const warmSub = Notifications.addNotificationResponseReceivedListener((response) => {
      try {
        const data = response?.notification?.request?.content?.data as Record<string, unknown> | undefined;
        const url = routeFromNotificationData(data);
        if (url) dispatchDeepLink(router, url);
      } catch {}
    });

    // Cold-start: if the app was launched by tapping a notification while
    // killed, there is a one-shot response available via
    // `getLastNotificationResponseAsync`. We only act once per session.
    (async () => {
      if (coldStartHandledRef.current) return;
      coldStartHandledRef.current = true;
      try {
        const last = await Notifications.getLastNotificationResponseAsync();
        if (!last) return;
        const data = last?.notification?.request?.content?.data as Record<string, unknown> | undefined;
        const url = routeFromNotificationData(data);
        if (url) dispatchDeepLink(router, url);
      } catch {}
    })();

    // FASE 5 — weekly nudge for users who have hard-denied notifications.
    // Non-blocking, silent on failure, respects a 7-day cooldown.
    (async () => {
      try {
        const perm = await Notifications.getPermissionsAsync();
        if (perm.status !== "denied" || perm.canAskAgain) return;
        let lastNudge = 0;
        try {
          const raw = await storage.getItem<string>(PUSH_NUDGE_LAST_KEY, "");
          lastNudge = raw ? Number(raw) || 0 : 0;
        } catch {}
        if (lastNudge && Date.now() - lastNudge <= PUSH_NUDGE_INTERVAL_MS) return;
        // Stamp FIRST so a cancel-then-crash doesn't re-prompt on next launch.
        try { await storage.setItem(PUSH_NUDGE_LAST_KEY, String(Date.now())); } catch {}
        Alert.alert(
          i18n.t("push_nudge.title", { defaultValue: "Attiva le notifiche" }),
          i18n.t("push_nudge.body", {
            defaultValue:
              "HomeTPM può avvisarti quando rileva una manutenzione importante o qualcosa che merita attenzione.",
          }),
          [
            { text: i18n.t("common.later", { defaultValue: "Più tardi" }), style: "cancel" },
            {
              text: i18n.t("push_nudge.open_settings", { defaultValue: "Apri impostazioni" }),
              onPress: () => {
                Linking.openSettings().catch(() => {});
              },
            },
          ],
        );
      } catch {}
    })();

    return () => {
      try { warmSub.remove(); } catch {}
    };
  }, [router]);

  if (!loaded && !error) return null;
  if (!i18nReady) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <SubscriptionProvider>
          {/* THEME FLASH FIX (Jun 2026) — ThemedStack wraps the expo-router
              Stack so its `contentStyle.backgroundColor` can be tied to the
              live theme. Without this, the native navigator paints its
              default (white on iOS, grey on Android) between push/pop frames
              and the user sees a brief "light background behind dark card"
              flicker in dark mode. ThemedStack must sit INSIDE ThemeProvider
              so `useTheme()` resolves; sitting outside would re-introduce
              the flash. */}
          <ThemedStack />
          </SubscriptionProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function ThemedStack() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        // Every pushed/popped screen inherits this background so the
        // native transition container never shows a theme-mismatched flash.
        // Individual screens that need a different ambient (e.g. the
        // transparentModal `intelligence` screen) override via their own
        // Stack.Screen options.
        contentStyle: { backgroundColor: colors.surface },
      }}
    >
      {/* iter 37 startup UX — the entry screen renders a full-screen
          branded startup instead of a spinner. Destination screens
          (sign-in / onboarding / tabs) use a soft fade so the visual
          handoff from startup to the app is continuous, without
          the "slide-in-from-right" default. */}
      <Stack.Screen name="index" options={{ animation: 'fade', animationDuration: 240 }} />
      <Stack.Screen name="sign-in" options={{ presentation: "card", gestureEnabled: false, animation: 'fade', animationDuration: 260 }} />
      {/* Public web pages (also accessible on native but not linked
          from the app tab bar). App Store Connect references these
          URLs for Support / Privacy / Terms. */}
      <Stack.Screen name="support" />
      <Stack.Screen name="privacy" />
      <Stack.Screen name="terms" />
      <Stack.Screen name="onboarding" options={{ presentation: "card", animation: 'fade', animationDuration: 260 }} />
      <Stack.Screen name="(tabs)" options={{ animation: 'fade', animationDuration: 260 }} />
      <Stack.Screen name="task/[id]" options={{ presentation: "card" }} />
      <Stack.Screen name="new-task" options={{ presentation: "modal" }} />
      <Stack.Screen name="room/[id]" options={{ presentation: "card" }} />
      <Stack.Screen name="appliance/[id]/index" options={{ presentation: "card" }} />
      <Stack.Screen name="appliance/[id]/edit" options={{ presentation: "card" }} />
      <Stack.Screen name="new-appliance" options={{ presentation: "modal" }} />
      <Stack.Screen name="timeline" options={{ presentation: "card" }} />
      <Stack.Screen name="settings" options={{ presentation: "card" }} />
      <Stack.Screen name="settings/casa" options={{ presentation: "card" }} />
      <Stack.Screen name="intelligence/question/[field_key]" options={{ presentation: "modal" }} />
      {/* QA Jun 2026 — Home Intelligence must feel like an overlay on
          top of the Home, not a brand-new page. `transparentModal`
          keeps the Home visible underneath so the user perceives
          they're "entering" the home's brain. The screen itself
          paints its own dim/overlay. */}
      <Stack.Screen name="intelligence" options={{
        presentation: "transparentModal",
        // The intelligence screen owns its own entry animation (the
        // nucleus "escapes" from the Home card). A cross-page fade
        // would compete with it and break visual continuity.
        animation: "none",
        headerShown: false,
        // Explicit transparent content so the Home shows through —
        // overrides the ThemedStack default `contentStyle` above.
        contentStyle: { backgroundColor: 'transparent' },
      }} />
      <Stack.Screen name="health-detail" options={{ presentation: "card" }} />
      <Stack.Screen name="premium" options={{ presentation: "modal" }} />
    </Stack>
  );
}

// Exported ONLY for test harnesses — covers deep-link URL parsing without
// requiring a running Expo router. Not part of the production API surface.
export const __test = { routeFromNotificationData, PENDING_INSIGHT_KEY, PUSH_NUDGE_LAST_KEY };
