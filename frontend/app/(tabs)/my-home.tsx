import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomePM, Room, Task, Appliance, translateRoomName } from '@/src/api';

type Segment = 'rooms' | 'appliances';

export default function MyHomeScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const [segment, setSegment] = useState<Segment>('rooms');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [appliances, setAppliances] = useState<Appliance[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, ts, a] = await Promise.all([HomePM.rooms(), HomePM.tasks(), HomePM.appliances()]);
      setRooms(r); setTasks(ts); setAppliances(a);
    } catch (e) { console.log(e); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const roomStats = (roomId: string) => {
    const roomTasks = tasks.filter(t => t.room_id === roomId);
    const now = new Date();
    const overdue = roomTasks.filter(t => new Date(t.next_due) < now).length;
    const total = Math.max(1, roomTasks.length);
    const score = Math.round(Math.max(0, 1 - overdue / total) * 100);
    return { total: roomTasks.length, overdue, score };
  };

  if (loading) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="myhome-screen">
      <SafeAreaView edges={['top']}>
        <View style={{ paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: spacing.md }}>
          <Text style={[styles.h1, { color: colors.onSurface }]}>{t('my_home.title')}</Text>
          <Text style={[styles.sub, { color: colors.onSurfaceTertiary }]}>{t('my_home.subtitle')}</Text>
          <View style={[styles.segment, { backgroundColor: colors.surfaceSecondary }]}>
            {(['rooms', 'appliances'] as Segment[]).map(s => (
              <Pressable
                key={s}
                testID={`segment-${s}`}
                onPress={() => { Haptics.selectionAsync(); setSegment(s); }}
                style={[styles.segItem, segment === s && { backgroundColor: colors.surface }]}
              >
                <Text style={[styles.segText, { color: segment === s ? colors.onSurface : colors.onSurfaceTertiary }]}>
                  {s === 'rooms' ? t('my_home.segment_rooms') : t('my_home.segment_appliances')}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={{ padding: spacing.xl, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.brandPrimary} />}
      >
        {segment === 'rooms' && (
          <View style={styles.grid}>
            {rooms.map(r => {
              const s = roomStats(r.id);
              const overdueLabel = s.overdue > 0 ? t('my_home.overdue_count', { count: s.overdue }) : '';
              return (
                <Pressable
                  key={r.id}
                  testID={`room-card-${r.id}`}
                  onPress={() => { Haptics.selectionAsync(); router.push(`/room/${r.id}`); }}
                  style={({ pressed }) => [styles.card, { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 }]}
                >
                  <View style={[styles.icon, { backgroundColor: r.color + '22' }]}>
                    <Ionicons name={r.icon as any} size={22} color={r.color} />
                  </View>
                  <Text style={[styles.name, { color: colors.onSurface }]}>{translateRoomName(r)}</Text>
                  <Text style={[styles.metaSub, { color: colors.onSurfaceTertiary }]}>
                    {t('my_home.tasks_count', { count: s.total })}{overdueLabel}
                  </Text>
                  <View style={[styles.bar, { backgroundColor: colors.surfaceTertiary }]}>
                    <View style={[styles.barFill, { width: `${s.score}%`, backgroundColor: s.score > 70 ? colors.brandPrimary : s.score > 40 ? colors.warning : colors.error }]} />
                  </View>
                  <Text style={[styles.score, { color: colors.onSurfaceSecondary }]}>{t('my_home.health_label', { n: s.score })}</Text>
                </Pressable>
              );
            })}
          </View>
        )}

        {segment === 'appliances' && (
          <View style={{ alignItems: 'center', paddingVertical: spacing.xxxl }}>
            <Ionicons name="hardware-chip-outline" size={44} color={colors.onSurfaceTertiary} />
            <Text style={{ color: colors.onSurface, fontSize: 16, fontWeight: '600', marginTop: spacing.md }}>
              {appliances.length === 0 ? t('appliance.categories.other') : `${appliances.length}`}
            </Text>
            <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.xs, textAlign: 'center', paddingHorizontal: spacing.lg }}>
              {t('health.tip.add_appliance')}
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  h1: { fontSize: 34, fontWeight: '700', letterSpacing: -0.8 },
  sub: { fontSize: 14, marginTop: 2 },
  segment: { flexDirection: 'row', borderRadius: radius.md, padding: 3, marginTop: spacing.md },
  segItem: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: radius.md - 3 },
  segText: { fontSize: 14, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  card: { width: '48%', borderRadius: radius.md, padding: spacing.lg, minHeight: 140 },
  icon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  name: { fontSize: 16, fontWeight: '700', letterSpacing: -0.3 },
  metaSub: { fontSize: 12, marginTop: 2 },
  bar: { height: 6, borderRadius: 3, marginTop: spacing.md, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3 },
  score: { fontSize: 12, marginTop: 6, fontWeight: '600' },
});
