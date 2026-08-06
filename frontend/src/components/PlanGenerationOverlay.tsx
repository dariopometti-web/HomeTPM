import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { spacing, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { useTranslation } from 'react-i18next';

// Full-screen overlay that plays a staged "we're building your home" narrative
// during the last onboarding step. Purpose: turn 2s of dead time into a small
// moment of magic so the user immediately grasps that the app is DOING real
// work for them (rooms + appliances + task cadences).
//
// The parent controls visibility and calls `onDone` after both the underlying
// API call AND this animation are complete — whichever finishes last.

type Props = {
  visible: boolean;
  onDone: () => void;
  apiFinished: boolean;      // parent toggles this when the network call resolves
};

export default function PlanGenerationOverlay({ visible, onDone, apiFinished }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [phase, setPhase] = useState(0);
  const fade = useRef(new Animated.Value(0)).current;
  const doneRef = useRef(false);

  // Sequential narrative — 5 steps that together feel "worked on" without
  // dragging past ~4 seconds even on the fastest network round-trip.
  const steps = [
    { icon: 'sparkles' as const,           key: 'plan.step_reading',   delay: 0 },
    { icon: 'home' as const,               key: 'plan.step_rooms',      delay: 800 },
    { icon: 'construct' as const,          key: 'plan.step_appliances', delay: 1700 },
    { icon: 'time' as const,               key: 'plan.step_cadences',   delay: 2600 },
    { icon: 'checkmark-circle' as const,   key: 'plan.step_ready',      delay: 3600 },
  ];

  useEffect(() => {
    if (!visible) { setPhase(0); doneRef.current = false; return; }
    Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }).start();
    const timers = steps.map((s, i) => setTimeout(() => setPhase(i + 1), s.delay + 200));
    return () => timers.forEach(clearTimeout);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  // Trigger onDone only when BOTH the animation is complete AND the API is done.
  useEffect(() => {
    if (!visible || doneRef.current) return;
    if (phase >= steps.length && apiFinished) {
      doneRef.current = true;
      Animated.timing(fade, { toValue: 0, duration: 260, useNativeDriver: true }).start(() => {
        onDone();
      });
    }
  }, [phase, apiFinished, visible, fade, onDone]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!visible) return null;

  return (
    <Animated.View
      testID="plan-generation-overlay"
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, opacity: fade, zIndex: 999 }]}
    >
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl }}>
        <View style={[styles.brandCircle, { backgroundColor: colors.brandPrimary }]}>
          <Ionicons name="home" size={38} color={colors.onBrandPrimary} />
        </View>
        <Text style={[styles.title, { color: colors.onSurface }]}>{t('plan.title')}</Text>
        <Text style={[styles.subtitle, { color: colors.onSurfaceTertiary }]}>{t('plan.subtitle')}</Text>

        <View style={{ marginTop: spacing.xl, gap: spacing.md, minWidth: 260 }}>
          {steps.map((s, i) => (
            <StepLine
              key={s.key}
              text={t(s.key)}
              icon={s.icon}
              state={i < phase ? 'done' : i === phase ? 'active' : 'pending'}
              colors={colors}
            />
          ))}
        </View>

        {(!apiFinished && phase >= steps.length) && (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: spacing.xl }}>
            <ActivityIndicator size="small" color={colors.brandPrimary} />
            <Text style={{ color: colors.onSurfaceTertiary, marginLeft: 8, fontSize: 12 }}>
              {t('plan.finalising')}
            </Text>
          </View>
        )}
      </View>
    </Animated.View>
  );
}

function StepLine({ text, icon, state, colors }: { text: string; icon: keyof typeof Ionicons.glyphMap; state: 'done' | 'active' | 'pending'; colors: any }) {
  const opacity = useRef(new Animated.Value(state === 'pending' ? 0.35 : 1)).current;
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.timing(opacity, {
      toValue: state === 'pending' ? 0.35 : 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
    if (state === 'active') {
      // Little "punch" when a step becomes active.
      Animated.sequence([
        Animated.spring(scale, { toValue: 1.08, useNativeDriver: true, friction: 6 }),
        Animated.spring(scale, { toValue: 1, useNativeDriver: true, friction: 6 }),
      ]).start();
    }
  }, [state, opacity, scale]);

  const color = state === 'done'
    ? colors.brandPrimary
    : state === 'active' ? colors.onSurface
    : colors.onSurfaceTertiary;

  return (
    <Animated.View style={{ flexDirection: 'row', alignItems: 'center', opacity, transform: [{ scale }] }}>
      <View style={[styles.stepIcon, {
        backgroundColor: state === 'done' ? colors.brandPrimary + '22' : colors.surfaceSecondary,
      }]}>
        {state === 'done'
          ? <Ionicons name="checkmark" size={14} color={colors.brandPrimary} />
          : state === 'active'
            ? <ActivityIndicator size="small" color={colors.brandPrimary} />
            : <Ionicons name={icon} size={13} color={colors.onSurfaceTertiary} />}
      </View>
      <Text style={{ color, fontSize: 14, fontWeight: '600', marginLeft: spacing.md, flex: 1 }}>{text}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  brandCircle: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center', ...elevation.card },
  title: { fontSize: 24, fontWeight: '800', letterSpacing: -0.4, marginTop: spacing.xl, textAlign: 'center' },
  subtitle: { fontSize: 14, marginTop: 6, textAlign: 'center' },
  stepIcon: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
});
