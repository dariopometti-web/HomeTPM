import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Pressable, ActivityIndicator } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import Animated, { FadeIn } from 'react-native-reanimated';

import { spacing, radius, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Dashboard, Room, Task, translateRoomName, translateTaskName } from '@/src/api';
import HealthRing from '@/src/components/HealthRing';
import TaskRow from '@/src/components/TaskRow';
import WeatherAdviceBlock from '@/src/components/WeatherAdviceBlock';
import PremiumCard from '@/src/components/premium/PremiumCard';
import EmptyState from '@/src/components/premium/EmptyState';
import RoomScene from '@/src/components/illustrations/RoomScene';
import { ensurePermissions, syncSchedule, areNotificationsEnabled } from '@/src/notifications';

// -----------------------------------------------------------------------
// Home tab — editorial premium redesign (Phase 2).
//
// Composition:
//   • Warm ivory background (no more full-bleed stock photo)
//   • Header: eyebrow greeting + brand + settings icon
//   • Hero card: Health Ring left, motivational + today's snapshot right
//   • Focus card: highlighted "Today's focus" (first non-completed task)
//   • Inline stat pills (Today · Overdue · Done 7d · Rooms) — only when
//     there is actual data (new users skip these; onboarding stays clean)
//   • "Your home" preview: rooms strip with mini RoomScene teasers
//   • Weather + AI Insight
//   • Sections: Today · Overdue · This week
// -----------------------------------------------------------------------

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
      try { const p = await HomeTPM.preferences(); setLocationLabel(p.location?.label); } catch { /* ignore */ }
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

  const focusTask: Task | undefined = useMemo(() => {
    if (!data) return undefined;
    if (data.overdue.length > 0) return data.overdue[0];
    if (data.today.length > 0) return data.today[0];
    return undefined;
  }, [data]);

  const timeOfDayGreeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 6) return t('home.greeting_night', { defaultValue: 'Good night' });
    if (h < 12) return t('home.greeting_morning', { defaultValue: 'Good morning' });
    if (h < 18) return t('home.greeting_afternoon', { defaultValue: 'Good afternoon' });
    return t('home.greeting_evening', { defaultValue: 'Good evening' });
  }, [t]);

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.surface }]}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="dashboard-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.appBar}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <View style={[styles.brandDot, { backgroundColor: colors.brandPrimary }]} />
            <Text style={[typography.emphasized, { color: colors.onSurface, letterSpacing: -0.2 }]}>HomeTPM</Text>
          </View>
          <Pressable
            testID="settings-btn"
            onPress={() => { Haptics.selectionAsync(); router.push('/settings'); }}
            style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
          >
            <Ionicons name="settings-outline" size={18} color={colors.onSurface} />
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={{ paddingBottom: spacing.xxxl }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brandPrimary} />}
        showsVerticalScrollIndicator={false}
      >
        {/* Greeting eyebrow */}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.md }}>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>{timeOfDayGreeting}</Text>
          <Text style={[typography.title, { color: colors.onSurface, marginTop: 4 }]}>
            {motivationalHeadline(data?.health_score ?? 0, data?.counts.overdue ?? 0, t)}
          </Text>
        </View>

        {/* Hero — Health Ring + at-a-glance snapshot */}
        <Animated.View entering={FadeIn.duration(320)} style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
          <PremiumCard elevated="floating" bordered padded={false} style={{ padding: spacing.lg, flexDirection: 'row', alignItems: 'center' }}>
            <Pressable
              testID="health-ring-btn"
              onPress={() => { Haptics.selectionAsync(); router.push('/health-detail'); }}
              hitSlop={8}
            >
              <HealthRing value={data?.health_score ?? 0} size={124} stroke={12} label={t('home.health_label')} />
            </Pressable>
            <View style={{ flex: 1, marginLeft: spacing.lg }}>
              <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>{t('home.health_label').toUpperCase()}</Text>
              <Text style={[typography.body, { color: colors.onSurface, marginTop: 6, lineHeight: 20 }]}>
                {motivationalMessage(data?.health_score ?? 0, data?.counts.overdue ?? 0, t)}
              </Text>
            </View>
          </PremiumCard>
        </Animated.View>

        {/* Focus of the day — highlighted card with the next task to tackle */}
        {focusTask ? (
          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.sm }]}>
              {t('home.focus_today_eyebrow', { defaultValue: "Today's focus" })}
            </Text>
            <PremiumCard
              testID="focus-card"
              onPress={() => router.push(`/task/${focusTask.id}`)}
              elevated="floating"
              bordered
              padded={false}
              style={{
                padding: spacing.lg,
                backgroundColor: colors.brandPrimary + '10',
                borderColor: colors.brandPrimary + '35',
                borderWidth: 1,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={[styles.focusIcon, { backgroundColor: colors.brandPrimary }]}>
                  <Ionicons name="star" size={22} color={colors.onBrandPrimary} />
                </View>
                <View style={{ flex: 1, marginLeft: spacing.md }}>
                  <Text style={[typography.emphasized, { color: colors.onSurface }]} numberOfLines={1}>
                    {translateTaskName(focusTask)}
                  </Text>
                  <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]} numberOfLines={1}>
                    {roomById(focusTask.room_id)}{focusTask.estimated_duration_min ? ` · ${focusTask.estimated_duration_min} min` : ''}
                  </Text>
                </View>
                <Ionicons name="arrow-forward-circle" size={26} color={colors.brandPrimary} />
              </View>
            </PremiumCard>
          </View>
        ) : null}

        {/* New-user welcome card OR inline stat pills */}
        {data?.is_new_user ? (
          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
            <PremiumCard elevated="soft" bordered padded={false} style={{ padding: spacing.lg, flexDirection: 'row', alignItems: 'center' }}>
              <View style={[styles.welcomeIcon, { backgroundColor: colors.brandPrimary + '18' }]}>
                <Ionicons name="sparkles" size={22} color={colors.brandPrimary} />
              </View>
              <View style={{ flex: 1, marginLeft: spacing.md }}>
                <Text style={[typography.emphasized, { color: colors.onSurface }]}>
                  {t('home.new_home_title', { defaultValue: 'Welcome home' })}
                </Text>
                <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 4 }]}>
                  {t('home.new_home_body', { defaultValue: 'Your history starts today.' })}
                </Text>
              </View>
            </PremiumCard>
          </View>
        ) : (
          <View style={styles.pillRow}>
            <StatPill colors={colors} label={t('home.today')} value={data?.counts.today ?? 0} icon="today-outline" />
            <StatPill colors={colors} label={t('home.overdue')} value={data?.counts.overdue ?? 0} icon="alert-circle-outline" tone={colors.error} testID="stat-overdue" />
            <StatPill colors={colors} label={t('home.done_7d')} value={data?.counts.completed_last_7_days ?? 0} icon="checkmark-done-outline" />
          </View>
        )}

        {/* Your home — mini room preview strip. Tap to enter room detail. */}
        {rooms.length > 0 && (
          <View style={{ marginTop: spacing.xl }}>
            <View style={{ paddingHorizontal: spacing.xl, marginBottom: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
                {t('home.your_home_eyebrow', { defaultValue: 'Your home' })}
              </Text>
              <Pressable
                onPress={() => { Haptics.selectionAsync(); router.push('/(tabs)/my-home'); }}
                hitSlop={8}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
              >
                <Text style={[typography.caption, { color: colors.brandPrimary }]}>
                  {t('home.see_all', { defaultValue: 'See all' })}
                </Text>
                <Ionicons name="chevron-forward" size={14} color={colors.brandPrimary} />
              </Pressable>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: spacing.xl, gap: spacing.md }}
            >
              {rooms.map(r => (
                <RoomMini
                  key={r.id}
                  room={r}
                  colors={colors}
                  onPress={() => { Haptics.selectionAsync(); router.push(`/room/${r.id}`); }}
                />
              ))}
            </ScrollView>
          </View>
        )}

        {/* Weather + AI Advice */}
        <View style={{ marginTop: spacing.xl, paddingHorizontal: spacing.xl }}>
          <WeatherAdviceBlock locationLabel={locationLabel} />
        </View>

        {/* Timeline quick-access */}
        <Pressable
          testID="timeline-btn"
          onPress={() => { Haptics.selectionAsync(); router.push('/timeline'); }}
          style={({ pressed }) => [
            styles.timelineBtn,
            { backgroundColor: colors.surfaceSecondary, borderColor: colors.border, opacity: pressed ? 0.85 : 1 },
            shadows.soft,
          ]}
        >
          <View style={[styles.timelineIcon, { backgroundColor: colors.brandSecondary }]}>
            <Ionicons name="time-outline" size={20} color={colors.onBrandSecondary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[typography.emphasized, { color: colors.onSurface }]}>{t('timeline.title')}</Text>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]}>{t('timeline.subtitle')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        {/* Overdue first (only when > 0) */}
        {data && data.overdue.length > 0 && (
          <Section title={t('home.overdue')} colors={colors} tone={colors.error}>
            {data.overdue.map(tk => (
              <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
            ))}
          </Section>
        )}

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
        style={({ pressed }) => [
          styles.fab,
          { backgroundColor: colors.brandPrimary, bottom: 84 + insets.bottom / 2 + spacing.md, opacity: pressed ? 0.9 : 1 },
          shadows.hover,
        ]}
      >
        <Ionicons name="add" size={28} color={colors.onBrandPrimary} />
      </Pressable>
    </View>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────

function motivationalHeadline(score: number, overdue: number, t: any): string {
  if (score >= 90) return t('home.headline_excellent', { defaultValue: 'Your home is thriving.' });
  if (score >= 75) return t('home.headline_great',     { defaultValue: 'Everything under control.' });
  if (overdue >= 5) return t('home.headline_catchup',  { defaultValue: 'A little catch-up today.' });
  if (score >= 60) return t('home.headline_good',      { defaultValue: 'A steady rhythm.' });
  return t('home.headline_gentle',                     { defaultValue: 'Small steps, real progress.' });
}

function motivationalMessage(score: number, overdue: number, t: any): string {
  if (score >= 90) return t('home.msg_excellent');
  if (score >= 75) return t('home.msg_great');
  if (score >= 60) return t('home.msg_good');
  if (overdue >= 5) return t('home.msg_catch_up');
  return t('home.msg_keep_going');
}

function StatPill({ colors, label, value, icon, tone, testID }: { colors: any; label: string; value: number; icon: any; tone?: string; testID?: string }) {
  return (
    <View testID={testID} style={[styles.pill, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }, shadows.soft]}>
      <View style={[styles.pillIcon, { backgroundColor: (tone ?? colors.brandPrimary) + '18' }]}>
        <Ionicons name={icon} size={14} color={tone ?? colors.brandPrimary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.number, { color: tone ?? colors.onSurface, fontSize: 20, lineHeight: 24 }]}>{value}</Text>
        <Text style={[typography.caption, { color: colors.onSurfaceTertiary, fontWeight: '500' }]}>{label}</Text>
      </View>
    </View>
  );
}

function RoomMini({ room, colors, onPress }: { room: Room; colors: any; onPress: () => void }) {
  const accent = room.color || colors.brandPrimary;
  return (
    <PremiumCard
      onPress={onPress}
      elevated="soft"
      bordered
      padded={false}
      style={{ width: 156, padding: spacing.md }}
    >
      <RoomScene kind={room.key || 'default'} color={accent} size={130} />
      <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: spacing.sm }]} numberOfLines={1}>
        {translateRoomName(room)}
      </Text>
    </PremiumCard>
  );
}

function Section({ title, tone, children, colors }: { title: string; tone?: string; children: React.ReactNode; colors: any }) {
  return (
    <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
      <Text style={[typography.eyebrow, { color: tone ?? colors.brandPrimary, marginBottom: spacing.md }]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  appBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.xl, paddingVertical: spacing.sm,
  },
  brandDot: { width: 10, height: 10, borderRadius: 5 },
  iconBtn: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  focusIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  welcomeIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  pillRow: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    marginTop: spacing.lg,
  },
  pill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pillIcon: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  fab: {
    position: 'absolute', right: spacing.xl,
    width: 56, height: 56, borderRadius: 28,
    alignItems: 'center', justifyContent: 'center',
  },
  timelineBtn: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    marginHorizontal: spacing.xl, marginTop: spacing.xl,
    padding: spacing.lg, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  timelineIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
