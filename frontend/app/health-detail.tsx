import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, HealthBreakdown, HealthReason, HealthStatus } from '@/src/api';
import HealthRing from '@/src/components/HealthRing';

/**
 * Health Detail — v5 (Oct 2026).
 *
 * The v4 "cleaning / maintenance / consistency" fake breakdown is gone.
 * We render the real Health V5 signals:
 *   • Overdue CORE tasks  (dominant signal)
 *   • Operational attentions from Home Intelligence (bounded, whitelisted)
 *
 * When the home is in `learning` state (zero CORE tasks) we show a dedicated
 * empty state instead of a misleading score ring.
 */
export default function HealthDetail() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const [data, setData] = useState<HealthBreakdown | null>(null);

  const load = useCallback(async () => {
    try { setData(await HomeTPM.healthScore()); } catch (e) { console.log(e); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const translateReason = (r: HealthReason) => {
    if (r.key === 'streak_days') {
      return r.n === 1 ? t('health.reason.streak_days_one', { n: 1 }) : t('health.reason.streak_days_other', { n: r.n ?? 0 });
    }
    return t(`health.reason.${r.key}`, { n: r.n, defaultValue: r.key });
  };

  if (!data) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  const status: HealthStatus = (data.status || (data.score === null ? 'learning' : 'healthy')) as HealthStatus;
  const isLearning = status === 'learning' || data.score === null;

  const statusTone: Record<HealthStatus, string> = {
    learning: colors.onSurfaceTertiary,
    healthy: colors.brandPrimary,
    attention: colors.warning,
    critical: colors.error,
  };

  const overdue = data.breakdown.overdue ?? { penalty: 0, cap: 85, deep_neglect_bump: 0, count: 0, by_severity: { '1d': 0, '2_4d': 0, '5_7d': 0, '8_14d': 0, '15plus': 0 } };
  const insights = data.breakdown.insights ?? { penalty: 0, cap: 30, count: 0, by_priority: { high: 0, medium: 0, low: 0 }, suppressed_by_overdue: 0 };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="health-detail">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={{ padding: spacing.sm }}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('health.title')}</Text>
          <View style={{ width: 40 }} />
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}>
        {/* Hero */}
        <View style={[styles.hero, { backgroundColor: colors.surfaceSecondary }]}>
          {isLearning ? (
            <View style={{ alignItems: 'center', paddingVertical: spacing.lg }}>
              <View style={[styles.learningBadge, { borderColor: colors.border }]}>
                <Ionicons name="eye-outline" size={18} color={colors.onSurfaceSecondary} />
                <Text style={{ color: colors.onSurfaceSecondary, fontSize: 13, fontWeight: '700', letterSpacing: 0.4 }}>
                  {t('health.status_label.learning', { defaultValue: 'Sto imparando' })}
                </Text>
              </View>
              <Text style={[styles.learningTitle, { color: colors.onSurface }]}>
                {t('health.learning_title', { defaultValue: 'Sto conoscendo la tua casa' })}
              </Text>
              <Text style={[styles.learningBody, { color: colors.onSurfaceTertiary }]}>
                {t('health.learning_body', { defaultValue: 'Aggiungi qualche attività e inizierò a monitorare lo stato operativo della casa.' })}
              </Text>
            </View>
          ) : (
            <>
              <HealthRing value={data.score ?? 0} label={t('home.health_label')} size={190} stroke={16} />
              <View style={[styles.statusChip, { backgroundColor: statusTone[status] + '22', borderColor: statusTone[status] + '55' }]} testID={`status-chip-${status}`}>
                <View style={[styles.statusDot, { backgroundColor: statusTone[status] }]} />
                <Text style={{ color: statusTone[status], fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' }}>
                  {t(`health.status_label.${status}`, { defaultValue: status })}
                </Text>
              </View>
              <Text style={{ color: colors.onSurfaceTertiary, textAlign: 'center', marginTop: spacing.md, fontSize: 13, paddingHorizontal: spacing.md }}>
                {t(`health.explanation.${status}`, { defaultValue: t('health.explanation_intro') })}
              </Text>
            </>
          )}
        </View>

        {!isLearning && (
          <>
            {/* V5 Breakdown — Overdue */}
            <SectionTitle text={t('health.v5.overdue_title', { defaultValue: 'Attività in ritardo' })} colors={colors} />
            <View style={[styles.block, { backgroundColor: colors.surfaceSecondary }]} testID="breakdown-overdue">
              <View style={styles.blockRow}>
                <View style={[styles.iconWrap, { backgroundColor: (overdue.count > 0 ? colors.error : colors.brandPrimary) + '22' }]}>
                  <Ionicons name={overdue.count > 0 ? 'alert-circle-outline' : 'checkmark-circle-outline'} size={20} color={overdue.count > 0 ? colors.error : colors.brandPrimary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.onSurface, fontSize: 15, fontWeight: '700' }}>
                    {overdue.count === 0
                      ? t('health.v5.overdue_none', { defaultValue: 'Nessuna attività in ritardo' })
                      : t('health.v5.overdue_count', { count: overdue.count, defaultValue: `${overdue.count} attività in ritardo` })}
                  </Text>
                  <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
                    {t('health.v5.penalty_short', { n: Math.round(overdue.penalty), defaultValue: `−${Math.round(overdue.penalty)} punti` })}
                  </Text>
                </View>
              </View>
              {overdue.count > 0 && (
                <View style={styles.severityRow}>
                  <SeverityPill label={t('health.v5.sev_1d', { defaultValue: '1g' })} n={overdue.by_severity['1d']} tone={colors.onSurfaceTertiary} colors={colors} />
                  <SeverityPill label={t('health.v5.sev_2_4d', { defaultValue: '2–4g' })} n={overdue.by_severity['2_4d']} tone={colors.warning} colors={colors} />
                  <SeverityPill label={t('health.v5.sev_5_7d', { defaultValue: '5–7g' })} n={overdue.by_severity['5_7d']} tone={colors.warning} colors={colors} />
                  <SeverityPill label={t('health.v5.sev_8_14d', { defaultValue: '8–14g' })} n={overdue.by_severity['8_14d']} tone={colors.error} colors={colors} />
                  <SeverityPill label={t('health.v5.sev_15plus', { defaultValue: '15+g' })} n={overdue.by_severity['15plus']} tone={colors.error} colors={colors} />
                </View>
              )}
              {overdue.deep_neglect_bump > 0 && (
                <Text style={{ color: colors.error, fontSize: 12, marginTop: spacing.sm }}>
                  {t('health.v5.deep_neglect', { defaultValue: 'Accumulo prolungato — bonus penalità attivo' })}
                </Text>
              )}
            </View>

            {/* V5 Breakdown — Operational attentions */}
            <SectionTitle text={t('health.v5.attentions_title', { defaultValue: 'Attenzioni operative' })} colors={colors} />
            <View style={[styles.block, { backgroundColor: colors.surfaceSecondary }]} testID="breakdown-attentions">
              <View style={styles.blockRow}>
                <View style={[styles.iconWrap, { backgroundColor: (insights.count > 0 ? colors.warning : colors.brandPrimary) + '22' }]}>
                  <Ionicons name={insights.count > 0 ? 'warning-outline' : 'shield-checkmark-outline'} size={20} color={insights.count > 0 ? colors.warning : colors.brandPrimary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.onSurface, fontSize: 15, fontWeight: '700' }}>
                    {insights.count === 0
                      ? t('health.v5.attentions_none', { defaultValue: 'Nessuna attenzione operativa' })
                      : t('health.v5.attentions_count', { count: insights.count, defaultValue: `${insights.count} attenzioni` })}
                  </Text>
                  <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
                    {t('health.v5.penalty_short', { n: Math.round(insights.penalty), defaultValue: `−${Math.round(insights.penalty)} punti` })}
                  </Text>
                </View>
              </View>
              {insights.count > 0 && (
                <View style={styles.severityRow}>
                  {insights.by_priority.high > 0 && (
                    <View style={[styles.priorityPill, { backgroundColor: colors.error + '18' }]}>
                      <Text style={{ color: colors.error, fontSize: 12, fontWeight: '700' }}>
                        {t('health.v5.prio_high', { n: insights.by_priority.high, defaultValue: `${insights.by_priority.high} alta` })}
                      </Text>
                    </View>
                  )}
                  {insights.by_priority.medium > 0 && (
                    <View style={[styles.priorityPill, { backgroundColor: colors.warning + '18' }]}>
                      <Text style={{ color: colors.warning, fontSize: 12, fontWeight: '700' }}>
                        {t('health.v5.prio_medium', { n: insights.by_priority.medium, defaultValue: `${insights.by_priority.medium} media` })}
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </View>

            {/* Reasons */}
            {data.reasons_up.length > 0 && (
              <>
                <SectionTitle text={t('health.why_up')} colors={colors} />
                {data.reasons_up.map((r, i) => (
                  <ReasonRow key={`up-${i}`} colors={colors} icon="arrow-up-circle" tone={colors.brandPrimary} text={translateReason(r)} />
                ))}
              </>
            )}

            {data.reasons_down.length > 0 && (
              <>
                <SectionTitle text={t('health.why_down')} colors={colors} />
                {data.reasons_down.map((r, i) => (
                  <ReasonRow key={`down-${i}`} colors={colors} icon="arrow-down-circle" tone={colors.error} text={translateReason(r)} />
                ))}
              </>
            )}

            {data.tips.length > 0 && (
              <>
                <SectionTitle text={t('health.how_to_improve')} colors={colors} />
                {data.tips.map((k, i) => (
                  <ReasonRow key={`tip-${i}`} colors={colors} icon="bulb" tone={colors.warning} text={t(`health.tip.${k}`, { defaultValue: k })} />
                ))}
              </>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function SeverityPill({ label, n, tone, colors }: { label: string; n: number; tone: string; colors: any }) {
  if (n <= 0) return null;
  return (
    <View style={[styles.sevPill, { backgroundColor: tone + '18' }]}>
      <Text style={{ color: tone, fontSize: 12, fontWeight: '800' }}>{n}</Text>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, fontWeight: '600' }}>{label}</Text>
    </View>
  );
}

function ReasonRow({ colors, icon, text, tone }: { colors: any; icon: any; text: string; tone: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', paddingVertical: spacing.sm, paddingHorizontal: spacing.md }}>
      <Ionicons name={icon} size={18} color={tone} style={{ marginTop: 1 }} />
      <Text style={{ color: colors.onSurface, flex: 1, fontSize: 14, lineHeight: 20 }}>{text}</Text>
    </View>
  );
}

function SectionTitle({ text, colors }: { text: string; colors: any }) {
  return <Text style={{ color: colors.onSurfaceTertiary, textTransform: 'uppercase', fontSize: 12, letterSpacing: 0.6, marginTop: spacing.xl, marginBottom: spacing.sm, marginLeft: spacing.sm }}>{text}</Text>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  title: { fontSize: 20, fontWeight: '700' },
  hero: { alignItems: 'center', padding: spacing.xl, borderRadius: radius.lg, marginTop: spacing.sm },
  block: { padding: spacing.lg, borderRadius: radius.md, marginTop: spacing.sm, gap: spacing.sm },
  blockRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconWrap: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  severityRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: spacing.sm },
  sevPill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  priorityPill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  statusChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, marginTop: spacing.md },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  learningBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, marginBottom: spacing.md },
  learningTitle: { fontSize: 20, fontWeight: '800', letterSpacing: -0.4, textAlign: 'center', marginBottom: 8 },
  learningBody: { fontSize: 13, textAlign: 'center', paddingHorizontal: spacing.md, lineHeight: 19 },
});
