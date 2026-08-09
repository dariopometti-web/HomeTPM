import React from 'react';
import { View, Text, StyleSheet, ImageBackground, Pressable } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import Animated, { FadeIn } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';

import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HERO_AMBIENT } from '@/src/assets/roomAssets';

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
  healthScore: number;
  onPress?: () => void;
  testID?: string;
};

export default function HeroHome({ greeting, headline, status, healthScore, onPress, testID }: Props) {
  const { colors } = useTheme();
  return (
    <Animated.View entering={FadeIn.duration(420)} testID={testID}>
      <Pressable onPress={() => { if (onPress) { Haptics.selectionAsync(); onPress(); } }}>
        <View style={styles.wrap}>
          <ImageBackground source={HERO_AMBIENT} style={styles.bg} imageStyle={styles.bgImg} resizeMode="cover">
            {/* Warm ivory veil — the whole hero reads as ivory, background is atmosphere only */}
            <LinearGradient
              colors={['rgba(250,247,242,0.55)', 'rgba(250,247,242,0.86)', 'rgba(250,247,242,0.98)']}
              locations={[0, 0.6, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            {/* Subtle top glow for cinematic feel */}
            <LinearGradient
              colors={['rgba(255,245,217,0.35)', 'transparent']}
              locations={[0, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 0.5 }}
              style={StyleSheet.absoluteFill}
            />

            <View style={styles.content}>
              <View style={{ flex: 1, paddingRight: spacing.md }}>
                <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
                  {greeting}
                </Text>
                <Text style={[styles.headline, { color: colors.onSurface }]} numberOfLines={2}>
                  {headline}
                </Text>
                <View style={styles.statusRow}>
                  <View style={[styles.statusDot, { backgroundColor: statusColor(healthScore) }]} />
                  <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary }]} numberOfLines={2}>
                    {status}
                  </Text>
                </View>
              </View>

              <MinimalHealthRing value={healthScore} colors={colors} />
            </View>
          </ImageBackground>
        </View>
      </Pressable>
    </Animated.View>
  );
}

function MinimalHealthRing({ value, colors }: { value: number; colors: any }) {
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
        {/* Progress */}
        <Circle
          cx={size / 2} cy={size / 2} r={r}
          stroke={progressColor(pct, colors)}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
        />
      </Svg>
      <View style={{ position: 'absolute', alignItems: 'center' }}>
        <Text style={[typography.number, { color: colors.onSurface, fontSize: 26, lineHeight: 28 }]}>
          {pct}
        </Text>
        <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: -1 }]}>/ 100</Text>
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
});
