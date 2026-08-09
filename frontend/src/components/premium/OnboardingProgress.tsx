import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';

import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// OnboardingProgress — premium progress rail.
//
// A track of small dot segments (one per step). The active segment expands
// horizontally to fill its slot with a fluid spring; earlier segments stay
// filled. On step change the dot the user just left morphs into a filled
// pill for a moment before settling — subtle "you made progress" feel.
// -----------------------------------------------------------------------

type Props = {
  step: number;      // 0-indexed current step
  total: number;     // total number of steps
};

export default function OnboardingProgress({ step, total }: Props) {
  const { colors } = useTheme();
  return (
    <View style={styles.row} pointerEvents="none">
      {Array.from({ length: total }).map((_, i) => (
        <Segment
          key={i}
          active={i === step}
          done={i < step}
          brand={colors.brandPrimary}
          dim={colors.border}
        />
      ))}
    </View>
  );
}

function Segment({ active, done, brand, dim }: { active: boolean; done: boolean; brand: string; dim: string }) {
  const flex = useSharedValue(active ? 3 : 1);
  const fill = useSharedValue(done || active ? 1 : 0);

  useEffect(() => {
    flex.value = withTiming(active ? 3 : 1, { duration: 320, easing: Easing.out(Easing.cubic) });
    fill.value = withTiming(done || active ? 1 : 0, { duration: 240, easing: Easing.out(Easing.cubic) });
  }, [active, done, flex, fill]);

  const containerStyle = useAnimatedStyle(() => ({ flex: flex.value }));
  const barStyle = useAnimatedStyle(() => ({
    backgroundColor: fill.value > 0 ? brand : dim,
    opacity: 0.35 + fill.value * 0.65,
  }));

  return (
    <Animated.View style={[styles.segment, containerStyle]}>
      <Animated.View style={[styles.bar, barStyle]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 24,
    paddingTop: 4,
    paddingBottom: 8,
  },
  segment: { height: 4, borderRadius: 2 },
  bar: { flex: 1, borderRadius: 2 },
});
