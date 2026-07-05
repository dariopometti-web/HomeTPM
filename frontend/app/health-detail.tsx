import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeFlow, HealthBreakdown, HealthReason } from '@/src/api';
import HealthRing from '@/src/components/HealthRing';

export default function HealthDetail() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const [data, setData] = useState<HealthBreakdown | null>(null);

  const load = useCallback(async () => {
    try { setData(await HomeFlow.healthScore()); } catch (e) { console.log(e); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const translateReason = (r: HealthReason) => {
    if (r.key === 'streak_days') {
      return r.n === 1 ? t('health.reason.streak_days_one', { n: 1 }) : t('health.reason.streak_days_other', { n: r.n ?? 0 });
    }
    return t(`health.reason.${r.key}`, { n: r.n });
  };

  if (!data) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  const barColor = (v: number) => (v > 70 ? colors.brandPrimary : v > 40 ? colors.warning : colors.error);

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
        <View style={[styles.hero, { backgroundColor: colors.surfaceSecondary }]}>
          <HealthRing value={data.score} label={t('home.health_label')} size={190} stroke={16} />
          <Text style={{ color: colors.onSurfaceTertiary, textAlign: 'center', marginTop: spacing.md, fontSize: 13, paddingHorizontal: spacing.md }}>
            {t('health.explanation_intro')}
          </Text>
        </View>

        {/* Breakdown */}
        <BreakdownRow
          testID="breakdown-cleaning"
          colors={colors} icon="sparkles-outline"
          label={t('health.cleaning')} weight={t('health.weight', { n: data.weights.cleaning })}
          score={data.breakdown.cleaning.score} barColor={barColor(data.breakdown.cleaning.score)}
        />
        <BreakdownRow
          testID="breakdown-maintenance"
          colors={colors} icon="cog-outline"
          label={t('health.maintenance')} weight={t('health.weight', { n: data.weights.maintenance })}
          score={data.breakdown.maintenance.score} barColor={barColor(data.breakdown.maintenance.score)}
        />
        <BreakdownRow
          testID="breakdown-consistency"
          colors={colors} icon="pulse-outline"
          label={t('health.consistency')} weight={t('health.weight', { n: data.weights.consistency })}
          score={data.breakdown.consistency.score} barColor={barColor(data.breakdown.consistency.score)}
        />

        {/* Reasons up */}
        {data.reasons_up.length > 0 && (
          <>
            <SectionTitle text={t('health.why_up')} colors={colors} />
            {data.reasons_up.map((r, i) => (
              <ReasonRow key={`up-${i}`} colors={colors} icon="arrow-up-circle" tone={colors.brandPrimary} text={translateReason(r)} />
            ))}
          </>
        )}

        {/* Reasons down */}
        {data.reasons_down.length > 0 && (
          <>
            <SectionTitle text={t('health.why_down')} colors={colors} />
            {data.reasons_down.map((r, i) => (
              <ReasonRow key={`down-${i}`} colors={colors} icon="arrow-down-circle" tone={colors.error} text={translateReason(r)} />
            ))}
          </>
        )}

        {/* Tips */}
        {data.tips.length > 0 && (
          <>
            <SectionTitle text={t('health.how_to_improve')} colors={colors} />
            {data.tips.map((k, i) => (
              <ReasonRow key={`tip-${i}`} colors={colors} icon="bulb" tone={colors.warning} text={t(`health.tip.${k}`)} />
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function BreakdownRow({ colors, icon, label, weight, score, barColor, testID }: { colors: any; icon: any; label: string; weight: string; score: number; barColor: string; testID?: string }) {
  return (
    <View style={[styles.breakdownRow, { backgroundColor: colors.surfaceSecondary }]} testID={testID}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <View style={[styles.iconWrap, { backgroundColor: barColor + '22' }]}>
          <Ionicons name={icon} size={20} color={barColor} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.onSurface, fontSize: 15, fontWeight: '700' }}>{label}</Text>
          <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>{weight}</Text>
        </View>
        <Text style={{ color: colors.onSurface, fontSize: 22, fontWeight: '700', letterSpacing: -0.5 }}>{score}</Text>
      </View>
      <View style={[styles.bar, { backgroundColor: colors.surfaceTertiary }]}>
        <View style={[styles.barFill, { width: `${score}%`, backgroundColor: barColor }]} />
      </View>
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
  breakdownRow: { padding: spacing.lg, borderRadius: radius.md, marginTop: spacing.md, gap: spacing.md },
  iconWrap: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 4 },
});
