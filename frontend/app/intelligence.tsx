/**
 * Home Intelligence — nucleus-first overlay (QA Jun 2026).
 *
 * The experience: tap on the small Hero on Home → the Home dims →
 * a living HomeTPM "nucleus" is already visible (= instant feedback) →
 * it keeps spinning while HI loads → when data arrives it reacts
 * briefly, then the information slides in UNDER the nucleus. The
 * nucleus NEVER disappears — it stays as the protagonist while the
 * user reads.
 *
 * Zero new business logic. Zero new AI calls. Zero new dependencies.
 * We only use the already-installed `react-native-svg` + `react-native-reanimated`.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import Animated, {
  Easing, FadeIn, FadeInDown, cancelAnimation,
  useAnimatedProps, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, G, Path } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/src/theme-context';
import { typography, spacing, radius } from '@/src/theme';
import { HomeTPM, type DailyAction, type HomeInsight } from '@/src/api';

// Animated SVG primitives — the <G> wrapper is what we rotate at the
// native level, so each ring can spin independently without re-renders.
const AnimatedG = Animated.createAnimatedComponent(G);

type TrioItem = {
  slot: 'now' | 'notice' | 'learn';
  title: string;
  subtitle: string;
  cta?: { label: string; onPress: () => void };
};

export default function IntelligenceScreen() {
  const { colors, dark } = useTheme();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  // i18n language is read directly by `t()` calls — we only need the hook
  // reference to subscribe to language changes.
  void i18n;

  const [reduceMotion, setReduceMotion] = useState(false);
  const [daily, setDaily] = useState<DailyAction | null>(null);
  const [insights, setInsights] = useState<HomeInsight[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [arrived, setArrived] = useState(false);  // "nucleus pulsed → data ready"

  // Reduce Motion probe + listener (recomputes if the user toggles it
  // while the overlay is open on iOS).
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const rm = await AccessibilityInfo.isReduceMotionEnabled();
        if (mounted) setReduceMotion(rm);
      } catch {}
    })();
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (rm) => {
      if (mounted) setReduceMotion(!!rm);
    });
    return () => { mounted = false; sub?.remove?.(); };
  }, []);

  // Fetch everything in parallel. The nucleus is already alive on screen,
  // so the user has immediate feedback even if the network is slow.
  const reload = React.useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [d, ins] = await Promise.all([
        HomeTPM.homeToday().catch(() => null),
        HomeTPM.intelligenceInsights('active', 10).catch(() => ({ insights: [] as HomeInsight[] })),
      ]);
      setDaily(d);
      setInsights(ins.insights || []);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
      // Short delay so the user perceives the nucleus "reacting" before
      // the text slides in, even if the fetch was near-instant.
      setTimeout(() => setArrived(true), 180);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  // Build at most 3 informative lines from REAL HI data.
  const trio = useMemo<TrioItem[]>(() => {
    const items: TrioItem[] = [];
    if (daily && daily.family !== 'nothing') {
      items.push({
        slot: 'now',
        title: daily.title,
        subtitle: daily.subtitle,
        cta: daily.cta_action?.type === 'open_knowledge_question'
          ? { label: daily.cta_label, onPress: () => {
              const fk = (daily.cta_action as any).target_id;
              if (fk) router.push(`/intelligence/question/${fk}`);
            }}
          : undefined,
      });
    }
    const notice = insights.find(i => i.priority === 'high');
    if (notice) {
      const aiTitle = notice.body_vars?.ai_title;
      const aiBody = notice.body_vars?.ai_body;
      const title = (aiTitle && String(aiTitle))
        || t(notice.title_key || '', { defaultValue: t('intelligence.slot_notice', { defaultValue: 'Ho notato' }) });
      const body = (aiBody && String(aiBody))
        || t(notice.body_key || '', { defaultValue: '', ...(notice.body_vars || {}) });
      items.push({
        slot: 'notice',
        title: String(title || t('intelligence.slot_notice', { defaultValue: 'Ho notato' })),
        subtitle: String(body || '').slice(0, 160),
      });
    }
    const learn = insights.find(i => (i.type === 'enrichment' || i.priority === 'low') && i !== notice);
    if (learn) {
      const aiTitle = learn.body_vars?.ai_title;
      const aiBody = learn.body_vars?.ai_body;
      const title = (aiTitle && String(aiTitle))
        || t(learn.title_key || '', { defaultValue: t('intelligence.slot_learn', { defaultValue: 'Posso imparare' }) });
      const body = (aiBody && String(aiBody))
        || t(learn.body_key || '', { defaultValue: '', ...(learn.body_vars || {}) });
      items.push({
        slot: 'learn',
        title: String(title || t('intelligence.slot_learn', { defaultValue: 'Posso imparare' })),
        subtitle: String(body || '').slice(0, 160),
      });
    }
    return items.slice(0, 3);
  }, [daily, insights, router, t]);

  const isEmpty = !loading && !loadError && trio.length === 0;

  // ---------------- backdrop + panel colors ----------------
  const backdropColor = dark ? 'rgba(14,19,16,0.75)' : 'rgba(26,31,27,0.42)';
  const panelColor = dark ? 'rgba(14,19,16,0.98)' : 'rgba(250,247,242,0.98)';

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      {/* Tappable dim — closes the overlay (secondary close affordance,
          the primary close is the X below). */}
      <Pressable
        onPress={() => router.back()}
        accessibilityRole="button"
        accessibilityLabel={t('common.close', { defaultValue: 'Chiudi' })}
        style={[StyleSheet.absoluteFill, { backgroundColor: backdropColor }]}
      />

      <View style={[StyleSheet.absoluteFill, { backgroundColor: panelColor }]} pointerEvents="box-none">
        {/* X close — explicitly placed below the safe-area top so it
            never fights the status bar / Dynamic Island on iPhone. The
            48×48 pt hitSlop plus padding gives the required ~44pt
            touch target even if the icon is visually compact. */}
        <View style={[styles.closeRow, { paddingTop: Math.max(insets.top, 12) + 4 }]}>
          <Pressable
            testID="hi-close"
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('common.close', { defaultValue: 'Chiudi' })}
            hitSlop={{ top: 20, left: 20, right: 20, bottom: 20 }}
            style={[styles.closeBtn, { backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)' }]}
          >
            <Ionicons name="close" size={22} color={colors.onSurface} />
          </Pressable>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.2 }]}>
            {t('intelligence.eyebrow', { defaultValue: 'Home Intelligence' })}
          </Text>
          <View style={{ width: 44 }} />
        </View>

        <ScrollView
          contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.xxxl }}
          showsVerticalScrollIndicator={false}
        >
          {/* The nucleus — permanent protagonist. */}
          <View style={styles.coreWrap}>
            <HomeTPMNucleus
              reduceMotion={reduceMotion}
              active={loading}
              reacting={!loading && arrived}
              colors={colors}
            />
          </View>

          {/* Loading / arrival microcopy under the nucleus. */}
          <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(300)}>
            <Text
              style={[typography.title, {
                color: colors.onSurface, textAlign: 'center', marginTop: spacing.lg,
              }]}
            >
              {loadError
                ? t('intelligence.error_title', { defaultValue: 'Non riesco a leggere i dati' })
                : loading
                  ? t('intelligence.scanning', { defaultValue: 'Sto osservando la tua casa…' })
                  : isEmpty
                    ? t('intelligence.quiet_title', { defaultValue: 'Casa tranquilla oggi' })
                    : t('intelligence.ready_title', { defaultValue: 'Ecco cosa ho osservato' })}
            </Text>

            {!loadError && !loading && (
              <Text
                style={[typography.bodySoft, {
                  color: colors.onSurfaceSecondary, textAlign: 'center',
                  marginTop: spacing.xs, paddingHorizontal: spacing.md,
                }]}
              >
                {isEmpty
                  ? t('intelligence.quiet_sub', {
                      defaultValue: 'Non vedo nulla che richieda la tua attenzione.',
                    })
                  : t('intelligence.subtitle', { defaultValue: 'Segnali reali dalla tua casa.' })}
              </Text>
            )}
          </Animated.View>

          {/* Error state — human copy + retry. */}
          {loadError && (
            <Animated.View
              entering={reduceMotion ? undefined : FadeInDown.duration(360)}
              style={{ marginTop: spacing.xl, alignItems: 'center' }}
            >
              <Text
                style={[typography.bodySoft, {
                  color: colors.onSurfaceSecondary, textAlign: 'center',
                  marginBottom: spacing.md, paddingHorizontal: spacing.md,
                }]}
              >
                {t('intelligence.error_body', { defaultValue: 'Riprova tra un attimo.' })}
              </Text>
              <Pressable
                onPress={() => { Haptics.selectionAsync(); reload(); }}
                style={{
                  paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
                  borderRadius: radius.pill, backgroundColor: colors.brandPrimary,
                }}
              >
                <Text style={[typography.button, { color: colors.onBrandPrimary }]}>
                  {t('common.retry', { defaultValue: 'Riprova' })}
                </Text>
              </Pressable>
            </Animated.View>
          )}

          {/* Trio of real HI findings — fades in UNDER the nucleus. */}
          {!loadError && !loading && trio.length > 0 && (
            <View style={{ marginTop: spacing.xxl, gap: spacing.md }}>
              {trio.map((it, idx) => (
                <Animated.View
                  key={it.slot + idx}
                  entering={reduceMotion ? undefined : FadeInDown.delay(idx * 110).duration(380)}
                  style={[styles.card, { backgroundColor: colors.surfaceSecondary }]}
                >
                  <View style={styles.cardHeader}>
                    <View style={[styles.rank, { backgroundColor: colors.brandPrimary + '20' }]}>
                      <Text style={[typography.caption, { color: colors.brandPrimary, fontWeight: '700' }]}>
                        {idx + 1}
                      </Text>
                    </View>
                    <Text
                      style={[typography.caption, {
                        color: colors.onSurfaceTertiary,
                        letterSpacing: 0.6, flex: 1, textTransform: 'uppercase',
                      }]}
                      numberOfLines={1}
                    >
                      {it.title}
                    </Text>
                  </View>
                  <Text style={[typography.body, {
                    color: colors.onSurface, lineHeight: 20, marginTop: spacing.sm,
                  }]}>
                    {it.subtitle}
                  </Text>
                  {it.cta && (
                    <Pressable
                      onPress={() => { Haptics.selectionAsync(); it.cta!.onPress(); }}
                      style={{
                        marginTop: spacing.md, alignSelf: 'flex-start',
                        paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
                        borderRadius: radius.pill, backgroundColor: colors.brandPrimary,
                        flexDirection: 'row', alignItems: 'center', gap: 6,
                      }}
                    >
                      <Text style={[typography.button, { color: colors.onBrandPrimary }]}>
                        {it.cta.label}
                      </Text>
                      <Ionicons name="arrow-forward" size={14} color={colors.onBrandPrimary} />
                    </Pressable>
                  )}
                </Animated.View>
              ))}
            </View>
          )}

          {/* Loading placeholder when we have truly no data yet. The
              nucleus is still on screen, so this is only an aria/visual
              reassurance — not a spinner competing with the core. */}
          {loading && (
            <View style={{ marginTop: spacing.xl, alignItems: 'center' }}>
              <ActivityIndicator color={colors.brandPrimary + 'AA'} />
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------
// HomeTPMNucleus — pure SVG + reanimated, no external deps.
//
// Composed of 3 concentric rings, 2 orbiting dots, 4 radial ticks and a
// small breathing core. Each ring rotates independently (different speed
// and direction) so the composition looks "alive", not synchronised.
// Reduce Motion collapses everything to a near-static state.
// ---------------------------------------------------------------------
function HomeTPMNucleus({
  reduceMotion, active, reacting, colors,
}: { reduceMotion: boolean; active: boolean; reacting: boolean; colors: any }) {
  const size = 220;
  const cx = size / 2;
  const cy = size / 2;

  // Rotation shared values — one per ring/orbit layer.
  const rot1 = useSharedValue(0);
  const rot2 = useSharedValue(0);
  const rot3 = useSharedValue(0);
  const orbit = useSharedValue(0);
  const corePulse = useSharedValue(1);
  const haloOpacity = useSharedValue(0.18);

  useEffect(() => {
    if (reduceMotion) {
      rot1.value = 0; rot2.value = 0; rot3.value = 0; orbit.value = 0;
      corePulse.value = 1; haloOpacity.value = 0.14;
      return;
    }
    // Baseline speeds — slow enough to feel calm.
    const base1 = active ? 10000 : 18000;    // outer ring CW
    const base2 = active ? 14000 : 24000;    // middle ring CCW
    const base3 = active ? 7000  : 12000;    // inner arcs CW
    const baseOrbit = active ? 6000 : 10000;

    rot1.value = withRepeat(withTiming(360, { duration: base1, easing: Easing.linear }), -1, false);
    rot2.value = withRepeat(withTiming(-360, { duration: base2, easing: Easing.linear }), -1, false);
    rot3.value = withRepeat(withTiming(360, { duration: base3, easing: Easing.linear }), -1, false);
    orbit.value = withRepeat(withTiming(360, { duration: baseOrbit, easing: Easing.linear }), -1, false);

    corePulse.value = withRepeat(
      withSequence(
        withTiming(1.06, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
        withTiming(1.00, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
      ),
      -1, false,
    );
    haloOpacity.value = withRepeat(
      withSequence(
        withTiming(active ? 0.28 : 0.20, { duration: 1600, easing: Easing.inOut(Easing.ease) }),
        withTiming(active ? 0.14 : 0.10, { duration: 1600, easing: Easing.inOut(Easing.ease) }),
      ),
      -1, false,
    );
    return () => {
      cancelAnimation(rot1); cancelAnimation(rot2); cancelAnimation(rot3);
      cancelAnimation(orbit); cancelAnimation(corePulse); cancelAnimation(haloOpacity);
    };
  }, [active, reduceMotion, rot1, rot2, rot3, orbit, corePulse, haloOpacity]);

  // Short reaction when the data arrives — one tiny amplifying pulse of
  // the core, then back to idle. We intentionally don't scramble the
  // ring speeds here so the overall motion stays graceful.
  useEffect(() => {
    if (reduceMotion || !reacting) return;
    corePulse.value = withSequence(
      withTiming(1.14, { duration: 220, easing: Easing.out(Easing.ease) }),
      withTiming(1.00, { duration: 420, easing: Easing.inOut(Easing.ease) }),
    );
  }, [reacting, reduceMotion, corePulse]);

  const brand = colors.brandPrimary;
  const soft = colors.brandPrimary + '55';
  const subtle = colors.brandPrimary + '2A';

  // SVG groups rotate via `transform` as a PROP (not a style) — this is
  // the cross-platform way: react-native-svg on web rejects transform
  // objects passed via Animated styles, so we use useAnimatedProps.
  const g1Props = useAnimatedProps(() => ({ transform: `rotate(${rot1.value} ${cx} ${cy})` } as any));
  const g2Props = useAnimatedProps(() => ({ transform: `rotate(${rot2.value} ${cx} ${cy})` } as any));
  const g3Props = useAnimatedProps(() => ({ transform: `rotate(${rot3.value} ${cx} ${cy})` } as any));
  const orbitProps = useAnimatedProps(() => ({ transform: `rotate(${orbit.value} ${cx} ${cy})` } as any));
  // The core breathing + halo stay on the RN side (View style transforms).
  const coreStyle = useAnimatedStyle(() => ({ transform: [{ scale: corePulse.value }] }));
  const haloProps = useAnimatedStyle(() => ({ opacity: haloOpacity.value }));

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {/* Soft brand halo breathing with the core. */}
      <Animated.View
        style={[
          {
            position: 'absolute', width: size * 0.92, height: size * 0.92,
            borderRadius: size * 0.46, backgroundColor: brand,
          },
          haloProps,
        ]}
        pointerEvents="none"
      />

      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {/* Outer ring + 4 radial ticks (clockwise). */}
        <AnimatedG animatedProps={g1Props}>
          <Circle cx={cx} cy={cy} r={95} stroke={soft} strokeWidth={1} fill="none" />
          {[0, 90, 180, 270].map((deg, i) => (
            <Path
              key={i}
              d={`M ${cx} ${cy - 95 - 4} L ${cx} ${cy - 95 + 4}`}
              stroke={brand}
              strokeWidth={1.4}
              strokeLinecap="round"
              transform={`rotate(${deg} ${cx} ${cy})`}
            />
          ))}
        </AnimatedG>

        {/* Middle ring — two broken arcs (counter-clockwise). */}
        <AnimatedG animatedProps={g2Props}>
          <Path
            d={describeArc(cx, cy, 72, -40, 90)}
            stroke={brand}
            strokeWidth={1.6}
            fill="none"
            strokeLinecap="round"
          />
          <Path
            d={describeArc(cx, cy, 72, 150, 240)}
            stroke={soft}
            strokeWidth={1.2}
            fill="none"
            strokeLinecap="round"
          />
        </AnimatedG>

        {/* Inner arc + small satellite dots (clockwise). */}
        <AnimatedG animatedProps={g3Props}>
          <Circle cx={cx} cy={cy} r={48} stroke={subtle} strokeWidth={1} fill="none" />
          <Circle cx={cx + 48} cy={cy} r={2.4} fill={brand} />
          <Circle cx={cx - 48} cy={cy} r={1.6} fill={soft} />
        </AnimatedG>

        {/* Orbit — a single satellite dot at r=85. */}
        <AnimatedG animatedProps={orbitProps}>
          <Circle cx={cx + 85} cy={cy} r={3.2} fill={brand} />
        </AnimatedG>
      </Svg>

      <Animated.View
        style={[
          {
            position: 'absolute',
            width: 44, height: 44, borderRadius: 22,
            alignItems: 'center', justifyContent: 'center',
            backgroundColor: colors.surfaceSecondary,
            borderWidth: 1, borderColor: colors.brandPrimary + '55',
          },
          coreStyle,
        ]}
      >
        <AnimatedCircleDot colors={colors} />
      </Animated.View>
    </View>
  );
}

function AnimatedCircleDot({ colors }: { colors: any }) {
  return (
    <View style={{
      width: 16, height: 16, borderRadius: 8,
      backgroundColor: colors.brandPrimary,
      shadowColor: colors.brandPrimary,
      shadowOpacity: 0.6, shadowRadius: 6, shadowOffset: { width: 0, height: 0 },
    }} />
  );
}

// Small helper: SVG arc path "A" syntax between two angles (deg).
function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const polar = (deg: number) => {
    const rad = (deg - 90) * (Math.PI / 180);
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };
  const start = polar(endDeg);
  const end = polar(startDeg);
  const large = endDeg - startDeg <= 180 ? 0 : 1;
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${large} 0 ${end.x} ${end.y}`;
}

const styles = StyleSheet.create({
  closeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  closeBtn: {
    width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
  },
  coreWrap: {
    alignItems: 'center',
    marginTop: spacing.xl,
  },
  card: {
    padding: spacing.lg,
    borderRadius: radius.md,
  },
  cardHeader: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  rank: {
    width: 24, height: 24, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center',
  },
});
