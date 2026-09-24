/**
 * Entry point — dispatches between:
 *   • Native (iOS/Android): app-gate logic (onboarding vs tabs).
 *   • Web: public marketing landing page at "/" (App Store Connect metadata).
 *
 * The web landing is intentionally lightweight — it doesn't call the backend
 * or read AsyncStorage, so it renders even on a brand-new visit and works
 * as a public URL for Apple review.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Image, Pressable, Platform, useWindowDimensions } from 'react-native';
import { Redirect, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import Animated, {
  Easing,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { HomeTPM } from '@/src/api';
import { useTheme } from '@/src/theme-context';
import { spacing, radius } from '@/src/theme';
import { WebPublicLayout } from '@/src/web-layout';

// Client-side gate: decides whether to send the user to onboarding or to the tabs.
// We prefer AsyncStorage as source of truth (per PRD: "solo client"), but we still
// call the backend `preferences` endpoint so a server reset (e.g., seed wipe) also
// re-triggers the wizard. Whichever says "not done" wins.

// Minimum time the branded startup screen stays visible. Chosen at 1.6s so
// there's no flicker even on modern iPhones where auth+refresh completes in
// ~300ms — the human eye needs ~1.2s to register a scene change. If the
// underlying async work (initAuth → refreshSession → prefetch) takes longer,
// we simply wait until it finishes. Never <1.5s, never artificially longer.
const STARTUP_MIN_MS = 1600;

export default function Index() {
  // Route selection:
  //   • WEB — the marketing site now lives outside the Expo project at
  //     hometpm-website/ (deployed on GitHub Pages). If someone opens the
  //     dev preview on web, show a minimal placeholder pointing them to
  //     the mobile app. The public marketing URL for App Store Connect
  //     will be the standalone site.
  //   • NATIVE — historical app-gate logic (session/onboarding/tabs).
  if (Platform.OS === 'web') return <WebPlaceholder />;
  return <NativeGate />;
}

// ---------------------------------------------------------------------------
// Web placeholder (post-standalone-site pivot).
// ---------------------------------------------------------------------------
// The full landing has been extracted to `/hometpm-website/` and will be
// served on GitHub Pages. Here we only show a minimal card explaining that
// HomeTPM is a mobile app — the public marketing URL is the standalone
// site (configured in App Store Connect once live).
function WebPlaceholder() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const isIT = (t('lang', { defaultValue: 'it' }) || 'it').toLowerCase().startsWith('it');
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <View style={{ maxWidth: 460, alignItems: 'center' }}>
        <Text style={{ fontSize: 34, fontWeight: '800', color: colors.onSurface, textAlign: 'center', letterSpacing: -0.8 }}>
          HomeTPM
        </Text>
        <Text style={{ fontSize: 15, color: colors.onSurfaceSecondary, marginTop: 10, textAlign: 'center', lineHeight: 22 }}>
          {isIT
            ? 'HomeTPM è un\'app iOS per la gestione produttiva della casa. La versione web di questa preview è dedicata allo sviluppo — il sito ufficiale è pubblicato separatamente.'
            : 'HomeTPM is an iOS app for productive home management. This web preview is for development — the public website is deployed separately.'}
        </Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Native app gate — session-aware (Nov 2026 SIWA release, iter 37 startup UX).
// ---------------------------------------------------------------------------
//   No session token         →  /sign-in
//   Session + no home        →  /onboarding
//   Session + home available →  /(tabs)/home
//
// iter 37 (Aug 2026): replaced the visible "spinner-then-Home-empty-then-Home-populated"
// three-flash sequence with a single premium branded startup that stays on
// screen until BOTH the auth check AND the critical Home data prefetch have
// completed. The startup screen fades out via Reanimated FadeOut before the
// Redirect, and the destination screen (tabs / sign-in / onboarding) fades
// in via its screen animation. Net effect: one continuous branded moment,
// no visible layout shift.
// ---------------------------------------------------------------------------
function NativeGate() {
  const [status, setStatus] = useState<'loading' | 'signin' | 'onboard' | 'home'>('loading');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const mountedAt = Date.now();
    (async () => {
      // initAuth reads Keychain-stored refresh tokens. If nothing is stored
      // the user has never signed in on this device → sign-in screen.
      const { initAuth, refreshSession, getAuthSnapshot } = await import('@/src/auth/store');
      const snap = await initAuth();
      if (cancelled) return;

      let nextStatus: 'signin' | 'onboard' | 'home' = 'signin';
      if (!snap.refreshToken) {
        nextStatus = 'signin';
      } else {
        // Verify the session is still alive; refresh silently.
        const refreshed = await refreshSession();
        if (cancelled) return;
        if (!refreshed) {
          nextStatus = 'signin';
        } else {
          const s = getAuthSnapshot();
          if (!s.homeId) {
            nextStatus = 'onboard';
          } else {
            // Prefetch the Home tab's critical payload BEFORE navigating so
            // the destination screen mounts already hydrated — this is what
            // removes the second "empty-Home-then-populated-Home" flash.
            // Any failure is non-fatal; Home will retry on its own useEffect.
            try {
              await Promise.race([
                HomeTPM.dashboard(),
                new Promise((r) => setTimeout(r, 2400)), // hard cap so we never block startup > 2.4s beyond min
              ]);
            } catch { /* non-fatal, Home tab will re-fetch */ }
            if (cancelled) return;
            nextStatus = 'home';
          }
        }
      }

      // Enforce STARTUP_MIN_MS so the branded screen is never a subliminal
      // flicker on fast networks.
      const elapsed = Date.now() - mountedAt;
      const remainder = Math.max(0, STARTUP_MIN_MS - elapsed);
      if (remainder > 0) {
        await new Promise((r) => setTimeout(r, remainder));
      }
      if (cancelled) return;

      setStatus(nextStatus);
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, []);

  // Until ready, render ONLY the premium startup — no spinner, no blank
  // surface, no double-mount. When ready, fade the startup out and let
  // the Redirect propagate.
  if (!ready) return <PremiumStartupScreen />;

  if (status === 'signin') return <Redirect href="/sign-in" />;
  if (status === 'onboard') return <Redirect href="/onboarding" />;
  return <Redirect href="/(tabs)/home" />;
}

// ---------------------------------------------------------------------------
// Premium startup screen — the ONLY thing the user sees between the native
// splash (icon.png on black) and the destination screen. Designed to feel
// like a natural continuation of the native splash: same black background,
// same centred HomeTPM logo, plus a very subtle breathing aurora + tagline.
// No spinner, no percentages, no technical copy.
// ---------------------------------------------------------------------------
function PremiumStartupScreen() {
  const { i18n } = useTranslation();
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');

  // Reanimated shared values — kept simple: breath (scale + opacity) for
  // the aurora ring, plus a gentle "settle" animation for the logo mount.
  const logoScale = useSharedValue(0.9);
  const logoOpacity = useSharedValue(0);
  const auroraScale = useSharedValue(1);
  const auroraOpacity = useSharedValue(0);
  const taglineOpacity = useSharedValue(0);

  useEffect(() => {
    // Logo settle — 480 ms cubic-out for a premium arrival.
    logoOpacity.value = withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) });
    logoScale.value = withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) });
    // Aurora fades in AFTER the logo and breathes forever in a very slow
    // rhythm (2.6s per cycle). Peak opacity stays at 0.55 — never distracting.
    auroraOpacity.value = withDelay(320, withTiming(0.55, { duration: 700 }));
    auroraScale.value = withDelay(
      320,
      withRepeat(
        withSequence(
          withTiming(1.12, { duration: 2600, easing: Easing.inOut(Easing.quad) }),
          withTiming(1.0, { duration: 2600, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      ),
    );
    taglineOpacity.value = withDelay(520, withTiming(1, { duration: 420 }));
  }, [auroraOpacity, auroraScale, logoOpacity, logoScale, taglineOpacity]);

  const logoStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [{ scale: logoScale.value }],
  }));
  const auroraStyle = useAnimatedStyle(() => ({
    opacity: auroraOpacity.value,
    transform: [{ scale: auroraScale.value }],
  }));
  const taglineStyle = useAnimatedStyle(() => ({ opacity: taglineOpacity.value }));

  return (
    <Animated.View
      // FadeOut is triggered by React unmounting this component (when
      // NativeGate flips `ready → true` and returns a Redirect instead).
      // 260 ms is enough to feel intentional without slowing perceived
      // launch time.
      exiting={FadeOut.duration(260)}
      style={styles.startupRoot}
    >
      {/* Aurora halo — very soft brand-green ring behind the logo. */}
      <Animated.View style={[styles.aurora, auroraStyle]} />

      {/* Official HomeTPM logo tile (the same asset shown in sign-in). */}
      <Animated.View style={[styles.logoTileWrap, logoStyle]}>
        <View style={styles.logoTile}>
          <Image
            source={require('@/assets/images/app-image-full.png')}
            style={styles.logoImg}
            resizeMode="cover"
            accessibilityLabel="HomeTPM"
          />
        </View>
      </Animated.View>

      <Animated.Text style={[styles.startupBrand, taglineStyle]}>HomeTPM</Animated.Text>
      <Animated.Text style={[styles.startupTagline, taglineStyle]}>
        {isIT ? 'La tua casa, sempre con te.' : 'Your home, always with you.'}
      </Animated.Text>
    </Animated.View>
  );
}

const STARTUP_LOGO = 128;

const styles = StyleSheet.create({
  // ── Premium startup screen ────────────────────────────────────────────
  // Rendered by <PremiumStartupScreen> — full-screen, dark, centred.
  // Matches the native splash palette (#000) so the transition from the
  // iOS splash to the JS startup is invisible.
  startupRoot: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  aurora: {
    position: 'absolute',
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: '#248A5922',
  },
  logoTileWrap: {
    marginBottom: spacing.xl,
    shadowColor: '#248A59',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.35,
    shadowRadius: 20,
    elevation: 14,
  },
  logoTile: {
    width: STARTUP_LOGO,
    height: STARTUP_LOGO,
    borderRadius: 30,
    overflow: 'hidden',
    backgroundColor: '#0F1614',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#248A5955',
  },
  logoImg: { width: STARTUP_LOGO, height: STARTUP_LOGO },
  startupBrand: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: -1,
    marginTop: spacing.md,
  },
  startupTagline: {
    color: '#7FE1B5',
    fontSize: 15,
    fontWeight: '600',
    marginTop: 6,
    letterSpacing: -0.2,
  },

  hero: {
    alignItems: 'center',
    marginTop: spacing.xxl,
    marginBottom: spacing.xl,
  },
  logoBubble: {
    width: 68, height: 68, borderRadius: 34,
    alignItems: 'center', justifyContent: 'center',
    marginBottom: spacing.md,
  },
  h1: { fontSize: 42, fontWeight: '900', letterSpacing: -1.2, marginTop: 4 },
  tagline: {
    fontSize: 18, fontWeight: '700', letterSpacing: -0.3,
    marginTop: 4, textAlign: 'center',
  },
  subtitle: {
    fontSize: 16, lineHeight: 24,
    marginTop: spacing.md, textAlign: 'center',
    maxWidth: 560,
  },
  ctaRow: { flexDirection: 'row', marginTop: spacing.xl, gap: spacing.md },
  storeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    opacity: 0.7,
  },
  storeBadgeTop: { fontSize: 10, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  storeBadgeBottom: { fontSize: 18, fontWeight: '800' },
  disabledHint: { fontSize: 12, marginTop: spacing.sm, textAlign: 'center' },
  twinVisual: {
    marginTop: spacing.xl,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  h2: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.4,
    marginTop: spacing.xxl,
    marginBottom: spacing.md,
  },
  featuresGrid: { gap: spacing.md },
  featuresGridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  featureCard: {
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  featureIcon: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  featureTitle: { fontSize: 16, fontWeight: '700', marginBottom: 4 },
  featureDesc: { fontSize: 14, lineHeight: 21 },
  footnote: {
    marginTop: spacing.xl,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  footnoteText: { fontSize: 13, lineHeight: 20, flex: 1 },
  linksRow: {
    marginTop: spacing.xl,
    gap: spacing.md,
  },
  quickLink: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing.md,
    flex: 1,
  },
  quickLinkIcon: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
  },
  quickLinkLabel: { fontSize: 14, fontWeight: '700' },
  quickLinkDesc: { fontSize: 12, marginTop: 2 },
});
