import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, spacing, radius } from '../theme';
import { Task } from '../api';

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

function relative(dateIso: string): string {
  const d = new Date(dateIso).getTime();
  const now = Date.now();
  const diffH = Math.round((d - now) / 3600000);
  const absH = Math.abs(diffH);
  if (absH < 1) return diffH >= 0 ? 'Due now' : 'Just now';
  if (absH < 24) return diffH > 0 ? `In ${absH}h` : `${absH}h overdue`;
  const days = Math.round(diffH / 24);
  if (days === 0) return 'Today';
  if (days > 0) return days === 1 ? 'Tomorrow' : `In ${days}d`;
  const absD = Math.abs(days);
  return absD === 1 ? '1d overdue' : `${absD}d overdue`;
}

export default function TaskRow({ task, onPress, roomName }: { task: Task; onPress: () => void; roomName?: string }) {
  const { colors } = useTheme();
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
        <Text style={[styles.name, { color: colors.onSurface }]} numberOfLines={1}>{task.name}</Text>
        <View style={styles.metaRow}>
          <View style={[styles.dot, { backgroundColor: dot }]} />
          <Text style={[styles.meta, { color: colors.onSurfaceTertiary }]} numberOfLines={1}>
            {relative(task.next_due)} · {task.frequency_label}{roomName ? ` · ${roomName}` : ''}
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
