/**
 * Public Support page — /support
 * Reachable without login. Displays a short intro, a FAQ list, and a
 * contact-email CTA. Referenced from App Store Connect (Support URL).
 */
import React from 'react';
import { View, Text, StyleSheet, Pressable, Linking } from 'react-native';
import { Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { WebPublicLayout, legalStyles } from '@/src/web-layout';
import { useTheme } from '@/src/theme-context';
import { spacing, radius } from '@/src/theme';
import { LEGAL, SUPPORT_IT, SUPPORT_EN, pickLocale } from '@/src/legal/content';

export default function SupportPublicPage() {
  const { colors } = useTheme();
  const { i18n } = useTranslation();
  const content = pickLocale(i18n.language, SUPPORT_IT, SUPPORT_EN);
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');
  const emailUs = () => Linking.openURL(`mailto:${LEGAL.contactEmail}`).catch(() => {});

  return (
    <>
      <Stack.Screen options={{ title: 'HomeTPM · Support', headerShown: false }} />
      <WebPublicLayout activeRoute="support">
        <Text style={[legalStyles.h1, { color: colors.onSurface }]}>
          {isIT ? 'Assistenza' : 'Support'}
        </Text>
        <Text style={[legalStyles.p, { color: colors.onSurfaceSecondary, marginTop: spacing.md }]}>
          {content.intro}
        </Text>

        {/* Contact card — first thing users see, per Apple support-page best practice. */}
        <View style={[styles.contactCard, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <View style={styles.contactHeader}>
            <View style={[styles.iconBubble, { backgroundColor: colors.brandPrimary + '20' }]}>
              <Ionicons name="mail-outline" size={20} color={colors.brandPrimary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.contactTitle, { color: colors.onSurface }]}>
                {content.contactHeadline}
              </Text>
              <Text style={[styles.contactSub, { color: colors.onSurfaceTertiary }]}>
                {isIT ? 'Rispondiamo entro 1–2 giorni lavorativi' : 'We reply within 1–2 business days'}
              </Text>
            </View>
          </View>
          <Text style={[legalStyles.p, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
            {content.contactBody}
          </Text>
          <Pressable
            onPress={emailUs}
            accessibilityRole="link"
            style={({ pressed }) => [
              styles.emailBtn,
              { backgroundColor: colors.brandPrimary, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Ionicons name="mail-outline" size={16} color={colors.onBrandPrimary} />
            <Text style={[styles.emailBtnText, { color: colors.onBrandPrimary }]}>
              {LEGAL.contactEmail}
            </Text>
          </Pressable>
        </View>

        <Text style={[styles.h2, { color: colors.onSurface }]}>
          {isIT ? 'Domande frequenti' : 'Frequently asked questions'}
        </Text>
        {content.faqs.map((faq, i) => (
          <View key={i} style={[styles.faqCard, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
            <Text style={[styles.faqQ, { color: colors.onSurface }]}>{faq.q}</Text>
            <Text style={[styles.faqA, { color: colors.onSurfaceSecondary }]}>{faq.a}</Text>
          </View>
        ))}

        {/* Legal links block */}
        <Text style={[styles.h2, { color: colors.onSurface }]}>
          {isIT ? 'Altre risorse' : 'Other resources'}
        </Text>
        <View style={[styles.resourceRow, { borderColor: colors.border }]}>
          <ResourceLink label={isIT ? 'Privacy Policy' : 'Privacy Policy'} to="/privacy" colors={colors} />
          <ResourceLink label={isIT ? 'Termini d\'uso' : 'Terms of Use'} to="/terms" colors={colors} />
        </View>
      </WebPublicLayout>
    </>
  );
}

function ResourceLink({ label, to, colors }: { label: string; to: string; colors: any }) {
  // Kept intentionally simple: React Router / Expo Router auto-picks up
  // `<a href>` navigations on the web export.
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => Linking.openURL(to).catch(() => {})}
      style={({ pressed }) => [styles.resourceLink, { opacity: pressed ? 0.7 : 1 }]}
    >
      <Ionicons name="document-text-outline" size={16} color={colors.brandPrimary} />
      <Text style={{ color: colors.brandPrimary, fontWeight: '600', marginLeft: 6 }}>{label}</Text>
      <Ionicons name="chevron-forward" size={14} color={colors.onSurfaceTertiary} style={{ marginLeft: 'auto' }} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  contactCard: {
    marginTop: spacing.xl,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  contactHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconBubble: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  contactTitle: { fontSize: 16, fontWeight: '700' },
  contactSub: { fontSize: 12, marginTop: 2 },
  emailBtn: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: radius.pill,
  },
  emailBtnText: { fontWeight: '700', fontSize: 15 },
  h2: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
    marginTop: spacing.xxl,
    marginBottom: spacing.sm,
  },
  faqCard: {
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: spacing.md,
  },
  faqQ: { fontSize: 15, fontWeight: '700', marginBottom: 6 },
  faqA: { fontSize: 14, lineHeight: 22 },
  resourceRow: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    marginTop: spacing.sm,
  },
  resourceLink: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(0,0,0,0.06)',
  },
});
