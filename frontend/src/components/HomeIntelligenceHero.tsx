/**
 * HomeIntelligenceHero — Phase 1 (Oct 2026, HomeTPM 1.1).
 *
 * The main hero of the Home tab. Replaces the former HouseTypeHero image
 * with a dynamic, deterministic representation of what HomeTPM is doing
 * for the user's home. In Phase 1 the states are derived purely from
 * existing deterministic data (task counts). In Phase 2/3 the same
 * component will be plugged into the Insight engine without visual
 * refactor.
 *
 * States (Phase 1):
 *   - NORMAL: no urgent task, no overdue
 *   - UPCOMING: >= 1 task with next_due within 7 days
 *   - ALERT: >= 1 overdue task
 *
 * KNOWLEDGE state is deferred to Phase 4 (needs AI Vision enrichment).
 *
 * The copy intentionally AVOIDS language that implies AI analysis has
 * happened. Phase 1 is deterministic. The copy will be updated in
 * Phase 3 when the Insight engine comes online.
 *
 * Perf budget: ~60fps on iPhone SE 3. All animations on transform/opacity
 * via Reanimated 3, no WebGL, no Lottie, no Skia. Respects system
 * Reduced Motion (via AccessibilityInfo).
 */
import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, AccessibilityInfo, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
  withDelay,
  Easing,
  cancelAnimation,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/src/theme-context';
import { spacing, radius, typography } from '@/src/theme';

export type HeroState = 'normal' | 'upcoming' | 'alert';

type Props = {
  state?: HeroState;
  upcomingCount?: number;
  overdueCount?: number;
  onPress?: () => void;
};

export default function HomeIntelligenceHero({
  state = 'normal',
  upcomingCount = 0,
  overdueCount = 0,
  onPress,
}: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (mounted) setReduceMotion(v); });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => {
      if (mounted) setReduceMotion(v);
    });
    return () => { mounted = false; sub?.remove?.(); };
  }, []);

  // Scan-ring rotation (one full revolution per cycle).
  const ringRotation = useSharedValue(0);
  // Three pulse nodes with phase-shifted scale animations.
  const pulse1 = useSharedValue(1);
  const pulse2 = useSharedValue(1);
  const pulse3 = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion) return;
    const ringPeriod = state === 'alert' ? 6000 : state === 'upcoming' ? 8000 : 12000;
    ringRotation.value = withRepeat(
      withTiming(360, { duration: ringPeriod, easing: Easing.linear }),
      -1,
      false,
    );
    const pulseAnim = (sv: SharedValue<number>, delay: number) => {
      sv.value = withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(1.35, { duration: 900, easing: Easing.out(Easing.ease) }),
            withTiming(1.0, { duration: 900, easing: Easing.inOut(Easing.ease) }),
            withTiming(1.0, { duration: 1500, easing: Easing.linear }),
          ),
          -1,
          false,
        ),
      );
    };
    pulseAnim(pulse1, 0);
    pulseAnim(pulse2, 1100);
    pulseAnim(pulse3, 2200);
    return () => {
      cancelAnimation(ringRotation);
      cancelAnimation(pulse1);
      cancelAnimation(pulse2);
      cancelAnimation(pulse3);
    };
  }, [reduceMotion, state, ringRotation, pulse1, pulse2, pulse3]);

  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${ringRotation.value}deg` }],
  }));
  const p1Style = useAnimatedStyle(() => ({ transform: [{ scale: pulse1.value }], opacity: 2 - pulse1.value }));
  const p2Style = useAnimatedStyle(() => ({ transform: [{ scale: pulse2.value }], opacity: 2 - pulse2.value }));
  const p3Style = useAnimatedStyle(() => ({ transform: [{ scale: pulse3.value }], opacity: 2 - pulse3.value }));

  // Accent colour per state. ALERT uses the theme warning tone, UPCOMING
  // and NORMAL both use the HomeTPM brand green but with slightly
  // different intensity through the subtitle wording.
  const accentColor =
    state === 'alert' ? (colors.warning || '#E89C3E') : colors.brandPrimary;

  const titleKey = `home_intelligence.hero.${state}.title` as const;
  const subtitleKey = `home_intelligence.hero.${state}.subtitle` as const;
  const subtitleVars =
    state === 'upcoming' ? { count: upcomingCount } : state === 'alert' ? { count: overdueCount } : {};

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="header"
      accessibilityLabel={`${t('home_intelligence.title')} — ${t(titleKey)}`}
      accessibilityLiveRegion="polite"
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: colors.divider,
          opacity: pressed && onPress ? 0.92 : 1,
        },
      ]}
    >
      {/* Decorative scan ring + pulses. Pointer-events none so taps go to the card. */}
      <View style={styles.decoration} pointerEvents="none">
        <Animated.View style={[styles.ringWrap, ringStyle]}>
          <Svg width={160} height={160} viewBox="0 0 160 160">
            {/* Outer dashed ring */}
            <Circle cx={80} cy={80} r={74} stroke={accentColor} strokeWidth={1} strokeOpacity={0.35} fill="none" strokeDasharray="4 10" />
            {/* Inner thinner ring */}
            <Circle cx={80} cy={80} r={52} stroke={accentColor} strokeWidth={1} strokeOpacity={0.2} fill="none" strokeDasharray="2 6" />
          </Svg>
        </Animated.View>
        {/* 3 pulse nodes positioned around the right side */}
        <Animated.View style={[styles.node, { backgroundColor: accentColor, top: 28, right: 44 }, p1Style]} />
        <Animated.View style={[styles.node, { backgroundColor: accentColor, top: 72, right: 18 }, p2Style]} />
        <Animated.View style={[styles.node, { backgroundColor: accentColor, top: 118, right: 56 }, p3Style]} />
      </View>

      <View style={styles.content}>
        <View style={styles.headerRow}>
          <Ionicons name="sparkles" size={14} color={accentColor} />
          <Text style={[styles.eyebrow, { color: colors.onSurfaceTertiary }]}>
            {t('home_intelligence.title')}
          </Text>
        </View>
        <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.xs }]} numberOfLines={2}>
          {t(titleKey)}
        </Text>
        <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.xs, maxWidth: '82%' }]} numberOfLines={3}>
          {t(subtitleKey, subtitleVars)}
        </Text>
        {state !== 'normal' && onPress && (
          <View style={[styles.ctaRow, { marginTop: spacing.md }]}>
            <Text style={{ color: accentColor, fontWeight: '600', fontSize: 14 }}>
              {t('home_intelligence.hero.view_tasks')}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={accentColor} style={{ marginLeft: 2 }} />
          </View>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 164,
    borderRadius: radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
  },
  decoration: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 180,
  },
  ringWrap: {
    position: 'absolute',
    top: 2,
    right: 10,
    width: 160,
    height: 160,
  },
  node: {
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  content: {
    position: 'relative',
    zIndex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
