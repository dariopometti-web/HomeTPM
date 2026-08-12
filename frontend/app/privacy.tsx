/**
 * Public Privacy Policy — /privacy
 * Reachable without login. The content is imported from src/legal/content.ts
 * so the app-native version (app/legal/privacy.tsx) and this public page
 * stay in sync.
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { WebPublicLayout, LegalSectionBlock, legalStyles } from '@/src/web-layout';
import { useTheme } from '@/src/theme-context';
import { LEGAL, PRIVACY_IT, PRIVACY_EN, pickLocale } from '@/src/legal/content';

export default function PrivacyPublicPage() {
  const { colors } = useTheme();
  const { i18n, t } = useTranslation();
  const sections = pickLocale(i18n.language, PRIVACY_IT, PRIVACY_EN);
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');

  return (
    <>
      <Stack.Screen options={{ title: 'HomeTPM · Privacy Policy', headerShown: false }} />
      <WebPublicLayout activeRoute="privacy">
        <Text style={[legalStyles.h1, { color: colors.onSurface }]}>
          {isIT ? 'Privacy Policy' : 'Privacy Policy'}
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
