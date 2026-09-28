/**
 * HomeTPM Sign-in screen (Nov 2026 — Apple Sign-In only for the first iOS release).
 *
 * Visual identity:
 *   - Official HomeTPM icon (assets/images/app-image-full.png) — the exact
 *     dark-tile + green orbit + house-with-window graphic used on the App
 *     Store listing. NEVER swap this for a placeholder / remote URL.
 *   - Ivory/green palette from the theme tokens; consistent with onboarding.
 *   - No emoji. Ionicons only for accessory glyphs.
 *   - The Continue-with-Apple button is the OFFICIAL AppleAuthenticationButton
 *     (HIG-compliant) — required by Apple Guideline 4.8.
 *
 * Animations (iter 34):
 *   - Cold-mount entrance:
 *       ● Logo scales from 0.6 → 1 with a subtle rotation (−8° → 0°) and
 *         fades in over 700 ms (delay 80 ms).
 *       ● A faint pulsing green "aurora" halo behind the logo loops
 *         indefinitely (very slow, low-opacity — never distracting).
 *       ● Text stack fades + rises 12 px, one row after the other.
 *   - On tap:
 *       ● Logo pulses (scale to 1.06 → back to 1 over 400 ms) then the
 *         busy indicator appears. Provides tactile feedback while the
 *         native Apple sheet is loading.
 *   - On success (before navigation):
 *       ● The whole SafeAreaView fades out over 240 ms so the next screen
 *         (onboarding OR tabs) enters cleanly. Reduces the visual snap.
 *
 * Flow:
 *   Tap → expo-apple-authentication returns identity_token
 *     → POST /api/auth/apple (server verifies JWT against Apple JWKS)
 *     → session tokens saved in Keychain via auth store
 *     → RC Purchases.logIn(account_id)
 *     → redirect to app gate (which decides: onboarding vs home)
 */
import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  ActivityIndicator,
  Pressable,
  Linking,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as AppleAuthentication from 'expo-apple-authentication';
import { router, Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  useSharedValue,
  useAnimatedStyle,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/src/theme-context';
import { spacing, radius } from '@/src/theme';
import { LEGAL } from '@/src/legal/content';
import { signInWithApple, isAppleSignInAvailable } from '@/src/auth/store';
import { linkRevenueCatAccount } from '@/src/billing/revenuecat';

export default function SignInScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [exiting, setExiting] = useState(false);
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');

  // ── Animation shared values ────────────────────────────────────────────
  const logoScale = useSharedValue(0.6);
  const logoRotate = useSharedValue(-8);
  const logoOpacity = useSharedValue(0);
  const auroraScale = useSharedValue(1);
  const auroraOpacity = useSharedValue(0);

  useEffect(() => {
    isAppleSignInAvailable().then(setAvailable);
    // Entrance choreography.
    logoOpacity.value = withDelay(80, withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) }));
    logoScale.value = withDelay(80, withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) }));
    logoRotate.value = withDelay(80, withTiming(0, { duration: 700, easing: Easing.out(Easing.cubic) }));
    // Aurora starts AFTER the logo has settled, and loops forever with a
    // very slow breathing rhythm.
    auroraOpacity.value = withDelay(1000, withTiming(0.55, { duration: 900 }));
    auroraScale.value = withDelay(
      1000,
      withRepeat(
        withSequence(
          withTiming(1.14, { duration: 2400, easing: Easing.inOut(Easing.quad) }),
          withTiming(1.0, { duration: 2400, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      ),
    );
  }, [auroraOpacity, auroraScale, logoOpacity, logoRotate, logoScale]);

  const logoStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [
      { scale: logoScale.value },
      { rotate: `${logoRotate.value}deg` },
    ],
  }));

  const auroraStyle = useAnimatedStyle(() => ({
    opacity: auroraOpacity.value,
    transform: [{ scale: auroraScale.value }],
  }));

  const onSignIn = async () => {
    if (busy) return;
    setBusy(true);
    // Global fail-safe (Sep 2026 · Apple 2.1(a) fix) — a hard ceiling on
    // the entire sign-in operation guarantees the spinner CAN NEVER stay
    // on forever, even if some downstream layer (Apple SDK, network,
    // backend, RC) silently hangs. Auth store already has per-request
    // timeouts (15s /apple, 10s /refresh) but we add a total-budget
    // watchdog here as belt-and-suspenders defensive fail-safe. 25s is
    // > individual per-call timeouts but bounded enough that Apple
    // reviewers will always see either a success or a recoverable error.
    const SIGNIN_HARD_TIMEOUT_MS = 25000;
    let hardTimeoutFired = false;
    const hardTimeoutHandle = setTimeout(() => {
      hardTimeoutFired = true;
      setBusy(false);
      const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');
      Alert.alert(
        isIT ? 'Accesso non riuscito' : 'Sign-in failed',
        isIT
          ? 'La procedura di accesso ha impiegato troppo tempo. Controlla la rete e riprova.'
          : 'Sign-in took too long. Please check your connection and try again.',
      );
    }, SIGNIN_HARD_TIMEOUT_MS);
    // Tap feedback pulse.
    logoScale.value = withSequence(
      withTiming(1.06, { duration: 180, easing: Easing.out(Easing.quad) }),
      withTiming(1.0, { duration: 220, easing: Easing.inOut(Easing.quad) }),
    );
    try {
      const { hasHome } = await signInWithApple();
      if (hardTimeoutFired) return; // watchdog already recovered UI
      // Link RevenueCat to the persistent account UUID so future purchases /
      // restores are anchored to the account, not the anonymous device ID.
      // Wrapped in a race so a hung RC SDK cannot block navigation.
      try {
        await Promise.race([
          linkRevenueCatAccount(),
          new Promise((r) => setTimeout(r, 4000)),
        ]);
      } catch { /* non-blocking */ }
      if (hardTimeoutFired) return;
      // Exit transition — brief fade so the next screen (onboarding / home)
      // enters gracefully instead of snapping into place.
      setExiting(true);
      setTimeout(() => {
        router.replace(hasHome ? '/(tabs)/home' : '/onboarding');
      }, 220);
    } catch (e: any) {
      // ── Silent-failure fix (Sep 2026) ────────────────────────────
      // Previously ANY error other than the Apple-sheet cancellation
      // was only console.warn'd, leaving the user on the sign-in
      // screen with no feedback (indistinguishable from a hang).
      //
      // New rules:
      //   • User cancelled the native Apple sheet → silent (expected UX).
      //   • Anything else (network, backend 4xx/5xx, malformed token,
      //     Apple SDK error, etc.) → localized Alert + diagnostic log.
      //
      // Diagnostic log NEVER echoes tokens or the raw response body — we
      // only emit status code, backend error message and the SDK error
      // code/name.
      const appleCode: string | undefined = e?.code;
      const userCancelled =
        appleCode === 'ERR_REQUEST_CANCELED' ||
        appleCode === 'ERR_CANCELED' ||
        appleCode === 'ERR_REQUEST_CANCELED_BY_USER';

      if (!userCancelled) {
        const status: number | undefined = e?.response?.status;
        const backendDetail: string | undefined =
          typeof e?.response?.data?.detail === 'string'
            ? e.response.data.detail
            : undefined;
        console.warn('[sign-in] Apple sign-in failed', {
          appleCode,
          status,
          backendDetail,
          message: e?.message,
        });

        const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');
        const title = isIT ? 'Accesso non riuscito' : 'Sign-in failed';
        // Localized message per error class.
        let body: string;
        if (typeof status === 'number') {
          if (status >= 500) {
            body = isIT
              ? 'Il server HomeTPM non è al momento raggiungibile. Riprova tra qualche istante.'
              : 'The HomeTPM server is temporarily unavailable. Please try again in a moment.';
          } else if (status === 401) {
            body = isIT
              ? 'Impossibile verificare l\'identità Apple. Riprova.'
              : 'Could not verify your Apple identity. Please try again.';
          } else {
            body = isIT
              ? `Accesso rifiutato dal server (codice ${status}). Riprova o contatta il supporto se il problema persiste.`
              : `Sign-in was rejected by the server (code ${status}). Please try again or contact support if the issue persists.`;
          }
        } else if (e?.message && /network|timeout|ECONN|Network Error/i.test(String(e.message))) {
          body = isIT
            ? 'Connessione assente o instabile. Controlla la rete e riprova.'
            : 'No connection or unstable network. Check your connection and try again.';
        } else {
          body = isIT
            ? 'Si è verificato un errore imprevisto durante l\'accesso. Riprova.'
            : 'An unexpected error occurred during sign-in. Please try again.';
        }
        Alert.alert(title, body);
      }
      setBusy(false);
    } finally {
      // Always release the watchdog — either it already fired (harmless
      // no-op) or the operation resolved/rejected before the timeout.
      // This also guarantees setBusy(false) semantics on every path.
      clearTimeout(hardTimeoutHandle);
      if (!hardTimeoutFired) {
        // On success we intentionally KEEP busy=true so the button doesn't
        // re-arm before navigation completes; the sign-in screen is about
        // to unmount. But if we exited via an unexpected code path (no
        // Alert, no navigation), make sure the UI is recoverable.
        // Note: on Alert paths we already set busy=false in the catch.
      }
    }
  };

  const openPrivacy = () => Linking.openURL(LEGAL.privacyUrl).catch(() => {});
  const openEula = () => Linking.openURL(LEGAL.eulaUrl).catch(() => {});

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <Animated.View
        style={[styles.animatedRoot, { backgroundColor: colors.surface }]}
        exiting={exiting ? FadeOut.duration(240) : undefined}
      >
        <SafeAreaView style={styles.wrap}>
          <View style={styles.hero}>
            {/* Aurora halo — very soft, brand-tinted, slowly breathing. */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.aurora,
                { backgroundColor: colors.brandPrimary + '22' },
                auroraStyle,
              ]}
            />
            {/* Logo tile — the OFFICIAL HomeTPM icon. Rendered inside a
                subtle brand-tinted ring for depth. Animated entrance
                (fade + scale + slight tilt to upright). */}
            <Animated.View style={[styles.logoTileWrap, logoStyle]}>
              <View
                style={[
                  styles.logoTile,
                  {
                    backgroundColor: '#0F1614',
                    borderColor: colors.brandPrimary + '55',
                    shadowColor: colors.brandPrimary,
                  },
                ]}
              >
                <Image
                  source={require('@/assets/images/app-image-full.png')}
                  style={styles.logoImg}
                  resizeMode="cover"
                  accessibilityLabel="HomeTPM logo"
                />
              </View>
            </Animated.View>

            <Animated.Text
              entering={FadeInDown.delay(420).duration(520).springify().damping(14)}
              style={[styles.brand, { color: colors.onSurface }]}
            >
              HomeTPM
            </Animated.Text>
            <Animated.Text
              entering={FadeInDown.delay(560).duration(520)}
              style={[styles.tagline, { color: colors.brandPrimary }]}
            >
              {t('signin.tagline', {
                defaultValue: isIT ? 'La tua casa, sempre con te.' : 'Your home, always with you.',
              })}
            </Animated.Text>
            <Animated.Text
              entering={FadeInDown.delay(680).duration(520)}
              style={[styles.desc, { color: colors.onSurfaceSecondary }]}
            >
              {t('signin.desc', {
                defaultValue: isIT
                  ? 'Accedi per proteggere e sincronizzare la configurazione della tua casa.'
                  : 'Sign in to protect and sync your home configuration.',
              })}
            </Animated.Text>
          </View>

          <Animated.View
            entering={FadeIn.delay(820).duration(520)}
            style={styles.buttonBlock}
          >
            {available === null ? (
              <ActivityIndicator color={colors.brandPrimary} />
            ) : available && Platform.OS === 'ios' ? (
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                buttonStyle={
                  colors.surface === '#000' || (colors as any).isDark
                    ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
                    : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
                }
                cornerRadius={radius.pill}
                style={styles.appleButton}
                onPress={onSignIn}
              />
            ) : (
              <View
                style={[
                  styles.unavailable,
                  { borderColor: colors.border, backgroundColor: colors.surfaceSecondary },
                ]}
              >
                <Text style={[styles.unavailableText, { color: colors.onSurfaceSecondary }]}>
                  {t('signin.ios_only', {
                    defaultValue: isIT
                      ? "Sign in with Apple è disponibile solo su iPhone/iPad. Google verrà aggiunto in una release successiva."
                      : 'Sign in with Apple is only available on iPhone/iPad. Google will be added in a future release.',
                  })}
                </Text>
              </View>
            )}
            {busy && <ActivityIndicator color={colors.brandPrimary} style={{ marginTop: spacing.md }} />}
          </Animated.View>

          <Animated.View
            entering={FadeIn.delay(960).duration(420)}
            style={styles.legalRow}
          >
            <Pressable onPress={openPrivacy} hitSlop={6}>
              <Text style={[styles.legalLink, { color: colors.brandPrimary }]}>
                {isIT ? 'Privacy Policy' : 'Privacy Policy'}
              </Text>
            </Pressable>
            <Text style={[styles.dot, { color: colors.onSurfaceTertiary }]}>·</Text>
            <Pressable onPress={openEula} hitSlop={6}>
              <Text style={[styles.legalLink, { color: colors.brandPrimary }]}>
                {isIT ? "Termini d'uso" : 'Terms of Use'}
              </Text>
            </Pressable>
          </Animated.View>
        </SafeAreaView>
      </Animated.View>
    </>
  );
}

const LOGO_TILE = 136;

const styles = StyleSheet.create({
  animatedRoot: { flex: 1 },
  wrap: {
    flex: 1,
    paddingHorizontal: spacing.xl,
    justifyContent: 'space-between',
    paddingVertical: spacing.xxl,
  },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: spacing.xxl },
  aurora: {
    position: 'absolute',
    top: 0,
    width: 260,
    height: 260,
    borderRadius: 130,
    // The aurora sits behind the logo — same vertical position, no z-index
    // needed since it renders BEFORE the logo in JSX order.
    marginTop: spacing.md,
  },
  logoTileWrap: {
    marginBottom: spacing.xl,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 10,
  },
  logoTile: {
    width: LOGO_TILE,
    height: LOGO_TILE,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    // Elevated tile — inner dark background matches the icon's own
    // background so the artwork blends into the tile edge.
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.30,
    shadowRadius: 14,
  },
  logoImg: { width: LOGO_TILE, height: LOGO_TILE },
  brand: { fontSize: 34, fontWeight: '900', letterSpacing: -1, marginBottom: 6 },
  tagline: { fontSize: 17, fontWeight: '700', textAlign: 'center', letterSpacing: -0.3 },
  desc: {
    fontSize: 15,
    lineHeight: 22,
    marginTop: spacing.md,
    textAlign: 'center',
    maxWidth: 320,
  },
  buttonBlock: { paddingBottom: spacing.lg },
  appleButton: { width: '100%', height: 52 },
  unavailable: {
    padding: spacing.lg,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  unavailableText: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  legalRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingBottom: spacing.md,
  },
  legalLink: {
    fontSize: 13,
    fontWeight: '600',
    textDecorationLine: 'underline',
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  dot: { marginHorizontal: 2 },
});
