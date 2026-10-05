/**
 * HomeKnowledgeHeader — HomeTPM 1.1 (Jun 2026).
 *
 * Lightweight narrative header for the "Quello che HomeTPM sa della tua
 * casa" screen. Communicates that the screen represents HomeTPM's
 * progressive knowledge of the home, NOT just a Settings sub-page.
 *
 * Design constraints (user brief):
 *   • NO full Home Intelligence nucleus — we want to keep the nucleus
 *     unique to the Presence experience. Just a tiny mint dot with a
 *     very subtle breathing glow.
 *   • Three elements only: eyebrow label, title line, dot.
 *   • Count must be a real number derived from the answered fields.
 *   • When the count changes (user answered or cleared a field), a
 *     brief mint micro-glow pulses on the dot and the number count-ups
 *     to the new value.
 *   • Respect Reduce Motion — no idle breathing, no count-up, instant
 *     value swap.
 *
 * Zero network, zero AI, zero timers when hidden.
 */
import React, { useEffect, useRef } from 'react';
import {
  AccessibilityInfo, Animated, Easing, StyleSheet, Text, View,
} from 'react-native';

import { useTheme } from '@/src/theme-context';
import { spacing, typography } from '@/src/theme';

type Props = {
  /** Current count of answered knowledge facts. Pass the already-filtered
   * number (`fields.filter(f => f.state === 'answered').length`). */
  count: number;
  isIT: boolean;
};

export default function HomeKnowledgeHeader({ count, isIT }: Props) {
  const { colors } = useTheme();
  const breath = useRef(new Animated.Value(0.6)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const countAnim = useRef(new Animated.Value(count)).current;
  const [displayCount, setDisplayCount] = React.useState<number>(count);
  const reduceMotionRef = useRef(false);
  const prevCountRef = useRef<number>(count);

  // Idle breathing on the mint dot — one `Animated.loop`, GPU-friendly
  // opacity only. Stops the moment the component unmounts.
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (!active) return;
      reduceMotionRef.current = v;
      if (v) return;
      Animated.loop(
        Animated.sequence([
          Animated.timing(breath, { toValue: 1, duration: 2200, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
          Animated.timing(breath, { toValue: 0.6, duration: 2200, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        ]),
      ).start();
    });
    return () => {
      active = false;
      breath.stopAnimation();
    };
  }, [breath]);

  // Count-up + mint glow when `count` prop changes. First mount is a no-op
  // (we pre-seed with the initial value).
  useEffect(() => {
    if (prevCountRef.current === count) return;
    const from = prevCountRef.current;
    const to = count;
    prevCountRef.current = count;

    if (reduceMotionRef.current) {
      setDisplayCount(to);
      return;
    }
    // Count-up over a short (~600ms) duration — only if the delta is small.
    // Otherwise snap directly (prevents a long distracting roll on large deltas).
    const delta = Math.abs(to - from);
    if (delta > 10) {
      setDisplayCount(to);
    } else {
      countAnim.setValue(from);
      Animated.timing(countAnim, {
        toValue: to,
        duration: 600,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    }
    // Mint micro-glow pulse — ~800ms total, GPU-friendly opacity ramp.
    pulse.setValue(0);
    Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 580, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]).start();
  }, [count, countAnim, pulse]);

  // Follow the animated value for intermediate frames.
  useEffect(() => {
    const sub = countAnim.addListener(({ value }) => setDisplayCount(Math.round(value)));
    return () => countAnim.removeListener(sub);
  }, [countAnim]);

  // Dot composition: a small solid mint circle + an outer soft ring whose
  // opacity breathes on idle and briefly peaks on pulse.
  const ringOpacity = Animated.add(
    breath.interpolate({ inputRange: [0.6, 1], outputRange: [0.18, 0.32] }),
    pulse.interpolate({ inputRange: [0, 1], outputRange: [0, 0.55] }),
  );
  const dotScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.35] });

  return (
    <View style={styles.container} testID="home-knowledge-header">
      <View style={styles.topRow}>
        <Text
          style={[typography.caption, { color: colors.onSurfaceTertiary, letterSpacing: 1.4 }]}
          accessibilityRole="header"
        >
          {isIT ? 'HOME KNOWLEDGE' : 'HOME KNOWLEDGE'}
        </Text>
        <View style={styles.dotWrap}>
          {/* Outer breathing ring */}
          <Animated.View
            style={[
              styles.ring,
              { backgroundColor: colors.brandPrimary, opacity: ringOpacity, transform: [{ scale: dotScale }] },
            ]}
          />
          {/* Inner solid mint dot */}
          <View style={[styles.dot, { backgroundColor: colors.brandPrimary }]} />
        </View>
      </View>
      <Text
        style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.xs, lineHeight: 20 }]}
      >
        {isIT
          ? `HomeTPM conosce ${displayCount} ${displayCount === 1 ? 'caratteristica' : 'caratteristiche'} della tua casa.`
          : `HomeTPM knows ${displayCount} ${displayCount === 1 ? 'thing' : 'things'} about your home.`}
      </Text>
    </View>
  );
}

const DOT_SIZE = 8;
const RING_SIZE = 18;

const styles = StyleSheet.create({
  container: {
    marginTop: spacing.md,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dotWrap: {
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
    width: RING_SIZE,
    height: RING_SIZE,
    borderRadius: RING_SIZE / 2,
  },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
  },
});
