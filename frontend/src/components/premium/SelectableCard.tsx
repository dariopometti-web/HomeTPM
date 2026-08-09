import React from 'react';
import { View, Text, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';

import PremiumCard from './PremiumCard';
import { spacing, typography, radius, motion } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// SelectableCard — a premium row used across the redesigned onboarding.
//
// Replaces the previous "emoji + text + checkmark" pattern with:
//   • Circular icon badge (Ionicons) tinted with brand or category colour
//   • Emphasised title + subtle body
//   • Animated checkmark on the right when selected
//   • Soft brand-tinted background when active
//
// Use either `icon` (Ionicons name) or `renderIcon` (custom node, e.g. SVG
// illustration) for full flexibility.
// -----------------------------------------------------------------------

type Props = {
  title: string;
  subtitle?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  renderIcon?: () => React.ReactNode;
  selected: boolean;
  onPress: () => void;
  accent?: string;               // override icon tint
  compact?: boolean;             // tighter vertical padding
  testID?: string;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
};

export default function SelectableCard({
  title, subtitle, icon, renderIcon, selected, onPress, accent, compact, testID, style, disabled,
}: Props) {
  const { colors } = useTheme();
  const brand = accent ?? colors.brandPrimary;

  const bg = selected ? brand + '14' : colors.surfaceSecondary;
  const borderColor = selected ? brand : colors.border;

  return (
    <PremiumCard
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      testID={testID}
      elevated={selected ? 'floating' : 'soft'}
      bordered
      padded={false}
      style={[
        {
          backgroundColor: bg,
          borderColor,
          borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
          paddingVertical: compact ? spacing.md : spacing.lg,
          paddingHorizontal: spacing.lg,
        },
        style,
      ]}
      disabled={disabled}
    >
      <View style={styles.row}>
        <View style={[
          styles.iconBadge,
          { backgroundColor: selected ? brand : brand + '18' },
        ]}>
          {renderIcon
            ? renderIcon()
            : <Ionicons name={icon ?? 'ellipse-outline'} size={22} color={selected ? colors.onBrandPrimary : brand} />}
        </View>

        <View style={{ flex: 1, marginLeft: spacing.md }}>
          <Text style={[typography.emphasized, { color: colors.onSurface }]} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 3 }]} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>

        <AnimatedCheck selected={selected} accent={brand} colors={colors} />
      </View>
    </PremiumCard>
  );
}

function AnimatedCheck({ selected, accent, colors }: { selected: boolean; accent: string; colors: any }) {
  const scale = useSharedValue(selected ? 1 : 0);
  React.useEffect(() => {
    scale.value = withSpring(selected ? 1 : 0, motion.springBouncy);
  }, [selected, scale]);
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: scale.value,
  }));
  return (
    <Animated.View style={[styles.check, { backgroundColor: accent }, style]}>
      <Ionicons name="checkmark" size={16} color={colors.onBrandPrimary} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  iconBadge: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  check: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', marginLeft: spacing.md },
});
