import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Pressable, ActivityIndicator, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';

import { spacing, radius, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Dashboard, Room, Task, translateRoomName, translateTaskName } from '@/src/api';
import TaskRow from '@/src/components/TaskRow';
import WeatherAdviceBlock from '@/src/components/WeatherAdviceBlock';
import SmartSuggestionsBlock from '@/src/components/SmartSuggestionsBlock';
import HomeBrief from '@/src/components/HomeBrief';
import PremiumCard from '@/src/components/premium/PremiumCard';
import EmptyState from '@/src/components/premium/EmptyState';
import HeroHome from '@/src/components/premium/HeroHome';
import HomeIntelligenceHero from '@/src/components/HomeIntelligenceHero';
import HomeIntelligenceSection from '@/src/components/HomeIntelligenceSection';
import type { HomeInsight, HeroState } from '@/src/api';
import { ensurePermissions, syncSchedule, areNotificationsEnabled } from '@/src/notifications';
import { maybeRegisterPushContextual } from '@/src/notifications/push';

// -----------------------------------------------------------------------
// Home (Phase 3) — final editorial layout.
//
// Vertical rhythm:
//   ① App bar
//   ② HeroHome — premium ambient background + Health Ring integrated
//   ③ HouseTwin — interactive 2.5D diorama of the user's home
//   ④ Focus of today
//   ⑤ Weather + AI Insight
//   ⑥ Secondary lists (Overdue · Today · Upcoming)
// -----------------------------------------------------------------------

export default function HomeScreen() {
  const { colors } = useTheme();
  const { width: winWidth } = useWindowDimensions();
  const { t } = useTranslation();
  const router = useRouter();

  const [data, setData] = useState<Dashboard | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [locationLabel, setLocationLabel] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [intel, setIntel] = useState<{
    primary: HomeInsight | null;
    secondary: HomeInsight[];
    heroState: HeroState;
  }>({ primary: null, secondary: [], heroState: 'calm' });
  const lastNotifSyncRef = useRef<number>(0);
  const lastIntelRefreshRef = useRef<number>(0);

  const loadIntel = useCallback(async (allowRefresh: boolean) => {
    try {
      // Debounce: engine refresh (which may call AI) is throttled to at
      // most once every 5 minutes from the client side. The server has
      // its own cooldown/fingerprint check — this is just to avoid
      // spamming the endpoint on tab switches.
      const now = Date.now();
      if (allowRefresh && now - lastIntelRefreshRef.current > 5 * 60_000) {
        lastIntelRefreshRef.current = now;
        try { await HomeTPM.intelligenceRefresh(); } catch { /* non-fatal */ }
      }
      const r = await HomeTPM.intelligenceInsights('active', 20);
      setIntel({ primary: r.primary, secondary: r.secondary || [], heroState: r.hero_state });
    } catch (e) {
      // Non-fatal — Hero will fall back to deterministic state from counts.
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const [d, r] = await Promise.all([HomeTPM.dashboard(), HomeTPM.rooms()]);
      setData(d);
      setRooms(r);
      try { const p = await HomeTPM.preferences(); setLocationLabel(p.location?.label); } catch { /* ignore */ }
      // Home Intelligence pull (silent; allowed to refresh on each focus).
      loadIntel(true);
      (async () => {
        try {
          const now = Date.now();
          if (now - lastNotifSyncRef.current < 5 * 60_000) return;
          if (!(await areNotificationsEnabled())) return;
          await ensurePermissions(true);
          const all = await HomeTPM.tasks();
          await syncSchedule(all);
          lastNotifSyncRef.current = now;
          // FASE 5 — once local permission is granted (or already granted),
          // register the native push token with the backend relay. This is
          // the contextual moment the UX framework calls for: the user
          // just opened Home, so the connection to "we might notify you"
          // is clear.
          try { await maybeRegisterPushContextual(); } catch { /* non-fatal */ }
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
  }, [loadIntel]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onRefresh = () => { setRefreshing(true); Haptics.selectionAsync(); load(); };
  const roomById = (id?: string | null) => translateRoomName(rooms.find(r => r.id === id));

  const focusTask: Task | undefined = useMemo(() => {
    if (!data) return undefined;
    if (data.overdue.length > 0) return data.overdue[0];
    if (data.today.length > 0) return data.today[0];
    return undefined;
  }, [data]);

  // Room-level status: `statusById` era usato solo dal legacy HouseTwin che
  // non è più montato nella Home. Lasciato commentato come rollback tecnico.
  // const statusById: Record<string, RoomStatus> = useMemo(() => { ... }, [data, rooms]);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 6) return t('home.greeting_night', { defaultValue: 'Good night' });
    if (h < 12) return t('home.greeting_morning', { defaultValue: 'Good morning' });
    if (h < 18) return t('home.greeting_afternoon', { defaultValue: 'Good afternoon' });
    return t('home.greeting_evening', { defaultValue: 'Good evening' });
  }, [t]);

  const headline = useMemo(() => {
    if (!data) return t('home.headline_gentle');
    const s = data.health_score;
    if (s >= 90) return t('home.headline_excellent');
    if (s >= 75) return t('home.headline_great');
    if ((data.counts.overdue ?? 0) >= 5) return t('home.headline_catchup');
    if (s >= 60) return t('home.headline_good');
    return t('home.headline_gentle');
  }, [data, t]);

  const statusLine = useMemo(() => {
    if (!data) return '';
    if (data.is_new_user) return t('home.status_new_home', { defaultValue: 'Your home starts here.' });
    const parts: string[] = [];
    if (data.counts.overdue > 0) parts.push(t('home.n_overdue', { count: data.counts.overdue, defaultValue: `${data.counts.overdue} overdue` }));
    if (data.counts.today > 0) parts.push(t('home.n_today', { count: data.counts.today, defaultValue: `${data.counts.today} today` }));
    if (data.counts.upcoming > 0) parts.push(t('home.n_upcoming', { count: data.counts.upcoming, defaultValue: `${data.counts.upcoming} upcoming` }));
    if (parts.length === 0) return t('home.status_all_good', { defaultValue: 'Everything on track.' });
    return parts.join(' · ');
  }, [data, t]);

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
        {/* ① HERO PREMIUM */}
        <HeroHome
          greeting={greeting}
          headline={headline}
          status={statusLine}
          healthScore={data?.health_score ?? 100}
          onPress={() => router.push('/health-detail')}
          testID="hero-home"
        />

        {/* ② HOME INTELLIGENCE HERO — HomeTPM 1.1 (Phase 3, Nov 2026).
            Semantic Hero connected to the real Intelligence engine. Falls
            back to a deterministic state (`calm` / `maintenance` / `attention`)
            computed from task counts when the Intelligence pull hasn't
            resolved yet or when no insights are present. */}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
          {(() => {
            const overdueCount = data?.overdue?.length ?? 0;
            const upcomingCount = data?.upcoming?.length ?? data?.today?.length ?? 0;
            // When the backend already told us the semantic state, trust it.
            // When it hasn't yet, derive a safe fallback from the counts.
            const fallbackState: HeroState =
              overdueCount > 0 ? 'attention' : upcomingCount > 0 ? 'maintenance' : 'calm';
            const heroState: HeroState = intel.heroState || fallbackState;
            const hasPrimary = !!intel.primary;
            return (
              <HomeIntelligenceHero
                state={heroState}
                primary={intel.primary}
                overdueCount={overdueCount}
                upcomingCount={upcomingCount}
                onPress={
                  hasPrimary
                    ? () => {
                        // Opening the Hero focuses the primary insight. We
                        // scroll to the section (handled by SmartSuggestions /
                        // HomeIntelligenceSection below) which is the natural
                        // place to answer. The Section always renders the
                        // primary at the top so the user lands on it.
                        try {
                          // Lightweight focus hint: just let the Section mount
                          // the sheet when the user then taps the primary card.
                        } catch { /* non-fatal */ }
                      }
                    : heroState !== 'calm'
                    ? () => router.push('/(tabs)/tasks')
                    : undefined
                }
              />
            );
          })()}
        </View>

        {/* HOME INTELLIGENCE SECTION — Phase 3. Primary + secondary insights
            with interactive bottom sheet, Premium teaser for Free users,
            and elegant empty state. Insight ≠ Suggestion ≠ Task. */}
        <HomeIntelligenceSection
          primary={intel.primary}
          secondary={intel.secondary}
          onChanged={() => loadIntel(false)}
        />

        {/* ③ FOCUS DI OGGI */}
        {focusTask && (
          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.sm }]}>
              {t('home.focus_today_eyebrow')}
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
        )}

        {/* ④ WEATHER + AI */}
        <View style={{ marginTop: spacing.xxl, paddingHorizontal: spacing.xl }}>
          <WeatherAdviceBlock locationLabel={locationLabel} />
        </View>

        {/* ④bis SMART SUGGESTIONS — deterministic rule engine (BLOCCO D).
            Free-tier contextual hints. Never Tasks, never Health Score,
            never notifications. Rendered as a compact horizontal carousel
            so the Home stays scannable even with many active items. */}
        <SmartSuggestionsBlock />

        {/* NEO iter 44 — HomeBrief: 2–4 informational pills for empty
            Today. Deterministic (season/dashboard/tips catalog), zero
            LLM. Rendered AFTER Suggestions so actionable nudges retain
            visual priority. Hidden by the component when no pill fires. */}
        <HomeBrief dashboard={data} screenWidth={winWidth} />

        {/* ⑤ SECONDARY — Overdue / Today / Upcoming */}
        {data && data.overdue.length > 0 && (
          <Section title={t('home.overdue')} colors={colors}>
            {data.overdue.map(tk => (
              <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
            ))}
          </Section>
        )}

        <Section title={t('home.today')} colors={colors}>
          {data && data.today.length === 0 ? (
            <EmptyState
              compact
              icon="sunny-outline"
              title={t('home.empty_today_title')}
              body={t('home.empty_today_body')}
            />
          ) : (
            data?.today.map(tk => (
              <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
            ))
          )}
        </Section>

        <Section title={t('home.upcoming_week')} colors={colors}>
          {data && data.upcoming.length === 0 ? (
            <EmptyState
              compact
              icon="calendar-outline"
              title={t('home.empty_upcoming_title')}
              body={t('home.empty_upcoming_body')}
            />
          ) : (
            data?.upcoming.slice(0, 6).map(tk => (
              <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
            ))
          )}
        </Section>

        {/* Timeline discreet link */}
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
            <Ionicons name="time-outline" size={18} color={colors.onBrandSecondary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[typography.emphasized, { color: colors.onSurface }]}>{t('timeline.title')}</Text>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]}>{t('timeline.subtitle')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>
      </ScrollView>
    </View>
  );
}

function Section({ title, children, colors }: { title: string; children: React.ReactNode; colors: any }) {
  return (
    <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
      <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.md }]}>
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
  timelineBtn: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    marginHorizontal: spacing.xl, marginTop: spacing.xl,
    padding: spacing.lg, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  timelineIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  // ---- Twin V2 entry card (Aug 2026) ----
  twinV2Card: {
    marginTop: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    ...shadows.floating,
  },
  twinV2Left: {
    width: 56, height: 56,
    alignItems: 'center', justifyContent: 'center',
  },
  twinV2IconWrap: {
    width: 56, height: 56,
    borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  // Legacy Digital Twin backdrop (non più usato, mantenuto come rollback).
  twinStage: {
    position: 'relative',
    marginTop: spacing.xs,
    borderRadius: radius.lg,
    overflow: 'hidden',
    paddingVertical: spacing.md,
    ...shadows.floating,
  },
  twinFloorShadow: {
    position: 'absolute',
    left: '10%',
    right: '10%',
    bottom: '6%',
    height: 18,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.28)',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 8 },
    transform: [{ scaleY: 0.35 }],
  },
});
