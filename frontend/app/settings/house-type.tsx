import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Alert, ImageBackground } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';

import { spacing, radius, typography } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM } from '@/src/api';
import {
  HouseType, HOUSE_TYPES, houseHero, normaliseHouseType,
  HOUSE_TYPE_LABEL_IT, HOUSE_TYPE_LABEL_EN,
} from '@/src/assets/houseHeroes';

/**
 * Settings → La tua casa: pick the house typology that drives the
 * decorative Hero image on the "La tua casa" tab. Independent from the
 * real rooms configured by the user (which power all app logic).
 */
export default function HouseTypeScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [current, setCurrent] = useState<HouseType | null>(null);
  const [saving, setSaving] = useState<HouseType | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const raw = await HomeTPM.houseType();
      setCurrent(normaliseHouseType(raw));
    } catch { /* first-time users just see no selection */ }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const pick = async (type: HouseType) => {
    if (saving) return;
    Haptics.selectionAsync();
    setSaving(type);
    try {
      await HomeTPM.updateHouseType(type);
      setCurrent(type);
    } catch (e: any) {
      Alert.alert(t('common.error', { defaultValue: 'Error' }), String(e?.message || e));
    } finally {
      setSaving(null);
    }
  };

  const labelFor = (h: HouseType) => (isIT ? HOUSE_TYPE_LABEL_IT[h] : HOUSE_TYPE_LABEL_EN[h]);

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      {/*
        Sep 2026 safe-area fix — the Stack root disables the native header
        (`screenOptions.headerShown = false`), so this screen must render
        its OWN safe-area-aware header. Previously we used
        `SafeAreaView edges={['bottom']}` alone, which let the ScrollView
        content pass under the Dynamic Island / status bar. The pattern
        below mirrors app/settings.tsx (custom back arrow + title in a
        header inside `edges=['top']`, then a plain ScrollView underneath
        it) so behaviour is consistent across the app.
      */}
      <View style={{ flex: 1, backgroundColor: colors.surface }}>
        <SafeAreaView edges={['top']}>
          <View style={styles.header}>
            <Pressable
              testID="house-type-back-btn"
              onPress={() => { Haptics.selectionAsync(); router.back(); }}
              hitSlop={12}
              style={{ padding: spacing.sm }}
              accessibilityRole="button"
              accessibilityLabel={t('common.back', { defaultValue: isIT ? 'Indietro' : 'Back' })}
            >
              <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
            </Pressable>
            <Text style={[styles.headerTitle, { color: colors.onSurface }]}>
              {t('house_type.screen_title', { defaultValue: isIT ? 'La tua casa' : 'Your home' })}
            </Text>
            <View style={{ width: 40 }} />
          </View>
        </SafeAreaView>

        <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 40 + insets.bottom }}>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.4 }]}>
            {t('house_type.eyebrow', { defaultValue: 'LA TUA CASA' })}
          </Text>
          <Text style={{ color: colors.onSurface, fontSize: 22, fontWeight: '800', marginTop: 4 }}>
            {t('house_type.pick_title', { defaultValue: isIT ? 'Scegli la tipologia' : 'Choose your home type' })}
          </Text>
          <Text style={{ color: colors.onSurfaceTertiary, fontSize: 14, marginTop: 6 }}>
            {t('house_type.help', { defaultValue: isIT
              ? 'Serve solo come immagine grafica in Home. Le stanze reali che gestisci nell\'app non cambiano.'
              : 'Just a decorative Home image. Your real rooms and data are not affected.'
            })}
          </Text>

          {loading ? (
            <ActivityIndicator style={{ marginTop: 40 }} color={colors.brandPrimary} />
          ) : (
            <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
              {HOUSE_TYPES.map(h => {
                const isSel = current === h;
                const src = houseHero(h)!;
                return (
                  <Pressable
                    key={h}
                    testID={`house-type-${h}`}
                    onPress={() => pick(h)}
                    style={({ pressed }) => [
                      styles.card,
                      {
                        borderColor: isSel ? colors.brandPrimary : colors.border,
                        borderWidth: isSel ? 2 : StyleSheet.hairlineWidth,
                        backgroundColor: colors.surfaceSecondary,
                        opacity: pressed ? 0.9 : 1,
                      },
                    ]}
                  >
                    <ImageBackground
                      source={src}
                      style={styles.cardBg}
                      imageStyle={styles.cardImg}
                      resizeMode="cover"
                    >
                      <View style={styles.cardOverlay} />
                      <View style={styles.cardRow}>
                        <Text style={styles.cardLabel}>{labelFor(h)}</Text>
                        {saving === h ? (
                          <ActivityIndicator color="#FFF" />
                        ) : isSel ? (
                          <View style={[styles.badge, { backgroundColor: colors.brandPrimary }]}>
                            <Ionicons name="checkmark" size={14} color="#FFF" />
                            <Text style={styles.badgeText}>{t('common.selected', { defaultValue: isIT ? 'Selezionata' : 'Selected' })}</Text>
                          </View>
                        ) : null}
                      </View>
                    </ImageBackground>
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  // Header row — mirrors the one in app/settings.tsx so the two screens
  // feel identical when navigating between them.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '700',
  },
  card: {
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  cardBg: {
    width: '100%',
    aspectRatio: 16 / 9,
    justifyContent: 'flex-end',
  },
  cardImg: {
    borderRadius: radius.lg,
  },
  cardOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.20)',
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
  },
  cardLabel: {
    color: '#FFF',
    fontSize: 20,
    fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.35)',
    textShadowRadius: 6,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  badgeText: {
    color: '#FFF',
    fontWeight: '700',
    fontSize: 12,
  },
});
