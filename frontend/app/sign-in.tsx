/**
 * HomeTPM Sign-in screen (Nov 2026 — Apple Sign-In only for the first iOS release).
 *
 * Visual identity is intentionally consistent with the existing onboarding flow:
 *   - Ivory/green palette from the theme tokens
 *   - Same PremiumCard shadows, spacing, typography
 *   - No emoji, no generic "log-in page" look
 *   - The Continue-with-Apple button is the OFFICIAL AppleAuthenticationButton
 *     (HIG-compliant) — required by Apple Guideline 4.8.
 *
 * Flow:
 *   Tap → expo-apple-authentication returns identity_token
 *     → POST /api/auth/apple (server verifies JWT against Apple JWKS)
 *     → session tokens saved in Keychain via auth store
 *     → RC Purchases.logIn(account_id)
 *     → redirect to app gate (which decides: onboarding vs home)
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Image, ActivityIndicator, Pressable, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as AppleAuthentication from 'expo-apple-authentication';
import { router, Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/src/theme-context';
import { spacing, radius, typography } from '@/src/theme';
import { LEGAL } from '@/src/legal/content';
import { signInWithApple, isAppleSignInAvailable } from '@/src/auth/store';
import { linkRevenueCatAccount } from '@/src/billing/revenuecat';

export default function SignInScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');

  useEffect(() => { isAppleSignInAvailable().then(setAvailable); }, []);

  const onSignIn = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { hasHome } = await signInWithApple();
      // Link RevenueCat to the persistent account UUID so future purchases /
      // restores are anchored to the account, not the anonymous device ID.
      try { await linkRevenueCatAccount(); } catch { /* non-blocking */ }
      router.replace(hasHome ? '/(tabs)/home' : '/onboarding');
    } catch (e: any) {
      if (e?.code === 'ERR_REQUEST_CANCELED') { /* user cancelled */ }
      else console.warn('Apple sign-in failed', e);
    } finally { setBusy(false); }
  };

  const openPrivacy = () => Linking.openURL(LEGAL.privacyUrl).catch(() => {});
  const openEula = () => Linking.openURL(LEGAL.eulaUrl).catch(() => {});

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={[styles.wrap, { backgroundColor: colors.surface }]}>
        <View style={styles.hero}>
          <View style={[styles.logoRing, { backgroundColor: colors.brandPrimary, borderColor: colors.brandPrimary }]}>
            {/* LOCAL asset — regenerated via /app/frontend/scripts/gen_hometpm_logo.py.
                No remote URL, no Emergent placeholder. */}
            <Image source={require('@/assets/images/app-image.png')} style={styles.logoImg} resizeMode="contain" />
          </View>
          <Text style={[styles.brand, { color: colors.onSurface }]}>HomeTPM</Text>
          <Text style={[styles.tagline, { color: colors.brandPrimary }]}>
            {t('signin.tagline', { defaultValue: isIT ? 'La tua casa, sempre con te.' : 'Your home, always with you.' })}
          </Text>
          <Text style={[styles.desc, { color: colors.onSurfaceSecondary }]}>
            {t('signin.desc', {
              defaultValue: isIT
                ? 'Accedi per proteggere e sincronizzare la configurazione della tua casa.'
                : 'Sign in to protect and sync your home configuration.',
            })}
          </Text>
        </View>

        <View style={styles.buttonBlock}>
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
            <View style={[styles.unavailable, { borderColor: colors.border, backgroundColor: colors.surfaceSecondary }]}>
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
        </View>

        <View style={styles.legalRow}>
          <Pressable onPress={openPrivacy} hitSlop={6}>
            <Text style={[styles.legalLink, { color: colors.brandPrimary }]}>
              {isIT ? 'Privacy Policy' : 'Privacy Policy'}
            </Text>
          </Pressable>
          <Text style={[styles.dot, { color: colors.onSurfaceTertiary }]}>·</Text>
          <Pressable onPress={openEula} hitSlop={6}>
            <Text style={[styles.legalLink, { color: colors.brandPrimary }]}>
              {isIT ? 'Termini d\'uso' : 'Terms of Use'}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, paddingHorizontal: spacing.xl, justifyContent: 'space-between', paddingVertical: spacing.xxl },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: spacing.xxl },
  logoRing: {
    width: 128, height: 128, borderRadius: 64,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2,
    marginBottom: spacing.xl,
  },
  logoImg: { width: 96, height: 96 },
  brand: { fontSize: 34, fontWeight: '900', letterSpacing: -1, marginBottom: 6 },
  tagline: { fontSize: 17, fontWeight: '700', textAlign: 'center', letterSpacing: -0.3 },
  desc: { fontSize: 15, lineHeight: 22, marginTop: spacing.md, textAlign: 'center', maxWidth: 320 },
  buttonBlock: { paddingBottom: spacing.lg },
  appleButton: { width: '100%', height: 52 },
  unavailable: { padding: spacing.lg, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  unavailableText: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  legalRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingBottom: spacing.md },
  legalLink: { fontSize: 13, fontWeight: '600', textDecorationLine: 'underline', paddingVertical: 4, paddingHorizontal: 6 },
  dot: { marginHorizontal: 2 },
});
