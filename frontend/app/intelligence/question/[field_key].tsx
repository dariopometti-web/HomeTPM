/**
 * B7 — Progressive Home Knowledge · Dedicated question screen
 * (June 2026, HomeTPM 1.1)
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
import { typography, spacing, radius, elevation } from '@/src/theme';
import { HomeTPM, type HouseholdFieldKey, type Room } from '@/src/api';

type ChoiceOption<V> = { value: V; label: string };

const OUTDOOR_LABELS_IT: Record<string, string> = {
  balcony: 'Balcone', terrace: 'Terrazzo', garden: 'Giardino',
  courtyard: 'Cortile', none: 'Nessuno',
};
const OUTDOOR_LABELS_EN: Record<string, string> = {
  balcony: 'Balcony', terrace: 'Terrace', garden: 'Garden',
  courtyard: 'Courtyard', none: 'None',
};

const PRESENCE_LABELS_IT: Record<string, string> = {
  rarely: 'Quasi mai', some_hours: 'Alcune ore', often: 'Spesso',
};
const PRESENCE_LABELS_EN: Record<string, string> = {
  rarely: 'Rarely', some_hours: 'Some hours', often: 'Often',
};

const VENTILATION_LABELS_IT: Record<string, string> = {
  rarely: 'Raramente', occasional: 'Qualche volta', daily: 'Ogni giorno',
};
const VENTILATION_LABELS_EN: Record<string, string> = {
  rarely: 'Rarely', occasional: 'Occasionally', daily: 'Daily',
};

const HEATING_LABELS_IT: Record<string, string> = {
  radiators: 'Termosifoni', underfloor: 'Pavimento', fan_coil: 'Ventilconvettori',
  air_only: 'Solo aria', other: 'Altro', unknown: 'Non so',
};
const HEATING_LABELS_EN: Record<string, string> = {
  radiators: 'Radiators', underfloor: 'Underfloor', fan_coil: 'Fan coil',
  air_only: 'Air only', other: 'Other', unknown: 'Unknown',
};

const QUESTIONS_IT: Record<HouseholdFieldKey, string> = {
  most_used_room_id: 'In quale stanza passate più tempo durante il giorno?',
  outdoor_spaces: 'Hai spazi esterni a casa? (puoi sceglierne più di uno)',
  daytime_home_presence: "Durante il giorno c'è solitamente qualcuno in casa?",
  winter_target_temp: "Che temperatura preferisci in casa d'inverno?",
  home_ventilation_habit: 'Quanto spesso arieggi la casa aprendo le finestre?',
  heating_type: 'Come viene distribuito il caldo nella tua casa?',
};
const QUESTIONS_EN: Record<HouseholdFieldKey, string> = {
  most_used_room_id: 'Which room do you spend the most time in during the day?',
  outdoor_spaces: 'Do you have outdoor spaces? (you can pick more than one)',
  daytime_home_presence: 'During the day, is someone usually at home?',
  winter_target_temp: 'What indoor temperature do you prefer in winter?',
  home_ventilation_habit: 'How often do you air out your home by opening windows?',
  heating_type: 'How is heat distributed in your home?',
};

const SUBTEXT_IT: Partial<Record<HouseholdFieldKey, string>> = {
  outdoor_spaces: "Serve per filtrare consigli che non si applicano a casa tua (giardinaggio, piscina, ecc.).",
  daytime_home_presence: "Ci aiuta a scegliere i momenti giusti per i consigli.",
  home_ventilation_habit: "Ci serve per darti consigli stagionali più precisi (muffa, pollini, caldo estremo).",
  winter_target_temp: "Opzionale. Ci aiuta a dare consigli di comfort invernali.",
  heating_type: "Ci aiuta a programmare le manutenzioni giuste per il tuo impianto.",
};
const SUBTEXT_EN: Partial<Record<HouseholdFieldKey, string>> = {
  outdoor_spaces: "Used to filter out suggestions that don't apply to your home.",
  daytime_home_presence: 'Helps us pick good moments for suggestions.',
  home_ventilation_habit: 'Helps us give you more precise seasonal advice (mold, pollen, heat).',
  winter_target_temp: 'Optional. Helps us suggest winter comfort tips.',
  heating_type: 'Helps us schedule the right maintenance for your system.',
};

export default function KnowledgeQuestionScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');
  const { field_key } = useLocalSearchParams<{ field_key: HouseholdFieldKey }>();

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
        // PERSISTENCE FIX (Oct 2026, polish v4) — the previous version
        // NEVER pre-populated the form with the current stored value,
        // so a user re-opening an already-answered question saw a
        // blank form and tapping Save would overwrite the stored
        // value with the new (possibly incomplete) selection. We
        // now fetch the full household context list once and seed
        // `selected` / `outdoor` / `temp` from the row that matches
        // `field_key`. The write-side flow was already correct; this
        // was purely a load-side regression.
        try {
          const data = await HomeTPM.householdContextList();
          const row = (data?.fields || []).find((f) => f.field_key === field_key);
          const v = row?.value;
          if (v !== null && v !== undefined) {
            if (field_key === 'outdoor_spaces' && Array.isArray(v)) {
              setOutdoor(v as string[]);
            } else if (field_key === 'winter_target_temp' && typeof v === 'number') {
              setTemp(v);
            } else {
              setSelected(v);
            }
          }
        } catch { /* non-fatal — fall through to blank form */ }
      } catch { /* non-fatal */ }
      finally { setLoading(false); }
    })();
  }, [field_key]);

  const question = isIT ? QUESTIONS_IT[field_key] : QUESTIONS_EN[field_key];
  const subtext = (isIT ? SUBTEXT_IT : SUBTEXT_EN)[field_key] || '';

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
        isIT ? 'Errore' : 'Error',
        isIT ? 'Non siamo riusciti a salvare. Riprova.' : 'Could not save. Please try again.',
      );
    } finally {
      setSaving(false);
    }
  }, [canSave, saving, field_key, selected, outdoor, temp, router, isIT]);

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
            {isIT ? 'Non hai ancora stanze. Aggiungine almeno una prima.' : 'You have no rooms yet. Add one first.'}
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
                <Text style={[typography.button, { color: active ? colors.onBrandPrimary : colors.onSurface }]}>
                  {r.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      );
    }

    if (field_key === 'outdoor_spaces') {
      const items: Array<keyof typeof OUTDOOR_LABELS_IT> = ['balcony', 'terrace', 'garden', 'courtyard', 'none'];
      const labels = isIT ? OUTDOOR_LABELS_IT : OUTDOOR_LABELS_EN;
      return (
        <View style={styles.chipsWrap}>
          {items.map(val => {
            const active = outdoor.includes(val);
            return (
              <Pressable
                key={val}
                onPress={() => toggleOutdoor(val)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary,
                    borderColor: active ? colors.brandPrimary : colors.border,
                    flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
                  },
                ]}
              >
                {active && <Ionicons name="checkmark" size={16} color={colors.onBrandPrimary} />}
                <Text style={[typography.button, { color: active ? colors.onBrandPrimary : colors.onSurface }]}>
                  {labels[val]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      );
    }

    if (field_key === 'daytime_home_presence') {
      const items = ['rarely', 'some_hours', 'often'] as const;
      const labels = isIT ? PRESENCE_LABELS_IT : PRESENCE_LABELS_EN;
      return (
        <View style={styles.chipsWrap}>
          {items.map(val => {
            const active = selected === val;
            return (
              <Pressable
                key={val}
                onPress={() => { try { Haptics.selectionAsync(); } catch {} setSelected(val); }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary,
                    borderColor: active ? colors.brandPrimary : colors.border,
                  },
                ]}
              >
                <Text style={[typography.button, { color: active ? colors.onBrandPrimary : colors.onSurface }]}>
                  {labels[val]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      );
    }

    if (field_key === 'home_ventilation_habit') {
      const items = ['rarely', 'occasional', 'daily'] as const;
      const labels = isIT ? VENTILATION_LABELS_IT : VENTILATION_LABELS_EN;
      return (
        <View style={styles.chipsWrap}>
          {items.map(val => {
            const active = selected === val;
            return (
              <Pressable
                key={val}
                onPress={() => { try { Haptics.selectionAsync(); } catch {} setSelected(val); }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary,
                    borderColor: active ? colors.brandPrimary : colors.border,
                  },
                ]}
              >
                <Text style={[typography.button, { color: active ? colors.onBrandPrimary : colors.onSurface }]}>
                  {labels[val]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      );
    }

    if (field_key === 'heating_type') {
      const items = ['radiators', 'underfloor', 'fan_coil', 'air_only', 'other', 'unknown'] as const;
      const labels = isIT ? HEATING_LABELS_IT : HEATING_LABELS_EN;
      return (
        <View style={styles.chipsWrap}>
          {items.map(val => {
            const active = selected === val;
            return (
              <Pressable
                key={val}
                onPress={() => { try { Haptics.selectionAsync(); } catch {} setSelected(val); }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary,
                    borderColor: active ? colors.brandPrimary : colors.border,
                  },
                ]}
              >
                <Text style={[typography.button, { color: active ? colors.onBrandPrimary : colors.onSurface }]}>
                  {labels[val]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      );
    }

    if (field_key === 'winter_target_temp') {
      return (
        <View style={{ alignItems: 'center' }}>
          <View style={styles.stepperWrap}>
            <Pressable
              accessibilityLabel={isIT ? 'Diminuisci' : 'Decrease'}
              onPress={() => { if (temp > 16) { setTemp(temp - 1); try { Haptics.selectionAsync(); } catch {} } }}
              style={[styles.stepperBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
            >
              <Ionicons name="remove" size={28} color={colors.onSurface} />
            </Pressable>
            <View style={styles.stepperValueWrap}>
              <Text style={[typography.title, { color: colors.onSurface, fontSize: 48 }]}>{temp}°C</Text>
            </View>
            <Pressable
              accessibilityLabel={isIT ? 'Aumenta' : 'Increase'}
              onPress={() => { if (temp < 24) { setTemp(temp + 1); try { Haptics.selectionAsync(); } catch {} } }}
              style={[styles.stepperBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
            >
              <Ionicons name="add" size={28} color={colors.onSurface} />
            </Pressable>
          </View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: spacing.md }]}>
            {isIT ? 'Da 16 a 24 °C' : 'From 16 to 24 °C'}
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
            {isIT ? 'UNA DOMANDA VELOCE' : 'A QUICK QUESTION'}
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
          <Text style={[typography.button, { color: colors.onSurface }]}>
            {isIT ? 'Preferisco non dirlo' : "I'd rather not say"}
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
            <Text style={[typography.button, { color: canSave ? colors.onBrandPrimary : colors.onSurfaceTertiary }]}>
              {isIT ? 'Salva' : 'Save'}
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
    minWidth: 120, alignItems: 'center',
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
