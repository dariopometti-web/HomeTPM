import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, TextInput, Alert } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BlurView } from 'expo-blur';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Task, Appliance, Completion, Preferences, RobotType, localizedFrequencyLabel, translateTaskName, translateChecklistLabel, translatePresetStringList } from '@/src/api';
import { cancelForTask, scheduleForTask } from '@/src/notifications';
import { pickCompletionPhoto } from '@/src/utils/photo';
import { confirm } from '@/src/utils/confirm';
import { useSubscription } from '@/src/subscription-context';
import { Image } from 'expo-image';

export default function TaskDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors, dark } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [task, setTask] = useState<Task | null>(null);
  const [completions, setCompletions] = useState<Completion[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState('');
  const [tips, setTips] = useState<any>(null);
  const [tipsError, setTipsError] = useState<string | null>(null);
  const [tipsLoading, setTipsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [startedAt] = useState<number>(Date.now());
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [mode, setMode] = useState<'manual' | 'robot'>('manual');
  const [robots, setRobots] = useState<Appliance[]>([]);
  const [robotType, setRobotType] = useState<RobotType>('none');
  const [notFound, setNotFound] = useState(false);
  const { isPremium } = useSubscription();

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [t, c, apps, prefs] = await Promise.all([
        HomeTPM.task(id),
        HomeTPM.completions(id),
        HomeTPM.appliances(),
        HomeTPM.preferences().catch(() => null),
      ]);
      setTask(t); setCompletions(c);
      setRobots(apps.filter(a => a.category_key === 'robot_vacuum'));
      if (prefs) setRobotType((prefs.robot_type as RobotType) || 'none');
      setNotFound(false);
    } catch (e: any) {
      // Deep-linked or stale IDs must not crash — show a graceful empty state.
      if (e?.response?.status === 404) {
        setNotFound(true);
      } else {
        // Non-fatal transient error: leave the previous state as-is and
        // let the user tap "Riprova".
        setNotFound(true);
      }
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const toggle = (itemId: string) => {
    Haptics.selectionAsync();
    setChecked(prev => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId); else next.add(itemId);
      return next;
    });
  };

  const mandatoryIds = task?.checklist.filter(c => c.mandatory).map(c => c.id) ?? [];
  const canComplete = mandatoryIds.every(id => checked.has(id));
  const progress = task && task.checklist.length > 0 ? checked.size / task.checklist.length : 0;

  // Robot mode is offered when the task has a robot_capability that matches
  // the user's configured robot_type. We also keep a legacy fallback for tasks
  // seeded before June 2026 that only had a `key` but no `robot_capability`.
  const LEGACY_VACUUM_KEYS = new Set(['vacuum_living_room', 'vacuum_bedroom', 'vacuum_floor']);
  const LEGACY_MOP_KEYS = new Set(['mop_floors']);
  const taskCapability: 'vacuum' | 'mop' | null = task?.robot_capability
    ?? (task?.key && LEGACY_VACUUM_KEYS.has(task.key) ? 'vacuum'
      : task?.key && LEGACY_MOP_KEYS.has(task.key) ? 'mop' : null);
  const robotSupportsCapability = (
    (taskCapability === 'vacuum' && (robotType === 'vacuum' || robotType === 'vacuum_mop')) ||
    (taskCapability === 'mop' && robotType === 'vacuum_mop') ||
    // Extra fallback: if user hasn't set robot_type yet but has a robot_vacuum
    // appliance, still offer the toggle so onboarding progressively upgrades.
    (taskCapability !== null && robotType === 'none' && robots.length > 0)
  );
  const supportsRobotMode = !!taskCapability && robotSupportsCapability;

  const ROBOT_CHECKLIST: { id: string; labelKey: string; mandatory: boolean }[] = [
    { id: 'robot:lift_chairs', labelKey: 'tasks.robot_checklist.lift_chairs', mandatory: true },
    { id: 'robot:clear_floor', labelKey: 'tasks.robot_checklist.clear_floor', mandatory: true },
    { id: 'robot:clear_cables', labelKey: 'tasks.robot_checklist.clear_cables', mandatory: true },
    { id: 'robot:start_robot', labelKey: 'tasks.robot_checklist.start_robot', mandatory: true },
    { id: 'robot:spot_clean', labelKey: 'tasks.robot_checklist.spot_clean', mandatory: false },
    { id: 'robot:check_robot', labelKey: 'tasks.robot_checklist.check_robot', mandatory: false },
  ];

  const activeChecklist = supportsRobotMode && mode === 'robot'
    ? ROBOT_CHECKLIST.map(r => ({ id: r.id, label: t(r.labelKey), mandatory: r.mandatory, key: r.id }))
    : task?.checklist || [];

  const activeMandatoryIds = activeChecklist.filter(c => c.mandatory).map(c => c.id);
  const activeCanComplete = activeMandatoryIds.every(id => checked.has(id));
  const activeProgress = activeChecklist.length > 0 ? checked.size / activeChecklist.length : 0;

  // Reset checked when switching mode (different item ids).
  useEffect(() => {
    setChecked(new Set());
  }, [mode, task?.id]);

  const onComplete = async () => {
    if (!task || !activeCanComplete) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    setSaving(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      const minutes = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
      await HomeTPM.complete({
        task_id: task.id,
        time_spent_min: minutes,
        notes: notes || undefined,
        photo_base64: photo || undefined,
        completed_steps: Array.from(checked),
        mode: supportsRobotMode ? mode : undefined,
      });
      // Reschedule notifications on the new next_due — best effort.
      try {
        const fresh = await HomeTPM.task(task.id);
        await scheduleForTask(fresh);
      } catch {}
      router.back();
    } catch (e) {
      Alert.alert('Error', 'Could not save completion.');
    } finally {
      setSaving(false);
    }
  };

  const onPickPhoto = async () => {
    setPhotoBusy(true);
    try {
      const uri = await pickCompletionPhoto();
      if (uri) setPhoto(uri);
    } finally { setPhotoBusy(false); }
  };

  const fetchTips = async () => {
    if (!task) return;
    // Hard-guard: never call Claude for free users. Redirect to paywall.
    if (!isPremium) {
      Haptics.selectionAsync();
      router.push('/premium');
      return;
    }
    setTipsLoading(true);
    setTipsError(null);
    try {
      const data = await HomeTPM.aiTips({ task_id: task.id });
      setTips(data);
    } catch (e: any) {
      const detail = String(e?.response?.data?.detail || '').toLowerCase();
      const status = e?.response?.status;
      if (status === 402 || detail.includes('budget')) {
        setTipsError(t('tasks.ai_budget_error'));
      } else if (status === 401 || detail.includes('key')) {
        setTipsError(t('tasks.ai_key_error'));
      } else {
        setTipsError(t('tasks.ai_generic_error'));
      }
    } finally { setTipsLoading(false); }
  };

  const onDelete = async () => {
    if (!task) return;
    const ok = await confirm({
      title: t('tasks.delete_confirm_title'),
      message: t('tasks.delete_confirm_body'),
      confirmText: t('common.delete'),
      destructive: true,
    });
    if (!ok) return;
    try { await cancelForTask(task.id); } catch {}
    try {
      await HomeTPM.deleteTask(task.id);
      router.back();
    } catch (e) {
      Alert.alert(t('common.retry'));
    }
  };

  // FASE 2 — Postpone / Reschedule. A soft reschedule that pushes next_due
  // forward without creating a completion or hurting the health score.
  const [postponeBusy, setPostponeBusy] = useState(false);
  const applyPostpone = async (days: number) => {
    if (!task || postponeBusy) return;
    setPostponeBusy(true);
    Haptics.selectionAsync();
    try {
      const updated = await HomeTPM.postponeTask(task.id, { days });
      setTask(updated);
      // Reschedule notifications to the new due date.
      try { await scheduleForTask(updated); } catch {}
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      Alert.alert(t('common.retry'));
    } finally {
      setPostponeBusy(false);
    }
  };
  const onPostpone = () => {
    if (!task) return;
    // Actions localized separately so the labels reflect the current locale.
    Alert.alert(
      t('tasks.postpone_title'),
      t('tasks.postpone_body'),
      [
        { text: t('tasks.postpone_tomorrow'), onPress: () => applyPostpone(1) },
        { text: t('tasks.postpone_3_days'), onPress: () => applyPostpone(3) },
        { text: t('tasks.postpone_1_week'), onPress: () => applyPostpone(7) },
        { text: t('common.cancel'), style: 'cancel' },
      ],
      { cancelable: true },
    );
  };

  // FASE 3 — a "Plan it" action turns a suggestion-task into a live task
  // (is_suggestion=False). The user is telling us "yes, keep tracking this
  // one for real from now on". Health score starts counting it.
  const [planBusy, setPlanBusy] = useState(false);
  const onPlanSuggestion = async () => {
    if (!task || planBusy) return;
    setPlanBusy(true);
    Haptics.selectionAsync();
    try {
      const updated = await HomeTPM.updateTask(task.id, { is_suggestion: false });
      setTask(updated);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      Alert.alert(t('common.retry'));
    } finally {
      setPlanBusy(false);
    }
  };

  if (!task) {
    // Graceful 404 empty state: a stale deep-link or a task that has been
    // deleted must not crash the app.
    if (notFound) {
      return (
        <View style={[styles.center, { backgroundColor: colors.surface, padding: spacing.xl }]}>
          <Ionicons name="alert-circle-outline" size={48} color={colors.onSurfaceTertiary} />
          <Text style={{ color: colors.onSurface, fontWeight: '700', fontSize: 18, marginTop: spacing.md, textAlign: 'center' }}>
            {t('task.not_found_title', { defaultValue: 'Attività non disponibile' })}
          </Text>
          <Text style={{ color: colors.onSurfaceSecondary, marginTop: spacing.sm, textAlign: 'center' }}>
            {t('task.not_found_body', { defaultValue: "Questa attività è stata rimossa o non esiste." })}
          </Text>
          <Pressable
            onPress={() => router.back()}
            style={{ marginTop: spacing.xl, backgroundColor: colors.brandPrimary, paddingHorizontal: spacing.xl, paddingVertical: 12, borderRadius: radius.pill }}
          >
            <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>
              {t('common.back', { defaultValue: 'Indietro' })}
            </Text>
          </Pressable>
        </View>
      );
    }
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="task-detail">
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
        <View style={styles.header}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={styles.iconBtn}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Pressable testID="delete-btn" onPress={onDelete} style={styles.iconBtn}>
            <Ionicons name="trash-outline" size={22} color={colors.error} />
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 160 }}>
        <View style={[styles.iconLarge, { backgroundColor: colors.brandSecondary }]}>
          <Ionicons name={task.icon as any} size={30} color={colors.onBrandSecondary} />
        </View>
        <Text style={[styles.title, { color: colors.onSurface }]}>{translateTaskName(task)}</Text>
        <Text style={[styles.subtitle, { color: colors.onSurfaceTertiary }]}>
          {localizedFrequencyLabel(task.recurrence, task.frequency_label)} · {task.estimated_duration_min} min · {t(`tasks.difficulty_${task.difficulty}`)}
        </Text>

        {/* FASE 3 — Suggestion banner. Visible only for is_suggestion tasks.
            Tapping "Plan it" flips is_suggestion=false and starts counting it
            against the health score. */}
        {task.is_suggestion && (
          <View style={[styles.suggestionBanner, { backgroundColor: colors.brandSecondary, borderColor: colors.brandPrimary + '40' }]}>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="bulb-outline" size={14} color={colors.brandPrimary} />
                <Text style={{ color: colors.brandPrimary, fontWeight: '700', fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase' }}>
                  {t('appliance.suggestion_badge', { defaultValue: 'Suggested' })}
                </Text>
              </View>
              <Text style={{ color: colors.onBrandSecondary, fontSize: 13 }}>
                {t('tasks.suggestion_body', { defaultValue: 'Not tracked in your Health score yet. Add it to plan when it makes sense for you.' })}
              </Text>
            </View>
            <Pressable
              testID="plan-it-btn"
              onPress={onPlanSuggestion}
              disabled={planBusy}
              style={({ pressed }) => [
                styles.planCta,
                { backgroundColor: colors.brandPrimary, opacity: pressed || planBusy ? 0.85 : 1 },
              ]}
            >
              {planBusy ? (
                <ActivityIndicator size="small" color={colors.onBrandPrimary} />
              ) : (
                <>
                  <Ionicons name="calendar" size={14} color={colors.onBrandPrimary} />
                  <Text style={{ color: colors.onBrandPrimary, fontWeight: '700', fontSize: 13 }}>
                    {t('appliance.plan_it_cta', { defaultValue: 'Plan it' })}
                  </Text>
                </>
              )}
            </Pressable>
          </View>
        )}

        {/* Postpone / Reschedule row — soft rescheduling that doesn't hurt the
            health score. Three quick chips + one custom. */}
        <View style={styles.postponeRow}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
            <Ionicons name="time-outline" size={14} color={colors.onSurfaceTertiary} />
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, flex: 1 }} numberOfLines={1}>
              {t('tasks.next_due_label')}: {new Date(task.next_due).toLocaleDateString()}
            </Text>
          </View>
          <Pressable
            testID="postpone-btn"
            onPress={onPostpone}
            disabled={postponeBusy}
            style={({ pressed }) => [
              styles.postponeChip,
              { backgroundColor: colors.surfaceSecondary, opacity: pressed || postponeBusy ? 0.7 : 1 },
            ]}
          >
            {postponeBusy ? (
              <ActivityIndicator size="small" color={colors.brandPrimary} />
            ) : (
              <>
                <Ionicons name="calendar-outline" size={14} color={colors.brandPrimary} />
                <Text style={{ color: colors.brandPrimary, fontWeight: '600', fontSize: 13 }}>
                  {t('tasks.postpone_cta')}
                </Text>
              </>
            )}
          </Pressable>
        </View>

        {/* Mode selector — visible only if the task supports robot mode and a robot is present */}
        {supportsRobotMode && (
          <View style={{ marginTop: spacing.xl }}>
            <Text style={[styles.section, { color: colors.onSurface, marginTop: 0 }]}>
              {t('tasks.mode_selector_title')}
            </Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginBottom: spacing.md }}>
              {t('tasks.mode_helper', { appliance: robots[0]?.name || t('appliance.categories.robot_vacuum') })}
            </Text>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              {(['manual', 'robot'] as const).map(m => {
                const active = mode === m;
                return (
                  <Pressable
                    key={m}
                    testID={`mode-${m}`}
                    onPress={() => { Haptics.selectionAsync(); setMode(m); }}
                    style={[styles.modeChip, { backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}
                  >
                    <Ionicons
                      name={m === 'robot' ? 'hardware-chip-outline' : 'hand-left-outline'}
                      size={16}
                      color={active ? colors.onBrandPrimary : colors.onSurface}
                    />
                    <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurface, fontWeight: '600' }}>
                      {t(m === 'robot' ? 'tasks.mode_robot' : 'tasks.mode_manual')}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        {/* Progress */}
        <View style={{ marginTop: spacing.xl }}>
          <View style={[styles.progressBar, { backgroundColor: colors.surfaceTertiary }]}>
            <View style={[styles.progressFill, { width: `${Math.round(activeProgress * 100)}%`, backgroundColor: colors.brandPrimary }]} />
          </View>
          <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.sm, fontSize: 12 }}>
            {t('tasks.steps_progress', { done: checked.size, total: activeChecklist.length })}
          </Text>
        </View>

        {/* Checklist */}
        <Text style={[styles.section, { color: colors.onSurface }]}>{t('tasks.checklist')}</Text>
        {activeChecklist.length === 0 && <Text style={{ color: colors.onSurfaceTertiary }}>{t('tasks.no_checklist')}</Text>}
        {activeChecklist.map(item => {
          const isOn = checked.has(item.id);
          return (
            <Pressable
              key={item.id}
              testID={`checklist-${item.id}`}
              onPress={() => toggle(item.id)}
              style={[styles.checkRow, { backgroundColor: colors.surfaceSecondary }]}
            >
              <View style={[styles.checkbox, { borderColor: isOn ? colors.brandPrimary : colors.borderStrong, backgroundColor: isOn ? colors.brandPrimary : 'transparent' }]}>
                {isOn && <Ionicons name="checkmark" size={16} color={colors.onBrandPrimary} />}
              </View>
              <Text style={[styles.checkLabel, { color: colors.onSurface, textDecorationLine: isOn ? 'line-through' : 'none', opacity: isOn ? 0.6 : 1 }]}>
                {item.key ? translateChecklistLabel(task.key, item as any) : ((item as any).label || '')}
              </Text>
              {!item.mandatory && <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11 }}>{t('common.optional')}</Text>}
            </Pressable>
          );
        })}

        {/* FASE 4 — Complete All shortcut. Appears when the checklist has 2+
            items and NOT everything is already checked. Ticks all items in
            one tap; the user still confirms the completion with the sticky
            CTA below, so this is a UX accelerator, not an auto-complete. */}
        {activeChecklist.length >= 2 && checked.size < activeChecklist.length && (
          <Pressable
            testID="check-all-btn"
            onPress={() => {
              Haptics.selectionAsync();
              setChecked(new Set(activeChecklist.map(c => c.id)));
            }}
            style={({ pressed }) => [
              styles.checkAllBtn,
              { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Ionicons name="checkmark-done" size={16} color={colors.brandPrimary} />
            <Text style={{ color: colors.brandPrimary, fontWeight: '600', fontSize: 14 }}>
              {t('tasks.check_all_cta', { count: activeChecklist.length - checked.size, defaultValue: `Check all remaining (${activeChecklist.length - checked.size})` })}
            </Text>
          </Pressable>
        )}

        {/* Products & Tools */}
        {(() => { const arr = translatePresetStringList(task, 'products', task.products); return arr.length > 0 ? (
          <>
            <Text style={[styles.section, { color: colors.onSurface }]}>{t('tasks.products')}</Text>
            <View style={styles.chipRow}>
              {arr.map((p, i) => <View key={i} style={[styles.pill, { backgroundColor: colors.brandSecondary }]}><Text style={{ color: colors.onBrandSecondary, fontSize: 13, fontWeight: '500' }}>{p}</Text></View>)}
            </View>
          </>
        ) : null; })()}
        {(() => { const arr = translatePresetStringList(task, 'tools', task.tools); return arr.length > 0 ? (
          <>
            <Text style={[styles.section, { color: colors.onSurface }]}>{t('tasks.tools')}</Text>
            <View style={styles.chipRow}>
              {arr.map((p, i) => <View key={i} style={[styles.pill, { backgroundColor: colors.surfaceSecondary }]}><Text style={{ color: colors.onSurface, fontSize: 13, fontWeight: '500' }}>{p}</Text></View>)}
            </View>
          </>
        ) : null; })()}
        {(() => { const arr = translatePresetStringList(task, 'safety_tips', task.safety_tips); return arr.length > 0 ? (
          <>
            <Text style={[styles.section, { color: colors.onSurface }]}>{t('tasks.safety')}</Text>
            {arr.map((tip, i) => (
              <View key={i} style={styles.tipRow}>
                <Ionicons name="shield-checkmark-outline" size={16} color={colors.warning} />
                <Text style={{ color: colors.onSurfaceSecondary, flex: 1, fontSize: 14 }}>{tip}</Text>
              </View>
            ))}
          </>
        ) : null; })()}

        {/* AI Assistant — visible to everyone as a discoverability
            surface. Execution is gated: free users tap the button and
            land straight on the paywall (no Claude/AI call is made). */}
        <View style={[styles.aiBlock, { backgroundColor: colors.surfaceSecondary }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Ionicons name="sparkles" size={18} color={colors.brandPrimary} />
            <Text style={{ color: colors.onSurface, fontSize: 16, fontWeight: '700' }}>
              {t('tasks.ai_assistant_title')}
            </Text>
            {!isPremium && (
              <View style={[styles.proBadge, { backgroundColor: colors.brandPrimary + '18' }]}>
                <Text style={{ color: colors.brandPrimary, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 }}>PRO</Text>
              </View>
            )}
          </View>
          <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13, marginTop: 4 }}>
            {isPremium
              ? t('tasks.ai_assistant_body')
              : t('tasks.ai_assistant_teaser', { defaultValue: 'Get intelligent, room-aware suggestions for this task.' })}
          </Text>
          <Pressable
            testID="ai-tips-btn"
            onPress={fetchTips}
            style={({ pressed }) => [
              styles.aiBtn,
              {
                backgroundColor: isPremium ? colors.brandPrimary : colors.surface,
                borderWidth: isPremium ? 0 : StyleSheet.hairlineWidth,
                borderColor: colors.brandPrimary,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            {tipsLoading ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {!isPremium && <Ionicons name="lock-closed" size={14} color={colors.brandPrimary} />}
                <Text style={{
                  color: isPremium ? colors.onBrandPrimary : colors.brandPrimary,
                  fontWeight: '700',
                }}>
                  {!isPremium
                    ? t('tasks.ai_unlock_cta', { defaultValue: 'Unlock with Premium' })
                    : (tips ? t('tasks.ai_refresh_tips') : t('tasks.ai_get_tips'))}
                </Text>
              </View>
            )}
          </Pressable>
          {tipsError && (
            <View style={{ marginTop: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.error }} testID="ai-tips-error">
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
                <Ionicons name="alert-circle" size={18} color={colors.error} style={{ marginTop: 1 }} />
                <Text style={{ color: colors.onSurface, fontSize: 13, flex: 1 }}>{tipsError}</Text>
              </View>
            </View>
          )}
          {tips && (
            <View style={{ marginTop: spacing.md, gap: spacing.sm }} testID="ai-tips-content">
              {!!tips.detergent && <TipRow colors={colors} icon="flask-outline" label={t('tasks.detergent_label')} value={tips.detergent} />}
              {!!tips.equipment && <TipRow colors={colors} icon="construct-outline" label={t('tasks.equipment_label')} value={tips.equipment} />}
              {!!tips.estimated_time && <TipRow colors={colors} icon="time-outline" label={t('tasks.time_label')} value={tips.estimated_time} />}
              {(tips.tips || []).map((tp: string, i: number) => <TipRow key={`t${i}`} colors={colors} icon="bulb-outline" label={t('tasks.tip_label')} value={tp} />)}
              {(tips.mistakes || []).map((tp: string, i: number) => <TipRow key={`m${i}`} colors={colors} icon="close-circle-outline" label={t('tasks.avoid_label')} value={tp} tone={colors.error} />)}
            </View>
          )}
        </View>

        {/* Notes */}
        <Text style={[styles.section, { color: colors.onSurface }]}>{t('tasks.notes')}</Text>
        <TextInput
          testID="notes-input"
          value={notes}
          onChangeText={setNotes}
          placeholder={t('tasks.notes_placeholder')}
          placeholderTextColor={colors.onSurfaceTertiary}
          multiline
          style={[styles.notes, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
        />

        {/* Optional completion photo */}
        <Text style={[styles.section, { color: colors.onSurface }]}>
          {t('tasks.completion_photo')} <Text style={{ color: colors.onSurfaceTertiary, fontWeight: '400', fontSize: 13 }}>· {t('common.optional')}</Text>
        </Text>
        {photo ? (
          <View testID="completion-photo-preview" style={[styles.photoPreview, { backgroundColor: colors.surfaceSecondary }]}>
            <Image source={{ uri: photo }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
            <Pressable
              testID="remove-photo-btn"
              onPress={() => setPhoto(null)}
              style={[styles.photoRemove, { backgroundColor: colors.surface }]}
            >
              <Ionicons name="close" size={16} color={colors.onSurface} />
            </Pressable>
          </View>
        ) : (
          <Pressable
            testID="pick-photo-btn"
            onPress={onPickPhoto}
            disabled={photoBusy}
            style={({ pressed }) => [styles.photoCta, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border, opacity: pressed ? 0.85 : 1 }]}
          >
            {photoBusy ? <ActivityIndicator color={colors.brandPrimary} /> : (
              <>
                <Ionicons name="camera-outline" size={18} color={colors.brandPrimary} />
                <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('tasks.add_photo')}</Text>
              </>
            )}
          </Pressable>
        )}

        {/* History */}
        <Text style={[styles.section, { color: colors.onSurface }]}>{t('tasks.history')}</Text>
        {completions.length === 0 && <Text style={{ color: colors.onSurfaceTertiary }}>{t('tasks.no_history')}</Text>}
        {completions.map(c => (
          <View key={c.id} style={[styles.historyRow, { backgroundColor: colors.surfaceSecondary }]}>
            <Ionicons name="checkmark-circle" size={18} color={colors.brandPrimary} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{new Date(c.completed_at).toLocaleString()}</Text>
              {!!c.mode && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
                  <Ionicons name={c.mode === 'robot' ? 'hardware-chip-outline' : 'hand-left-outline'} size={12} color={colors.brandPrimary} />
                  <Text style={{ color: colors.brandPrimary, fontSize: 11, fontWeight: '600' }}>
                    {c.mode === 'robot' ? t('tasks.history_mode_robot') : t('tasks.history_mode_manual')}
                  </Text>
                </View>
              )}
              {!!c.time_spent_min && <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>{t('insights.minutes_short', { n: c.time_spent_min })}</Text>}
              {!!c.notes && <Text style={{ color: colors.onSurfaceSecondary, fontSize: 13, marginTop: 4 }}>{c.notes}</Text>}
              {!!c.photo_base64 && (
                <View style={styles.historyPhoto}>
                  <Image source={{ uri: c.photo_base64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
                </View>
              )}
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Sticky complete CTA */}
      <BlurView intensity={dark ? 40 : 60} tint={dark ? 'dark' : 'light'} style={[styles.ctaWrap, { paddingBottom: spacing.md + insets.bottom }]}>
        <Pressable
          testID="complete-btn"
          disabled={!activeCanComplete || saving}
          onPress={onComplete}
          style={({ pressed }) => [
            styles.cta,
            {
              backgroundColor: activeCanComplete ? colors.brandPrimary : colors.surfaceTertiary,
              opacity: pressed ? 0.9 : 1,
            },
          ]}
        >
          {saving ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
            <>
              <Ionicons name="checkmark-done" size={20} color={activeCanComplete ? colors.onBrandPrimary : colors.onSurfaceTertiary} />
              <Text style={{ color: activeCanComplete ? colors.onBrandPrimary : colors.onSurfaceTertiary, fontWeight: '700', fontSize: 16 }}>
                {activeCanComplete
                  ? t('tasks.complete_task')
                  : (() => {
                      const n = activeMandatoryIds.filter(m => !checked.has(m)).length;
                      return n === 1 ? t('tasks.steps_left_one', { count: n }) : t('tasks.steps_left_other', { count: n });
                    })()}
              </Text>
            </>
          )}
        </Pressable>
      </BlurView>
    </View>
  );
}

function TipRow({ colors, icon, label, value, tone }: { colors: any; icon: any; label: string; value: string; tone?: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
      <Ionicons name={icon} size={16} color={tone ?? colors.brandPrimary} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase' }}>{label}</Text>
        <Text style={{ color: colors.onSurface, fontSize: 14, marginTop: 1 }}>{value}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  iconBtn: { padding: spacing.sm },
  iconLarge: { width: 56, height: 56, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', marginTop: spacing.sm },
  title: { fontSize: 32, fontWeight: '700', marginTop: spacing.md, letterSpacing: -0.6 },
  subtitle: { fontSize: 14, marginTop: 4 },
  section: { fontSize: 16, fontWeight: '700', marginTop: spacing.xl, marginBottom: spacing.sm, letterSpacing: -0.2 },
  progressBar: { height: 6, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, marginBottom: spacing.sm },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  checkLabel: { flex: 1, fontSize: 15 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pill: { paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.pill },
  tipRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', marginTop: spacing.sm },
  aiBlock: { padding: spacing.lg, borderRadius: radius.md, marginTop: spacing.xl },
  aiBtn: { marginTop: spacing.md, paddingVertical: 12, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  proBadge: {
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6,
    marginLeft: 'auto',
  },
  notes: { minHeight: 80, borderRadius: radius.md, padding: spacing.md, fontSize: 15, textAlignVertical: 'top' },
  photoCta: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderStyle: 'dashed' },
  photoPreview: { height: 200, borderRadius: radius.md, overflow: 'hidden' },
  photoRemove: { position: 'absolute', top: 8, right: 8, width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  historyPhoto: { marginTop: spacing.sm, height: 120, borderRadius: radius.sm, overflow: 'hidden' },
  modeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.md, paddingVertical: 10, borderRadius: radius.pill, borderWidth: 1, flex: 1, justifyContent: 'center' },
  postponeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  postponeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radius.pill },
  suggestionBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, marginTop: spacing.md, borderWidth: 1 },
  planCta: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.md, paddingVertical: 10, borderRadius: radius.pill },
  checkAllBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: radius.pill, marginTop: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderStyle: 'dashed', borderColor: 'rgba(120,120,120,0.3)' },
  historyRow: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, marginBottom: spacing.sm },
  ctaWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.xl, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(120,120,120,0.2)' },
  cta: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', paddingVertical: 16, borderRadius: radius.md },
});
