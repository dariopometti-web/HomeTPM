import React from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { LEGAL, PRIVACY_IT, PRIVACY_EN, pickLocale } from '@/src/legal/content';

// In-app Privacy Policy. Content is imported from src/legal/content.ts so the
// app-native screen and the public /privacy web page stay perfectly aligned.
export default function PrivacyPolicyScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const sections = pickLocale(i18n.language, PRIVACY_IT, PRIVACY_EN);
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
        <View style={styles.header}>
          <Pressable testID="legal-close" onPress={() => router.back()} hitSlop={12}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('legal.privacy_title')}</Text>
          <View style={{ width: 26 }} />
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 60 }}>
        <Text style={[styles.h1, { color: colors.onSurface }]}>
          {isIT ? 'Privacy Policy' : 'Privacy Policy'}
        </Text>
        <Text style={[styles.updated, { color: colors.onSurfaceTertiary }]}>
          {isIT ? `Ultimo aggiornamento: ${LEGAL.updatedISO}` : `Last updated: ${LEGAL.updatedISO}`}
        </Text>

        {sections.map((s, i) => (
          <View key={i} style={{ marginTop: spacing.lg }}>
            <Text style={[styles.h2, { color: colors.onSurface }]}>{s.title}</Text>
            <Text style={[styles.p, { color: colors.onSurfaceSecondary }]}>{s.body}</Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.08)' },
  title: { fontSize: 17, fontWeight: '700' },
  h1: { fontSize: 24, fontWeight: '800', letterSpacing: -0.5 },
  updated: { fontSize: 12, marginTop: 4 },
  h2: { fontSize: 15, fontWeight: '700', marginBottom: 6, letterSpacing: -0.2 },
  p: { fontSize: 14, lineHeight: 21 },
});
