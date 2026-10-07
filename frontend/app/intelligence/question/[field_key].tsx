/**
 * B7 — Progressive Home Knowledge · Dedicated question screen
 * (June 2026, HomeTPM 1.1 — i18n refactor Oct 2026 v5)
 *
 * Full-screen modal that renders ONE knowledge question at a time with the
 * appropriate input type. Opened from Casa Oggi when the Daily Action
 * resolver picks a progressive_knowledge field, or from Settings → Casa
 * when the user chooses to edit a stored answer.
 *
 * Guardrails: never a questionnaire — this screen renders exactly ONE
 * field and returns on save/decline/dismiss. The next question (if any)
 * will only re-appear after at least 14 days and only if the field is
 * contextually useful.
 *
 * i18n architecture (v5):
 *   canonical field_key / option_key
 *     → stable i18n key `home_knowledge.fields.<field>.*`
 *     → localized display string
 *   The DB stores ONLY canonical option_key values (e.g. "balanced").
 *   The UI is responsible for localizing them via `t()`. No raw English
 *   can leak into Italian builds any more, and vice versa.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/src/theme-context';
import { typography, spacing, radius } from '@/src/theme';
import { HomeTPM, type HouseholdFieldKey, type Room } from '@/src/api';
import { normalizeKnowledgeOption } from '@/src/utils/homeKnowledgeOptions';
import { localizeInlineRoomNames, type SupportedLang } from '@/src/utils/sanitizePresentation';

/**
 * Canonical option order per field. Matches the backend's
 * taxonomies in /app/backend/household_context.py. Labels are
 * resolved via `t('home_knowledge.fields.<field>.options.<opt>')`.
 */
const OPTIONS_BY_FIELD: Partial<Record<HouseholdFieldKey, readonly string[]>> = {
  outdoor_spaces: ['balcony', 'terrace', 'garden', 'courtyard', 'none'] as const,
  daytime_home_presence: ['rarely', 'some_hours', 'often'] as const,
  home_ventilation_habit: ['rarely', 'occasional', 'daily'] as const,
  heating_type: ['radiators', 'underfloor', 'fan_coil', 'air_only', 'other', 'unknown'] as const,
};

export default function KnowledgeQuestionScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const { field_key } = useLocalSearchParams<{ field_key: HouseholdFieldKey }>();
  // ROOM-LABEL LOCALIZATION (Oct 2026 polish v11, Bug 1):
  // The backend seeds canonical rooms (Kitchen, Bedroom, Living Room,
  // etc.) with English `name` fields even for Italian households. The
  // existing `localizeInlineRoomNames` helper in sanitizePresentation
  // already knows how to map canonical English labels to the current
  // UI language AND preserve numeric suffixes ("Bedroom 1" → "Camera
  // da letto 1"). It also leaves user-customized names untouched
  // (e.g. "Cucina di nonna" stays "Cucina di nonna" in both locales).
  // We reuse that single source of truth here instead of creating a
  // parallel i18n table.
  const uiLang: SupportedLang = useMemo(
    () => ((i18n.language || 'it').toLowerCase().startsWith('en') ? 'en' : 'it'),
    [i18n.language],
  );

  const [rooms, setRooms] = useState<Room[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [outdoor, setOutdoor] = useState<string[]>([]);
  const [temp, setTemp] = useState<number>(20);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        if (field_key === 'most_used_room_id') {
          const rs = await HomeTPM.rooms();
          setRooms(rs || []);
        }
        // PERSISTENCE / PREPOPULATION (Oct 2026, v5):
        // Fetch the full household context list once and seed
        // `selected` / `outdoor` / `temp` from the row that matches
        // `field_key`. A legacy value (e.g. "Balanced" instead of
        // "balanced") is normalized via `normalizeKnowledgeOption` so
        // the chip appears pre-selected even on upgraded installs.
        try {
          const data = await HomeTPM.householdContextList();
          const row = (data?.fields || []).find((f) => f.field_key === field_key);
          const v = row?.value;
          if (v !== null && v !== undefined) {
            if (field_key === 'outdoor_spaces' && Array.isArray(v)) {
              setOutdoor(
                (v as string[])
                  .map((x) => normalizeKnowledgeOption('outdoor_spaces', x))
                  .filter((x): x is string => !!x),
              );
            } else if (field_key === 'winter_target_temp' && typeof v === 'number') {
              setTemp(v);
            } else if (typeof v === 'string') {
              const canon = normalizeKnowledgeOption(field_key, v);
              setSelected(canon || v);
            } else {
              setSelected(v);
            }
          }
        } catch { /* non-fatal — fall through to blank form */ }
      } catch { /* non-fatal */ }
      finally { setLoading(false); }
    })();
  }, [field_key]);

  const question = useMemo(
    () => (field_key ? t(`home_knowledge.fields.${field_key}.question`, { defaultValue: '' }) : ''),
    [field_key, t],
  );
  const subtext = useMemo(
    () => (field_key ? t(`home_knowledge.fields.${field_key}.subtext`, { defaultValue: '' }) : ''),
    [field_key, t],
  );

  const optionLabel = useCallback(
    (opt: string): string => t(`home_knowledge.fields.${field_key}.options.${opt}`, { defaultValue: opt }),
    [field_key, t],
  );

  const canSave = useMemo(() => {
    if (field_key === 'most_used_room_id') return !!selected;
    if (field_key === 'outdoor_spaces') return outdoor.length > 0;
    if (field_key === 'daytime_home_presence') return !!selected;
    if (field_key === 'winter_target_temp') return temp >= 16 && temp <= 24;
    if (field_key === 'home_ventilation_habit') return !!selected;
    if (field_key === 'heating_type') return !!selected;
    return false;
  }, [field_key, selected, outdoor, temp]);

  const handleSave = useCallback(async () => {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      try { Haptics.selectionAsync(); } catch {}
      let value: any;
      switch (field_key) {
        case 'most_used_room_id': value = selected; break;
        case 'outdoor_spaces': value = outdoor; break;
        case 'daytime_home_presence': value = selected; break;
        case 'winter_target_temp': value = temp; break;
        case 'home_ventilation_habit': value = selected; break;
        case 'heating_type': value = selected; break;
      }
      await HomeTPM.householdContextAnswer(field_key, value);
      try { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); } catch {}
      router.back();
    } catch (e: any) {
      Alert.alert(
        t('home_knowledge.errors.generic', { defaultValue: 'Error' }),
        t('home_knowledge.errors.save_failed', { defaultValue: 'Could not save. Please try again.' }),
      );
    } finally {
      setSaving(false);
    }
  }, [canSave, saving, field_key, selected, outdoor, temp, router, t]);

  const handleDecline = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    try {
      await HomeTPM.householdContextDecline(field_key);
      try { Haptics.selectionAsync(); } catch {}
      router.back();
    } catch {
      router.back();
    } finally {
      setSaving(false);
    }
  }, [saving, field_key, router]);

  const toggleOutdoor = (val: string) => {
    try { Haptics.selectionAsync(); } catch {}
    setOutdoor(prev => {
      // "none" is mutually exclusive
      if (val === 'none') return prev.includes('none') ? [] : ['none'];
      const without_none = prev.filter(v => v !== 'none');
      if (without_none.includes(val)) return without_none.filter(v => v !== val);
      return [...without_none, val];
    });
  };

  const renderChip = (
    val: string,
    active: boolean,
    onPress: () => void,
    showCheck = false,
  ) => (
    <Pressable
      key={val}
      onPress={onPress}
      style={[
        styles.chip,
        {
          backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary,
          borderColor: active ? colors.brandPrimary : colors.border,
          flexDirection: showCheck ? 'row' : 'column',
          alignItems: 'center',
          gap: showCheck ? spacing.xs : 0,
        },
      ]}
    >
      {active && showCheck && <Ionicons name="checkmark" size={16} color={colors.onBrandPrimary} />}
      <Text style={[typography.emphasized, { color: active ? colors.onBrandPrimary : colors.onSurface }]}>
        {optionLabel(val)}
      </Text>
    </Pressable>
  );

  const renderBody = () => {
    if (loading) {
      return (
        <View style={{ padding: spacing.xl, alignItems: 'center' }}>
          <ActivityIndicator color={colors.brandPrimary} />
        </View>
      );
    }

    if (field_key === 'most_used_room_id') {
      if (!rooms.length) {
        return (
          <Text style={[typography.body, { color: colors.onSurfaceSecondary, textAlign: 'center' }]}>
            {t('home_knowledge.no_rooms_hint', { defaultValue: 'You have no rooms yet. Add one first.' })}
          </Text>
        );
      }
      return (
        <View style={styles.chipsWrap}>
          {rooms.map(r => {
            const active = selected === r.id;
            return (
              <Pressable
                key={r.id}
                onPress={() => { try { Haptics.selectionAsync(); } catch {} setSelected(r.id); }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary,
                    borderColor: active ? colors.brandPrimary : colors.border,
                  },
                ]}
              >
                {/* Room name is user-generated OR canonical seed label.
                    `localizeInlineRoomNames` localizes known canonical
                    labels ("Kitchen" → "Cucina", "Bedroom 1" → "Camera
                    da letto 1") while preserving custom user names
                    ("Cucina di nonna" stays as-is because the label
                    matches the current UI language). The DB continues
                    to persist the canonical `r.name` string unchanged
                    — only the presentation is localized. */}
                <Text style={[typography.emphasized, { color: active ? colors.onBrandPrimary : colors.onSurface }]}>
                  {localizeInlineRoomNames(r.name, uiLang)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      );
    }

    if (field_key === 'outdoor_spaces') {
      const items = OPTIONS_BY_FIELD.outdoor_spaces!;
      return (
        <View style={styles.chipsWrap}>
          {items.map(val =>
            renderChip(val, outdoor.includes(val), () => toggleOutdoor(val), true),
          )}
        </View>
      );
    }

    if (field_key === 'daytime_home_presence') {
      const items = OPTIONS_BY_FIELD.daytime_home_presence!;
      return (
        <View style={styles.chipsWrap}>
          {items.map(val =>
            renderChip(val, selected === val, () => {
              try { Haptics.selectionAsync(); } catch {}
              setSelected(val);
            }),
          )}
        </View>
      );
    }

    if (field_key === 'home_ventilation_habit') {
      const items = OPTIONS_BY_FIELD.home_ventilation_habit!;
      return (
        <View style={styles.chipsWrap}>
          {items.map(val =>
            renderChip(val, selected === val, () => {
              try { Haptics.selectionAsync(); } catch {}
              setSelected(val);
            }),
          )}
        </View>
      );
    }

    if (field_key === 'heating_type') {
      const items = OPTIONS_BY_FIELD.heating_type!;
      return (
        <View style={styles.chipsWrap}>
          {items.map(val =>
            renderChip(val, selected === val, () => {
              try { Haptics.selectionAsync(); } catch {}
              setSelected(val);
            }),
          )}
        </View>
      );
    }

    if (field_key === 'winter_target_temp') {
      return (
        <View style={{ alignItems: 'center' }}>
          <View style={styles.stepperWrap}>
            <Pressable
              accessibilityLabel={t('home_knowledge.step_dec', { defaultValue: 'Decrease' })}
              onPress={() => { if (temp > 16) { setTemp(temp - 1); try { Haptics.selectionAsync(); } catch {} } }}
              style={[styles.stepperBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
            >
              <Ionicons name="remove" size={28} color={colors.onSurface} />
            </Pressable>
            <View style={styles.stepperValueWrap}>
              {/* TEMPERATURE CLIPPING FIX (Oct 2026 polish v11, Bug 2):
                  typography.title declares `lineHeight: 32` for the
                  default `fontSize: 26`. The inline override bumps
                  fontSize to 48 but leaves lineHeight at 32, which on
                  iOS clips the TOP of the glyph (the "2" in "20°C"
                  loses its upper strokes — visible on TestFlight 172).
                  We spread the title style first, then explicitly set
                  a lineHeight ≥ fontSize so the glyph has vertical
                  room, and bump the wrap minWidth so "20°C" lays out
                  without squeezing against the ± buttons. No change
                  to the stepper logic, range, or persistence. */}
              <Text
                allowFontScaling={false}
                style={{
                  color: colors.onSurface,
                  fontSize: 48,
                  lineHeight: 56,
                  fontWeight: '800',
                  letterSpacing: -0.6,
                  textAlign: 'center',
                  // Belt-and-braces for iOS font metrics on bold
                  // weights: a one-point top padding guarantees the
                  // ascender has clearance from any ancestor clip.
                  paddingTop: 2,
                }}
              >
                {temp}°C
              </Text>
            </View>
            <Pressable
              accessibilityLabel={t('home_knowledge.step_inc', { defaultValue: 'Increase' })}
              onPress={() => { if (temp < 24) { setTemp(temp + 1); try { Haptics.selectionAsync(); } catch {} } }}
              style={[styles.stepperBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
            >
              <Ionicons name="add" size={28} color={colors.onSurface} />
            </Pressable>
          </View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: spacing.md }]}>
            {t('home_knowledge.range_hint', { min: 16, max: 24 })}
          </Text>
        </View>
      );
    }

    return null;
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.surface }} edges={['top', 'left', 'right']}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
        <View style={styles.headerRow}>
          <Pressable onPress={() => router.back()} hitSlop={10} testID="knowledge-back">
            <Ionicons name="close" size={28} color={colors.onSurface} />
          </Pressable>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, letterSpacing: 1 }]}>
            {t('home_knowledge.eyebrow', { defaultValue: 'A QUICK QUESTION' })}
          </Text>
          <View style={{ width: 28 }} />
        </View>

        <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.xl, lineHeight: 32 }]}>
          {question}
        </Text>

        {!!subtext && (
          <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm, lineHeight: 20 }]}>
            {subtext}
          </Text>
        )}

        <View style={{ marginTop: spacing.xl }}>{renderBody()}</View>
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: colors.surface, borderTopColor: colors.divider }]}>
        <Pressable
          onPress={handleDecline}
          disabled={saving}
          style={({ pressed }) => [styles.declineBtn, { borderColor: colors.border, opacity: pressed ? 0.7 : (saving ? 0.5 : 1) }]}
          testID="knowledge-decline"
        >
          <Text style={[typography.emphasized, { color: colors.onSurface }]}>
            {t('home_knowledge.decline', { defaultValue: "I'd rather not say" })}
          </Text>
        </Pressable>
        <Pressable
          onPress={handleSave}
          disabled={!canSave || saving}
          style={({ pressed }) => [
            styles.saveBtn,
            {
              backgroundColor: canSave ? colors.brandPrimary : colors.surfaceSecondary,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
          testID="knowledge-save"
        >
          {saving ? (
            <ActivityIndicator color={canSave ? colors.onBrandPrimary : colors.onSurface} />
          ) : (
            <Text style={[typography.emphasized, { color: canSave ? colors.onBrandPrimary : colors.onSurfaceTertiary }]}>
              {t('home_knowledge.save', { defaultValue: 'Save' })}
            </Text>
          )}
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  chipsWrap: {
    flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm,
  },
  chip: {
    paddingVertical: 10, paddingHorizontal: 14,
    borderRadius: radius.pill ?? 20,
    borderWidth: 1,
    minHeight: 44,
    justifyContent: 'center',
  },
  stepperWrap: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xl,
  },
  stepperBtn: {
    width: 56, height: 56, borderRadius: 28,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1,
  },
  stepperValueWrap: {
    minWidth: 140,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  declineBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  saveBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.md,
    alignItems: 'center', justifyContent: 'center',
  },
});
