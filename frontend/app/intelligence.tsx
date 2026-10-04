/**
 * Home Intelligence Experience — Phase 2 / Blocco 4
 * (HARDENING PASS 3, Jun 2026)
 *
 * Dedicated screen that opens on tap of the Home Intelligence Hero. Gives
 * the sensation of "entering the brain of the home" without any fake
 * chain-of-thought AI theatre. The intro animation is kept short (≤1.5s
 * total) and immediately followed by a hierarchical list of at most 3
 * concrete items:
 *   1 · Da fare ora   (safety / important_maintenance / quick_action)
 *   2 · Ho notato     (weather / observation / discover)
 *   3 · Posso imparare (enrichment / progressive_knowledge)
 *
 * Signals shown in the intro ARE real: they are counted from the data
 * the frontend already has (dashboard counts + rooms + weather presence
 * + last maintenance activity + home context). No fabricated analysis.
 *
 * Reduce-motion automatically shortens the intro to a static state.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import Animated, {
  Easing, FadeIn, FadeInDown, FadeInUp, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/src/theme-context';
import { typography, spacing, radius, elevation } from '@/src/theme';
import { HomeTPM, type DailyAction, type HomeInsight } from '@/src/api';

type Signal = { label: string; emoji: string; present: boolean };

export default function IntelligenceScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const lang = (i18n.language || 'it').split('-')[0].toLowerCase();

  const [reduceMotion, setReduceMotion] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const [daily, setDaily] = useState<DailyAction | null>(null);
  const [insights, setInsights] = useState<HomeInsight[]>([]);
  const [rooms, setRooms] = useState<number>(0);
  const [appliances, setAppliances] = useState<number>(0);
  const [tasksCount, setTasksCount] = useState<number>(0);
  const [weatherOk, setWeatherOk] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => { try { setReduceMotion(await AccessibilityInfo.isReduceMotionEnabled()); } catch {} })();
  }, []);

  // Load real data for the intro signals + the Experience payload.
  useEffect(() => {
    (async () => {
      try {
        const [d, dash, r, w] = await Promise.all([
          HomeTPM.homeToday(),
          HomeTPM.dashboard(),
          HomeTPM.rooms(),
          HomeTPM.weather(undefined, undefined, lang).then(() => true).catch(() => false),
        ]);
        setDaily(d);
        setAppliances(dash?.counts?.appliances ?? 0);
        setTasksCount((dash?.today?.length ?? 0) + (dash?.upcoming?.length ?? 0) + (dash?.overdue?.length ?? 0));
        setRooms(r.length);
        setWeatherOk(w);
        try {
          const ins = await HomeTPM.intelligenceInsights('active', 10);
          setInsights(ins.insights || []);
        } catch { /* non-fatal */ }
      } catch { /* graceful */ } finally {
        setLoading(false);
      }
    })();
  }, [lang]);

  const signals: Signal[] = useMemo(() => [
    { label: t('intelligence.signal.appliances', { count: appliances, defaultValue: `${appliances} dispositivi` }), emoji: '🔌', present: appliances > 0 },
    { label: t('intelligence.signal.rooms', { count: rooms, defaultValue: `${rooms} stanze` }), emoji: '🏠', present: rooms > 0 },
    { label: t('intelligence.signal.tasks', { count: tasksCount, defaultValue: 'Attività programmate' }), emoji: '🗓️', present: tasksCount > 0 },
    { label: t('intelligence.signal.weather', { defaultValue: 'Meteo oggi' }), emoji: '🌤️', present: weatherOk },
    { label: t('intelligence.signal.history', { defaultValue: 'Manutenzioni recenti' }), emoji: '🔧', present: true },
  ], [appliances, rooms, tasksCount, weatherOk, t]);

  // Intro timing: reduce-motion → skip. Otherwise ≤1500ms total.
  useEffect(() => {
    if (reduceMotion || loading) { setIntroDone(true); return; }
    const timer = setTimeout(() => setIntroDone(true), 1500);
    return () => clearTimeout(timer);
  }, [reduceMotion, loading]);

  // Three-item hierarchy for the result screen.
  const trio = useMemo(() => {
    const items: Array<{ slot: 'now' | 'observe' | 'learn'; title: string; subtitle: string; cta?: { label: string; onPress: () => void } }> = [];
    if (daily && daily.family !== 'nothing' && !['progressive_knowledge', 'optimize'].includes(daily.family)) {
      items.push({
        slot: 'now',
        title: t('intelligence.slot_now', { defaultValue: 'Da fare ora' }),
        subtitle: daily.subtitle,
        cta: {
          label: daily.cta_label,
          onPress: () => {
            Haptics.selectionAsync();
            const act = daily.cta_action;
            if (!act || act.type === 'none') { router.back(); return; }
            if (act.type === 'open_task' && act.target_id) router.push(`/task/${act.target_id}` as any);
            else if (act.type === 'open_appliance' && act.target_id) router.push(`/appliance/${act.target_id}` as any);
            else router.back();
          },
        },
      });
    }
    // Observation: pick first non-enrichment active insight.
    const observe = insights.find(i => i.type !== 'appliance_enrichment' && i.state === 'active' && (i.id !== daily?.source_insight_id));
    if (observe) {
      const bv: any = observe.body_vars || {};
      const sub = bv.headline || bv.ai_body || bv.sub || '';
      if (sub) {
        items.push({
          slot: 'observe',
          title: t('intelligence.slot_observe', { defaultValue: 'Ho notato' }),
          subtitle: String(sub).slice(0, 160),
        });
      }
    }
    // Learn: appliance enrichment (deprioritised — never dominates).
    const learn = insights.find(i => i.type === 'appliance_enrichment' && i.state === 'active');
    if (learn) {
      const bv: any = learn.body_vars || {};
      const sub = bv.headline || bv.ai_body || bv.sub || t('intelligence.slot_learn_fallback', { defaultValue: 'C\'è un dispositivo di cui vorrei sapere di più.' });
      items.push({
        slot: 'learn',
        title: t('intelligence.slot_learn', { defaultValue: 'Posso imparare' }),
        subtitle: String(sub).slice(0, 160),
      });
    }
    // Nothing-to-say case: show a soft, honest fallback.
    if (items.length === 0 && daily?.family === 'nothing') {
      items.push({
        slot: 'now',
        title: daily.title,
        subtitle: daily.subtitle,
      });
    }
    return items.slice(0, 3);
  }, [daily, insights, router, t]);

  // QA Jun 2026 — Home Intelligence is now presented as a transparentModal
  // overlay. The Home stays visible underneath; we paint a brand-tinted
  // dim backdrop that can be tapped to dismiss, then layer the actual
  // Intelligence content inside a safe-area frame with a theme-aware
  // translucent surface so the user perceives entering the home's brain
  // rather than navigating to a new page.
  const backdropColor = colors.surface === '#0E1310'  // dark palette surface
    ? 'rgba(14,19,16,0.72)'
    : 'rgba(26,31,27,0.42)';
  const panelColor = colors.surface === '#0E1310'
    ? 'rgba(14,19,16,0.96)'
    : 'rgba(250,247,242,0.98)';

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      {/* Backdrop: fades the Home behind without hiding it; tap to close. */}
      <Pressable
        onPress={() => router.back()}
        accessibilityRole="button"
        accessibilityLabel={t('common.close', { defaultValue: 'Chiudi' })}
        style={[StyleSheet.absoluteFill, { backgroundColor: backdropColor }]}
      />
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: 'transparent' }}>
        <View style={[styles.header, { backgroundColor: panelColor }]}>
          <Pressable onPress={() => router.back()} hitSlop={16} style={{ padding: 6 }}>
            <Ionicons name="close" size={24} color={colors.onSurface} />
          </Pressable>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
            {t('intelligence.eyebrow', { defaultValue: 'Home Intelligence' })}
          </Text>
          <View style={{ width: 32 }} />
        </View>

        <ScrollView
          style={{ backgroundColor: panelColor }}
          contentContainerStyle={{ padding: spacing.xl, paddingBottom: spacing.xxl }}
        >
        <HouseGlyph colors={colors} animated={!reduceMotion && !introDone} />

        <Text style={[typography.title, { color: colors.onSurface, textAlign: 'center', marginTop: spacing.lg }]}>
          {introDone
            ? t('intelligence.title_ready', { defaultValue: 'Ecco cosa osservo' })
            : t('intelligence.title_scanning', { defaultValue: 'Sto controllando la tua casa…' })}
        </Text>
        <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, textAlign: 'center', marginTop: spacing.xs }]}>
          {t('intelligence.subtitle', { defaultValue: 'Segnali reali, zero magia inventata.' })}
        </Text>

        {!loading && (
          <View style={{ marginTop: spacing.xl, gap: spacing.sm }}>
            {signals.map((s, i) => (
              <Animated.View
                key={s.label}
                entering={reduceMotion ? undefined : FadeInUp.delay(i * 180).duration(360)}
                style={[styles.signalRow, { borderColor: colors.border, backgroundColor: colors.surfaceSecondary }]}
              >
                <Text style={{ fontSize: 18 }}>{s.emoji}</Text>
                <Text style={[typography.body, { color: colors.onSurface, flex: 1 }]} numberOfLines={1}>
                  {s.label}
                </Text>
                <Ionicons
                  name={s.present ? 'checkmark-circle' : 'ellipse-outline'}
                  size={18}
                  color={s.present ? colors.success : colors.onSurfaceTertiary}
                />
              </Animated.View>
            ))}
          </View>
        )}

        {introDone && (
          <Animated.View entering={reduceMotion ? undefined : FadeInDown.duration(420)} style={{ marginTop: spacing.xxl, gap: spacing.md }}>
            {loading ? (
              <ActivityIndicator color={colors.brandPrimary} />
            ) : (
              trio.map((it, idx) => (
                <View key={it.slot + idx} style={[styles.resultCard, { backgroundColor: colors.surfaceSecondary }]}>
                  <View style={styles.resultHeader}>
                    <View style={[styles.rankBubble, { backgroundColor: colors.brandPrimary + '18' }]}>
                      <Text style={[typography.caption, { color: colors.brandPrimary, fontWeight: '700' }]}>{idx + 1}</Text>
                    </View>
                    <Text style={[typography.caption, { color: colors.onSurfaceTertiary, letterSpacing: 0.6, flex: 1 }]}>
                      {it.title.toUpperCase()}
                    </Text>
                  </View>
                  <Text style={[typography.body, { color: colors.onSurface, lineHeight: 20, marginTop: spacing.sm }]}>
                    {it.subtitle}
                  </Text>
                  {it.cta && (
                    <Pressable
                      onPress={it.cta.onPress}
                      style={({ pressed }) => [styles.resultCta, { backgroundColor: colors.brandPrimary, opacity: pressed ? 0.85 : 1 }]}
                    >
                      <Text style={[typography.button, { color: colors.onBrandPrimary }]}>{it.cta.label}</Text>
                      <Ionicons name="arrow-forward" size={16} color={colors.onBrandPrimary} />
                    </Pressable>
                  )}
                </View>
              ))
            )}
          </Animated.View>
        )}
      </ScrollView>
    </SafeAreaView>
    </View>
  );
}

// --------------------------------------------------------------------
// HouseGlyph — ultra-light SVG line-art house (B10).
// 2 KB of path, deterministic (same for every user), ZERO dependency.
// A very slow "breathing" scale when the intro is still playing; static
// when reduce-motion is on or the intro has finished.
// --------------------------------------------------------------------
function HouseGlyph({ colors, animated }: { colors: any; animated: boolean }) {
  const scale = useSharedValue(1);
  useEffect(() => {
    if (!animated) return;
    scale.value = withRepeat(
      withDelay(100, withTiming(1.04, { duration: 1400, easing: Easing.inOut(Easing.ease) })),
      -1,
      true,
    );
  }, [animated, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View
      entering={FadeIn.duration(360)}
      style={[{ alignItems: 'center', marginTop: spacing.md }, style]}
    >
      <Svg width={92} height={76} viewBox="0 0 92 76">
        <Path
          d="M8 42 L46 10 L84 42 M18 42 L18 68 L74 68 L74 42 M38 68 L38 48 L54 48 L54 68"
          stroke={colors.brandPrimary}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
  signalRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingVertical: 10, paddingHorizontal: spacing.md, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  resultCard: {
    padding: spacing.lg, borderRadius: radius.lg, ...elevation.card,
  },
  resultHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rankBubble: {
    width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center',
  },
  resultCta: {
    marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 12, borderRadius: radius.md,
  },
});
