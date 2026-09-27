import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, ActivityIndicator, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Room, RecurrenceRule, TaskCategory, translateRoomName } from '@/src/api';

const FREQS: RecurrenceRule['frequency'][] = ['daily', 'weekly', 'monthly', 'yearly', 'custom_days'];
const DIFFS: ('easy' | 'medium' | 'hard')[] = ['easy', 'medium', 'hard'];
const CATS: TaskCategory[] = ['cleaning', 'maintenance'];

export default function NewTask() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();

  const [name, setName] = useState('');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [category, setCategory] = useState<TaskCategory>('cleaning');
  const [freq, setFreq] = useState<RecurrenceRule['frequency']>('weekly');
  const [interval, setIntervalStr] = useState('1');
  const [duration, setDuration] = useState('15');
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('easy');
  const [steps, setSteps] = useState<string[]>(['']);
  const [saving, setSaving] = useState(false);

  useEffect(() => { HomeTPM.rooms().then(setRooms).catch(() => {}); }, []);

  const addStep = () => setSteps(prev => [...prev, '']);
  const setStep = (i: number, v: string) => setSteps(prev => prev.map((s, idx) => idx === i ? v : s));
  const removeStep = (i: number) => setSteps(prev => prev.filter((_, idx) => idx !== i));

  const freqLabel = (() => {
    const int = Math.max(1, parseInt(interval || '1', 10));
    if (int === 1 && freq === 'custom_days') return t('tasks.freq.daily');
    if (int === 1) return t(`tasks.freq.${freq}`);
    if (freq === 'daily' || freq === 'custom_days') return t('tasks.freq.every_n_days', { n: int });
    if (freq === 'weekly') return t('tasks.freq.every_n_weeks', { n: int });
    if (freq === 'monthly') return t('tasks.freq.every_n_months', { n: int });
    if (freq === 'yearly') return t('tasks.freq.every_n_years', { n: int });
    return t('tasks.freq.every_n_days', { n: int });
  })();

  const canSave = name.trim().length > 0;

  const onSave = async () => {
    if (!canSave) return;
    setSaving(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const int = Math.max(1, parseInt(interval || '1', 10));
      const checklist = steps.map(s => s.trim()).filter(Boolean).map(label => ({ label, mandatory: true }));
      await HomeTPM.createTask({
        name: name.trim(),
        room_id: roomId,
        category,
        icon: category === 'maintenance' ? 'cog-outline' : 'sparkles-outline',
        frequency_label: freqLabel,
        recurrence: { frequency: freq, interval: int },
        estimated_duration_min: parseInt(duration || '15', 10),
        difficulty,
        checklist,
        // BLOCCO C (June 2026): task_type is REQUIRED by the backend.
        // A manually-created task from this screen is a user-scheduled
        // routine by default; if the user picked the "maintenance"
        // category we honour that semantic.
        task_type: category === 'maintenance' ? 'maintenance' : 'routine',
      });
      router.back();
    } catch (e) {
      Alert.alert(t('common.retry'), String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="new-task-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="cancel-btn" onPress={() => router.back()}>
            <Text style={{ color: colors.brandPrimary, fontSize: 16, fontWeight: '600' }}>{t('common.cancel')}</Text>
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('tasks.new_task')}</Text>
          <Pressable testID="save-btn" onPress={onSave} disabled={!canSave || saving}>
            {saving ? <ActivityIndicator color={colors.brandPrimary} /> :
              <Text style={{ color: canSave ? colors.brandPrimary : colors.onSurfaceTertiary, fontSize: 16, fontWeight: '700' }}>{t('common.save')}</Text>}
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 120, gap: spacing.lg }}>
        <Field label={t('tasks.name')} colors={colors}>
          <TextInput
            testID="name-input"
            value={name} onChangeText={setName}
            placeholder={t('tasks.name_placeholder')}
            placeholderTextColor={colors.onSurfaceTertiary}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
          />
        </Field>

        <Field label={t('tasks.category')} colors={colors}>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {CATS.map(c => (
              <Chip key={c} label={t(`tasks.category_${c}`)} active={category === c} onPress={() => setCategory(c)} colors={colors} />
            ))}
          </View>
        </Field>

        <Field label={t('tasks.room')} colors={colors}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
            <Chip label={t('common.none')} active={!roomId} onPress={() => setRoomId(null)} colors={colors} />
            {rooms.map(r => (
              <Chip key={r.id} label={translateRoomName(r)} active={roomId === r.id} onPress={() => setRoomId(r.id)} colors={colors} />
            ))}
          </ScrollView>
        </Field>

        <Field label={t('tasks.frequency')} colors={colors}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {FREQS.map(f => (
              <Chip key={f} label={t(`tasks.freq.${f}`)} active={freq === f} onPress={() => setFreq(f)} colors={colors} />
            ))}
          </View>
        </Field>

        <Field label={t('tasks.every_x_hint', { label: freqLabel })} colors={colors}>
          <TextInput
            testID="interval-input"
            keyboardType="number-pad"
            value={interval} onChangeText={setIntervalStr}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface, width: 100 }]}
          />
        </Field>

        <Field label={t('tasks.duration_min')} colors={colors}>
          <TextInput
            testID="duration-input"
            keyboardType="number-pad"
            value={duration} onChangeText={setDuration}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface, width: 100 }]}
          />
        </Field>

        <Field label={t('tasks.difficulty')} colors={colors}>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {DIFFS.map(d => (
              <Chip key={d} label={t(`tasks.difficulty_${d}`)} active={difficulty === d} onPress={() => setDifficulty(d)} colors={colors} />
            ))}
          </View>
        </Field>

        <Field label={t('tasks.checklist_steps')} colors={colors}>
          {steps.map((s, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', marginBottom: spacing.sm }}>
              <TextInput
                testID={`step-${i}`}
                value={s} onChangeText={(v) => setStep(i, v)}
                placeholder={t('tasks.step_placeholder', { n: i + 1 })}
                placeholderTextColor={colors.onSurfaceTertiary}
                style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface, flex: 1 }]}
              />
              <Pressable onPress={() => removeStep(i)} style={{ padding: 8 }}>
                <Ionicons name="close-circle" size={22} color={colors.onSurfaceTertiary} />
              </Pressable>
            </View>
          ))}
          <Pressable testID="add-step" onPress={addStep} style={[styles.addStep, { borderColor: colors.border }]}>
            <Ionicons name="add" size={18} color={colors.brandPrimary} />
            <Text style={{ color: colors.brandPrimary, fontWeight: '600' }}>{t('tasks.add_step')}</Text>
          </Pressable>
        </Field>
      </ScrollView>
    </View>
  );
}

function Field({ label, children, colors }: { label: string; children: React.ReactNode; colors: any }) {
  return (
    <View>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: spacing.sm }}>{label}</Text>
      {children}
    </View>
  );
}

function Chip({ label, active, onPress, colors }: { label: string; active: boolean; onPress: () => void; colors: any }) {
  return (
    <Pressable
      onPress={() => { Haptics.selectionAsync(); onPress(); }}
      style={{
        height: 36, paddingHorizontal: spacing.md, borderRadius: radius.pill,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary,
        borderWidth: 1, borderColor: active ? colors.brandPrimary : colors.border,
        flexShrink: 0,
      }}
    >
      <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurfaceSecondary, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(120,120,120,0.2)' },
  title: { fontSize: 18, fontWeight: '700' },
  input: { borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 15 },
  addStep: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed' },
});
