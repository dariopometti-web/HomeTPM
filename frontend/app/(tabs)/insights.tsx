/**
 * Statistics V2 — HomeTPM 1.1 (Nov 2026)
 *
 * Four blocks, one answer each:
 *   A — "Come sta la mia casa?"          → health_score + status + CTA
 *   B — "Cosa è successo nel periodo?"   → completions chart + hero stats
 *   C — "Cosa HomeTPM ha imparato?"      → learning signals (knowledge, enrichment, insights)
 *   D — "Cosa richiede attenzione?"      → attention rooms, warranty 60d, high-priority insights
 *
 * Data sources (all scoped per home_id by the backend):
 *   • GET /api/stats                     → current health score (period-independent)
 *   • GET /api/insights/timeseries       → completions chart + attention_rooms (period)
 *   • GET /api/insights/learning         → knowledge/enrichment/insights (period) + warranty 60d (snapshot)
 *   • GET /api/intelligence/insights     → high-priority active insights (snapshot)
 *
 * We never render zero when the backend reported `null` or did not supply
 * the metric. Every CTA either navigates to a real screen or stays
 * informative — no dead buttons.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
  Pressable,
  Dimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BarChart } from 'react-native-gifted-charts';

import { spacing, radius, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import {
  HomeTPM,
  Stats,
  InsightsTimeseries,
  InsightsLearning,
  HomeInsight,
} from '@/src/api';
import EmptyState from '@/src/components/premium/EmptyState';
import { useTranslation } from 'react-i18next';

type Period = '7d' | '30d' | '1y';
type LoadError = 'none' | 'auth' | 'network';

type SnapshotData = {
  stats: Stats | null;
  highPriorityInsights: HomeInsight[];
};

type PeriodData = {
  timeseries: InsightsTimeseries | null;
  timeseriesError: LoadError;
  learning: InsightsLearning | null;
  learningError: LoadError;
};

export default function InsightsScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();

  const [period, setPeriod] = useState<Period>('30d');

  // Snapshot = current state, independent from the period selector.
  const [snapshot, setSnapshot] = useState<SnapshotData | null>(null);
  const [snapshotError, setSnapshotError] = useState<LoadError>('none');

  // Period-scoped data = reloads whenever `period` changes.
  const [periodData, setPeriodData] = useState<PeriodData | null>(null);
  const [periodError, setPeriodError] = useState<LoadError>('none');

  const [initialLoading, setInitialLoading] = useState(true);
  const [periodLoading, setPeriodLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // --- helpers -----------------------------------------------------------
  const classifyError = (e: any): LoadError => {
    const status = e?.response?.status;
    if (status === 401 || status === 403) return 'auth';
    return 'network';
  };

  const loadSnapshot = useCallback(async () => {
    try {
      const [s, intel] = await Promise.all([
        HomeTPM.stats().catch(err => { throw err; }),
        HomeTPM.intelligenceInsights('active', 50).catch(() => null),
      ]);
      const high: HomeInsight[] =
        intel?.insights?.filter(x => x.priority === 'high' && x.state === 'active').slice(0, 5) ?? [];
      setSnapshot({ stats: s, highPriorityInsights: high });
      setSnapshotError('none');
    } catch (e) {
      setSnapshotError(classifyError(e));
      setSnapshot(prev => prev); // keep last-good data on error
    }
  }, []);

  const loadPeriod = useCallback(async (p: Period) => {
    // Independent fetches — if `learning` fails but `timeseries` works we
    // still render the completions chart (and vice-versa). Partial
    // unavailability of ONE endpoint must not blank out the other.
    const [tsRes, learnRes] = await Promise.allSettled([
      HomeTPM.insightsTimeseries(p),
      HomeTPM.insightsLearning(p),
    ]);
    const ts = tsRes.status === 'fulfilled' ? tsRes.value : null;
    const learn = learnRes.status === 'fulfilled' ? learnRes.value : null;
    const tsErr: LoadError = tsRes.status === 'fulfilled' ? 'none' : classifyError(tsRes.reason);
    const learnErr: LoadError = learnRes.status === 'fulfilled' ? 'none' : classifyError(learnRes.reason);
    setPeriodData({
      timeseries: ts,
      timeseriesError: tsErr,
      learning: learn,
      learningError: learnErr,
    });
    // The screen-level `periodError` surfaces only when BOTH endpoints fail
    // (whole block becomes unactionable). Otherwise it stays 'none' and the
    // individual cards show their own targeted error.
    setPeriodError(tsErr !== 'none' && learnErr !== 'none' ? tsErr : 'none');
  }, []);

  // Initial load — snapshot + current period together.
  useEffect(() => {
    (async () => {
      await Promise.all([loadSnapshot(), loadPeriod(period)]);
      setInitialLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reload snapshot every time the tab regains focus (not the period
  // data — that's expensive and would flicker on every tab switch).
  useFocusEffect(
    useCallback(() => {
      if (!initialLoading) loadSnapshot();
    }, [initialLoading, loadSnapshot]),
  );

  // Period change → reload the period-dependent part only.
  useEffect(() => {
    if (initialLoading) return;
    setPeriodLoading(true);
    loadPeriod(period).finally(() => setPeriodLoading(false));
  }, [period, initialLoading, loadPeriod]);

  const onPullToRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadSnapshot(), loadPeriod(period)]);
    setRefreshing(false);
  }, [loadSnapshot, loadPeriod, period]);

  const pickPeriod = (p: Period) => {
    if (p === period) return;
    Haptics.selectionAsync();
    setPeriod(p);
  };

  // --- derived chart data ------------------------------------------------
  const width = Dimensions.get('window').width;
  const chartWidth = width - spacing.xl * 4;

  const barData = useMemo(() => {
    const ts = periodData?.timeseries;
    if (!ts || ts.buckets.length === 0) return [];
    const step = Math.max(1, Math.floor(ts.buckets.length / 6));
    return ts.buckets.map((b, i) => {
      const d = new Date(b.date);
      let label = '';
      if (i % step === 0) {
        label = period === '1y'
          ? d.toLocaleDateString(i18n.language, { month: 'short' })
          : d.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' });
      }
      return {
        value: b.completions,
        label,
        labelTextStyle: { color: colors.onSurfaceTertiary, fontSize: 9 },
        frontColor: b.completions > 0 ? colors.brandPrimary : colors.surfaceTertiary,
        topLabelComponent: b.completions > 0
          ? () => (
              <Text
                style={{ color: colors.onSurfaceSecondary, fontSize: 9, fontWeight: '600' }}
              >
                {b.completions}
              </Text>
            )
          : undefined,
      };
    });
  }, [periodData, period, colors, i18n.language]);

  const maxBar = Math.max(1, ...(periodData?.timeseries?.buckets.map(b => b.completions) ?? [1]));

  // --- initial loading ---------------------------------------------------
  if (initialLoading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.surface }]}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  // --- hard auth error — override entire screen -------------------------
  if (snapshotError === 'auth' && periodError === 'auth') {
    return (
      <View style={[styles.center, { backgroundColor: colors.surface }]} testID="insights-auth-error">
        <EmptyState
          icon="lock-closed-outline"
          title={t('insights.v2.err_auth_title')}
          body={t('insights.v2.err_auth_body')}
        />
      </View>
    );
  }

  // "True first-run" state (no CORE tasks + no appliances + no rooms). We
  // hard-gate B/C/D only in this case. A home that is simply in the Health
  // "learning" state (score=null but has history) must keep its charts
  // and learning signals visible — Block A will show the Learning badge
  // on its own via CurrentStateCard.
  const isNewUser = snapshot?.stats?.is_new_user === true;

  const PERIODS: { key: Period; label: string }[] = [
    { key: '7d', label: t('insights.period_7d') },
    { key: '30d', label: t('insights.period_30d') },
    { key: '1y', label: t('insights.period_1y') },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="insights-screen">
      <SafeAreaView edges={['top']}>
        <View
          style={{
            paddingHorizontal: spacing.xl,
            paddingTop: spacing.sm,
            paddingBottom: spacing.md,
          }}
        >
          <Text style={[styles.h1, { color: colors.onSurface }]}>{t('insights.title')}</Text>
          <Text style={[styles.h1Sub, { color: colors.onSurfaceTertiary }]}>
            {t('insights.v2.subtitle')}
          </Text>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onPullToRefresh}
            tintColor={colors.brandPrimary}
          />
        }
      >
        {/* -------------------------------------------------------------- */}
        {/* BLOCK A — Stato attuale (period-independent)                   */}
        {/* -------------------------------------------------------------- */}
        <BlockHeader
          text={t('insights.v2.block_a_title')}
          hint={t('insights.v2.block_a_hint')}
          colors={colors}
        />
        <CurrentStateCard
          stats={snapshot?.stats ?? null}
          hasError={snapshotError !== 'none'}
          colors={colors}
          t={t}
          onPress={() => router.push('/health-detail')}
        />

        {/* -------------------------------------------------------------- */}
        {/* Period selector + period-scoped blocks                         */}
        {/* -------------------------------------------------------------- */}
        <View style={[styles.periodRow, { backgroundColor: colors.surfaceSecondary }]}>
          {PERIODS.map(p => {
            const active = period === p.key;
            return (
              <Pressable
                key={p.key}
                testID={`period-${p.key}`}
                onPress={() => pickPeriod(p.key)}
                style={[
                  styles.periodChip,
                  { backgroundColor: active ? colors.brandPrimary : 'transparent' },
                ]}
              >
                <Text
                  style={{
                    color: active ? colors.onBrandPrimary : colors.onSurface,
                    fontWeight: '700',
                    fontSize: 13,
                  }}
                >
                  {p.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Period loading / error state */}
        {periodLoading && (
          <View style={{ paddingVertical: spacing.lg, alignItems: 'center' }}>
            <ActivityIndicator color={colors.brandPrimary} />
          </View>
        )}

        {!periodLoading && periodError === 'network' && (
          <ErrorCard
            icon="cloud-offline-outline"
            title={t('insights.v2.err_network_title')}
            body={t('insights.v2.err_network_body')}
            cta={t('common.retry')}
            onCta={() => loadPeriod(period)}
            colors={colors}
          />
        )}

        {!periodLoading && periodError === 'auth' && (
          <ErrorCard
            icon="lock-closed-outline"
            title={t('insights.v2.err_auth_title')}
            body={t('insights.v2.err_auth_body')}
            colors={colors}
          />
        )}

        {!periodLoading && periodError === 'none' && periodData && isNewUser && (
          <EmptyState
            icon="analytics-outline"
            title={t('insights.v2.new_user_title')}
            body={t('insights.v2.new_user_body')}
            style={{ marginTop: spacing.xl }}
          />
        )}

        {!periodLoading && periodError === 'none' && periodData && !isNewUser && (
          <>
            {/* ------------------------------------------------------- */}
            {/* BLOCK B — Cosa è successo (period-dependent)            */}
            {/* ------------------------------------------------------- */}
            <BlockHeader
              text={t('insights.v2.block_b_title')}
              hint={t('insights.v2.block_b_hint')}
              colors={colors}
            />
            {/* Stat grid — each tile only renders if its backing source
                succeeded; a per-source failure degrades gracefully instead
                of blanking out the whole row. */}
            <View style={styles.statGrid}>
              {periodData.timeseries ? (
                <StatTile
                  testID="stat-completions"
                  icon="checkmark-done-outline"
                  iconColor={colors.brandPrimary}
                  value={String(periodData.timeseries.totals.completions)}
                  label={t('insights.v2.stat_completions')}
                  colors={colors}
                />
              ) : (
                <StatTileUnavailable
                  testID="stat-completions-unavailable"
                  icon="checkmark-done-outline"
                  label={t('insights.v2.stat_completions')}
                  colors={colors}
                />
              )}
              {periodData.learning ? (
                <StatTile
                  testID="stat-suggestions-scheduled"
                  icon="sparkles-outline"
                  iconColor="#AF52DE"
                  value={String(periodData.learning.learning.suggestions_scheduled.count)}
                  label={t('insights.v2.stat_suggestions_scheduled')}
                  colors={colors}
                />
              ) : (
                <StatTileUnavailable
                  testID="stat-suggestions-scheduled-unavailable"
                  icon="sparkles-outline"
                  label={t('insights.v2.stat_suggestions_scheduled')}
                  colors={colors}
                />
              )}
              {periodData.learning ? (
                <StatTile
                  testID="stat-insights-answered"
                  icon="chatbubble-ellipses-outline"
                  iconColor="#5AC8FA"
                  value={String(periodData.learning.learning.insights_answered.count)}
                  label={t('insights.v2.stat_insights_answered')}
                  colors={colors}
                />
              ) : (
                <StatTileUnavailable
                  testID="stat-insights-answered-unavailable"
                  icon="chatbubble-ellipses-outline"
                  label={t('insights.v2.stat_insights_answered')}
                  colors={colors}
                />
              )}
            </View>

            {/* Chart — only when the timeseries endpoint succeeded. */}
            {periodData.timeseries ? (
              barData.length === 0 ? (
                <EmptyBlockLine
                  icon="bar-chart-outline"
                  label={t('insights.v2.period_empty')}
                  colors={colors}
                />
              ) : (
                <View
                  style={[styles.chartCard, { backgroundColor: colors.surfaceSecondary }]}
                  testID="completions-chart"
                >
                  <Text style={[styles.chartTitle, { color: colors.onSurface }]}>
                    {t('insights.v2.chart_title')}
                  </Text>
                  <Text style={[styles.chartSub, { color: colors.onSurfaceTertiary }]}>
                    {t(`insights.completions_chart_sub_${period}`)}
                  </Text>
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
              )
            ) : (
              <ErrorCard
                icon="cloud-offline-outline"
                title={t('insights.v2.err_network_title')}
                body={t('insights.v2.err_network_body')}
                cta={t('common.retry')}
                onCta={() => loadPeriod(period)}
                colors={colors}
              />
            )}

            {/* ------------------------------------------------------- */}
            {/* BLOCK C — Cosa HomeTPM ha imparato                      */}
            {/* ------------------------------------------------------- */}
            <BlockHeader
              text={t('insights.v2.block_c_title')}
              hint={t('insights.v2.block_c_hint')}
              colors={colors}
            />
            {periodData.learning ? (
              <LearningList
                learning={periodData.learning}
                colors={colors}
                t={t}
              />
            ) : (
              <ErrorCard
                icon="cloud-offline-outline"
                title={t('insights.v2.err_network_title')}
                body={t('insights.v2.err_network_body')}
                cta={t('common.retry')}
                onCta={() => loadPeriod(period)}
                colors={colors}
              />
            )}

            {/* ------------------------------------------------------- */}
            {/* BLOCK D — Richiede attenzione (snapshot + period mix)   */}
            {/* ------------------------------------------------------- */}
            <AttentionBlock
              attentionRooms={periodData.timeseries?.attention_rooms ?? []}
              warrantyCount={periodData.learning?.upcoming.warranty_upcoming_60d.count ?? 0}
              highPriorityInsights={snapshot?.highPriorityInsights ?? []}
              colors={colors}
              t={t}
              onPressRoom={(roomId) => router.push(`/room/${roomId}`)}
              onPressWarranties={() => router.push('/(tabs)/my-home')}
              onPressInsight={(_id) => router.push('/(tabs)/home')}
            />
          </>
        )}
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Block A — Current state card
// ---------------------------------------------------------------------------
function CurrentStateCard({
  stats,
  hasError,
  colors,
  t,
  onPress,
}: {
  stats: Stats | null;
  hasError: boolean;
  colors: any;
  t: (k: string, o?: any) => string;
  onPress: () => void;
}) {
  if (hasError && !stats) {
    return (
      <ErrorCard
        icon="cloud-offline-outline"
        title={t('insights.v2.err_network_title')}
        body={t('insights.v2.err_network_body')}
        colors={colors}
      />
    );
  }
  if (!stats) return null;

  const score = stats.home_health_score;
  const status = stats.home_health_status ?? (score === null ? 'learning' : 'healthy');
  const isLearning = score === null || status === 'learning';

  // Map status → colour accent (reuses the same semantics as Hero/Home).
  const statusColor =
    status === 'healthy' ? '#34C759'
    : status === 'attention' ? '#FFCC00'
    : status === 'critical' ? colors.error
    : colors.onSurfaceTertiary; // learning

  const scoreLabel = isLearning
    ? '—'
    : String(Math.round(score as number));

  return (
    <Pressable
      testID="current-state-card"
      onPress={onPress}
      style={({ pressed }) => [
        styles.stateCard,
        { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.9 : 1 },
      ]}
    >
      <View style={{ flex: 1 }}>
        <Text style={[styles.stateCardLabel, { color: colors.onSurfaceTertiary }]}>
          {t('insights.v2.health_label')}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', marginTop: 4 }}>
          <Text style={[styles.stateCardScore, { color: colors.onSurface }]}>{scoreLabel}</Text>
          {!isLearning && (
            <Text style={[styles.stateCardMax, { color: colors.onSurfaceTertiary }]}> / 100</Text>
          )}
        </View>
        <View style={styles.stateChipRow}>
          <View style={[styles.stateChip, { backgroundColor: statusColor + '18' }]}>
            <View style={[styles.stateDot, { backgroundColor: statusColor }]} />
            <Text style={[styles.stateChipText, { color: statusColor }]}>
              {t(`insights.v2.status.${status}`, {
                defaultValue: t(`health.status_label.${status}`, { defaultValue: '' }),
              })}
            </Text>
          </View>
        </View>
      </View>
      <View style={{ alignItems: 'center', marginLeft: spacing.md }}>
        <Text style={[styles.ctaDetail, { color: colors.brandPrimary }]}>
          {t('insights.v2.open_detail')}
        </Text>
        <Ionicons name="chevron-forward" size={18} color={colors.brandPrimary} />
      </View>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Block C — Learning list (one row per signal)
// ---------------------------------------------------------------------------
function LearningList({
  learning,
  colors,
  t,
}: {
  learning: InsightsLearning;
  colors: any;
  t: (k: string, o?: any) => string;
}) {
  const rows = [
    {
      key: 'knowledge',
      icon: 'home-outline' as const,
      iconColor: colors.brandPrimary,
      count: learning.learning.knowledge_answered.count,
      label: t('insights.v2.learn_knowledge'),
      hint: t('insights.v2.learn_knowledge_hint'),
    },
    {
      key: 'enrichment',
      icon: 'hardware-chip-outline' as const,
      iconColor: '#AF52DE',
      count: learning.learning.appliances_enriched.count,
      label: t('insights.v2.learn_enrichment'),
      hint: t('insights.v2.learn_enrichment_hint'),
    },
    {
      key: 'insights_handled',
      icon: 'bulb-outline' as const,
      iconColor: '#FFCC00',
      count:
        learning.learning.insights_answered.count +
        learning.learning.insights_dismissed.count,
      label: t('insights.v2.learn_insights_handled'),
      hint: t('insights.v2.learn_insights_handled_detail', {
        answered: learning.learning.insights_answered.count,
        dismissed: learning.learning.insights_dismissed.count,
      }),
    },
  ];

  // If every learning signal is zero, show a single informative line (not
  // a dead grid of zeros).
  const total = rows.reduce((acc, r) => acc + r.count, 0);
  if (total === 0) {
    return (
      <EmptyBlockLine
        icon="school-outline"
        label={t('insights.v2.learn_empty')}
        colors={colors}
      />
    );
  }

  return (
    <View style={{ gap: spacing.sm }} testID="learning-list">
      {rows.map(r => (
        <View
          key={r.key}
          testID={`learn-${r.key}`}
          style={[styles.learnRow, { backgroundColor: colors.surfaceSecondary }]}
        >
          <View
            style={[
              styles.learnIcon,
              { backgroundColor: r.iconColor + '18' },
            ]}
          >
            <Ionicons name={r.icon} size={20} color={r.iconColor} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.learnLabel, { color: colors.onSurface }]}>
              {r.label}
            </Text>
            <Text style={[styles.learnHint, { color: colors.onSurfaceTertiary }]}>
              {r.hint}
            </Text>
          </View>
          <Text style={[styles.learnCount, { color: colors.onSurface }]}>{r.count}</Text>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Block D — Attention block
// ---------------------------------------------------------------------------
function AttentionBlock({
  attentionRooms,
  warrantyCount,
  highPriorityInsights,
  colors,
  t,
  onPressRoom,
  onPressWarranties,
  onPressInsight,
}: {
  attentionRooms: InsightsTimeseries['attention_rooms'];
  warrantyCount: number;
  highPriorityInsights: HomeInsight[];
  colors: any;
  t: (k: string, o?: any) => string;
  onPressRoom: (roomId: string) => void;
  onPressWarranties: () => void;
  onPressInsight: (id: string) => void;
}) {
  const hasAnything =
    attentionRooms.length > 0 ||
    warrantyCount > 0 ||
    highPriorityInsights.length > 0;

  return (
    <>
      <BlockHeader
        text={t('insights.v2.block_d_title')}
        hint={t('insights.v2.block_d_hint')}
        colors={colors}
      />
      {!hasAnything && (
        <EmptyBlockLine
          icon="shield-checkmark-outline"
          label={t('insights.v2.attention_empty')}
          colors={colors}
        />
      )}

      {highPriorityInsights.length > 0 && (
        <View style={{ gap: spacing.sm, marginBottom: spacing.sm }}>
          {highPriorityInsights.map(ins => {
            const title =
              ins.body_vars?.ai_title ||
              t(ins.title_key, { defaultValue: t('insights.v2.attention_insight_fallback') });
            return (
              <Pressable
                key={ins.id}
                testID={`attention-insight-${ins.id}`}
                onPress={() => onPressInsight(ins.id)}
                style={({ pressed }) => [
                  styles.attnRow,
                  { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.9 : 1 },
                ]}
              >
                <View
                  style={[
                    styles.attnIcon,
                    { backgroundColor: '#FF9500' + '22' },
                  ]}
                >
                  <Ionicons name="alert-circle" size={18} color="#FF9500" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    numberOfLines={2}
                    style={[styles.attnTitle, { color: colors.onSurface }]}
                  >
                    {title}
                  </Text>
                  <Text style={[styles.attnHint, { color: colors.onSurfaceTertiary }]}>
                    {t('insights.v2.attention_insight_priority_high')}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
              </Pressable>
            );
          })}
        </View>
      )}

      {attentionRooms.length > 0 && (
        <View style={{ gap: spacing.sm, marginBottom: spacing.sm }}>
          {attentionRooms.map(r => {
            const localized = r.key
              ? t(`rooms.${r.key}`, { defaultValue: r.name })
              : r.name;
            return (
              <Pressable
                key={r.room_id}
                testID={`attention-room-${r.room_id}`}
                onPress={() => onPressRoom(r.room_id)}
                style={({ pressed }) => [
                  styles.attnRow,
                  { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.9 : 1 },
                ]}
              >
                <View
                  style={[
                    styles.attnIcon,
                    { backgroundColor: colors.error + '22' },
                  ]}
                >
                  <Ionicons name="home-outline" size={18} color={colors.error} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.attnTitle, { color: colors.onSurface }]}>{localized}</Text>
                  <Text style={[styles.attnHint, { color: colors.error }]}>
                    {t('insights.n_overdue', { n: r.overdue })}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
              </Pressable>
            );
          })}
        </View>
      )}

      {warrantyCount > 0 && (
        <Pressable
          testID="attention-warranty"
          onPress={onPressWarranties}
          style={({ pressed }) => [
            styles.attnRow,
            { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.9 : 1 },
          ]}
        >
          <View
            style={[
              styles.attnIcon,
              { backgroundColor: '#5AC8FA' + '22' },
            ]}
          >
            <Ionicons name="shield-outline" size={18} color="#5AC8FA" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.attnTitle, { color: colors.onSurface }]}>
              {t('insights.v2.warranty_title')}
            </Text>
            <Text style={[styles.attnHint, { color: colors.onSurfaceTertiary }]}>
              {t('insights.v2.warranty_subtitle', { n: warrantyCount })}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
        </Pressable>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Small primitives
// ---------------------------------------------------------------------------
function BlockHeader({
  text,
  hint,
  colors,
}: {
  text: string;
  hint?: string;
  colors: any;
}) {
  return (
    <View style={{ marginTop: spacing.xl, marginBottom: spacing.md }}>
      <Text style={[styles.blockTitle, { color: colors.onSurface }]}>{text}</Text>
      {hint && (
        <Text style={[styles.blockHint, { color: colors.onSurfaceTertiary }]}>{hint}</Text>
      )}
    </View>
  );
}

function StatTile({
  icon,
  iconColor,
  value,
  label,
  colors,
  testID,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  value: string;
  label: string;
  colors: any;
  testID?: string;
}) {
  return (
    <View
      testID={testID}
      style={[styles.statTile, { backgroundColor: colors.surfaceSecondary }]}
    >
      <View
        style={[
          styles.statTileIcon,
          { backgroundColor: iconColor + '18' },
        ]}
      >
        <Ionicons name={icon} size={18} color={iconColor} />
      </View>
      <Text style={[styles.statTileValue, { color: colors.onSurface }]}>{value}</Text>
      <Text style={[styles.statTileLabel, { color: colors.onSurfaceTertiary }]}>{label}</Text>
    </View>
  );
}

function StatTileUnavailable({
  icon,
  label,
  colors,
  testID,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  colors: any;
  testID?: string;
}) {
  // "Unknown value" — never render a zero when the data isn't actually
  // available. Shows an em-dash and keeps the tile footprint stable so
  // the row doesn't collapse when one backing endpoint fails.
  return (
    <View
      testID={testID}
      style={[styles.statTile, { backgroundColor: colors.surfaceSecondary, opacity: 0.65 }]}
    >
      <View
        style={[
          styles.statTileIcon,
          { backgroundColor: colors.surfaceTertiary },
        ]}
      >
        <Ionicons name={icon} size={18} color={colors.onSurfaceTertiary} />
      </View>
      <Text style={[styles.statTileValue, { color: colors.onSurfaceTertiary }]}>—</Text>
      <Text style={[styles.statTileLabel, { color: colors.onSurfaceTertiary }]}>{label}</Text>
    </View>
  );
}

function EmptyBlockLine({
  icon,
  label,
  colors,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  colors: any;
}) {
  return (
    <View
      style={[styles.emptyBlock, { backgroundColor: colors.surfaceSecondary }]}
    >
      <Ionicons name={icon} size={20} color={colors.onSurfaceTertiary} />
      <Text
        style={{
          color: colors.onSurfaceTertiary,
          fontSize: 13,
          marginLeft: spacing.sm,
          flex: 1,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

function ErrorCard({
  icon,
  title,
  body,
  cta,
  onCta,
  colors,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  cta?: string;
  onCta?: () => void;
  colors: any;
}) {
  return (
    <View
      style={[styles.errCard, { backgroundColor: colors.surfaceSecondary }]}
      testID="insights-error-card"
    >
      <Ionicons name={icon} size={26} color={colors.onSurfaceSecondary} />
      <Text style={[styles.errTitle, { color: colors.onSurface }]}>{title}</Text>
      <Text style={[styles.errBody, { color: colors.onSurfaceTertiary }]}>{body}</Text>
      {cta && onCta && (
        <Pressable
          onPress={onCta}
          testID="insights-error-retry"
          style={[styles.errBtn, { backgroundColor: colors.brandPrimary }]}
        >
          <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>{cta}</Text>
        </Pressable>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  h1: { fontSize: 34, fontWeight: '700', letterSpacing: -0.8 },
  h1Sub: { fontSize: 13, marginTop: 4 },
  periodRow: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 999,
    marginTop: spacing.xl,
    gap: 2,
  },
  periodChip: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 999,
  },
  blockTitle: { fontSize: 15, fontWeight: '700', letterSpacing: 0.3, textTransform: 'uppercase' },
  blockHint: { fontSize: 12, marginTop: 4 },
  stateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.lg,
    borderRadius: radius.lg,
    ...elevation.card,
  },
  stateCardLabel: {
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    fontWeight: '700',
  },
  stateCardScore: { fontSize: 44, fontWeight: '800', letterSpacing: -1.5 },
  stateCardMax: { fontSize: 15, fontWeight: '600', marginLeft: 2 },
  stateChipRow: { flexDirection: 'row', marginTop: 8 },
  stateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  stateDot: { width: 6, height: 6, borderRadius: 3, marginRight: 6 },
  stateChipText: { fontSize: 12, fontWeight: '700' },
  ctaDetail: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  statGrid: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  statTile: {
    flex: 1,
    padding: spacing.md,
    borderRadius: radius.md,
    ...elevation.card,
  },
  statTileIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  statTileValue: { fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  statTileLabel: { fontSize: 11, marginTop: 2 },
  chartCard: {
    borderRadius: radius.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    ...elevation.card,
    alignItems: 'stretch',
  },
  chartTitle: { fontSize: 14, fontWeight: '700', marginBottom: 2 },
  chartSub: { fontSize: 12, marginBottom: spacing.md },
  learnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
  },
  learnIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  learnLabel: { fontSize: 14, fontWeight: '700' },
  learnHint: { fontSize: 11, marginTop: 2 },
  learnCount: { fontSize: 18, fontWeight: '800', marginLeft: spacing.sm },
  attnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
  },
  attnIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attnTitle: { fontSize: 14, fontWeight: '700' },
  attnHint: { fontSize: 11, marginTop: 2 },
  emptyBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.md,
  },
  errCard: {
    padding: spacing.xl,
    borderRadius: radius.lg,
    alignItems: 'center',
    marginVertical: spacing.md,
  },
  errTitle: { fontSize: 16, fontWeight: '700', marginTop: spacing.sm },
  errBody: { fontSize: 13, textAlign: 'center', marginTop: 4 },
  errBtn: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: 10,
    borderRadius: 999,
  },
});
