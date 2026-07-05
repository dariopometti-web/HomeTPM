import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Pressable, ActivityIndicator } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';

import { useTheme, spacing, radius } from '@/src/theme';
import { HomePM, Dashboard, Room } from '@/src/api';
import HealthRing from '@/src/components/HealthRing';
import TaskRow from '@/src/components/TaskRow';

const HERO_IMG = 'https://images.unsplash.com/photo-1609081144289-eacc3108cd03?crop=entropy&cs=srgb&fm=jpg&ixid=M3w4NjAzNzl8MHwxfHNlYXJjaHwyfHxtaW5pbWFsaXN0JTIwY2xlYW4lMjBtb2Rlcm4lMjBsaXZpbmclMjByb29tJTIwc3VubGlnaHR8ZW58MHx8fHwxNzgzMjM5MTk5fDA&ixlib=rb-4.1.0&q=85';

export default function HomeScreen() {
  const { colors, dark } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<Dashboard | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [d, r] = await Promise.all([HomePM.dashboard(), HomePM.rooms()]);
      setData(d);
      setRooms(r);
    } catch (e) {
      console.log('dashboard error', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const roomById = (id?: string | null) => rooms.find(r => r.id === id)?.name;

  const onRefresh = () => { setRefreshing(true); Haptics.selectionAsync(); load(); };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.surface }]}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="dashboard-screen">
      <ScrollView
        contentContainerStyle={{ paddingBottom: spacing.xxxl }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brandPrimary} />}
        showsVerticalScrollIndicator={false}
      >
        {/* Hero */}
        <View style={styles.hero}>
          <Image source={{ uri: HERO_IMG }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
          <LinearGradient
            colors={dark ? ['rgba(0,0,0,0.4)', 'rgba(0,0,0,0.95)'] : ['rgba(255,255,255,0.25)', 'rgba(255,255,255,0.98)']}
            style={StyleSheet.absoluteFill as any}
          />
          <SafeAreaView edges={['top']}>
            <View style={{ paddingHorizontal: spacing.xl, paddingTop: spacing.md }}>
              <Text style={[styles.hello, { color: colors.onSurface }]}>Good day</Text>
              <Text style={[styles.title, { color: colors.onSurface }]}>Your home,{"\n"}looking after itself.</Text>
            </View>
          </SafeAreaView>
          <View style={styles.ringWrap}>
            <HealthRing value={data?.health_score ?? 0} size={200} stroke={16} label="Home Health" />
          </View>
        </View>

        {/* Stat cards */}
        <View style={styles.statsGrid}>
          <StatCard color={colors} label="Today" value={data?.counts.today ?? 0} icon="today-outline" testID="stat-today" />
          <StatCard color={colors} label="Overdue" value={data?.counts.overdue ?? 0} icon="alert-circle-outline" tone={colors.error} testID="stat-overdue" />
          <StatCard color={colors} label="Done · 7d" value={data?.counts.completed_last_7_days ?? 0} icon="checkmark-done-outline" testID="stat-done" />
          <StatCard color={colors} label="Rooms" value={rooms.length} icon="grid-outline" testID="stat-rooms" />
        </View>

        {/* Today */}
        <Section title="Today" colors={colors}>
          {data && data.today.length === 0 ? (
            <EmptyLine colors={colors} label="Nothing scheduled today. Enjoy the calm." />
          ) : (
            data?.today.map(t => (
              <TaskRow key={t.id} task={t} roomName={roomById(t.room_id) ?? undefined} onPress={() => router.push(`/task/${t.id}`)} />
            ))
          )}
        </Section>

        {/* Overdue */}
        {data && data.overdue.length > 0 && (
          <Section title="Overdue" colors={colors} tone={colors.error}>
            {data.overdue.map(t => (
              <TaskRow key={t.id} task={t} roomName={roomById(t.room_id) ?? undefined} onPress={() => router.push(`/task/${t.id}`)} />
            ))}
          </Section>
        )}

        {/* Upcoming */}
        <Section title="Upcoming this week" colors={colors}>
          {data && data.upcoming.length === 0 ? (
            <EmptyLine colors={colors} label="No upcoming tasks." />
          ) : (
            data?.upcoming.slice(0, 6).map(t => (
              <TaskRow key={t.id} task={t} roomName={roomById(t.room_id) ?? undefined} onPress={() => router.push(`/task/${t.id}`)} />
            ))
          )}
        </Section>
      </ScrollView>

      {/* Floating add button */}
      <Pressable
        testID="add-task-fab"
        onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); router.push('/new-task'); }}
        style={({ pressed }) => [styles.fab, { backgroundColor: colors.brandPrimary, bottom: 84 + insets.bottom / 2 + spacing.md, opacity: pressed ? 0.9 : 1 }]}
      >
        <Ionicons name="add" size={28} color={colors.onBrandPrimary} />
      </Pressable>
    </View>
  );
}

function StatCard({ color, label, value, icon, tone, testID }: { color: any; label: string; value: number; icon: any; tone?: string; testID?: string }) {
  return (
    <View style={[styles.stat, { backgroundColor: color.surfaceSecondary }]} testID={testID}>
      <Ionicons name={icon} size={18} color={tone ?? color.onSurfaceTertiary} />
      <Text style={[styles.statValue, { color: tone ?? color.onSurface }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: color.onSurfaceTertiary }]}>{label}</Text>
    </View>
  );
}

function Section({ title, tone, children, colors }: { title: string; tone?: string; children: React.ReactNode; colors: any }) {
  return (
    <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
      <Text style={[styles.sectionTitle, { color: tone ?? colors.onSurface }]}>{title}</Text>
      {children}
    </View>
  );
}

function EmptyLine({ colors, label }: { colors: any; label: string }) {
  return (
    <View style={{ paddingVertical: spacing.lg, alignItems: 'center' }}>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 14 }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  hero: { height: 420, position: 'relative', overflow: 'hidden' },
  hello: { fontSize: 14, opacity: 0.7, letterSpacing: 0.4 },
  title: { fontSize: 28, fontWeight: '700', marginTop: 4, letterSpacing: -0.6 },
  ringWrap: { position: 'absolute', bottom: spacing.lg, alignSelf: 'center' },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing.xl, gap: spacing.md, marginTop: spacing.lg },
  stat: { flexGrow: 1, minWidth: '46%', borderRadius: radius.md, padding: spacing.lg },
  statValue: { fontSize: 28, fontWeight: '700', marginTop: 6, letterSpacing: -0.5 },
  statLabel: { fontSize: 12, marginTop: 2 },
  sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: spacing.md, letterSpacing: -0.3 },
  fab: { position: 'absolute', right: spacing.xl, width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
});
