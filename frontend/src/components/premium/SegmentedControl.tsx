import React, { useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, LayoutChangeEvent } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';

import { typography, motion, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// SegmentedControl — premium iOS-style segmented picker with a spring-
// animated "thumb" that slides between segments. Icons are optional.
// -----------------------------------------------------------------------

export type SegOption<T extends string> = {
  key: T;
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  badge?: number;   // small red pill on top-right when > 0
};

type Props<T extends string> = {
  options: SegOption<T>[];
  value: T;
  onChange: (next: T) => void;
  testID?: string;
};

export default function SegmentedControl<T extends string>({ options, value, onChange, testID }: Props<T>) {
  const { colors } = useTheme();
  const [containerWidth, setContainerWidth] = React.useState(0);
  const segWidth = containerWidth ? (containerWidth - 8) / options.length : 0;
  const idx = Math.max(0, options.findIndex(o => o.key === value));
  const x = useSharedValue(0);

  useEffect(() => {
    x.value = withSpring(idx * segWidth, motion.springSnappy);
  }, [idx, segWidth, x]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
    width: segWidth,
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    setContainerWidth(e.nativeEvent.layout.width);
  };

  return (
    <View
      testID={testID}
      onLayout={onLayout}
      style={[styles.track, { backgroundColor: colors.surfaceTertiary + '55', borderColor: colors.border }]}
    >
      {segWidth > 0 && (
        <Animated.View
          style={[
            styles.thumb,
            { backgroundColor: colors.surface, borderColor: colors.border },
            shadows.soft,
            thumbStyle,
          ]}
        />
      )}
      {options.map((opt) => {
        const active = opt.key === value;
        return (
          <Pressable
            key={opt.key}
            testID={testID ? `${testID}-${opt.key}` : undefined}
            onPress={() => {
              if (active) return;
              Haptics.selectionAsync();
              onChange(opt.key);
            }}
            style={[styles.segment, { width: segWidth }]}
          >
            {opt.icon && (
              <Ionicons
                name={opt.icon}
                size={14}
                color={active ? colors.brandPrimary : colors.onSurfaceSecondary}
                style={{ marginRight: 6 }}
              />
            )}
            <Text
              numberOfLines={1}
              style={[
                typography.caption,
                { color: active ? colors.onSurface : colors.onSurfaceSecondary, fontWeight: active ? '700' : '600' },
              ]}
            >
              {opt.label}
            </Text>
            {opt.badge && opt.badge > 0 ? (
              <View style={[styles.badge, { backgroundColor: colors.error }]}>
                <Text style={{ color: colors.onBrandPrimary, fontSize: 10, fontWeight: '800' }}>
                  {opt.badge > 9 ? '9+' : opt.badge}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    position: 'relative',
    minHeight: 40,
  },
  thumb: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segment: {
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: 4,
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: 4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
