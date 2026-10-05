/**
 * B7 — Settings → Casa · "Quello che HomeTPM sa della tua casa"
 * (June 2026, HomeTPM 1.1)
 *
 * Human-copy surface where the user can review, edit or remove any of the
 * six progressive-knowledge answers. Entry point lives in the main
 * Settings screen. The copy intentionally avoids technical field names.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';

import { useTheme } from '@/src/theme-context';
import { typography, spacing, radius, elevation } from '@/src/theme';
import { HomeTPM, type HouseholdContextField } from '@/src/api';
import { confirm } from '@/src/utils/confirm';
import HomeKnowledgeHeader from '@/src/components/HomeKnowledgeHeader';

export default function CasaKnowledgeScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { i18n } = useTranslation();
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');

  const [fields, setFields] = useState<HouseholdContextField[]>([]);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await HomeTPM.householdContextList();
      setFields(data.fields || []);
    } catch {
      setFields([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // UX FIX (Jun 2026) — when the user answers or declines a knowledge
  // question in the modal (`/intelligence/question/:field_key`) and
  // returns here via `router.back()`, we need to re-fetch so the row
  // and the Home Knowledge count both reflect the new state. Without
  // this the screen looked stale until app restart.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const answeredCount = useMemo(
    () => fields.filter(f => f.state === 'answered').length,
    [fields],
  );

  const handleEdit = (fieldKey: string) => {
    try { Haptics.selectionAsync(); } catch {}
    router.push(`/intelligence/question/${fieldKey}`);
  };

  const handleClear = async (fieldKey: string, displayName: string) => {
    const ok = await confirm({
      title: isIT ? 'Dimentica questa informazione?' : 'Forget this information?',
      message: isIT
        ? `HomeTPM smetterà di usare "${displayName}" per i consigli. Puoi reinserirla quando vuoi.`
        : `HomeTPM will stop using "${displayName}" for advice. You can add it back any time.`,
      confirmText: isIT ? 'Dimentica' : 'Forget',
      cancelText: isIT ? 'Annulla' : 'Cancel',
      destructive: true,
    });
    if (!ok) return;
    setClearing(fieldKey);
    try {
      await HomeTPM.householdContextClear(fieldKey as any);
      try { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); } catch {}
      await load();
    } catch {
      Alert.alert(isIT ? 'Errore' : 'Error', isIT ? 'Non è stato possibile completare.' : 'Could not complete.');
    } finally {
      setClearing(null);
    }
  };

  const rowStatusLabel = (f: HouseholdContextField): { label: string; muted: boolean } => {
    if (f.state === 'answered' && f.display_value) {
      return { label: f.display_value, muted: false };
    }
    if (f.state === 'declined') {
      return {
        label: isIT ? 'Preferisco non dirlo' : "I'd rather not say",
        muted: true,
      };
    }
    if (f.state === 'cleared') {
      return {
        label: isIT ? 'Rimosso' : 'Removed',
        muted: true,
      };
    }
    return {
      label: isIT ? 'Non ancora detto' : 'Not told yet',
      muted: true,
    };
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.surface }} edges={['top', 'left', 'right']}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={styles.headerRow}>
        <Pressable onPress={() => router.back()} hitSlop={10} testID="casa-back">
          <Ionicons name="chevron-back" size={28} color={colors.onSurface} />
        </Pressable>
        <Text style={[typography.caption, { color: colors.onSurfaceTertiary, letterSpacing: 1 }]}>
          {isIT ? 'IMPOSTAZIONI' : 'SETTINGS'}
        </Text>
        <View style={{ width: 28 }} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl }}>
        {/* Home Knowledge narrative header — communicates that this screen
            represents HomeTPM's progressive knowledge of the home, not just
            a Settings sub-page. Tiny mint breathing dot + live count +
            micro-glow when a fact is added/edited. Zero nucleus here (we
            keep the HI nucleus unique to the Presence experience). */}
        <HomeKnowledgeHeader count={answeredCount} isIT={isIT} />

        <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
          {isIT ? 'Quello che HomeTPM sa della tua casa' : 'What HomeTPM knows about your home'}
        </Text>
        <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm, lineHeight: 20 }]}>
          {isIT
            ? "Ci aiuta a darti consigli più utili senza chiederti troppo. Puoi modificare o rimuovere qualsiasi informazione in qualunque momento."
            : "Helps us give you better advice without asking too much. You can edit or remove any information at any time."}
        </Text>

        {loading ? (
          <View style={{ paddingVertical: spacing.xxl, alignItems: 'center' }}>
            <ActivityIndicator color={colors.brandPrimary} />
          </View>
        ) : (
          <View style={{ marginTop: spacing.xl, gap: spacing.sm }}>
            {fields.map(f => {
              const status = rowStatusLabel(f);
              const isAnswered = f.state === 'answered';
              return (
                <View
                  key={f.field_key}
                  style={[styles.row, { backgroundColor: colors.surfaceSecondary }]}
                  testID={`casa-row-${f.field_key}`}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[typography.body, { color: colors.onSurface, fontWeight: '600' }]}>
                      {f.display_name}
                    </Text>
                    <Text
                      style={[
                        typography.caption,
                        {
                          color: status.muted ? colors.onSurfaceTertiary : colors.onSurfaceSecondary,
                          marginTop: 4,
                        },
                      ]}
                      numberOfLines={2}
                    >
                      {status.label}
                    </Text>
                  </View>
                  <View style={styles.actions}>
                    <Pressable
                      onPress={() => handleEdit(f.field_key)}
                      hitSlop={10}
                      style={styles.iconBtn}
                      testID={`casa-edit-${f.field_key}`}
                      accessibilityLabel={isIT ? 'Modifica' : 'Edit'}
                    >
                      <Ionicons
                        name={isAnswered ? 'pencil-outline' : 'add'}
                        size={20}
                        color={colors.brandPrimary}
                      />
                    </Pressable>
                    {isAnswered && (
                      <Pressable
                        onPress={() => handleClear(f.field_key, f.display_name)}
                        hitSlop={10}
                        style={styles.iconBtn}
                        testID={`casa-clear-${f.field_key}`}
                        disabled={clearing === f.field_key}
                        accessibilityLabel={isIT ? 'Dimentica' : 'Forget'}
                      >
                        {clearing === f.field_key ? (
                          <ActivityIndicator color={colors.onSurfaceTertiary} />
                        ) : (
                          <Ionicons name="trash-outline" size={20} color={colors.onSurfaceTertiary} />
                        )}
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}

        <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: spacing.xl, lineHeight: 18 }]}>
          {isIT
            ? "HomeTPM usa queste informazioni solo per rendere i consigli più utili. Nulla di questo è obbligatorio."
            : 'HomeTPM uses this information only to make advice more useful. None of this is required.'}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.md,
    gap: spacing.sm,
    minHeight: 68,
    ...elevation.card,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
});
