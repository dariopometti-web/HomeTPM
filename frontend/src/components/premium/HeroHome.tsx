import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, View, Text, StyleSheet, Image, Pressable } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import Animated, {
  Easing, cancelAnimation, runOnJS, useAnimatedProps, useAnimatedReaction,
  useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';

import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

/**
 * HeroHome — Variante D (polish v12.2, Oct 2026).
 *
 * Chirurgical replacement of the previous photographic hero: same
 * public Props, same runtime path from home.tsx, same testID. What
 * changes is strictly the internal rendering + the ring entry
 * animation. No touch to `data.health_score`, /api/dashboard,
 * /api/health-score or /api/stats.
 *
 * Composition (approved as D v12.2):
 *   - Dark card #0A1512, mint hairline border, borderRadius 28, ~200px tall
 *   - Left column: date eyebrow · greeting · headline · activities line
 *   - Right column: holographic house PNG (220×220, left:-72 top:-14,
 *     base opacity 0.78) BEHIND the Health ring (116px, right:2 top:42)
 *   - PNG is the final asset at `assets/hero/holographic-house.png`
 *     (660×440 RGBA, 260 KB — downscaled from 1536×1024, 1.9 MB)
 *
 * Entry animation (approved):
 *   - Ring: 0 → final% over 900ms, Easing.out(cubic), after 120ms delay.
 *   - Counter: synced with the ring progress via useAnimatedReaction.
 *   - Settle glow: 220ms fade-in + 420ms fade-out of a radial halo
 *     inside the ring when the progress reaches the final value.
 *   - Hologram: fade-in from 0 → 0.78 over the same 900+120ms, then
 *     a near-imperceptible breathing (±3% opacity, 6s inOut-sine
 *     repeat, mirrored) so it feels "on" without any translation,
 *     rotation or scale. Honours reduce-motion.
 *
 * Ring is NOT clickable. The Pressable wrapper around the whole Hero
 * preserves the pre-existing navigation to /health-detail unchanged —
 * tap handling is on the WRAPPER, not on the ring Svg.
 */

const HOLO_HOUSE = require('@/src/assets/hero/holographic-house.png');

type Props = {
  greeting: string;
  headline: string;
  status: string;
  // `null` means "not loaded yet" OR Health V5 `learning` state: the ring
  // shows "—" and the counter animation stays at 0 (no misleading 100).
  healthScore: number | null;
  // v5: optional status hint; consumed by any future micro-copy. The ring
  // itself intentionally does NOT change color/geometry based on status —
  // v12.3 composition is frozen until the next design pass.
  healthStatus?: 'learning' | 'healthy' | 'attention' | 'critical';
  dateLabel?: string;
  onPress?: () => void;
  testID?: string;
};

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const HOUSE_BASE_OPACITY = 0.78;
const HOUSE_BREATH_DELTA = 0.03;      // ±3% around base
const HOUSE_BREATH_DURATION = 6000;   // slow, almost imperceptible

export default function HeroHome({
  greeting, headline, status, healthScore, healthStatus, dateLabel, onPress, testID,
}: Props) {
  const { colors } = useTheme();
  const isLoading = healthScore === null || healthScore === undefined;
  const value = isLoading ? 0 : Math.max(0, Math.min(100, healthScore));
  // Explicit no-op reference so TS keeps `healthStatus` as a public prop
  // without triggering an unused-variable warning. v12.3 composition is
  // frozen — nothing visual depends on status yet.
  void healthStatus;

  return (
    <Pressable
      onPress={() => {
        if (onPress) {
          Haptics.selectionAsync().catch(() => { /* non-fatal */ });
          onPress();
        }
      }}
      testID={testID}
      style={({ pressed }) => [
        styles.card,
        { borderColor: colors.brandPrimary + '26', opacity: pressed && onPress ? 0.95 : 1 },
      ]}
    >
      {/* Left column — text */}
      <View style={styles.textCol}>
        {!!dateLabel && (
          <Text style={[typography.caption, {
            color: '#9BB2A3', letterSpacing: 1.4, textTransform: 'uppercase', marginBottom: 2,
          }]}>
            {dateLabel}
          </Text>
        )}
        <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
          {greeting}
        </Text>
        <Text style={styles.headline} numberOfLines={2}>{headline}</Text>
        <View style={styles.statusRow}>
          <View style={[styles.statusDot, { backgroundColor: colors.brandPrimary }]} />
          <Text style={[typography.body, { color: '#C8D6CE' }]} numberOfLines={1}>
            {status}
          </Text>
        </View>
      </View>

      {/* Right visual column — hologram + ring (both non-interactive) */}
      <View style={styles.visualCol} pointerEvents="none">
        <HologramLayer />
        <View style={styles.ringLayer}>
          <HealthRing value={value} loading={isLoading} brand={colors.brandPrimary} />
        </View>
      </View>
    </Pressable>
  );
}

// ─── Hologram with fade-in + breathing idle ────────────────────────────
function HologramLayer() {
  const alpha = useSharedValue(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let reduceMotion = false;
      try { reduceMotion = await AccessibilityInfo.isReduceMotionEnabled(); } catch { /* ignore */ }
      if (cancelled) return;
      if (reduceMotion) {
        alpha.value = HOUSE_BASE_OPACITY;
        return;
      }
      // Fade-in coordinated with the ring entry (120ms delay + 900ms).
      alpha.value = withDelay(
        120,
        withTiming(HOUSE_BASE_OPACITY, { duration: 900, easing: Easing.out(Easing.cubic) }, (fin) => {
          'worklet';
          if (!fin) return;
          // Breathing idle: ±HOUSE_BREATH_DELTA mirrored over HOUSE_BREATH_DURATION.
          alpha.value = withRepeat(
            withSequence(
              withTiming(HOUSE_BASE_OPACITY + HOUSE_BREATH_DELTA, {
                duration: HOUSE_BREATH_DURATION / 2,
                easing: Easing.inOut(Easing.sin),
              }),
              withTiming(HOUSE_BASE_OPACITY - HOUSE_BREATH_DELTA, {
                duration: HOUSE_BREATH_DURATION / 2,
                easing: Easing.inOut(Easing.sin),
              }),
            ),
            -1,
            false,
          );
        }),
      );
    })();
    return () => {
      cancelled = true;
      cancelAnimation(alpha);
    };
  }, [alpha]);

  const animatedStyle = useAnimatedStyle(() => ({ opacity: alpha.value }));

  return (
    <Animated.View style={[styles.houseLayer, animatedStyle]} pointerEvents="none">
      <Image
        source={HOLO_HOUSE}
        resizeMode="contain"
        style={{ width: 220, height: 220 }}
        accessible={false}
      />
    </Animated.View>
  );
}

// ─── Health ring — animated entry + settle glow, no interaction ────────
function HealthRing({
  value, loading, brand,
}: { value: number; loading: boolean; brand: string }) {
  const size = 116;
  const stroke = 4;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const progress = useSharedValue(0);
  const settleGlow = useSharedValue(0);
  const [displayNum, setDisplayNum] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let reduceMotion = false;
      try { reduceMotion = await AccessibilityInfo.isReduceMotionEnabled(); } catch { /* ignore */ }
      if (cancelled) return;
      if (loading) {
        progress.value = 0;
        return;
      }
      if (reduceMotion) {
        progress.value = value / 100;
        return;
      }
      // Reset to zero on every value change (dashboard refetch) so the
      // user sees a quick fill animation again when their score moves.
      progress.value = 0;
      progress.value = withDelay(
        120,
        withTiming(value / 100, { duration: 900, easing: Easing.out(Easing.cubic) }, (fin) => {
          'worklet';
          if (!fin) return;
          settleGlow.value = withSequence(
            withTiming(1, { duration: 220, easing: Easing.out(Easing.quad) }),
            withTiming(0, { duration: 420, easing: Easing.in(Easing.quad) }),
          );
        }),
      );
    })();
    return () => { cancelled = true; };
  }, [value, loading, progress, settleGlow]);

  useAnimatedReaction(
    () => progress.value,
    (p) => { runOnJS(setDisplayNum)(Math.round(p * 100)); },
    [progress],
  );

  const animatedProgressProps = useAnimatedProps(() => ({
    strokeDasharray: `${progress.value * c} ${c}`,
  }));
  const animatedGlowProps = useAnimatedProps(() => ({ opacity: settleGlow.value }));

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} pointerEvents="none">
        <Defs>
          <RadialGradient id="hero-ring-glow" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={brand} stopOpacity={0.55} />
            <Stop offset="1" stopColor={brand} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <AnimatedCircle
          cx={size / 2} cy={size / 2} r={r - 2}
          fill="url(#hero-ring-glow)"
          animatedProps={animatedGlowProps}
        />
        <Circle
          cx={size / 2} cy={size / 2} r={r}
          stroke="rgba(255,255,255,0.08)" strokeWidth={stroke} fill="none"
        />
        <AnimatedCircle
          cx={size / 2} cy={size / 2} r={r}
          stroke={brand} strokeWidth={stroke} strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
          animatedProps={animatedProgressProps}
        />
      </Svg>
      <View style={{ position: 'absolute', alignItems: 'center' }}>
        <Text
          allowFontScaling={false}
          style={{
            color: '#F5F8F6', fontSize: 30, lineHeight: 34, fontWeight: '800',
            letterSpacing: -0.6, paddingTop: 1,
          }}
        >
          {loading ? '—' : displayNum}
        </Text>
        <Text style={{
          color: '#9BB2A3', fontSize: 11, fontWeight: '600', marginTop: -1, letterSpacing: 0.3,
        }}>
          / 100
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: spacing.xl,
    marginTop: spacing.md,
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
    minHeight: 200,
    flexDirection: 'row',
    paddingLeft: spacing.xl,
    paddingVertical: spacing.lg,
    position: 'relative',
    backgroundColor: '#0A1512',
  },
  textCol: {
    flex: 1.1,
    justifyContent: 'center',
    zIndex: 2,
    paddingRight: 4,
  },
  visualCol: {
    width: 180,
    alignItems: 'center', justifyContent: 'center',
    position: 'relative',
    // v12.5 (Oct 2026): house and ring are now positioned INDEPENDENTLY
    // via their own `left` / `right` offsets. The previous common-ancestor
    // marginRight shift (v12.3/v12.4) is intentionally removed so the two
    // visual zones (HOUSE / RING) can breathe apart.
  },
  houseLayer: {
    position: 'absolute',
    // v12.5.1 — hologram nudged right by +25px (device feedback: the house
    // was overlapping «La tua casa splende» on real iPhone). Only the house
    // layer moves; the health ring stays locked on `ringLayer.right: 2`.
    // Horizontal maths (visualCol.width = 180, house = 220, ring = 116, ring.right = 2):
    //   • house occupies  [visualCol.left-125 .. visualCol.left+95]
    //   • ring  occupies  [visualCol.left+62  .. visualCol.left+178]
    //   • intentional overlap on the ring's left edge: ~33px (hologram
    //     glow only; opaque house body still clears the "100 / 100" readout).
    left: -125, top: -14,
  },
  ringLayer: {
    position: 'absolute',
    // Ring stays locked on the right of visualCol. The previous `right: 2`
    // already keeps a clean 2px margin inside the Hero's right edge; no
    // need to move it — only the house was ammassata before.
    right: 2, top: 42,
  },
  headline: {
    color: '#F5F8F6', fontSize: 24, fontWeight: '800',
    letterSpacing: -0.6, lineHeight: 30, marginTop: 4,
  },
  statusRow: {
    marginTop: spacing.sm, flexDirection: 'row',
    alignItems: 'center', gap: 8,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
});
