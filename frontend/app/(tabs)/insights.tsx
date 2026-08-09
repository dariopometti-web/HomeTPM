import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, RefreshControl, Pressable, Dimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BarChart, LineChart } from 'react-native-gifted-charts';

import { spacing, radius, elevation, typography } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Stats, InsightsTimeseries } from '@/src/api';
import HealthRing from '@/src/components/HealthRing';
import EmptyState from '@/src/components/premium/EmptyState';
import { useTranslation } from 'react-i18next';

type Period = '7d' | '30d' | '1y';

export default function InsightsScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const [stats, setStats] = useState<Stats | null>(null);
  const [ts, setTs] = useState<InsightsTimeseries | null>(null);
  const [period, setPeriod] = useState<Period>('30d');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (p: Period = period) => {
    try {
      const [s, tt] = await Promise.all([HomeTPM.stats(), HomeTPM.insightsTimeseries(p)]);
      setStats(s); setTs(tt);
    } catch (e) { console.log(e); }
    finally { setLoading(false); setRefreshing(false); }
  }, [period]);

  useFocusEffect(useCallback(() => { load(period); }, [period, load]));

  const width = Dimensions.get('window').width;
  const chartWidth = width - spacing.xl * 4;

  const barData = useMemo(() => {
    if (!ts) return [];
    // Only label a few ticks to avoid crowding.
    const step = Math.max(1, Math.floor(ts.buckets.length / 6));
    return ts.buckets.map((b, i) => {
      const d = new Date(b.date);
      let label = '';
      if (i % step === 0) {
        if (period === '1y') {
          // Show short month name for weekly buckets across the year.
          label = d.toLocaleDateString(i18n.language, { month: 'short' });
        } else {
          label = d.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' });
        }
      }
      return {
        value: b.completions,
        label,
        labelTextStyle: { color: colors.onSurfaceTertiary, fontSize: 9 },
        frontColor: b.completions > 0 ? colors.brandPrimary : colors.surfaceTertiary,
        topLabelComponent: b.completions > 0
          ? () => (
              <Text style={{ color: colors.onSurfaceSecondary, fontSize: 9, fontWeight: '600' }}>
                {b.completions}
              </Text>
            )
          : undefined,
      };
    });
  }, [ts, period, colors, i18n.language]);

  const lineData = useMemo(() => {
    if (!ts) return [];
    // Cumulative "momentum" curve — completions running total. Visually much
    // more satisfying than raw daily counts.
    let cum = 0;
    return ts.buckets.map(b => {
      cum += b.completions;
      return { value: cum, dataPointRadius: 3, dataPointColor: colors.brandPrimary };
    });
  }, [ts, colors]);

  const maxBar = Math.max(1, ...(ts?.buckets.map(b => b.completions) ?? [1]));

  if (loading || !ts) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  const PERIODS: { key: Period; label: string }[] = [
    { key: '7d', label: t('insights.period_7d') },
    { key: '30d', label: t('insights.period_30d') },
    { key: '1y', label: t('insights.period_1y') },
  ];

  const pickPeriod = (p: Period) => {
    if (p === period) return;
    Haptics.selectionAsync();
    setPeriod(p);
    setLoading(true);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="insights-screen">
      <SafeAreaView edges={['top']}>
        <View style={{ paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: spacing.md }}>
          <Text style={[styles.h1, { color: colors.onSurface }]}>{t('insights.title')}</Text>
        </View>
      </SafeAreaView>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(period); }} tintColor={colors.brandPrimary} />}
      >
        {/* Period selector — replaces the old static view */}
        <View style={[styles.periodRow, { backgroundColor: colors.surfaceSecondary }]}>
          {PERIODS.map(p => {
            const active = period === p.key;
            return (
              <Pressable
                key={p.key}
                testID={`period-${p.key}`}
                onPress={() => pickPeriod(p.key)}
                style={[styles.periodChip, { backgroundColor: active ? colors.brandPrimary : 'transparent' }]}
              >
                <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurface, fontWeight: '700', fontSize: 13 }}>
                  {p.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Health ring — center stage */}
        <View style={[styles.ringCard, { backgroundColor: colors.surfaceSecondary }]}>
          <HealthRing value={stats?.home_health_score ?? 0} label={t('home.health_label')} size={170} stroke={14} />
          <Text style={[styles.ringSub, { color: colors.onSurfaceTertiary }]}>{t('insights.health_sub')}</Text>
        </View>

        {/* NEW-USER STATE — hide stats + charts, show a single premium
            empty-state so the tab doesn't scream "0s everywhere". */}
        {stats?.is_new_user ? (
          <EmptyState
            icon="analytics-outline"
            title={t('insights.new_user_title', { defaultValue: 'Your insights start today' })}
            body={t('insights.new_user_body', { defaultValue: 'Complete a few tasks and this tab will fill with your streaks, momentum and top rooms.' })}
            style={{ marginTop: spacing.xl }}
          />
        ) : (
        <>
        {/* Hero streak & totals block — soul of the insights tab */}
        <View style={styles.heroRow}>
          <StatBig
            testID="streak-current"
            colors={colors}
            icon="flame-outline"
            iconColor="#FF9500"
            value={String(ts.streak_current)}
            label={t('insights.streak_current')}
          />
          <StatBig
            testID="streak-best"
            colors={colors}
            icon="trophy-outline"
            iconColor="#FFCC00"
            value={String(ts.streak_best)}
            label={t('insights.streak_best')}
          />
        </View>
        <View style={styles.heroRow}>
          <StatBig
            testID="totals-completions"
            colors={colors}
            icon="checkmark-done-outline"
            iconColor={colors.brandPrimary}
            value={String(ts.totals.completions)}
            label={t('insights.total_completions')}
          />
          <StatBig
            testID="totals-minutes"
            colors={colors}
            icon="time-outline"
            iconColor="#5AC8FA"
            value={humanMinutes(ts.totals.minutes, t)}
            label={t('insights.total_minutes')}
          />
        </View>

        {/* Bar chart — daily / weekly completions */}
        <SectionTitle text={t('insights.completions_chart_title')} colors={colors} />
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: -spacing.sm, marginBottom: spacing.md }}>
          {t(`insights.completions_chart_sub_${period}`)}
        </Text>
        <View style={[styles.chartCard, { backgroundColor: colors.surfaceSecondary }]}>
          <BarChart
            data={barData}
            barWidth={period === '7d' ? 26 : period === '30d' ? 8 : 12}
            spacing={period === '7d' ? 14 : 4}
            noOfSections={4}
            maxValue={Math.max(4, Math.ceil(maxBar * 1.15))}
            hideRules={false}
            rulesType="dashed"
            rulesColor={colors.surfaceTertiary}
            xAxisColor={colors.surfaceTertiary}
            yAxisColor={'transparent'}
            yAxisTextStyle={{ color: colors.onSurfaceTertiary, fontSize: 10 }}
            width={chartWidth}
            height={160}
            initialSpacing={8}
            hideYAxisText={false}
            disableScroll={period === '7d'}
          />
        </View>

        {/* Line chart — cumulative momentum */}
        <SectionTitle text={t('insights.momentum_chart_title')} colors={colors} />
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: -spacing.sm, marginBottom: spacing.md }}>
          {t('insights.momentum_chart_sub')}
        </Text>
        <View style={[styles.chartCard, { backgroundColor: colors.surfaceSecondary }]}>
          <LineChart
            data={lineData}
            width={chartWidth}
            height={140}
            hideDataPoints={lineData.length > 30}
            color={colors.brandPrimary}
            thickness={2.5}
            areaChart
            startFillColor={colors.brandPrimary}
            endFillColor={colors.brandPrimary}
            startOpacity={0.25}
            endOpacity={0.02}
            noOfSections={3}
            hideRules={false}
            rulesType="dashed"
            rulesColor={colors.surfaceTertiary}
            xAxisColor={colors.surfaceTertiary}
            yAxisColor={'transparent'}
            yAxisTextStyle={{ color: colors.onSurfaceTertiary, fontSize: 10 }}
            initialSpacing={8}
            disableScroll
          />
        </View>

        {/* Top rooms */}
        <SectionTitle text={t('insights.top_rooms')} colors={colors} />
        {ts.top_rooms.length === 0 ? (
          <EmptyLine colors={colors} label={t('insights.top_rooms_empty')} />
        ) : (
          <View style={{ gap: spacing.sm }}>
            {ts.top_rooms.map((r, i) => {
              const localized = r.key ? t(`rooms.${r.key}`, { defaultValue: r.name }) : r.name;
              return (
                <View key={r.room_id} style={[styles.roomRow, { backgroundColor: colors.surfaceSecondary }]}>
                  <View style={[styles.rank, { backgroundColor: i === 0 ? '#FFD60A22' : colors.surfaceTertiary }]}>
                    <Text style={{ fontSize: 14, fontWeight: '800', color: colors.onSurface }}>{i + 1}</Text>
                  </View>
                  <Text style={{ color: colors.onSurface, flex: 1, fontWeight: '600' }}>{localized}</Text>
                  <Text style={{ color: colors.brandPrimary, fontWeight: '700' }}>
                    {t('insights.n_completions', { n: r.completions })}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        {/* Attention rooms */}
        {ts.attention_rooms.length > 0 && (
          <>
            <SectionTitle text={t('insights.attention_rooms')} colors={colors} tone={colors.error} />
            <View style={{ gap: spacing.sm }}>
              {ts.attention_rooms.map((r, i) => {
                const localized = r.key ? t(`rooms.${r.key}`, { defaultValue: r.name }) : r.name;
                return (
                  <View key={r.room_id} style={[styles.roomRow, { backgroundColor: colors.surfaceSecondary }]}>
                    <View style={[styles.rank, { backgroundColor: colors.error + '22' }]}>
                      <Ionicons name="alert-circle" size={16} color={colors.error} />
                    </View>
                    <Text style={{ color: colors.onSurface, flex: 1, fontWeight: '600' }}>{localized}</Text>
                    <Text style={{ color: colors.error, fontWeight: '700' }}>
                      {t('insights.n_overdue', { n: r.overdue })}
                    </Text>
                  </View>
                );
              })}
            </View>
          </>
        )}
        </>
        )}
      </ScrollView>
    </View>
  );
}

function humanMinutes(min: number, t: any): string {
  if (min < 60) return t('insights.minutes_short', { n: min });
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function StatBig({ colors, icon, iconColor, value, label, testID }: { colors: any; icon: keyof typeof Ionicons.glyphMap; iconColor: string; value: string; label: string; testID?: string }) {
  return (
    <View testID={testID} style={[styles.statBig, { backgroundColor: colors.surfaceSecondary }]}>
      <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: iconColor + '18' }}>
        <Ionicons name={icon} size={20} color={iconColor} />
      </View>
      <Text style={[styles.statBigValue, { color: colors.onSurface }]}>{value}</Text>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, fontWeight: '500' }}>{label}</Text>
    </View>
  );
}

function SectionTitle({ text, tone, colors }: { text: string; tone?: string; colors: any }) {
  return (
    <Text style={[styles.sectionTitle, { color: tone ?? colors.onSurface }]}>{text}</Text>
  );
}

function EmptyLine({ colors, label }: { colors: any; label: string }) {
  return (
    <View style={{ paddingVertical: spacing.lg, alignItems: 'center' }}>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13 }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  h1: { fontSize: 34, fontWeight: '700', letterSpacing: -0.8 },
  periodRow: { flexDirection: 'row', padding: 4, borderRadius: 999, marginTop: spacing.sm, gap: 2 },
  periodChip: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 10, borderRadius: 999 },
  ringCard: { alignItems: 'center', padding: spacing.xl, borderRadius: radius.lg, marginTop: spacing.lg },
  ringSub: { marginTop: spacing.sm, fontSize: 12 },
  heroRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  statBig: { flex: 1, borderRadius: radius.md, padding: spacing.lg, alignItems: 'flex-start', ...elevation.card },
  statBigValue: { fontSize: 26, fontWeight: '800', marginTop: 6, letterSpacing: -0.5 },
  sectionTitle: { fontSize: 15, fontWeight: '700', marginTop: spacing.xl, marginBottom: spacing.md, letterSpacing: 0.3, textTransform: 'uppercase' },
  chartCard: { borderRadius: radius.lg, paddingVertical: spacing.md, paddingRight: spacing.md, ...elevation.card, alignItems: 'center' },
  roomRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md },
  rank: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});
