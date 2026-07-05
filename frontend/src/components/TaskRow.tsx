import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { spacing, radius } from '../theme';
import { useTheme } from '../theme-context';
import { Task, localizedFrequencyLabel, translateTaskName } from '../api';

function statusColor(task: Task, colors: any) {
  const due = new Date(task.next_due).getTime();
  const now = Date.now();
  if (due < now - 12 * 3600 * 1000) return colors.error;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = today.getTime() + 24 * 3600 * 1000;
  if (due < tomorrow) return colors.warning;
  return colors.brandPrimary;
}

function useRelative() {
  const { t } = useTranslation();
  return (dateIso: string): string => {
    const d = new Date(dateIso).getTime();
    const now = Date.now();
    const diffH = Math.round((d - now) / 3600000);
    const absH = Math.abs(diffH);
    if (absH < 1) return diffH >= 0 ? t('tasks.relative.due_now') : t('tasks.relative.just_now');
    if (absH < 24) return diffH > 0 ? t('tasks.relative.in_hours', { n: absH }) : t('tasks.relative.hours_overdue', { n: absH });
    const days = Math.round(diffH / 24);
    if (days === 0) return t('tasks.relative.today');
    if (days === 1) return t('tasks.relative.tomorrow');
    if (days > 0) return t('tasks.relative.in_days', { n: days });
    const absD = Math.abs(days);
    return absD === 1 ? t('tasks.relative.days_overdue_one') : t('tasks.relative.days_overdue_other', { n: absD });
  };
}

export default function TaskRow({ task, onPress, roomName }: { task: Task; onPress: () => void; roomName?: string }) {
  const { colors } = useTheme();
  const relative = useRelative();
  const dot = statusColor(task, colors);
  return (
    <Pressable
      testID={`task-row-${task.id}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={[styles.iconWrap, { backgroundColor: colors.brandSecondary }]}>
        <Ionicons name={task.icon as any} size={20} color={colors.onBrandSecondary} />
      </View>
      <View style={styles.body}>
        <Text style={[styles.name, { color: colors.onSurface }]} numberOfLines={1}>{translateTaskName(task)}</Text>
        <View style={styles.metaRow}>
          <View style={[styles.dot, { backgroundColor: dot }]} />
          <Text style={[styles.meta, { color: colors.onSurfaceTertiary }]} numberOfLines={1}>
            {relative(task.next_due)} · {localizedFrequencyLabel(task.recurrence, task.frequency_label)}{roomName ? ` · ${roomName}` : ''}
          </Text>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radius.md, marginBottom: spacing.sm, gap: spacing.md },
  iconWrap: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1 },
  name: { fontSize: 16, fontWeight: '600', letterSpacing: -0.2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3, gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  meta: { fontSize: 12 },
});
