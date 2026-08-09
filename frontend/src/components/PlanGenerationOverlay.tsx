import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing, Dimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';

import { spacing, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { useTranslation } from 'react-i18next';

// Full-screen overlay played after the last onboarding step. Turns 2 seconds
// of dead API time into a small moment of magic so the user immediately
// grasps that HomeTPM is DOING real work for them (rooms + appliances +
// cadences). Premium redesign — gradient background, floating particles,
// slide-in step rows, subtle scale pulse on the icon, haptic per step.
//
// IMPORTANT: keep the outer background 100% opaque (never wrap the whole
// tree in an animated `opacity`) — otherwise the previous screen shows
// through, which was the v1 bug reported by the user.

type Props = {
  visible: boolean;
  onDone: () => void;
  apiFinished: boolean;   // parent flips this when the network call resolves
};

const { width, height } = Dimensions.get('window');

const STEPS: { icon: keyof typeof Ionicons.glyphMap; key: string; delay: number }[] = [
  { icon: 'analytics-outline',       key: 'plan.step_reading',    delay: 0 },
  { icon: 'home-outline',            key: 'plan.step_rooms',      delay: 900 },
  { icon: 'hardware-chip-outline',   key: 'plan.step_appliances', delay: 1900 },
  { icon: 'time-outline',            key: 'plan.step_cadences',   delay: 2900 },
  { icon: 'sparkles',                key: 'plan.step_ready',      delay: 4000 },
];

// Duration of the closing "your home is ready" scenographic moment.
const FINALE_MS = 900;

export default function PlanGenerationOverlay({ visible, onDone, apiFinished }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [phase, setPhase] = useState(0);
  const [finale, setFinale] = useState(false);
  const contentFade = useRef(new Animated.Value(0)).current;
  const iconPulse = useRef(new Animated.Value(1)).current;
  const iconRotate = useRef(new Animated.Value(0)).current;
  const ringDash = useRef(new Animated.Value(0)).current;
  const finaleScale = useRef(new Animated.Value(0.6)).current;
  const finaleOpacity = useRef(new Animated.Value(0)).current;
  const doneRef = useRef(false);

  // Subtle floating dots — pre-computed so their positions don't jitter.
  const particles = useMemo(() => {
    const out: { x: number; y: number; size: number; delay: number; range: number }[] = [];
    for (let i = 0; i < 14; i++) {
      out.push({
        x: Math.random() * width,
        y: Math.random() * height,
        size: 2 + Math.random() * 4,
        delay: Math.random() * 2000,
        range: 12 + Math.random() * 24,
      });
    }
    return out;
  }, []);

  useEffect(() => {
    if (!visible) {
      setPhase(0);
      setFinale(false);
      contentFade.setValue(0);
      ringDash.setValue(0);
      finaleScale.setValue(0.6);
      finaleOpacity.setValue(0);
      doneRef.current = false;
      return;
    }

    // Fade the content in — the background stays opaque all along.
    Animated.timing(contentFade, {
      toValue: 1,
      duration: 320,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();

    // Continuous soft pulse on the brand circle.
    Animated.loop(
      Animated.sequence([
        Animated.timing(iconPulse, { toValue: 1.06, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(iconPulse, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ])
    ).start();

    // Slow rotation on the ring behind the brand.
    Animated.loop(
      Animated.timing(iconRotate, {
        toValue: 1, duration: 8000, easing: Easing.linear, useNativeDriver: true,
      })
    ).start();

    // Progress ring fills over the total animation window.
    Animated.timing(ringDash, {
      toValue: 1, duration: 5000, easing: Easing.out(Easing.cubic), useNativeDriver: false,
    }).start();

    const timers = STEPS.map((s, i) => setTimeout(() => {
      setPhase(i + 1);
      Haptics.selectionAsync();
    }, s.delay + 250));
    return () => timers.forEach(clearTimeout);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fire onDone only when BOTH the animation and the API are done.
  useEffect(() => {
    if (!visible || doneRef.current) return;
    if (phase >= STEPS.length && apiFinished) {
      doneRef.current = true;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // 1) Scenographic finale — checklist fades out, big check + copy zoom in.
      setFinale(true);
      Animated.parallel([
        Animated.timing(finaleOpacity, {
          toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true,
        }),
        Animated.spring(finaleScale, {
          toValue: 1, useNativeDriver: true, friction: 6, tension: 60,
        }),
      ]).start();
      // 2) After a short moment, fade whole overlay out and call onDone.
      setTimeout(() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        Animated.timing(contentFade, {
          toValue: 0, duration: 380, useNativeDriver: true,
        }).start(() => onDone());
      }, FINALE_MS);
    }
  }, [phase, apiFinished, visible, contentFade, finaleOpacity, finaleScale, onDone]);

  if (!visible) return null;

  const rotate = iconRotate.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  return (
    // Outer solid background — opacity is applied ONLY to `content` inside.
    <View
      testID="plan-generation-overlay"
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.surface, zIndex: 999 }]}
    >
      {/* Gradient wash — brand-tinted at the top, surface at the bottom. */}
      <LinearGradient
        colors={[colors.brandPrimary + '2A', colors.surface, colors.surface]}
        locations={[0, 0.55, 1]}
        style={StyleSheet.absoluteFill}
      />

      {/* Floating particles — pure decoration, no interaction. */}
      {particles.map((p, i) => (
        <Particle key={i} {...p} color={colors.brandPrimary} />
      ))}

      <Animated.View style={{ flex: 1, opacity: contentFade, alignItems: 'center', justifyContent: 'center', padding: spacing.xl }}>
        {/* Rotating ring + pulsing brand circle */}
        <View style={{ width: 140, height: 140, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View style={{ position: 'absolute', width: 140, height: 140, transform: [{ rotate }] }}>
            <View style={[styles.ringDot, { top: 0, left: 66, backgroundColor: colors.brandPrimary }]} />
            <View style={[styles.ringDot, { top: 66, right: 0, backgroundColor: colors.brandPrimary + '99' }]} />
            <View style={[styles.ringDot, { bottom: 0, left: 66, backgroundColor: colors.brandPrimary + '66' }]} />
            <View style={[styles.ringDot, { top: 66, left: 0, backgroundColor: colors.brandPrimary + '33' }]} />
          </Animated.View>
          <Animated.View style={[
            styles.brandCircle,
            { backgroundColor: colors.brandPrimary, transform: [{ scale: iconPulse }] },
          ]}>
            <Ionicons name="home" size={44} color={colors.onBrandPrimary} />
          </Animated.View>
        </View>

        <Text style={[styles.title, { color: colors.onSurface }]}>{t('plan.title')}</Text>
        <Text style={[styles.subtitle, { color: colors.onSurfaceSecondary }]}>{t('plan.subtitle')}</Text>

        <View style={styles.stepList}>
          {STEPS.map((s, i) => (
            <StepLine
              key={s.key}
              text={t(s.key)}
              icon={s.icon}
              state={i < phase ? 'done' : i === phase ? 'active' : 'pending'}
              colors={colors}
            />
          ))}
        </View>
      </Animated.View>

      {/* Scenographic finale — takes over the whole overlay with a big
          check burst, "your home is ready" title, and warm brand glow. */}
      {finale && (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            {
              backgroundColor: colors.surface,
              opacity: finaleOpacity,
              alignItems: 'center',
              justifyContent: 'center',
              padding: spacing.xl,
            },
          ]}
        >
          <LinearGradient
            colors={[colors.brandPrimary + '2E', colors.surface, colors.surface]}
            locations={[0, 0.55, 1]}
            style={StyleSheet.absoluteFill}
          />
          <Animated.View style={[
            styles.finaleBadge,
            { backgroundColor: colors.brandPrimary, transform: [{ scale: finaleScale }] },
          ]}>
            <Ionicons name="checkmark" size={64} color={colors.onBrandPrimary} />
          </Animated.View>
          <Animated.Text style={[
            styles.title,
            {
              color: colors.onSurface,
              opacity: finaleOpacity,
              transform: [{ scale: finaleScale }],
              marginTop: spacing.xl,
            },
          ]}>
            {t('plan.finale_title', { defaultValue: 'Your home is ready' })}
          </Animated.Text>
          <Animated.Text style={[
            styles.subtitle,
            { color: colors.onSurfaceSecondary, opacity: finaleOpacity },
          ]}>
            {t('plan.finale_subtitle', { defaultValue: 'HomeTPM will take care of the rest.' })}
          </Animated.Text>
        </Animated.View>
      )}
    </View>
  );
}

// Individual step row — slides in from the right and fades to full opacity
// the moment it becomes active. Done rows get a soft checkmark; pending
// rows are dimmed to hint at what's coming next.
function StepLine({ text, icon, state, colors }: { text: string; icon: keyof typeof Ionicons.glyphMap; state: 'done' | 'active' | 'pending'; colors: any }) {
  const enter = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (state !== 'pending') {
      Animated.timing(enter, { toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      if (state === 'active') {
        Animated.sequence([
          Animated.spring(scale, { toValue: 1.05, useNativeDriver: true, friction: 6 }),
          Animated.spring(scale, { toValue: 1, useNativeDriver: true, friction: 6 }),
        ]).start();
      }
    }
  }, [state, enter, scale]);

  const translateX = enter.interpolate({ inputRange: [0, 1], outputRange: [30, 0] });
  const opacity = enter.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });

  const color = state === 'done'
    ? colors.brandPrimary
    : state === 'active' ? colors.onSurface
    : colors.onSurfaceTertiary;

  return (
    <Animated.View style={{
      flexDirection: 'row', alignItems: 'center',
      opacity: state === 'pending' ? 0.32 : opacity,
      transform: [{ translateX }, { scale }],
    }}>
      <View style={[styles.stepIcon, {
        backgroundColor: state === 'done' ? colors.brandPrimary + '22'
          : state === 'active' ? colors.brandPrimary + '18'
          : 'rgba(120,120,128,0.14)',
        borderColor: state === 'active' ? colors.brandPrimary : 'transparent',
        borderWidth: state === 'active' ? 2 : 0,
      }]}>
        {state === 'done'
          ? <Ionicons name="checkmark" size={16} color={colors.brandPrimary} />
          : <Ionicons name={icon} size={14} color={color} />}
      </View>
      <Text style={{ color, fontSize: 15, fontWeight: '700', marginLeft: spacing.md, flex: 1, letterSpacing: -0.1 }}>{text}</Text>
    </Animated.View>
  );
}

// Tiny animated dot that drifts up and fades in/out on a loop. Purely
// decorative — helps sell the "AI is thinking" narrative.
function Particle({ x, y, size, delay, range, color }: { x: number; y: number; size: number; delay: number; range: number; color: string }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 1, duration: 3000 + Math.random() * 1500, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(t, { toValue: 0, duration: 3000 + Math.random() * 1500, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ])
    );
    const timer = setTimeout(() => anim.start(), delay);
    return () => { clearTimeout(timer); anim.stop(); };
  }, [t, delay]);
  const translateY = t.interpolate({ inputRange: [0, 1], outputRange: [0, -range] });
  const opacity = t.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 0.55, 0] });
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: x, top: y,
        width: size, height: size, borderRadius: size / 2,
        backgroundColor: color,
        opacity, transform: [{ translateY }],
      }}
    />
  );
}

const styles = StyleSheet.create({
  brandCircle: { width: 104, height: 104, borderRadius: 52, alignItems: 'center', justifyContent: 'center', ...elevation.card },
  ringDot: { position: 'absolute', width: 8, height: 8, borderRadius: 4 },
  title: { fontSize: 28, fontWeight: '800', letterSpacing: -0.6, marginTop: spacing.xl, textAlign: 'center' },
  subtitle: { fontSize: 15, marginTop: 8, textAlign: 'center', paddingHorizontal: spacing.md, lineHeight: 22 },
  stepList: { marginTop: spacing.xl * 1.5, gap: 14, minWidth: 280, width: '100%', maxWidth: 340 },
  stepIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  finaleBadge: {
    width: 128, height: 128, borderRadius: 64,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#14281A', shadowOpacity: 0.18, shadowRadius: 40, shadowOffset: { width: 0, height: 16 }, elevation: 12,
  },
});
