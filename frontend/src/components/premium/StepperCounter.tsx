import React from 'react';
import { View, Text, Pressable, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useSharedValue, useAnimatedStyle, withSpring, withSequence } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';

import { spacing, typography, motion } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// StepperCounter — a premium replacement for the old "- 3 +" pill.
//
// • Circular ± buttons with spring press.
// • Big central value with a soft bounce when incremented.
// • Optional label + icon on the left.
// • Honors min/max bounds and animates disabled state.
// -----------------------------------------------------------------------

type Props = {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  accent?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
};

export default function StepperCounter({
  value, onChange, min = 0, max = 99, step = 1,
  label, icon, accent, testID, style, compact,
}: Props) {
  const { colors } = useTheme();
  const brand = accent ?? colors.brandPrimary;
  const valueScale = useSharedValue(1);

  const canDec = value > min;
  const canInc = value < max;

  const bump = (delta: number) => () => {
    const next = Math.min(max, Math.max(min, value + delta));
    if (next === value) return;
    Haptics.selectionAsync();
    valueScale.value = withSequence(
      withSpring(1.18, motion.springBouncy),
      withSpring(1, motion.springSoft),
    );
    onChange(next);
  };

  const valueStyle = useAnimatedStyle(() => ({
    transform: [{ scale: valueScale.value }],
  }));

  return (
    <View style={[styles.container, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }, compact ? { paddingVertical: 10 } : null, style]}>
      {(icon || label) ? (
        <View style={styles.leftGroup}>
          {icon ? (
            <View style={[styles.iconBadge, { backgroundColor: brand + '18' }]}>
              <Ionicons name={icon} size={18} color={brand} />
            </View>
          ) : null}
          {label ? (
            <Text style={[typography.emphasized, { color: colors.onSurface, marginLeft: icon ? spacing.md : 0 }]}>
              {label}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.controlGroup}>
        <StepButton
          testID={testID ? `${testID}-dec` : undefined}
          onPress={bump(-step)}
          disabled={!canDec}
          icon="remove"
          colors={colors}
        />
        <Animated.Text
          testID={testID ? `${testID}-value` : undefined}
          style={[typography.number, { color: colors.onSurface, minWidth: 44, textAlign: 'center' }, valueStyle]}
        >
          {value}
        </Animated.Text>
        <StepButton
          testID={testID ? `${testID}-inc` : undefined}
          onPress={bump(step)}
          disabled={!canInc}
          icon="add"
          filled
          colors={colors}
          brand={brand}
        />
      </View>
    </View>
  );
}

function StepButton({
  onPress, disabled, icon, filled, colors, brand, testID,
}: {
  onPress: () => void;
  disabled: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  filled?: boolean;
  colors: any;
  brand?: string;
  testID?: string;
}) {
  const s = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onPressIn={() => { s.value = withSpring(0.9, motion.springSnappy); }}
      onPressOut={() => { s.value = withSpring(1, motion.springSoft); }}
      disabled={disabled}
      hitSlop={8}
      style={{ opacity: disabled ? 0.35 : 1 }}
    >
      <Animated.View style={[
        styles.stepBtn,
        {
          backgroundColor: filled ? (brand ?? colors.brandPrimary) : colors.surface,
          borderColor: colors.border,
          borderWidth: filled ? 0 : StyleSheet.hairlineWidth,
        },
        style,
      ]}>
        <Ionicons
          name={icon}
          size={20}
          color={filled ? colors.onBrandPrimary : colors.onSurface}
        />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  leftGroup: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  iconBadge: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  controlGroup: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepBtn: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
  },
});
