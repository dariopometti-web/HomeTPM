import React, { useCallback, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Pressable, ActivityIndicator } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius, elevation, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Dashboard, Room, translateRoomName } from '@/src/api';
import HealthRing from '@/src/components/HealthRing';
import TaskRow from '@/src/components/TaskRow';
import HeroSlideshow from '@/src/components/HeroSlideshow';
import WeatherAdviceBlock from '@/src/components/WeatherAdviceBlock';
import EmptyState from '@/src/components/premium/EmptyState';
import { ensurePermissions, syncSchedule, areNotificationsEnabled } from '@/src/notifications';

// Warm, minimal ambient photos that fade behind the greeting + health ring.
// Curated to have a calm center where the ring sits on top comfortably.
const HERO_IMAGES = [
  'https://images.pexels.com/photos/20297143/pexels-photo-20297143.jpeg',
  'https://images.unsplash.com/photo-1649083048770-82e8ffd80431',
  'https://images.pexels.com/photos/7303842/pexels-photo-7303842.jpeg',
  'https://images.unsplash.com/photo-1609081144289-eacc3108cd03',
];

export default function HomeScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<Dashboard | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [locationLabel, setLocationLabel] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const lastNotifSyncRef = useRef<number>(0);

  const load = useCallback(async () => {
    try {
      const [d, r] = await Promise.all([HomeTPM.dashboard(), HomeTPM.rooms()]);
      setData(d);
      setRooms(r);
      // Best-effort — fetch preferences so we can label the Weather card.
      try { const p = await HomeTPM.preferences(); setLocationLabel(p.location?.label); } catch { /* ignore */ }
      // Fire-and-forget notification sync (never blocks UI). Debounced to once/5 min.
      (async () => {
        try {
          const now = Date.now();
          if (now - lastNotifSyncRef.current < 5 * 60_000) return;
          if (!(await areNotificationsEnabled())) return;
          await ensurePermissions(true);
          const all = await HomeTPM.tasks();
          await syncSchedule(all);
          lastNotifSyncRef.current = now;
        } catch (e) {
          // Non-fatal — notifications are a UX enhancement.
          console.log('notif sync error', e);
        }
      })();
    } catch (e) {
      console.log('dashboard error', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const roomById = (id?: string | null) => translateRoomName(rooms.find(r => r.id === id));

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
        {/* Hero — ambient photo slideshow behind greeting + health ring */}
        <View style={styles.heroContainer} testID="hero-container">
          <View style={StyleSheet.absoluteFillObject as any}>
            <HeroSlideshow
              images={HERO_IMAGES}
              height={420}
              intervalMs={7000}
              fadeMs={1200}
              fadeToColor={colors.surface}
            />
          </View>
          <SafeAreaView edges={['top']}>
            <View style={{ paddingHorizontal: spacing.xl, paddingTop: spacing.md, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.hello, { color: '#ffffff', opacity: 0.92, textShadowColor: 'rgba(0,0,0,0.55)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } }]}>
                  {t('home.greeting')}
                </Text>
                <Text style={[styles.title, { color: '#ffffff', textShadowColor: 'rgba(0,0,0,0.65)', textShadowRadius: 10, textShadowOffset: { width: 0, height: 2 } }]}>
                  {t('home.tagline')}
                </Text>
              </View>
              <Pressable testID="settings-btn" onPress={() => router.push('/settings')} style={[styles.settingsBtn, { backgroundColor: colors.surfaceSecondary }]}> 
                <Ionicons name="settings-outline" size={20} color={colors.onSurface} />
              </Pressable>
            </View>

            {/* Health ring — center stage, sitting on a soft frosted disc for readability */}
            <Pressable
              testID="health-ring-btn"
              onPress={() => { Haptics.selectionAsync(); router.push('/health-detail'); }}
              style={styles.ringWrap}
            >
              <View style={[styles.ringBackdrop, { backgroundColor: colors.surfaceSecondary + 'E6' }]}>
                <HealthRing value={data?.health_score ?? 0} size={196} stroke={16} label={t('home.health_label')} />
              </View>
              <Text style={[styles.motivational, { color: colors.onSurfaceSecondary }]}>
                {motivationalMessage(data?.health_score ?? 0, data?.counts.overdue ?? 0, t)}
              </Text>
            </Pressable>
          </SafeAreaView>
        </View>

        {/* Stat cards — hidden for a brand-new home so we don't display 0s
            everywhere. Instead a single warm empty state welcomes the user. */}
        {data?.is_new_user ? (
          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
            <View style={[styles.newHomeCard, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
              <View style={[styles.newHomeIcon, { backgroundColor: colors.brandPrimary + '18' }]}>
                <Ionicons name="sparkles" size={22} color={colors.brandPrimary} />
              </View>
              <View style={{ flex: 1, marginLeft: spacing.md }}>
                <Text style={[typography.emphasized, { color: colors.onSurface }]}>
                  {t('home.new_home_title', { defaultValue: 'Welcome home' })}
                </Text>
                <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 4 }]}>
                  {t('home.new_home_body', { defaultValue: 'Your history starts today. Complete your first task to see stats and streaks grow here.' })}
                </Text>
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.statsGrid}>
            <StatCard color={colors} label={t('home.today')} value={data?.counts.today ?? 0} icon="today-outline" testID="stat-today" />
            <StatCard color={colors} label={t('home.overdue')} value={data?.counts.overdue ?? 0} icon="alert-circle-outline" tone={colors.error} testID="stat-overdue" />
            <StatCard color={colors} label={t('home.done_7d')} value={data?.counts.completed_last_7_days ?? 0} icon="checkmark-done-outline" testID="stat-done" />
            <StatCard color={colors} label={t('home.rooms')} value={rooms.length} icon="grid-outline" testID="stat-rooms" />
          </View>
        )}

        {/* Weather + AI Advice — HomeTPM AI Assistant surfaces here */}
        <View style={{ marginTop: spacing.lg, paddingHorizontal: spacing.xl }}>
          <WeatherAdviceBlock locationLabel={locationLabel} />
        </View>

        {/* Timeline quick access */}
        <Pressable
          testID="timeline-btn"
          onPress={() => { Haptics.selectionAsync(); router.push('/timeline'); }}
          style={({ pressed }) => [styles.timelineBtn, { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 }]}
        >
          <View style={[styles.timelineIcon, { backgroundColor: colors.brandSecondary }]}>
            <Ionicons name="time-outline" size={20} color={colors.onBrandSecondary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.onSurface, fontWeight: '700', fontSize: 15 }}>{t('timeline.title')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>{t('timeline.subtitle')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        {/* Today */}
        <Section title={t('home.today')} colors={colors}>
          {data && data.today.length === 0 ? (
            <EmptyState
              compact
              icon="sunny-outline"
              title={t('home.empty_today_title', { defaultValue: 'Nothing due today' })}
              body={t('home.empty_today_body', { defaultValue: 'Enjoy your day — your home is on track.' })}
            />
          ) : (
            data?.today.map(tk => (
              <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
            ))
          )}
        </Section>

        {/* Overdue */}
        {data && data.overdue.length > 0 && (
          <Section title={t('home.overdue')} colors={colors} tone={colors.error}>
            {data.overdue.map(tk => (
              <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
            ))}
          </Section>
        )}

        {/* Upcoming */}
        <Section title={t('home.upcoming_week')} colors={colors}>
          {data && data.upcoming.length === 0 ? (
            <EmptyState
              compact
              icon="calendar-outline"
              title={t('home.empty_upcoming_title', { defaultValue: 'Your week is quiet' })}
              body={t('home.empty_upcoming_body', { defaultValue: 'No scheduled tasks in the next 7 days.' })}
            />
          ) : (
            data?.upcoming.slice(0, 6).map(tk => (
              <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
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

function motivationalMessage(score: number, overdue: number, t: any): string {
  if (score >= 90) return t('home.msg_excellent');
  if (score >= 75) return t('home.msg_great');
  if (score >= 60) return t('home.msg_good');
  if (overdue >= 5) return t('home.msg_catch_up');
  return t('home.msg_keep_going');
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

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  heroContainer: { position: 'relative', overflow: 'hidden' },
  hello: { fontSize: 13, letterSpacing: 0.6, textTransform: 'uppercase', fontWeight: '700', textShadowColor: 'rgba(255,255,255,0.6)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  title: { fontSize: 24, fontWeight: '700', marginTop: 4, letterSpacing: -0.5, lineHeight: 30, textShadowColor: 'rgba(255,255,255,0.7)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  settingsBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', ...elevation.card },
  ringWrap: { alignItems: 'center', marginTop: spacing.xl, marginBottom: spacing.md },
  ringBackdrop: { padding: spacing.sm, borderRadius: 999, ...elevation.card },
  motivational: { fontSize: 14, marginTop: spacing.md, textAlign: 'center', paddingHorizontal: spacing.xxl, lineHeight: 20, fontWeight: '600', textShadowColor: 'rgba(255,255,255,0.7)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 5 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing.xl, gap: spacing.md, marginTop: spacing.xl },
  stat: { flexGrow: 1, minWidth: '46%', borderRadius: radius.md, padding: spacing.lg, ...elevation.card },
  statValue: { fontSize: 26, fontWeight: '800', marginTop: 6, letterSpacing: -0.5 },
  statLabel: { fontSize: 12, marginTop: 2, fontWeight: '500' },
  sectionTitle: { fontSize: 15, fontWeight: '700', marginBottom: spacing.md, letterSpacing: 0.3, textTransform: 'uppercase' },
  fab: { position: 'absolute', right: spacing.xl, width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', ...elevation.cardStrong },
  timelineBtn: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginHorizontal: spacing.xl, marginTop: spacing.lg, padding: spacing.lg, borderRadius: radius.md, ...elevation.card },
  timelineIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  newHomeCard: {
    flexDirection: 'row', alignItems: 'center',
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    ...shadows.soft,
  },
  newHomeIcon: {
    width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
  },
});
