/**
 * Public Terms of Use — /terms
 * Reachable without login. Content shared with the app-native version via
 * src/legal/content.ts.
 */
import React from 'react';
import { View, Text } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { WebPublicLayout, LegalSectionBlock, legalStyles } from '@/src/web-layout';
import { useTheme } from '@/src/theme-context';
import { LEGAL, TERMS_IT, TERMS_EN, pickLocale } from '@/src/legal/content';

export default function TermsPublicPage() {
  const { colors } = useTheme();
  const { i18n } = useTranslation();
  const sections = pickLocale(i18n.language, TERMS_IT, TERMS_EN);
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');

  return (
    <>
      <Stack.Screen options={{ title: 'HomeTPM · Terms of Use', headerShown: false }} />
      <WebPublicLayout activeRoute="terms">
        <Text style={[legalStyles.h1, { color: colors.onSurface }]}>
          {isIT ? 'Termini d\'uso' : 'Terms of Use'}
        </Text>
        <Text style={[legalStyles.updated, { color: colors.onSurfaceTertiary }]}>
          {isIT
            ? `Ultimo aggiornamento: ${LEGAL.updatedISO}`
            : `Last updated: ${LEGAL.updatedISO}`}
        </Text>
        <View style={{ marginTop: 4 }}>
          {sections.map((s, i) => (
            <LegalSectionBlock key={i} title={s.title} body={s.body} />
          ))}
        </View>
      </WebPublicLayout>
    </>
  );
}
