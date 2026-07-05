import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeFlow, Room, Task, translateRoomName } from '@/src/api';
import TaskRow from '@/src/components/TaskRow';
import { useTranslation } from 'react-i18next';

export default function RoomDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const [room, setRoom] = useState<Room | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!id) return;
    const [rooms, ts] = await Promise.all([HomeFlow.rooms(), HomeFlow.tasks({ room_id: id })]);
    setRoom(rooms.find(r => r.id === id) ?? null);
    setTasks(ts);
    setLoading(false);
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (loading || !room) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  const now = new Date();
  const overdue = tasks.filter(t => new Date(t.next_due) < now).length;
  const score = Math.round(Math.max(0, 1 - overdue / Math.max(1, tasks.length)) * 100);

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="room-detail">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={{ padding: spacing.sm }}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.h1, { color: colors.onSurface }]}>{translateRoomName(room)}</Text>
          <View style={{ width: 40 }} />
        </View>
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}>
        <View style={[styles.summary, { backgroundColor: colors.surfaceSecondary }]}>
          <View style={[styles.icon, { backgroundColor: room.color + '22' }]}>
            <Ionicons name={room.icon as any} size={26} color={room.color} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.onSurface, fontSize: 22, fontWeight: '700' }}>{t('my_home.health_label', { n: score })}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, marginTop: 2 }}>
              {t('my_home.tasks_count', { count: tasks.length })}{overdue > 0 ? t('my_home.overdue_count', { count: overdue }) : ''}
            </Text>
          </View>
        </View>
        <Text style={[styles.section, { color: colors.onSurface }]}>{t('tabs.tasks')}</Text>
        {tasks.length === 0 && <Text style={{ color: colors.onSurfaceTertiary }}>{t('my_home.no_tasks_room')}</Text>}
        {tasks.map(tk => <TaskRow key={tk.id} task={tk} onPress={() => router.push(`/task/${tk.id}`)} />)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  h1: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  summary: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', padding: spacing.lg, borderRadius: radius.md, marginTop: spacing.md },
  icon: { width: 52, height: 52, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  section: { fontSize: 18, fontWeight: '700', marginTop: spacing.xl, marginBottom: spacing.md },
});
