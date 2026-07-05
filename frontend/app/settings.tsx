import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Constants from 'expo-constants';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme, useThemeCtx, ThemePref } from '@/src/theme-context';
import { setLanguage, getStoredLangPreference, SUPPORTED_LANGS, SupportedLang } from '@/src/i18n';
import { HomePM } from '@/src/api';

export default function SettingsScreen() {
  const { colors } = useTheme();
  const { pref, setPref } = useThemeCtx();
  const { t, i18n } = useTranslation();
  const router = useRouter();

  const [langPref, setLangPref] = useState<'system' | SupportedLang>('system');
  const [busyReset, setBusyReset] = useState(false);

  useEffect(() => { getStoredLangPreference().then(setLangPref); }, []);

  const onPickLang = async (l: 'system' | SupportedLang) => {
    Haptics.selectionAsync();
    await setLanguage(l);
    setLangPref(l);
  };

  const onPickTheme = async (p: ThemePref) => {
    Haptics.selectionAsync();
    await setPref(p);
  };

  const onReset = () => {
    Alert.alert(t('settings.reset_demo'), t('settings.reset_demo_body'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.confirm'), style: 'destructive', onPress: async () => {
          setBusyReset(true);
          try {
            await HomePM.resetDemo();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            Alert.alert(t('settings.reset_success'));
          } catch (e) {
            Alert.alert(String(e));
          } finally { setBusyReset(false); }
        }
      },
    ]);
  };

  const themes: ThemePref[] = ['system', 'light', 'dark'];
  const langs: ('system' | SupportedLang)[] = ['system', ...SUPPORTED_LANGS];
  const currentLangActive = (l: 'system' | SupportedLang) => l === langPref;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="settings-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={{ padding: spacing.sm }}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('settings.title')}</Text>
          <View style={{ width: 40 }} />
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}>
        {/* Appearance / Language */}
        <SectionTitle text={t('settings.appearance')} colors={colors} />
        <View style={[styles.card, { backgroundColor: colors.surfaceSecondary }]}>
          <RowLabel text={t('settings.language')} colors={colors} />
          <View style={styles.chipsRow}>
            {langs.map(l => (
              <Chip
                key={l}
                label={l === 'system' ? t('language.system') : t(`language.${l}`)}
                active={currentLangActive(l)}
                onPress={() => onPickLang(l)}
                colors={colors}
                testID={`lang-${l}`}
              />
            ))}
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: colors.surfaceSecondary, marginTop: spacing.md }]}>
          <RowLabel text={t('settings.theme')} colors={colors} />
          <View style={styles.chipsRow}>
            {themes.map(th => (
              <Chip
                key={th}
                label={t(`theme.${th}`)}
                active={pref === th}
                onPress={() => onPickTheme(th)}
                colors={colors}
                testID={`theme-${th}`}
              />
            ))}
          </View>
        </View>

        {/* Data */}
        <SectionTitle text={t('settings.data')} colors={colors} />
        <Pressable
          testID="reset-demo-btn"
          onPress={onReset}
          disabled={busyReset}
          style={({ pressed }) => [styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.7 : 1 }]}
        >
          <Ionicons name="refresh-outline" size={20} color={colors.error} />
          <Text style={{ color: colors.onSurface, fontWeight: '600', marginLeft: spacing.md, flex: 1 }}>{t('settings.reset_demo')}</Text>
          {busyReset ? <ActivityIndicator color={colors.error} /> : <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />}
        </Pressable>

        {/* About */}
        <SectionTitle text={t('settings.about')} colors={colors} />
        <View style={[styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
          <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('settings.version')}</Text>
          <Text style={{ color: colors.onSurfaceTertiary }}>{Constants.expoConfig?.version ?? '1.0.0'}</Text>
        </View>
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, textAlign: 'center', marginTop: spacing.lg }}>
          HomePM · {i18n.language.toUpperCase()}
        </Text>
      </ScrollView>
    </View>
  );
}

function SectionTitle({ text, colors }: { text: string; colors: any }) {
  return <Text style={{ color: colors.onSurfaceTertiary, textTransform: 'uppercase', fontSize: 12, letterSpacing: 0.6, marginTop: spacing.xl, marginBottom: spacing.sm, marginLeft: spacing.sm }}>{text}</Text>;
}

function RowLabel({ text, colors }: { text: string; colors: any }) {
  return <Text style={{ color: colors.onSurface, fontWeight: '600', fontSize: 15 }}>{text}</Text>;
}

function Chip({ label, active, onPress, colors, testID }: { label: string; active: boolean; onPress: () => void; colors: any; testID?: string }) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      style={{
        height: 34, paddingHorizontal: spacing.md, borderRadius: radius.pill,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: active ? colors.brandPrimary : colors.surface,
        borderWidth: 1, borderColor: active ? colors.brandPrimary : colors.border,
        flexShrink: 0,
      }}
    >
      <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurfaceSecondary, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  title: { fontSize: 20, fontWeight: '700' },
  card: { borderRadius: radius.md, padding: spacing.lg },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
});
