/**
 * HomeIntelligenceHeroSkeleton — P1 HYDRATION FLICKER FIX (Jun 2026).
 *
 * This skeleton is rendered IN PLACE of `HomeIntelligenceHero` during the
 * initial intelligence hydration (before the first `intelligenceInsights`
 * call resolves). The real Hero was rendering a transient "Tutto sotto
 * controllo" card for a few hundred ms on cold launch before the backend
 * payload swapped it to the final state ("Benvenuto in HomeTPM", etc).
 * That transient card is semantically wrong — it's a stale default being
 * mistaken for a resolved state.
 *
 * Design requirements:
 *   • SAME height / padding as the real Hero (`minHeight: 164`) so there
 *     is no layout jump when the real Hero mounts.
 *   • Non-committal shimmer rows (title + subtitle) instead of a card
 *     with semantic copy. The user clearly reads "something is loading".
 *   • Respects system Reduce Motion — no shimmer when disabled.
 *   • Pure, no API, no timers, no AI.
 */
import React, { useEffect, useRef } from 'react';
import { View, StyleSheet, AccessibilityInfo, Animated, Easing } from 'react-native';

import { useTheme } from '@/src/theme-context';
import { spacing, radius } from '@/src/theme';

const CARD_MIN_HEIGHT = 164;

export default function HomeIntelligenceHeroSkeleton() {
  const { colors } = useTheme();
  const shimmer = useRef(new Animated.Value(0)).current;
  const reduceMotionRef = useRef(false);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (!active) return;
      reduceMotionRef.current = v;
      if (v) return;
      Animated.loop(
        Animated.sequence([
          Animated.timing(shimmer, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
          Animated.timing(shimmer, { toValue: 0, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        ]),
      ).start();
    });
    return () => { active = false; };
  }, [shimmer]);

  const opacity = shimmer.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] });

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: colors.divider,
          minHeight: CARD_MIN_HEIGHT,
        },
      ]}
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      testID="home-intelligence-hero-skeleton"
    >
      <View style={styles.content}>
        <Animated.View style={[styles.rowEyebrow, { backgroundColor: colors.surfaceSecondary, opacity }]} />
        <Animated.View style={[styles.rowTitle, { backgroundColor: colors.surfaceSecondary, opacity, marginTop: spacing.sm }]} />
        <Animated.View style={[styles.rowBody, { backgroundColor: colors.surfaceSecondary, opacity, marginTop: spacing.xs }]} />
        <Animated.View style={[styles.rowBodyShort, { backgroundColor: colors.surfaceSecondary, opacity, marginTop: spacing.xs }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
  },
  content: {
    position: 'relative',
    zIndex: 1,
  },
  rowEyebrow: {
    width: 110,
    height: 10,
    borderRadius: 5,
  },
  rowTitle: {
    width: '62%',
    height: 18,
    borderRadius: 6,
  },
  rowBody: {
    width: '78%',
    height: 12,
    borderRadius: 5,
  },
  rowBodyShort: {
    width: '48%',
    height: 12,
    borderRadius: 5,
  },
});
