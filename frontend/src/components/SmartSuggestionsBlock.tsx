/**
 * SmartSuggestionsBlock — Opzione 2 · BLOCCO D · June 2026
 * =========================================================
 *
 * Renders the deterministic Smart Suggestions produced by the backend
 * rule engine (`POST /api/suggestions/refresh`) as a compact, horizontal
 * carousel of dismissible cards on the Home screen.
 *
 * Design invariants:
 *  - A Suggestion is NEVER shown like an overdue Task or a Today item.
 *    Visual style is friendly-advisory (grouped hint, calm palette,
 *    "Dismiss" pill), never alarming.
 *  - The block is TOTALLY separate from `WeatherAdviceBlock` (which is
 *    the Premium AI Daily Advice — Claude-driven, unrelated). No fusion.
 *  - Zero LLM invocation. The refresh endpoint is deterministic.
 *  - Suggestions do NOT influence Health Score or notifications.
 *
 * Refresh strategy:
 *  - On mount: `refreshSuggestions()` runs the engine ONCE (rate-limited
 *    at the engine layer via cooldown_days per key).
 *  - On subsequent focus: `listSuggestions()` (read-only, no engine).
 *    A time-based throttle of 15 minutes governs when the engine is
 *    re-triggered — otherwise consecutive focus events just re-list.
 *  - Pull-to-refresh on the Home ScrollView is honoured by parent; this
 *    component does not own a RefreshControl.
 *
 * Empty / loading / error:
 *  - Empty: renders NOTHING (hides the block entirely).
 *  - Loading (first mount): renders NOTHING (silent, avoids UI flash).
 *  - Error: renders NOTHING (silent failure, logs to console).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Modal, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from 'expo-router';

import { spacing, radius, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Suggestion, RecurrenceRule } from '@/src/api';

// How long to trust the last engine refresh before re-triggering it on
// focus. Read-only listing (which is cheap) still happens on every focus.
const ENGINE_REFRESH_TTL_MS = 15 * 60 * 1000;

// Maximum number of cards rendered at once. The carousel scrolls
// horizontally, so more than 5 is visually noisy and dilutes attention.
const MAX_VISIBLE = 5;

// Category → icon fallback if the suggestion doesn't ship its own.
const CATEGORY_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  cleaning: 'sparkles-outline',
  maintenance: 'cog-outline',
  inspection: 'search-outline',
  seasonal: 'sunny-outline',
  weather: 'cloud-outline',
  energy: 'flash-outline',
  health: 'leaf-outline',
  safety: 'shield-checkmark-outline',
};

export default function SmartSuggestionsBlock() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [items, setItems] = useState<Suggestion[]>([]);
  const [dismissingIds, setDismissingIds] = useState<Set<string>>(new Set());
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [scheduling, setScheduling] = useState<Suggestion | null>(null);
  const lastEngineRun = useRef<number>(0);

  const loadFromEngine = useCallback(async () => {
    try {
      const r = await HomeTPM.refreshSuggestions();
      lastEngineRun.current = Date.now();
      setItems(r.suggestions || []);
    } catch (e) {
      // Silent failure — the Home should not degrade if the engine hiccups.
      console.log('[SmartSuggestions] refresh error', e);
    } finally {
      setInitialLoaded(true);
    }
  }, []);

  const loadFromDb = useCallback(async () => {
    try {
      const r = await HomeTPM.listSuggestions('active', MAX_VISIBLE * 2);
      setItems(r.suggestions || []);
    } catch (e) {
      console.log('[SmartSuggestions] list error', e);
    } finally {
      setInitialLoaded(true);
    }
  }, []);

  // First mount: full engine refresh so the user sees fresh content.
  useEffect(() => {
    loadFromEngine();
  }, [loadFromEngine]);

  // Subsequent focus: cheap list, unless the engine TTL expired.
  useFocusEffect(
    useCallback(() => {
      if (!initialLoaded) return;
      const stale = Date.now() - lastEngineRun.current > ENGINE_REFRESH_TTL_MS;
      if (stale) {
        loadFromEngine();
      } else {
        loadFromDb();
      }
    }, [initialLoaded, loadFromEngine, loadFromDb]),
  );

  const onDismiss = useCallback(async (suggestion: Suggestion) => {
    // Optimistic dismiss with rollback on failure.
    //
    // BLOCCO F hardening: previously we hid the card optimistically and
    // logged a silent error on failure — the card would then mysteriously
    // reappear on the next engine refresh without any user-visible feedback.
    // Now, on API error we roll the card back into view AND surface a
    // discreet alert so the user knows the action didn't stick.
    Haptics.selectionAsync();
    setDismissingIds(prev => {
      const next = new Set(prev);
      next.add(suggestion.id);
      return next;
    });
    // Preserve the previous position so a rollback restores the same order.
    const previousItems = items;
    setItems(prev => prev.filter(s => s.id !== suggestion.id));
    try {
      await HomeTPM.dismissSuggestion(suggestion.id);
    } catch (e) {
      console.log('[SmartSuggestions] dismiss error', e);
      // Rollback: put the card back exactly where it was.
      setItems(previousItems);
      Alert.alert(
        t('home.smart_suggestions_dismiss_error_title', { defaultValue: "Couldn't dismiss" }),
        t('home.smart_suggestions_dismiss_error_body', { defaultValue: 'Please try again in a moment.' }),
      );
    } finally {
      setDismissingIds(prev => {
        const next = new Set(prev);
        next.delete(suggestion.id);
        return next;
      });
    }
  }, [items, t]);

  const onSchedule = useCallback((suggestion: Suggestion) => {
    Haptics.selectionAsync();
    setScheduling(suggestion);
  }, []);

  const onScheduleConfirmed = useCallback((scheduledSuggestion: Suggestion) => {
    // Remove the scheduled suggestion from the visible carousel — the
    // linked Task now owns its lifecycle. No app refresh needed: the
    // parent Home reloads dashboard/tasks on next focus via useFocusEffect.
    setItems(prev => prev.filter(s => s.id !== scheduledSuggestion.id));
    setScheduling(null);
  }, []);

  const visible = items.slice(0, MAX_VISIBLE);

  // Empty & loading state → render nothing (silent, no UI clutter).
  if (!initialLoaded || visible.length === 0) return null;

  return (
    <View style={{ marginTop: spacing.xxl, paddingHorizontal: spacing.xl }} testID="smart-suggestions-block">
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
            {t('home.smart_suggestions_title', { defaultValue: 'Smart suggestions' })}
          </Text>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]}>
            {t('home.smart_suggestions_subtitle', { defaultValue: 'Little nudges from HomeTPM — not tasks.' })}
          </Text>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.carousel}
        style={{ marginTop: spacing.md }}
      >
        {visible.map(s => (
          <SuggestionCard
            key={s.id}
            suggestion={s}
            dismissing={dismissingIds.has(s.id)}
            onDismiss={onDismiss}
            onSchedule={onSchedule}
          />
        ))}
      </ScrollView>

      <ScheduleSuggestionModal
        suggestion={scheduling}
        onClose={() => setScheduling(null)}
        onScheduled={onScheduleConfirmed}
      />
    </View>
  );
}

function SuggestionCard({
  suggestion,
  dismissing,
  onDismiss,
  onSchedule,
}: {
  suggestion: Suggestion;
  dismissing: boolean;
  onDismiss: (s: Suggestion) => void;
  onSchedule: (s: Suggestion) => void;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();

  const title = t(`suggestions.${suggestion.key}.title`, { defaultValue: suggestion.title });
  // B7 Consumer 6 — heating_pre_winter_check carries an optional
  // `context.heating_variant` set by the backend when the user
  // answered the heating-distribution question. Prefer the specialised
  // body variant; fall back cleanly to the generic body if the variant
  // key is missing from the locale (older bundle) or the user has not
  // answered yet.
  const ctxSnap: Record<string, any> = (suggestion as any).context || {};
  const variantKey: string | undefined = typeof ctxSnap.heating_variant === 'string'
    ? ctxSnap.heating_variant
    : undefined;
  const bodyFromVariant = variantKey
    ? t(`suggestions.${suggestion.key}.body_${variantKey}`, { defaultValue: '' })
    : '';
  const body = (variantKey && bodyFromVariant)
    ? bodyFromVariant
    : t(`suggestions.${suggestion.key}.body`, { defaultValue: suggestion.body });

  const iconName =
    (suggestion.icon as any) ||
    CATEGORY_ICON[suggestion.category] ||
    'bulb-outline';

  const isHigh = suggestion.priority === 'high';

  return (
    <View
      testID={`smart-suggestion-card-${suggestion.key}`}
      style={[
        styles.card,
        {
          backgroundColor: colors.surfaceSecondary,
          borderColor: isHigh ? colors.brandPrimary + '40' : colors.border,
          opacity: dismissing ? 0.5 : 1,
        },
        shadows.soft,
      ]}
    >
      <View style={styles.cardHeaderRow}>
        <View style={[styles.iconWrap, { backgroundColor: colors.brandSecondary }]}>
          <Ionicons name={iconName as any} size={18} color={colors.onBrandSecondary} />
        </View>
        <Pressable
          testID={`smart-suggestion-dismiss-${suggestion.key}`}
          onPress={() => onDismiss(suggestion)}
          hitSlop={10}
          style={styles.dismissBtn}
          accessibilityRole="button"
          accessibilityLabel={t('home.smart_suggestions_dismiss', { defaultValue: 'Dismiss' })}
        >
          <Ionicons name="close" size={16} color={colors.onSurfaceTertiary} />
        </Pressable>
      </View>

      <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: spacing.sm }]} numberOfLines={2}>
        {title}
      </Text>
      <Text style={[typography.caption, { color: colors.onSurfaceSecondary, marginTop: 4 }]} numberOfLines={3}>
        {body}
      </Text>

      {/* BLOCCO E · discreet "Schedule" CTA that opens a bottom sheet where
          the user reviews & confirms the recurrence before the Task is
          actually created.

          BLOCCO F hardening: the CTA is gated by the explicit
          `schedulable` flag on the Suggestion, NOT by the presence of
          `scheduling_hint`. `scheduling_hint` is only a *proposal* for
          the pre-filled recurrence; if it's absent the modal still opens
          with a weekly default the user can change. Ephemeral rules
          (air-out, AQI stay-indoors) set schedulable=false and hide the
          CTA entirely. Legacy docs without the field default to true. */}
      {suggestion.schedulable !== false ? (
        <Pressable
          testID={`smart-suggestion-schedule-${suggestion.key}`}
          onPress={() => onSchedule(suggestion)}
          hitSlop={8}
          style={[styles.scheduleBtn, { borderColor: colors.brandPrimary + '55' }]}
          accessibilityRole="button"
          accessibilityLabel={t('home.smart_suggestions_schedule', { defaultValue: 'Schedule' })}
        >
          <Ionicons name="calendar-outline" size={13} color={colors.brandPrimary} />
          <Text style={{ color: colors.brandPrimary, fontWeight: '700', fontSize: 12, marginLeft: 4 }}>
            {t('home.smart_suggestions_schedule', { defaultValue: 'Schedule' })}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// ScheduleSuggestionModal — bottom sheet that lets the user confirm/override
// the recurrence before the Task is created. Sends POST /suggestions/{id}/schedule.
// ---------------------------------------------------------------------------

const FREQ_OPTIONS: Array<{ key: string; recurrence: RecurrenceRule; i18n: string }> = [
  { key: 'daily', recurrence: { frequency: 'daily', interval: 1 }, i18n: 'home.schedule_freq_daily' },
  { key: 'weekly', recurrence: { frequency: 'weekly', interval: 1 }, i18n: 'home.schedule_freq_weekly' },
  { key: 'biweekly', recurrence: { frequency: 'custom_days', interval: 14 }, i18n: 'home.schedule_freq_biweekly' },
  { key: 'monthly', recurrence: { frequency: 'monthly', interval: 1 }, i18n: 'home.schedule_freq_monthly' },
  { key: 'quarterly', recurrence: { frequency: 'monthly', interval: 3 }, i18n: 'home.schedule_freq_quarterly' },
];

function matchFreqKey(rec: RecurrenceRule | null | undefined): string {
  if (!rec) return 'weekly';
  for (const opt of FREQ_OPTIONS) {
    if (opt.recurrence.frequency === rec.frequency && opt.recurrence.interval === rec.interval) {
      return opt.key;
    }
  }
  return 'weekly';
}

function ScheduleSuggestionModal({
  suggestion,
  onClose,
  onScheduled,
}: {
  suggestion: Suggestion | null;
  onClose: () => void;
  onScheduled: (s: Suggestion) => void;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [selectedFreq, setSelectedFreq] = useState<string>('weekly');
  const [busy, setBusy] = useState(false);
  // Guard against double-tap: track a monotonic submission token so a
  // second tap while the first request is in flight is silently ignored.
  const submittingRef = useRef(false);

  useEffect(() => {
    if (suggestion) {
      setSelectedFreq(matchFreqKey(suggestion.scheduling_hint));
      submittingRef.current = false;
    }
  }, [suggestion]);

  const onConfirm = useCallback(async () => {
    if (!suggestion || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const opt = FREQ_OPTIONS.find(o => o.key === selectedFreq) || FREQ_OPTIONS[1];
      const r = await HomeTPM.scheduleSuggestion(suggestion.id, {
        recurrence: opt.recurrence,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onScheduled(r.suggestion);
    } catch (e) {
      submittingRef.current = false;
      Alert.alert(t('home.schedule_error', { defaultValue: "Couldn't schedule this. Please try again." }));
    } finally {
      setBusy(false);
    }
  }, [suggestion, selectedFreq, onScheduled, t]);

  if (!suggestion) return null;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.modalCard, { backgroundColor: colors.surface }]}>
          <View style={styles.grabber} />
          <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: spacing.xl * 2 }} keyboardShouldPersistTaps="handled">
            <Text style={[typography.emphasized, { color: colors.onSurface, fontSize: 18 }]}>
              {t('home.schedule_title', { defaultValue: 'Schedule this suggestion' })}
            </Text>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 4 }]}>
              {t('home.schedule_subtitle', { defaultValue: 'Add it to your tasks with your preferred frequency.' })}
            </Text>

            {/* Suggestion preview */}
            <View style={[styles.previewBox, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
              <Text style={[typography.emphasized, { color: colors.onSurface }]} numberOfLines={2}>
                {t(`suggestions.${suggestion.key}.title`, { defaultValue: suggestion.title })}
              </Text>
            </View>

            <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginTop: spacing.lg, marginBottom: spacing.sm }]}>
              {t('home.schedule_frequency', { defaultValue: 'Frequency' })}
            </Text>

            <View style={{ gap: spacing.sm }}>
              {FREQ_OPTIONS.map(opt => {
                const active = opt.key === selectedFreq;
                return (
                  <Pressable
                    key={opt.key}
                    testID={`schedule-freq-${opt.key}`}
                    onPress={() => { Haptics.selectionAsync(); setSelectedFreq(opt.key); }}
                    style={[
                      styles.freqRow,
                      {
                        backgroundColor: active ? colors.brandPrimary + '15' : colors.surfaceSecondary,
                        borderColor: active ? colors.brandPrimary : colors.border,
                      },
                    ]}
                  >
                    <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={18} color={active ? colors.brandPrimary : colors.onSurfaceTertiary} />
                    <Text style={{ color: colors.onSurface, fontWeight: '600', marginLeft: 8 }}>
                      {t(opt.i18n)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Pressable
              testID="schedule-confirm-btn"
              onPress={onConfirm}
              disabled={busy}
              style={[styles.confirmBtn, { backgroundColor: colors.brandPrimary, opacity: busy ? 0.6 : 1 }]}
            >
              {busy
                ? <ActivityIndicator size="small" color={colors.onBrandPrimary} />
                : <Text style={{ color: colors.onBrandPrimary, fontWeight: '800' }}>{t('home.schedule_confirm', { defaultValue: 'Confirm' })}</Text>}
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  carousel: { gap: spacing.md, paddingRight: spacing.xl, paddingBottom: 4 },
  card: {
    width: 260,
    minHeight: 130,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.04)',
  },
  scheduleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: spacing.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalCard: { borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(0,0,0,0.15)', marginTop: 8 },
  previewBox: { marginTop: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1 },
  freqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  confirmBtn: {
    marginTop: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 999,
  },
});
