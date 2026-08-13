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
import { View, Text, StyleSheet, ActivityIndicator, Pressable, Platform, Image, useWindowDimensions } from 'react-native';
import { Redirect, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { HomeTPM } from '@/src/api';
import { storage } from '@/src/utils/storage';
import { useTheme } from '@/src/theme-context';
import { spacing, radius } from '@/src/theme';
import { WebPublicLayout } from '@/src/web-layout';

// Client-side gate: decides whether to send the user to onboarding or to the tabs.
// We prefer AsyncStorage as source of truth (per PRD: "solo client"), but we still
// call the backend `preferences` endpoint so a server reset (e.g., seed wipe) also
// re-triggers the wizard. Whichever says "not done" wins.
const ONBOARDING_KEY = 'homeflow.onboarding.completed.v1';

export default function Index() {
  // Route selection: on WEB always show the public landing (never redirect to
  // onboarding/tabs), because "/" is the URL we advertise on App Store Connect
  // and must be a stable public marketing page. On native the historical
  // app-gate logic runs.
  if (Platform.OS === 'web') return <WebLanding />;
  return <NativeGate />;
}

// ---------------------------------------------------------------------------
// Native app gate — session-aware (Nov 2026 SIWA release).
// ---------------------------------------------------------------------------
//   No session token         →  /sign-in
//   Session + no home        →  /onboarding
//   Session + home available →  /(tabs)/home
// ---------------------------------------------------------------------------
function NativeGate() {
  const { colors } = useTheme();
  const [status, setStatus] = useState<'loading' | 'signin' | 'onboard' | 'home'>('loading');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // initAuth reads Keychain-stored refresh tokens. If nothing is stored
      // the user has never signed in on this device → sign-in screen.
      const { initAuth, refreshSession, getAuthSnapshot } = await import('@/src/auth/store');
      const snap = await initAuth();
      if (cancelled) return;
      if (!snap.refreshToken) { setStatus('signin'); return; }

      // Verify the session is still alive; refresh silently.
      const refreshed = await refreshSession();
      if (cancelled) return;
      if (!refreshed) { setStatus('signin'); return; }

      const s = getAuthSnapshot();
      if (!s.homeId) { setStatus('onboard'); return; }
      setStatus('home');
    })();
    return () => { cancelled = true; };
  }, []);

  if (status === 'loading') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }
  if (status === 'signin') return <Redirect href="/sign-in" />;
  if (status === 'onboard') return <Redirect href="/onboarding" />;
  return <Redirect href="/(tabs)/home" />;
}

// ---------------------------------------------------------------------------
// Web landing page — marketing surface. Lightweight, no backend calls, no
// tab bar, no onboarding redirect.
// ---------------------------------------------------------------------------
function WebLanding() {
  const { colors } = useTheme();
  const { i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');
  const isWide = width >= 720;

  const t = (it: string, en: string) => (isIT ? it : en);

  const features = [
    {
      icon: 'cube-outline' as const,
      title: t('Digital Twin della casa', 'Home Digital Twin'),
      desc: t(
        'Ricrea la planimetria in 2.5D isometrico. Ogni stanza diventa un modulo interattivo con le sue attività.',
        'Recreate your floor plan in 2.5D isometric. Every room becomes an interactive module with its own tasks.'
      ),
    },
    {
      icon: 'calendar-outline' as const,
      title: t('Pianificazione intelligente', 'Smart planning'),
      desc: t(
        'Task giornaliere, settimanali e stagionali generate automaticamente in base alla tua casa reale.',
        'Daily, weekly and seasonal tasks generated automatically based on your real home.'
      ),
    },
    {
      icon: 'sparkles-outline' as const,
      title: t('AI Assistant + AI Vision', 'AI Assistant + AI Vision'),
      desc: t(
        'Consigli su misura via chat e riconoscimento degli elettrodomestici tramite foto, con Claude Sonnet 4.5.',
        'Tailored chat advice and appliance recognition from photos, powered by Claude Sonnet 4.5.'
      ),
    },
    {
      icon: 'pulse-outline' as const,
      title: t('Home Health Score', 'Home Health Score'),
      desc: t(
        'Uno score dinamico che valorizza la costanza. Le attività opzionali non ti penalizzano.',
        'A dynamic score that rewards consistency. Optional tasks never penalise you.'
      ),
    },
  ];

  return (
    <>
      <Stack.Screen options={{ title: 'HomeTPM · Manutenzione domestica intelligente', headerShown: false }} />
      <WebPublicLayout activeRoute="landing">
        {/* Hero */}
        <View style={styles.hero}>
          <View style={[styles.logoBubble, { backgroundColor: colors.brandPrimary }]}>
            <Ionicons name="home" size={30} color={colors.onBrandPrimary} />
          </View>
          <Text style={[styles.h1, { color: colors.onSurface }]}>HomeTPM</Text>
          <Text style={[styles.tagline, { color: colors.brandPrimary }]}>
            {t('Manutenzione domestica intelligente', 'Smart home maintenance')}
          </Text>
          <Text style={[styles.subtitle, { color: colors.onSurfaceSecondary }]}>
            {t(
              'HomeTPM applica il metodo Total Productive Maintenance alla tua casa: pianifica le attività giuste al momento giusto, ' +
              'con un Digital Twin in 2.5D, un AI Assistant che risponde con contesto reale e un Home Health Score che valorizza le tue abitudini.',
              'HomeTPM brings Total Productive Maintenance to your home: the right task at the right time, ' +
              'a 2.5D Digital Twin, an AI Assistant that answers with real context, and a Home Health Score that rewards your habits.'
            )}
          </Text>

          {/* App Store CTA — intentionally disabled until the app is live. */}
          <View style={styles.ctaRow}>
            <View style={[styles.storeBadge, { borderColor: colors.border, backgroundColor: colors.surfaceSecondary }]}>
              <Ionicons name="logo-apple" size={22} color={colors.onSurface} />
              <View style={{ marginLeft: 10 }}>
                <Text style={[styles.storeBadgeTop, { color: colors.onSurfaceTertiary }]}>
                  {t('Presto disponibile su', 'Coming soon to')}
                </Text>
                <Text style={[styles.storeBadgeBottom, { color: colors.onSurface }]}>App Store</Text>
              </View>
            </View>
          </View>
          <Text style={[styles.disabledHint, { color: colors.onSurfaceTertiary }]}>
            {t(
              'Il link diretto sarà attivo alla pubblicazione dell\'app.',
              'The direct link will be active once the app is published.'
            )}
          </Text>
        </View>

        {/* Digital Twin hero visual — the app's key differentiator. Loaded
            from the same asset bundle used by the mobile app. */}
        <View style={[styles.twinVisual, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <Image
            source={require('../assets/rooms/_hero_ambient_large.webp')}
            style={{
              width: '100%',
              height: isWide ? 360 : 220,
              resizeMode: 'contain',
            }}
            accessibilityLabel="HomeTPM Digital Twin preview"
          />
        </View>

        {/* Features grid */}
        <Text style={[styles.h2, { color: colors.onSurface }]}>
          {t('Funzioni principali', 'Key features')}
        </Text>
        <View style={[styles.featuresGrid, isWide && styles.featuresGridWide]}>
          {features.map((f, i) => (
            <View
              key={i}
              style={[
                styles.featureCard,
                { backgroundColor: colors.surfaceSecondary, borderColor: colors.border },
                isWide && { width: '48%' },
              ]}
            >
              <View style={[styles.featureIcon, { backgroundColor: colors.brandPrimary + '18' }]}>
                <Ionicons name={f.icon} size={22} color={colors.brandPrimary} />
              </View>
              <Text style={[styles.featureTitle, { color: colors.onSurface }]}>{f.title}</Text>
              <Text style={[styles.featureDesc, { color: colors.onSurfaceSecondary }]}>{f.desc}</Text>
            </View>
          ))}
        </View>

        {/* Secondary note on multilingual + Premium */}
        <View style={[styles.footnote, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <Ionicons name="language-outline" size={18} color={colors.onSurfaceSecondary} />
          <Text style={[styles.footnoteText, { color: colors.onSurfaceSecondary }]}>
            {t(
              'Interfaccia in italiano, inglese e altre lingue europee. Alcune funzioni avanzate (AI Assistant, AI Vision, funzionalità Premium) richiedono un abbonamento HomeTPM Pro.',
              'Available in Italian, English and other European languages. Some advanced features (AI Assistant, AI Vision, Premium features) require a HomeTPM Pro subscription.'
            )}
          </Text>
        </View>

        {/* Quick support / legal links — repeated here for scanability. */}
        <View style={[styles.linksRow, isWide && { flexDirection: 'row', justifyContent: 'space-between' }]}>
          <QuickLink label={t('Assistenza', 'Support')} desc={t('Domande frequenti + contatto email', 'FAQs + email contact')} href="/support" icon="help-circle-outline" colors={colors} />
          <QuickLink label={t('Privacy', 'Privacy')} desc={t('Come trattiamo i tuoi dati', 'How we handle your data')} href="/privacy" icon="shield-checkmark-outline" colors={colors} />
          <QuickLink label={t('Termini', 'Terms')} desc={t('Condizioni d\'uso e abbonamento', 'Usage and subscription terms')} href="/terms" icon="document-text-outline" colors={colors} />
        </View>
      </WebPublicLayout>
    </>
  );
}

function QuickLink({ label, desc, href, icon, colors }: {
  label: string; desc: string; href: string;
  icon: keyof typeof Ionicons.glyphMap; colors: any;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => { if (Platform.OS === 'web') (globalThis as any).location.assign(href); }}
      style={({ pressed }) => [
        styles.quickLink,
        { backgroundColor: colors.surfaceSecondary, borderColor: colors.border },
        pressed && { opacity: 0.85 },
      ]}
    >
      <View style={[styles.quickLinkIcon, { backgroundColor: colors.brandPrimary + '18' }]}>
        <Ionicons name={icon} size={18} color={colors.brandPrimary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.quickLinkLabel, { color: colors.onSurface }]}>{label}</Text>
        <Text style={[styles.quickLinkDesc, { color: colors.onSurfaceTertiary }]}>{desc}</Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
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
