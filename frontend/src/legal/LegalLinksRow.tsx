/**
 * LegalLinksRow — small, non-invasive component that renders
 *   "Privacy Policy  ·  Terms of Use"
 * as two tappable inline links.
 *
 * Required by Apple Guideline 3.1.2(c) for auto-renewable subscription apps:
 * the paywall AND the manage-subscription screen must expose both links
 * BEFORE the user commits to a purchase and while managing the subscription.
 *
 * Design goals:
 *   • Minimal footprint — no extra spacing or visual weight beyond a
 *     single row of muted text with two tap targets.
 *   • Colors follow the current theme (brand primary tint on the tappable
 *     spans so users can tell they are actionable, even on light/dark).
 *   • URLs are centralised in src/legal/content.ts so the paywall,
 *     manage-subscription screen and App Store Connect metadata never
 *     disagree.
 */
import React from 'react';
import { View, Text, Linking, Pressable, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/src/theme-context';
import { spacing } from '@/src/theme';
import { LEGAL } from '@/src/legal/content';

export function LegalLinksRow({ align = 'center' }: { align?: 'center' | 'left' }) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');

  const openPrivacy = () => Linking.openURL(LEGAL.privacyUrl).catch(() => {});
  const openEula = () => Linking.openURL(LEGAL.eulaUrl).catch(() => {});

  return (
    <View
      style={[
        styles.row,
        { justifyContent: align === 'left' ? 'flex-start' : 'center' },
      ]}
      accessibilityRole="none"
    >
      <Pressable onPress={openPrivacy} accessibilityRole="link" hitSlop={6}
        testID="legal-link-privacy">
        <Text style={[styles.link, { color: colors.brandPrimary }]}>
          {t('legal_links.privacy', { defaultValue: isIT ? 'Privacy Policy' : 'Privacy Policy' })}
        </Text>
      </Pressable>
      <Text style={[styles.sep, { color: colors.onSurfaceTertiary }]}>·</Text>
      <Pressable onPress={openEula} accessibilityRole="link" hitSlop={6}
        testID="legal-link-terms">
        <Text style={[styles.link, { color: colors.brandPrimary }]}>
          {t('legal_links.terms', { defaultValue: isIT ? 'Termini d\'uso' : 'Terms of Use' })}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  link: {
    fontSize: 13,
    fontWeight: '600',
    textDecorationLine: 'underline',
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  sep: {
    fontSize: 13,
    marginHorizontal: 2,
  },
});
