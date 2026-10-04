/**
 * CasaOggiCard — Phase 2 / Blocco 2 (HARDENING PASS 3, Jun 2026)
 *
 * Single-slot surface that renders at most ONE "Daily Action" picked by
 * the backend resolver `/api/home/today`. The resolver is deterministic
 * and REUSES the existing rules engine, so this card never duplicates
 * weather/seasonal/observation insights.
 *
 * Contract (see /app/backend/intelligence_engine.py :: select_daily_action):
 *   - All strings are pre-localized by the backend (no template math).
 *   - CTA label is contextual: "Inizia · ~5 min" / "Rispondi" / "Controlla"
 *     / "Scopri" / "Vedi cosa c'è oggi" depending on family.
 *   - "nothing" is a valid, honest state — the card still renders a soft
 *     line, never a cheerleading message.
 *   - Dismiss is best-effort client-side only: hiding the card locally is
 *     fine because the resolver will rerun next time and may pick a
 *     different action.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/src/theme-context';
import { typography, spacing, radius, elevation } from '@/src/theme';
import { HomeTPM, type DailyAction } from '@/src/api';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';

const FAMILY_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  safety: 'alert-circle-outline',
  important_maintenance: 'construct-outline',
  weather: 'rainy-outline',
  quick_action: 'flash-outline',
  check: 'eye-outline',
  optimize: 'leaf-outline',
  progressive_knowledge: 'help-circle-outline',
  discover: 'sparkles-outline',
  nothing: 'home-outline',
};

type Props = { reloadKey?: number };

export default function CasaOggiCard({ reloadKey }: Props) {
  const { colors } = useTheme();
  const router = useRouter();
  const [data, setData] = useState<DailyAction | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const d = await HomeTPM.homeToday();
      setData(d);
    } catch {
      // Graceful: Home never breaks on this card.
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, reloadKey]);

  // Loading placeholder keeps a stable height to prevent layout shifts
  // (same discipline as Pass 2 WeatherAdviceBlock fix).
  if (loading) {
    return (
      <View style={[styles.card, { backgroundColor: colors.surfaceSecondary, minHeight: 112 }]}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  if (!data) return null; // transient error — hide silently, resolver retries next focus

  const icon = FAMILY_ICON[data.family] || 'home-outline';
  const isNothing = data.family === 'nothing';

  const onPressCta = () => {
    try { Haptics.selectionAsync(); } catch {}
    const act = data.cta_action;
    if (!act || !act.type || act.type === 'none') return;
    if (act.type === 'open_task' && act.target_id) {
      router.push(`/task/${act.target_id}`);
    } else if (act.type === 'open_appliance' && act.target_id) {
      router.push(`/appliance/${act.target_id}`);
    } else if (act.type === 'open_knowledge_question' && act.target_id) {
      router.push(`/intelligence/question/${act.target_id}`);
    } else if (act.type === 'open_intelligence') {
      router.push('/intelligence');
    } else if (act.type === 'open_insight') {
      // No standalone insight route; land on Intelligence screen which
      // surfaces the matching insight.
      router.push('/intelligence');
    }
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceSecondary }]} testID="casa-oggi-card">
      <View style={styles.headerRow}>
        <View style={[styles.iconWrap, { backgroundColor: colors.brandPrimary + '18' }]}>
          <Ionicons name={icon} size={18} color={colors.brandPrimary} />
        </View>
        <Text style={[typography.caption, { color: colors.onSurfaceTertiary, letterSpacing: 0.6 }]}>
          {data.title.toUpperCase()}
        </Text>
      </View>

      <Text style={[typography.body, { color: colors.onSurface, marginTop: spacing.sm, lineHeight: 20 }]}>
        {data.subtitle}
      </Text>

      {!isNothing && (
        <Pressable
          onPress={onPressCta}
          style={({ pressed }) => [
            styles.cta,
            {
              backgroundColor: colors.brandPrimary,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
          testID="casa-oggi-cta"
        >
          <Text style={[typography.button, { color: colors.onBrandPrimary }]}>{data.cta_label}</Text>
          <Ionicons name="arrow-forward" size={16} color={colors.onBrandPrimary} />
        </Pressable>
      )}

      {isNothing && (
        <Pressable
          onPress={() => router.push('/intelligence')}
          style={({ pressed }) => [
            styles.ctaGhost,
            { borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
          ]}
          testID="casa-oggi-cta-ghost"
        >
          <Text style={[typography.button, { color: colors.onSurface }]}>{data.cta_label}</Text>
          <Ionicons name="arrow-forward" size={16} color={colors.onSurface} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    minHeight: 112,
    ...elevation.card,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  iconWrap: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  cta: {
    marginTop: spacing.md,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 12, borderRadius: radius.md,
  },
  ctaGhost: {
    marginTop: spacing.md,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 11, borderRadius: radius.md,
    borderWidth: 1,
  },
});
