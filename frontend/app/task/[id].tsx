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
import { HomePM, Task, Completion, localizedFrequencyLabel, translateTaskName, translateChecklistLabel, translatePresetStringList } from '@/src/api';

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

  const load = useCallback(async () => {
    if (!id) return;
    const [t, c] = await Promise.all([HomePM.task(id), HomePM.completions(id)]);
    setTask(t); setCompletions(c);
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

  const onComplete = async () => {
    if (!task || !canComplete) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    setSaving(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      const minutes = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
      await HomePM.complete({
        task_id: task.id,
        time_spent_min: minutes,
        notes: notes || undefined,
        completed_steps: Array.from(checked),
      });
      router.back();
    } catch (e) {
      Alert.alert('Error', 'Could not save completion.');
    } finally {
      setSaving(false);
    }
  };

  const fetchTips = async () => {
    if (!task) return;
    setTipsLoading(true);
    setTipsError(null);
    try {
      const data = await HomePM.aiTips({ task_id: task.id });
      setTips(data);
    } catch (e: any) {
      const msg = String(e?.response?.data?.detail || e?.message || '');
      if (msg.toLowerCase().includes('budget')) {
        setTipsError(t('tasks.ai_budget_error'));
      } else {
        setTipsError(t('tasks.ai_generic_error'));
      }
    } finally { setTipsLoading(false); }
  };

  const onDelete = () => {
    if (!task) return;
    Alert.alert(t('tasks.delete_confirm_title'), t('tasks.delete_confirm_body'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: async () => { await HomePM.deleteTask(task.id); router.back(); } },
    ]);
  };

  if (!task) {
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

        {/* Progress */}
        <View style={{ marginTop: spacing.xl }}>
          <View style={[styles.progressBar, { backgroundColor: colors.surfaceTertiary }]}>
            <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: colors.brandPrimary }]} />
          </View>
          <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.sm, fontSize: 12 }}>
            {t('tasks.steps_progress', { done: checked.size, total: task.checklist.length })}
          </Text>
        </View>

        {/* Checklist */}
        <Text style={[styles.section, { color: colors.onSurface }]}>{t('tasks.checklist')}</Text>
        {task.checklist.length === 0 && <Text style={{ color: colors.onSurfaceTertiary }}>{t('tasks.no_checklist')}</Text>}
        {task.checklist.map(item => {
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
                {translateChecklistLabel(task.key, item)}
              </Text>
              {!item.mandatory && <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11 }}>{t('common.optional')}</Text>}
            </Pressable>
          );
        })}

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

        {/* AI Assistant */}
        <View style={[styles.aiBlock, { backgroundColor: colors.surfaceSecondary }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Ionicons name="sparkles" size={18} color={colors.brandPrimary} />
            <Text style={{ color: colors.onSurface, fontSize: 16, fontWeight: '700' }}>{t('tasks.ai_assistant_title')}</Text>
          </View>
          <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13, marginTop: 4 }}>{t('tasks.ai_assistant_body')}</Text>
          <Pressable
            testID="ai-tips-btn"
            onPress={fetchTips}
            style={({ pressed }) => [styles.aiBtn, { backgroundColor: colors.brandPrimary, opacity: pressed ? 0.85 : 1 }]}
          >
            {tipsLoading ? <ActivityIndicator color={colors.onBrandPrimary} /> :
              <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>{tips ? t('tasks.ai_refresh_tips') : t('tasks.ai_get_tips')}</Text>}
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

        {/* History */}
        <Text style={[styles.section, { color: colors.onSurface }]}>{t('tasks.history')}</Text>
        {completions.length === 0 && <Text style={{ color: colors.onSurfaceTertiary }}>{t('tasks.no_history')}</Text>}
        {completions.map(c => (
          <View key={c.id} style={[styles.historyRow, { backgroundColor: colors.surfaceSecondary }]}>
            <Ionicons name="checkmark-circle" size={18} color={colors.brandPrimary} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{new Date(c.completed_at).toLocaleString()}</Text>
              {!!c.time_spent_min && <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>{t('insights.minutes_short', { n: c.time_spent_min })}</Text>}
              {!!c.notes && <Text style={{ color: colors.onSurfaceSecondary, fontSize: 13, marginTop: 4 }}>{c.notes}</Text>}
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Sticky complete CTA */}
      <BlurView intensity={dark ? 40 : 60} tint={dark ? 'dark' : 'light'} style={[styles.ctaWrap, { paddingBottom: spacing.md + insets.bottom }]}>
        <Pressable
          testID="complete-btn"
          disabled={!canComplete || saving}
          onPress={onComplete}
          style={({ pressed }) => [
            styles.cta,
            {
              backgroundColor: canComplete ? colors.brandPrimary : colors.surfaceTertiary,
              opacity: pressed ? 0.9 : 1,
            },
          ]}
        >
          {saving ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
            <>
              <Ionicons name="checkmark-done" size={20} color={canComplete ? colors.onBrandPrimary : colors.onSurfaceTertiary} />
              <Text style={{ color: canComplete ? colors.onBrandPrimary : colors.onSurfaceTertiary, fontWeight: '700', fontSize: 16 }}>
                {canComplete
                  ? t('tasks.complete_task')
                  : (() => {
                      const n = mandatoryIds.filter(m => !checked.has(m)).length;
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
  notes: { minHeight: 80, borderRadius: radius.md, padding: spacing.md, fontSize: 15, textAlignVertical: 'top' },
  historyRow: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, marginBottom: spacing.sm },
  ctaWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.xl, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(120,120,120,0.2)' },
  cta: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', paddingVertical: 16, borderRadius: radius.md },
});
