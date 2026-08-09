import React from 'react';
import { Pressable, View, ViewStyle, StyleProp, StyleSheet } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';

import { radius, shadows, motion } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// PremiumCard — the base tactile surface used across the redesigned UI.
//
// • Warm white surface with a subtle multi-layer shadow.
// • Optional soft border so the edge reads on ivory backgrounds.
// • Spring press feedback (scale 0.98) + selection haptic when pressed.
// • Renders as a plain <View> when no `onPress` is provided (still gets
//   the same look, just non-interactive).
// -----------------------------------------------------------------------

type Props = {
  children: React.ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  elevated?: 'soft' | 'floating' | 'hover' | 'none';
  bordered?: boolean;
  disabled?: boolean;
  testID?: string;
  haptic?: boolean;
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export default function PremiumCard({
  children,
  onPress,
  onLongPress,
  style,
  padded = true,
  elevated = 'soft',
  bordered = true,
  disabled,
  testID,
  haptic = true,
}: Props) {
  const { colors } = useTheme();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const shadowStyle = elevated === 'none' ? undefined : shadows[elevated];

  const baseStyle: StyleProp<ViewStyle> = [
    {
      backgroundColor: colors.surfaceSecondary,
      borderRadius: radius.lg,
      borderWidth: bordered ? StyleSheet.hairlineWidth : 0,
      borderColor: colors.border,
      padding: padded ? 20 : 0,
    },
    shadowStyle,
    style,
  ];

  if (!onPress) {
    return (
      <View style={baseStyle} testID={testID}>
        {children}
      </View>
    );
  }

  return (
    <AnimatedPressable
      testID={testID}
      onPress={() => {
        if (haptic) Haptics.selectionAsync();
        onPress();
      }}
      onLongPress={onLongPress}
      onPressIn={() => {
        scale.value = withSpring(0.98, motion.springSnappy);
      }}
      onPressOut={() => {
        scale.value = withSpring(1, motion.springSoft);
      }}
      disabled={disabled}
      style={[baseStyle, animatedStyle, disabled && { opacity: 0.5 }]}
    >
      {children}
    </AnimatedPressable>
  );
}
