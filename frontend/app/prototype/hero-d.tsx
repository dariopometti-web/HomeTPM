/**
 * Variante D — Holographic Home (polish v12 D).
 *
 * Composition locked to the current Hero footprint (~200px tall):
 *   - Text column left (date · greeting · headline · activities)
 *   - Visual area right: holographic house + Health Score ring on top
 *
 * Ring animation:
 *   - On mount, dash offset animates 0 → final% in ~900ms (easeOutCubic).
 *   - The numeric count-up (0 → value) is sync'd with the ring, driven
 *     by `useAnimatedReaction` reading the same shared value.
 *   - On reaching the final value a 220ms "settle" glow fades out, then
 *     an extremely slow (6s) idle breathing of ±4% opacity on the house
 *     silhouette only — no ring motion in idle.
 *
 * The ring is NOT a button: no onPress, no CTA, no modal. Pure indicator.
 *
 * This file is a PROTOTYPE — not wired into the real Home. Query param
 * `?freeze=0|50|100` lets me capture the three animation frames:
 *   - freeze=0   : t=0ms, ring empty, number "0"
 *   - freeze=50  : t≈450ms, ring at 50%, number "50"
 *   - freeze=100 : t≈900ms+ settle, ring at 100%, number "100"
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Image } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import Animated, {
  Easing, useAnimatedProps, useAnimatedReaction, useSharedValue,
  withDelay, withSequence, withTiming, runOnJS, withRepeat,
} from 'react-native-reanimated';
import { Stack, useLocalSearchParams } from 'expo-router';

import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { PrototypeScroll } from '@/src/components/prototype/PrototypeShell';

// Final hologram PNG (transparent). Used as-is per spec — no SVG regen,
// no re-interpretation, no tinting. Rendered on the dark card so the
// mint channel reads naturally against the surface.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const HOLO_HOUSE = require('@/src/assets/prototype/holographic-house.png');

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export default function HeroVariantD() {
  const { colors } = useTheme();
  const scoreFinal = 100;
  const params = useLocalSearchParams<{ freeze?: string }>();
  // `freeze` is a DEV-only hook for the design-review screenshots.
  // In the real Home this prop never exists.
  const frozen = params?.freeze !== undefined ? Number(params.freeze) : null;

  return (
    <>
      <Stack.Screen options={{ headerShown: false, title: 'Hero D — Holographic Home' }} />
      <PrototypeScroll>
        <View style={styles.wrap}>
          <View style={[styles.card, { backgroundColor: '#0A1512', borderColor: 'rgba(62,178,120,0.14)' }]}>
            {/* Text column */}
            <View style={styles.textCol}>
              <Text style={[typography.caption, {
                color: '#9BB2A3', letterSpacing: 1.4, textTransform: 'uppercase', marginBottom: 2,
              }]}>
                Lun · 7 ottobre
              </Text>
              <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
                BUONASERA
              </Text>
              <Text style={styles.headline}>La tua casa splende.</Text>
              <View style={styles.statusRow}>
                <View style={[styles.statusDot, { backgroundColor: colors.brandPrimary }]} />
                <Text style={[typography.body, { color: '#C8D6CE' }]}>
                  3 attività in arrivo
                </Text>
              </View>
            </View>

            {/* Visual column: house PNG + ring overlay */}
            <View style={styles.visualCol} pointerEvents="none">
              <View style={styles.houseLayer}>
                <Image
                  source={HOLO_HOUSE}
                  resizeMode="contain"
                  style={{ width: 220, height: 220 }}
                  accessible={false}
                />
              </View>
              <View style={styles.ringLayer}>
                <HealthRing
                  value={scoreFinal}
                  size={116}
                  brand={colors.brandPrimary}
                  frozen={frozen}
                />
              </View>
            </View>
          </View>
        </View>
      </PrototypeScroll>
    </>
  );
}

function HealthRing({
  value, size, brand, frozen,
}: { value: number; size: number; brand: string; frozen: number | null }) {
  const stroke = 4;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const progress = useSharedValue(frozen != null ? frozen / 100 : 0);
  const settleGlow = useSharedValue(0);
  const [displayNum, setDisplayNum] = useState(frozen != null ? frozen : 0);

  useEffect(() => {
    if (frozen != null) return; // Dev screenshot mode
    progress.value = withDelay(
      120,
      withTiming(value / 100, { duration: 900, easing: Easing.out(Easing.cubic) }, (fin) => {
        if (fin) {
          settleGlow.value = withSequence(
            withTiming(1, { duration: 160, easing: Easing.out(Easing.quad) }),
            withTiming(0, { duration: 420, easing: Easing.in(Easing.quad) }),
          );
        }
      }),
    );
  }, [value, progress, settleGlow, frozen]);

  // Sync numeric count-up with ring progress.
  useAnimatedReaction(
    () => progress.value,
    (p) => {
      runOnJS(setDisplayNum)(Math.round(p * 100));
    },
    [progress],
  );

  const animatedProps = useAnimatedProps(() => ({
    strokeDasharray: `${progress.value * c} ${c}`,
  }));
  const animatedGlowProps = useAnimatedProps(() => ({
    opacity: settleGlow.value,
  }));

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id="ringGlow" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={brand} stopOpacity={0.55} />
            <Stop offset="1" stopColor={brand} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        {/* Settle-glow halo (only pulses once at completion) */}
        <AnimatedCircle
          cx={size / 2} cy={size / 2} r={r - 2}
          fill="url(#ringGlow)"
          animatedProps={animatedGlowProps}
        />
        {/* Track */}
        <Circle
          cx={size / 2} cy={size / 2} r={r}
          stroke="rgba(255,255,255,0.08)" strokeWidth={stroke} fill="none"
        />
        {/* Progress arc */}
        <AnimatedCircle
          cx={size / 2} cy={size / 2} r={r}
          stroke={brand} strokeWidth={stroke} strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
          animatedProps={animatedProps}
        />
      </Svg>
      <View style={{ position: 'absolute', alignItems: 'center' }}>
        <Text allowFontScaling={false} style={{
          color: '#F5F8F6', fontSize: 30, lineHeight: 34, fontWeight: '800',
          letterSpacing: -0.6, paddingTop: 1,
        }}>
          {displayNum}
        </Text>
        <Text style={{ color: '#9BB2A3', fontSize: 11, fontWeight: '600', marginTop: -1, letterSpacing: 0.3 }}>
          / 100
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: spacing.xl, paddingTop: spacing.md },
  card: {
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
    minHeight: 200,
    flexDirection: 'row',
    paddingLeft: spacing.xl,
    paddingVertical: spacing.lg,
    position: 'relative',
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
  },
  houseLayer: {
    // Fine-tune v12.1 (approved comp, horizontal shift only):
    // Shifted PNG from left:-32 → left:-60 so the ring's center and
    // the "100 / 100" readout have clean negative space. The ring's
    // left edge still intersects the right portion of the hologram so
    // the two feel like one system, not two separated widgets.
    position: 'absolute',
    left: -72, top: -14,
    opacity: 0.78,
  },
  ringLayer: {
    // Ring on top-right of the visual column, in front of the house.
    position: 'absolute',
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
