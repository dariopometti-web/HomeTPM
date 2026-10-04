import React, { useEffect } from 'react';
import { AccessibilityInfo, View, Text, StyleSheet, ImageBackground, Pressable } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import Animated, {
  Easing, FadeIn, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';

import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HERO_AMBIENT } from '@/src/assets/roomAssets';

// Accepts #RRGGBB or #RGB (with or without leading #) and returns an
// rgba() string with the given alpha, degrading gracefully to a plain
// dark surface when the color is not in a recognisable format.
function hexToRgba(hex: string, alpha: number): string {
  if (!hex) return `rgba(20,20,24,${alpha})`;
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean;
  if (full.length !== 6) return `rgba(20,20,24,${alpha})`;
  const n = parseInt(full, 16);
  const r = (n >> 16) & 0xff;
  const g = (n >> 8) & 0xff;
  const b = n & 0xff;
  return `rgba(${r},${g},${b},${alpha})`;
}

// -----------------------------------------------------------------------
// HeroHome — the premium editorial hero at the top of Home.
//
// Anatomy (top to bottom, left aligned):
//   • Warm ivory ambient background (nano banana asset), tuned so the
//     right two thirds are quiet negative space where copy overlays.
//   • Frosted-ivory gradient overlay ensures typography readability.
//   • Eyebrow "BUONGIORNO" (dynamic time-of-day).
//   • Editorial title (dynamic based on state) — big, tight tracking.
//   • Micro status line "Tutto è in ordine · 3 attività in arrivo".
//   • Slim Health Ring on the right, integrated INTO the atmosphere
//     (no white card behind it) — 4px stroke, sage progress, ivory track.
//
// The whole hero is a single Pressable that navigates to the Health
// detail screen when tapped.
// -----------------------------------------------------------------------

type Props = {
  greeting: string;
  headline: string;
  status: string;
  // HARDENING PASS 3 (Jun 2026) — Health score loading state.
  // `null` means "not loaded yet" and the ring renders a neutral placeholder
  // instead of the misleading "100". This fixes the real-device bug where
  // the Home briefly displayed 100/100 while the Health detail screen was
  // showing ~40, destroying trust in the number.
  healthScore: number | null;
  // QA Jun 2026 — optional micro date caption rendered above the eyebrow.
  // Localised by the parent (locale timezone, format). Omit to keep the
  // old layout unchanged.
  dateLabel?: string;
  onPress?: () => void;
  testID?: string;
};

export default function HeroHome({ greeting, headline, status, healthScore, dateLabel, onPress, testID }: Props) {
  const { colors, dark } = useTheme();
  const isLoading = healthScore === null || healthScore === undefined;
  const effectiveScore = isLoading ? 0 : healthScore;

  // HARDENING PASS 3 Phase 2 (Jun 2026) — Hero animation. Very slow,
  // premium pulse on the halo so the Hero feels alive without becoming
  // a gaming/cyberpunk gimmick. Respects reduce-motion automatically.
  const pulse = useSharedValue(0);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const reduceMotion = await AccessibilityInfo.isReduceMotionEnabled();
        if (reduceMotion || cancelled) return;
        pulse.value = withRepeat(
          withTiming(1, { duration: 3200, easing: Easing.inOut(Easing.ease) }),
          -1, // infinite
          true, // reverse
        );
      } catch { /* reduce motion check failed → stay static */ }
    })();
    return () => {
      cancelled = true;
      cancelAnimation(pulse);
    };
  }, [pulse]);
  const haloStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + pulse.value * 0.025 }],
    opacity: 0.78 + pulse.value * 0.22,
  }));

  // Overlay palette. In LIGHT mode we lay down warm ivory tints so the
  // creamy hero background stays cinematic. In DARK mode we lay down
  // the theme surface color at high opacity — enough that any future
  // hero image can appear behind and text still remains legible. The
  // rgba() strings are computed from `colors.surface` so light/dark are
  // symmetric and future-image proof.
  const overlayColor = dark ? hexToRgba(colors.surface, 1) : 'rgba(250,247,242,1)';
  const baseColors = dark
    ? [hexToRgba(colors.surface, 0.55), hexToRgba(colors.surface, 0.82), overlayColor]
    : ['rgba(250,247,242,0.35)', 'rgba(250,247,242,0.78)', overlayColor];
  const sunGlow = dark
    ? ['rgba(255,214,110,0.10)', 'rgba(255,214,110,0.04)', 'transparent']
    : ['rgba(255,236,182,0.55)', 'rgba(255,236,182,0.15)', 'transparent'];
  const bottomTint = dark
    ? ['transparent', hexToRgba(colors.brandPrimary, 0.14)]
    : ['transparent', 'rgba(36,138,89,0.10)'];

  return (
    <Animated.View entering={FadeIn.duration(420)} testID={testID}>
      <Pressable onPress={() => { if (onPress) { Haptics.selectionAsync(); onPress(); } }}>
        <View style={styles.wrap}>
          <ImageBackground source={HERO_AMBIENT} style={styles.bg} imageStyle={styles.bgImg} resizeMode="cover">
            {/* Diagonal readability gradient — theme-aware. */}
            <LinearGradient
              colors={baseColors as [string, string, string]}
              locations={[0, 0.55, 1]}
              start={{ x: 0.05, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            {/* Cinematic top-left warm-sun glow (mild in dark). */}
            <LinearGradient
              colors={sunGlow as [string, string, string]}
              locations={[0, 0.35, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0.65, y: 0.7 }}
              style={StyleSheet.absoluteFill}
            />
            {/* Subtle bottom brand tint anchor. */}
            <LinearGradient
              colors={bottomTint as [string, string]}
              start={{ x: 0.5, y: 0.5 }}
              end={{ x: 0.5, y: 1 }}
              style={StyleSheet.absoluteFill}
            />

            <View style={styles.content}>
              <View style={{ flex: 1, paddingRight: spacing.md }}>
                {!!dateLabel && (
                  <Text
                    style={[typography.caption, {
                      color: colors.onSurfaceTertiary,
                      letterSpacing: 1,
                      textTransform: 'uppercase',
                      marginBottom: 4,
                    }]}
                    numberOfLines={1}
                  >
                    {dateLabel}
                  </Text>
                )}
                <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
                  {greeting}
                </Text>
                <Text style={[styles.headline, { color: colors.onSurface }]} numberOfLines={2}>
                  {headline}
                </Text>
                <View style={styles.statusRow}>
                  <View style={[styles.statusDot, { backgroundColor: statusColor(effectiveScore) }]} />
                  <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, flex: 1 }]} numberOfLines={2}>
                    {status}
                  </Text>
                </View>
              </View>

              {/* Health Ring wrapped in a soft brand-tinted halo so it feels
                  part of the atmosphere, not a widget dropped on top.
                  HARDENING PASS 3 Phase 2 (Jun 2026) — the halo pulses
                  very slowly on the brand colour. Reduce-motion disables
                  the animation. */}
              <View style={styles.ringWrap}>
                <Animated.View
                  style={[styles.ringHalo, { backgroundColor: colors.brandPrimary + '18' }, haloStyle]}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                />
                <View style={[styles.ringHaloOuter, { borderColor: colors.brandPrimary + '25' }]} />
                <MinimalHealthRing value={effectiveScore} isLoading={isLoading} colors={colors} />
              </View>
            </View>
          </ImageBackground>
        </View>
      </Pressable>
    </Animated.View>
  );
}

function MinimalHealthRing({ value, isLoading, colors }: { value: number; isLoading?: boolean; colors: any }) {
  const size = 88;
  const stroke = 4;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value));
  const dash = (pct / 100) * c;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size}>
        {/* Track */}
        <Circle
          cx={size / 2} cy={size / 2} r={r}
          stroke={colors.border}
          strokeWidth={stroke}
          fill="none"
        />
        {/* Progress — hidden during loading so we never flash a misleading
            value before the real score arrives. */}
        {!isLoading && (
          <Circle
            cx={size / 2} cy={size / 2} r={r}
            stroke={progressColor(pct, colors)}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${dash} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            fill="none"
          />
        )}
      </Svg>
      <View style={{ position: 'absolute', alignItems: 'center' }}>
        {isLoading ? (
          <>
            <Text style={[typography.number, { color: colors.onSurfaceTertiary, fontSize: 26, lineHeight: 28 }]}>
              —
            </Text>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: -1 }]}>/ 100</Text>
          </>
        ) : (
          <>
            <Text style={[typography.number, { color: colors.onSurface, fontSize: 26, lineHeight: 28 }]}>
              {pct}
            </Text>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: -1 }]}>/ 100</Text>
          </>
        )}
      </View>
    </View>
  );
}

function progressColor(pct: number, colors: any) {
  if (pct >= 80) return colors.brandPrimary;
  if (pct >= 55) return '#D97A16';
  return '#C53030';
}

function statusColor(pct: number) {
  if (pct >= 80) return '#248A59';
  if (pct >= 55) return '#D97A16';
  return '#C53030';
}

const styles = StyleSheet.create({
  wrap: {
    marginHorizontal: spacing.xl,
    borderRadius: 28,
    overflow: 'hidden',
    // Multi-layer premium shadow — barely-there halo.
    shadowColor: '#14281A',
    shadowOpacity: 0.08,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  bg: { minHeight: 200 },
  bgImg: { borderRadius: 28 },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.xl,
    minHeight: 200,
  },
  headline: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.6,
    lineHeight: 30,
    marginTop: 6,
  },
  statusRow: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusDot: {
    width: 8, height: 8, borderRadius: 4,
  },
  ringWrap: {
    width: 108, height: 108,
    alignItems: 'center', justifyContent: 'center',
    position: 'relative',
  },
  ringHalo: {
    position: 'absolute',
    width: 108, height: 108, borderRadius: 54,
    opacity: 0.65,
  },
  ringHaloOuter: {
    position: 'absolute',
    width: 108, height: 108, borderRadius: 54,
    borderWidth: 1,
  },
});
