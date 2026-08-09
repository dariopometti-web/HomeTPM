import React, { useEffect } from 'react';
import { View, Text, StyleSheet, Modal, Pressable, Platform } from 'react-native';
import { BlurView } from 'expo-blur';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming, withSpring, runOnJS, Easing,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';

import { spacing, typography, motion } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// PremiumSheet — glassmorphic bottom sheet used across the premium
// screens (Twin Editor, room actions, room type picker, …).
//
// Design language:
//   • Frosted glass card (expo-blur) with a hairline top border.
//   • Grab handle at the top for haptic clarity.
//   • Optional eyebrow + title header.
//   • Backdrop dims + closes on tap.
//   • Swipe-down gesture on the top region also closes.
//
// The sheet is intentionally lightweight — it uses React Native's
// `Modal` under the hood so we don't need a Provider higher up in the
// tree. Perfect for one-off, context-menu style sheets.
// -----------------------------------------------------------------------

type Props = {
  visible: boolean;
  onClose: () => void;
  eyebrow?: string;
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  maxHeight?: number;
  testID?: string;
};

export default function PremiumSheet({
  visible, onClose, eyebrow, title, subtitle, children, maxHeight = 640, testID,
}: Props) {
  const { colors, dark } = useTheme();
  const backdropOpacity = useSharedValue(0);
  const sheetTy = useSharedValue(60);

  useEffect(() => {
    if (visible) {
      backdropOpacity.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.quad) });
      sheetTy.value = withSpring(0, motion.springSoft);
    } else {
      backdropOpacity.value = withTiming(0, { duration: 180 });
      sheetTy.value = withTiming(60, { duration: 220, easing: Easing.in(Easing.quad) });
    }
  }, [visible, backdropOpacity, sheetTy]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdropOpacity.value }));
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: sheetTy.value }] }));

  const closeWithHaptic = () => { Haptics.selectionAsync(); onClose(); };

  const dismissGesture = Gesture.Pan()
    .onUpdate(e => {
      if (e.translationY > 0) sheetTy.value = e.translationY;
    })
    .onEnd(e => {
      if (e.translationY > 80 || e.velocityY > 700) {
        runOnJS(closeWithHaptic)();
      } else {
        sheetTy.value = withSpring(0, motion.springSoft);
      }
    });

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={StyleSheet.absoluteFill}>
        {/* Backdrop */}
        <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        </Animated.View>

        {/* Sheet */}
        <Animated.View
          testID={testID}
          style={[
            styles.sheetWrap,
            { maxHeight },
            sheetStyle,
          ]}
        >
          <BlurView
            intensity={Platform.OS === 'ios' ? 60 : 45}
            tint={dark ? 'dark' : 'light'}
            style={styles.blur}
          >
            <View style={[
              styles.card,
              {
                backgroundColor: dark ? 'rgba(20,20,24,0.72)' : 'rgba(255,255,255,0.72)',
                borderColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(20,40,26,0.06)',
              },
            ]}>
              {/* Grab handle */}
              <GestureDetector gesture={dismissGesture}>
                <View style={styles.handleZone}>
                  <View style={[styles.handle, { backgroundColor: dark ? '#3A3A40' : '#D6D6DC' }]} />
                </View>
              </GestureDetector>

              {(eyebrow || title || subtitle) && (
                <View style={styles.header}>
                  {eyebrow && (
                    <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.4 }]}>
                      {eyebrow}
                    </Text>
                  )}
                  {title && (
                    <Text style={[typography.heading, { color: colors.onSurface, marginTop: 4 }]}>
                      {title}
                    </Text>
                  )}
                  {subtitle && (
                    <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary, marginTop: 4 }]}>
                      {subtitle}
                    </Text>
                  )}
                </View>
              )}

              <View style={styles.body}>
                {children}
              </View>
            </View>
          </BlurView>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

// -------- ActionRow: a stylised row used inside PremiumSheet -----------
export function SheetActionRow({
  icon, label, sublabel, color, destructive, onPress, testID,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sublabel?: string;
  color?: string;
  destructive?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const { colors, dark } = useTheme();
  const tint = destructive ? '#C53030' : (color ?? colors.brandPrimary);
  return (
    <Pressable
      testID={testID}
      onPress={() => { Haptics.selectionAsync(); onPress(); }}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: pressed
            ? (dark ? 'rgba(255,255,255,0.06)' : 'rgba(20,40,26,0.04)')
            : 'transparent',
        },
      ]}
    >
      <View style={[styles.rowIcon, { backgroundColor: tint + '18' }]}>
        <Ionicons name={icon} size={20} color={tint} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.emphasized, { color: destructive ? tint : colors.onSurface, fontSize: 16 }]}>
          {label}
        </Text>
        {sublabel && (
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 2 }]}>
            {sublabel}
          </Text>
        )}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(10, 14, 12, 0.42)',
  },
  sheetWrap: {
    position: 'absolute',
    left: 0, right: 0, bottom: 0,
  },
  blur: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
  },
  card: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xxl,
  },
  handleZone: {
    alignItems: 'center', paddingTop: 10, paddingBottom: 6,
  },
  handle: {
    width: 40, height: 5, borderRadius: 3,
  },
  header: {
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  body: { paddingTop: spacing.xs },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingVertical: spacing.md, paddingHorizontal: spacing.sm,
    borderRadius: 14,
  },
  rowIcon: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
});
