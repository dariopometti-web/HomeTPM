import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeFlow, Stats, Completion } from '@/src/api';
import HealthRing from '@/src/components/HealthRing';
import { translateTaskName } from '@/src/api';
import { useTranslation } from 'react-i18next';

export default function InsightsScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [stats, setStats] = useState<Stats | null>(null);
  const [completions, setCompletions] = useState<Completion[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([HomeFlow.stats(), HomeFlow.completions()]);
      setStats(s); setCompletions(c);
    } catch (e) { console.log(e); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (loading) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="insights-screen">
      <SafeAreaView edges={['top']}>
        <View style={{ paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: spacing.md }}>
          <Text style={[styles.h1, { color: colors.onSurface }]}>{t('insights.title')}</Text>
        </View>
      </SafeAreaView>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.brandPrimary} />}
      >
        <View style={[styles.ringCard, { backgroundColor: colors.surfaceSecondary }]}>
          <HealthRing value={stats?.home_health_score ?? 0} label={t('home.health_label')} size={170} stroke={14} />
          <Text style={[styles.ringSub, { color: colors.onSurfaceTertiary }]}>{t('insights.health_sub')}</Text>
        </View>

        <View style={styles.grid}>
          <MetricCard colors={colors} label={t('insights.consistency')} value={`${stats?.consistency_pct ?? 0}%`} icon="pulse-outline" />
          <MetricCard colors={colors} label={t('insights.completed_30d')} value={String(stats?.completed_last_30_days ?? 0)} icon="checkmark-done-outline" />
          <MetricCard colors={colors} label={t('insights.completed_7d')} value={String(stats?.completed_last_7_days ?? 0)} icon="calendar-outline" />
          <MetricCard colors={colors} label={t('insights.missed_7d')} value={String(stats?.missed_last_7_days ?? 0)} icon="alert-circle-outline" tone={colors.error} />
        </View>

        {stats?.most_delayed_task && (
          <View style={[styles.delayCard, { backgroundColor: colors.surfaceSecondary }]} testID="most-delayed">
            <Text style={[styles.sectionTitle, { color: colors.onSurface }]}>{t('insights.most_delayed')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm }}>
              <View style={[styles.icon, { backgroundColor: colors.brandSecondary }]}>
                <Ionicons name={stats.most_delayed_task.icon as any} size={20} color={colors.onBrandSecondary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.taskName, { color: colors.onSurface }]}>{translateTaskName(stats.most_delayed_task)}</Text>
                <Text style={{ color: colors.error, marginTop: 2, fontSize: 12, fontWeight: '600' }}>
                  {stats.most_delayed_days === 1 ? t('insights.days_overdue_one') : t('insights.days_overdue_other', { n: stats.most_delayed_days })}
                </Text>
              </View>
            </View>
          </View>
        )}

        <Text style={[styles.sectionTitle, { color: colors.onSurface, marginTop: spacing.xl }]}>{t('insights.recent_history')}</Text>
        {completions.length === 0 && (
          <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.md }}>{t('insights.nothing_completed')}</Text>
        )}
        {completions.slice(0, 20).map(c => (
          <View key={c.id} style={[styles.historyRow, { backgroundColor: colors.surfaceSecondary }]}>
            <Ionicons name="checkmark-circle" size={18} color={colors.brandPrimary} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.onSurface, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>{t('insights.task_completed')}</Text>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
                {new Date(c.completed_at).toLocaleString()}{c.time_spent_min ? ` · ${t('insights.minutes_short', { n: c.time_spent_min })}` : ''}
              </Text>
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function MetricCard({ colors, label, value, icon, tone }: { colors: any; label: string; value: string; icon: any; tone?: string }) {
  return (
    <View style={[styles.metricCard, { backgroundColor: colors.surfaceSecondary }]}>
      <Ionicons name={icon} size={18} color={tone ?? colors.onSurfaceTertiary} />
      <Text style={[styles.metricValue, { color: tone ?? colors.onSurface }]}>{value}</Text>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  h1: { fontSize: 34, fontWeight: '700', letterSpacing: -0.8 },
  ringCard: { alignItems: 'center', padding: spacing.xl, borderRadius: radius.lg, marginTop: spacing.sm },
  ringSub: { marginTop: spacing.sm, fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.lg },
  metricCard: { minWidth: '46%', flexGrow: 1, borderRadius: radius.md, padding: spacing.lg },
  metricValue: { fontSize: 24, fontWeight: '700', marginTop: 6, letterSpacing: -0.4 },
  delayCard: { marginTop: spacing.lg, padding: spacing.lg, borderRadius: radius.md },
  sectionTitle: { fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  icon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  taskName: { fontSize: 16, fontWeight: '600' },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, marginTop: spacing.sm },
});
