/**
 * Web-only public layout — used by app/index.tsx (marketing landing),
 * app/support.tsx, app/privacy.tsx and app/terms.tsx.
 *
 * Renders a minimal header (HomeTPM wordmark) and a footer with links to
 * Support / Privacy / Terms and the contact email. Content is centered with
 * a 720px max-width so the pages read well on mobile, tablet and desktop.
 *
 * Design goals:
 *  • Same colors/typography as the app (design tokens from src/theme).
 *  • No dependency on the app's tabs/onboarding — these pages must render
 *    even when the visitor has never opened the mobile app.
 *  • Works without JavaScript once React has hydrated the initial HTML,
 *    since the static export produces plain HTML for the routes.
 */
import React from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { LEGAL } from '@/src/legal/content';
import { LANG_STORAGE_KEY } from '@/src/i18n';
import { storage } from '@/src/utils/storage';

export function WebPublicLayout({
  children,
  activeRoute,
}: {
  children: React.ReactNode;
  activeRoute?: 'landing' | 'support' | 'privacy' | 'terms';
}) {
  const { colors } = useTheme();
  const router = useRouter();
  const { i18n } = useTranslation();
  const currentLang = (i18n.language || 'it').toLowerCase().startsWith('it') ? 'it' : 'en';

  const goHome = () => router.push('/');
  const goSupport = () => router.push('/support');
  const goPrivacy = () => router.push('/privacy');
  const goTerms = () => router.push('/terms');
  const emailUs = () => Linking.openURL(`mailto:${LEGAL.contactEmail}`).catch(() => {});

  const switchLang = async (lng: 'it' | 'en') => {
    if (lng === currentLang) return;
    try {
      await storage.setItem(LANG_STORAGE_KEY, lng);
      await i18n.changeLanguage(lng);
    } catch {}
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Pressable onPress={goHome} style={styles.brand} accessibilityRole="link" accessibilityLabel="HomeTPM home">
            {/* Simple pill icon acts as a logo mark — stays crisp on any resolution. */}
            <View style={[styles.logoDot, { backgroundColor: colors.brandPrimary }]}>
              <Ionicons name="home" size={16} color={colors.onBrandPrimary} />
            </View>
            <Text style={[styles.brandText, { color: colors.onSurface }]}>HomeTPM</Text>
          </Pressable>
          <View style={styles.headerLinks}>
            <HeaderLink label="Support" active={activeRoute === 'support'} onPress={goSupport} colors={colors} />
            <HeaderLink label="Privacy" active={activeRoute === 'privacy'} onPress={goPrivacy} colors={colors} />
            <HeaderLink label="Terms"   active={activeRoute === 'terms'}   onPress={goTerms}   colors={colors} />
            {/* Language toggle — public pages default to IT; user can flip to EN. */}
            <View style={[styles.langPill, { borderColor: colors.border }]}>
              <Pressable onPress={() => switchLang('it')} style={[styles.langBtn, currentLang === 'it' && { backgroundColor: colors.brandPrimary }]}>
                <Text style={{ color: currentLang === 'it' ? colors.onBrandPrimary : colors.onSurfaceSecondary, fontWeight: '700', fontSize: 12 }}>IT</Text>
              </Pressable>
              <Pressable onPress={() => switchLang('en')} style={[styles.langBtn, currentLang === 'en' && { backgroundColor: colors.brandPrimary }]}>
                <Text style={{ color: currentLang === 'en' ? colors.onBrandPrimary : colors.onSurfaceSecondary, fontWeight: '700', fontSize: 12 }}>EN</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={styles.scrollBody}
        style={{ flex: 1, backgroundColor: colors.surface }}
        showsVerticalScrollIndicator={Platform.OS !== 'web'}
      >
        <View style={styles.contentCenter}>
          {children}
        </View>

        {/* Footer */}
        <View style={[styles.footer, { borderTopColor: colors.border }]}>
          <View style={styles.contentCenter}>
            <View style={styles.footerRow}>
              <Pressable onPress={goHome} accessibilityRole="link"><Text style={[styles.footerLink, { color: colors.onSurfaceSecondary }]}>HomeTPM</Text></Pressable>
              <FooterDot colors={colors} />
              <Pressable onPress={goSupport} accessibilityRole="link"><Text style={[styles.footerLink, { color: colors.onSurfaceSecondary }]}>Support</Text></Pressable>
              <FooterDot colors={colors} />
              <Pressable onPress={goPrivacy} accessibilityRole="link"><Text style={[styles.footerLink, { color: colors.onSurfaceSecondary }]}>Privacy</Text></Pressable>
              <FooterDot colors={colors} />
              <Pressable onPress={goTerms} accessibilityRole="link"><Text style={[styles.footerLink, { color: colors.onSurfaceSecondary }]}>Terms</Text></Pressable>
            </View>
            <Pressable onPress={emailUs} accessibilityRole="link">
              <Text style={[styles.footerEmail, { color: colors.brandPrimary }]}>{LEGAL.contactEmail}</Text>
            </Pressable>
            <Text style={[styles.footerCopy, { color: colors.onSurfaceTertiary }]}>
              © {new Date().getFullYear()} {LEGAL.controllerName} · HomeTPM
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function HeaderLink({ label, onPress, active, colors }: { label: string; onPress: () => void; active?: boolean; colors: any }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="link" style={{ paddingHorizontal: 6, paddingVertical: 4 }}>
      <Text style={{
        color: active ? colors.brandPrimary : colors.onSurfaceSecondary,
        fontWeight: active ? '700' : '600',
        fontSize: 14,
      }}>{label}</Text>
    </Pressable>
  );
}

function FooterDot({ colors }: { colors: any }) {
  return <Text style={{ color: colors.onSurfaceTertiary, marginHorizontal: 6 }}>·</Text>;
}

const MAX_WIDTH = 720;

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  logoDot: {
    width: 30, height: 30, borderRadius: 15,
    alignItems: 'center', justifyContent: 'center',
  },
  brandText: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  headerLinks: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  langPill: {
    flexDirection: 'row',
    marginLeft: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  langBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  scrollBody: { flexGrow: 1 },
  contentCenter: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: spacing.lg,
  },
  footer: {
    marginTop: spacing.xxl,
    paddingVertical: spacing.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    width: '100%',
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  footerLink: { fontSize: 13, fontWeight: '600' },
  footerEmail: {
    fontSize: 13, fontWeight: '600',
    marginTop: 4, textAlign: 'center',
  },
  footerCopy: {
    fontSize: 12, marginTop: spacing.sm, textAlign: 'center',
  },
});

// Small helper: renders a single legal section (used by /privacy and /terms).
export function LegalSectionBlock({ title, body }: { title: string; body: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ marginTop: spacing.lg }}>
      <Text style={[legalStyles.h2, { color: colors.onSurface }]}>{title}</Text>
      <Text style={[legalStyles.p, { color: colors.onSurfaceSecondary }]}>{body}</Text>
    </View>
  );
}

export const legalStyles = StyleSheet.create({
  h1: { fontSize: 30, fontWeight: '800', letterSpacing: -0.5, marginTop: spacing.xl },
  updated: { fontSize: 13, marginTop: 4 },
  h2: { fontSize: 17, fontWeight: '700', marginBottom: 8, letterSpacing: -0.2 },
  p: { fontSize: 15, lineHeight: 24 },
  hero: { marginTop: spacing.xl, marginBottom: spacing.md },
});

export const cardStyles = StyleSheet.create({
  card: {
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
    marginTop: spacing.md,
  },
});
