import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeFlow, Room, Task, Appliance, translateRoomName } from '@/src/api';

type Segment = 'rooms' | 'appliances';

const CATEGORY_ICONS: Record<string, { icon: string; color: string }> = {
  ac: { icon: 'snow-outline', color: '#5AC8FA' },
  washer: { icon: 'water-outline', color: '#248A59' },
  dryer: { icon: 'flame-outline', color: '#FF9500' },
  fridge: { icon: 'thermometer-outline', color: '#AF52DE' },
  oven: { icon: 'flame', color: '#FF3B30' },
  dishwasher: { icon: 'sparkles-outline', color: '#34C759' },
  coffee: { icon: 'cafe-outline', color: '#8E4B2A' },
  robot_vacuum: { icon: 'disc-outline', color: '#8E8E93' },
  tv: { icon: 'tv-outline', color: '#248A59' },
  boiler: { icon: 'flame-outline', color: '#FF9F0A' },
  other: { icon: 'hardware-chip-outline', color: '#636366' },
};

export default function MyHomeScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [segment, setSegment] = useState<Segment>('rooms');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [appliances, setAppliances] = useState<Appliance[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, ts, a] = await Promise.all([HomeFlow.rooms(), HomeFlow.tasks(), HomeFlow.appliances()]);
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
                key={s} testID={`segment-${s}`}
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
        contentContainerStyle={{ padding: spacing.xl, paddingBottom: 140 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.brandPrimary} />}
      >
        {segment === 'rooms' && (
          <View style={styles.grid}>
            {rooms.map(r => {
              const s = roomStats(r.id);
              const overdueLabel = s.overdue > 0 ? t('my_home.overdue_count', { count: s.overdue }) : '';
              return (
                <Pressable
                  key={r.id} testID={`room-card-${r.id}`}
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
          appliances.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: spacing.xxxl }}>
              <Ionicons name="hardware-chip-outline" size={44} color={colors.onSurfaceTertiary} />
              <Text style={{ color: colors.onSurface, fontSize: 16, fontWeight: '600', marginTop: spacing.md }}>{t('appliance.empty_title')}</Text>
              <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.xs, textAlign: 'center', paddingHorizontal: spacing.lg }}>
                {t('appliance.empty_body')}
              </Text>
            </View>
          ) : (
            <View style={styles.grid}>
              {appliances.map(a => {
                const cat = CATEGORY_ICONS[a.category_key] || CATEGORY_ICONS.other;
                const warrantyDate = a.warranty_expiry ? new Date(a.warranty_expiry) : null;
                const warrantyActive = warrantyDate && warrantyDate > new Date();
                return (
                  <Pressable
                    key={a.id} testID={`appliance-card-${a.id}`}
                    onPress={() => { Haptics.selectionAsync(); router.push(`/appliance/${a.id}`); }}
                    style={({ pressed }) => [styles.card, { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 }]}
                  >
                    {a.photo_base64 ? (
                      <View style={styles.cardPhoto}>
                        <Image source={{ uri: a.photo_base64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
                      </View>
                    ) : (
                      <View style={[styles.icon, { backgroundColor: cat.color + '22' }]}>
                        <Ionicons name={cat.icon as any} size={22} color={cat.color} />
                      </View>
                    )}
                    <Text style={[styles.name, { color: colors.onSurface }]} numberOfLines={1}>{a.name}</Text>
                    <Text style={[styles.metaSub, { color: colors.onSurfaceTertiary }]} numberOfLines={1}>
                      {t(`appliance.categories.${a.category_key}`)}{a.brand ? ` · ${a.brand}` : ''}
                    </Text>
                    {warrantyDate && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 }}>
                        <Ionicons name={warrantyActive ? 'shield-checkmark' : 'alert-circle'} size={12} color={warrantyActive ? colors.brandPrimary : colors.error} />
                        <Text style={{ color: warrantyActive ? colors.brandPrimary : colors.error, fontSize: 11, fontWeight: '600' }}>
                          {warrantyDate.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}
                        </Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          )
        )}
      </ScrollView>

      {segment === 'appliances' && (
        <Pressable
          testID="add-appliance-fab"
          onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); router.push('/new-appliance'); }}
          style={({ pressed }) => [styles.fab, { backgroundColor: colors.brandPrimary, bottom: 84 + insets.bottom / 2 + spacing.md, opacity: pressed ? 0.9 : 1 }]}
        >
          <Ionicons name="add" size={28} color={colors.onBrandPrimary} />
        </Pressable>
      )}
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
  cardPhoto: { height: 60, borderRadius: radius.md, overflow: 'hidden', marginBottom: spacing.sm },
  icon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  name: { fontSize: 16, fontWeight: '700', letterSpacing: -0.3 },
  metaSub: { fontSize: 12, marginTop: 2 },
  bar: { height: 6, borderRadius: 3, marginTop: spacing.md, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3 },
  score: { fontSize: 12, marginTop: 6, fontWeight: '600' },
  fab: { position: 'absolute', right: spacing.xl, width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
});
