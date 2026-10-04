/**
 * HomeIntelligencePresence — the AI presence that lives INSIDE the Home.
 *
 * This component is NOT a page. It is an absolute-positioned layer that
 * materializes on top of the Home when the user taps the HI card. The
 * Home remains mounted underneath (same scroll offset, same UI), only
 * progressively blurred/dimmed. The nucleus GROWS from the exact pixel
 * position of the orbital graphic that was tapped (measured via
 * `measureInWindow`) and expands in place — it does NOT fly in from the
 * edge of the screen.
 *
 * STATE MACHINE
 * -------------
 *   activating    0–480ms   origin orbit glows, backdrop starts dimming
 *   materializing 480–1800  orbit scales up, converges toward center,
 *                            Skia nucleus takes over, particles converge,
 *                            spark→sphere forms with real bloom
 *   thinking      1800+     core breathes, signal field appears
 *                            (real counts, discreet, orbiting around)
 *   reacting      100-180   data arrived: contract+pulse+wave
 *   communicating             the message is BORN from the nucleus
 *                            (fades in low, below the sphere, with a
 *                            short upward slide — not a page title)
 *   dismissing    400-700   everything fades out; nucleus shrinks
 *                            toward the original orbit; backdrop clears.
 *
 * Dismiss gestures:
 *   • tap on empty backdrop (not on message or nucleus region)
 *   • pan down > 60px (then velocity-aware)
 *   • system back / hardware back (RN default when inside a stack)
 *
 * Perf: all animation values are Reanimated shared values driven on
 * the UI thread. Only the signal field uses React state (changes are
 * low-frequency: one chip every ~400ms during thinking).
 *
 * The nucleus itself is the Skia renderer we already built
 * (@/src/components/HomeIntelligenceSkiaNucleus). This component owns
 * ONLY the Presence orchestration (positioning, gestures, signal field,
 * message rendering, first-time intro).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, Dimensions, AccessibilityInfo,
} from 'react-native';
import Animated, {
  Easing, FadeIn, FadeOut, runOnJS,
  useAnimatedStyle, useSharedValue, withDelay, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/src/theme-context';
import { typography, spacing } from '@/src/theme';
import HomeIntelligenceSkiaNucleus, {
  type NucleusPhase,
} from '@/src/components/HomeIntelligenceSkiaNucleus';
import type { NucleusOrigin } from '@/src/components/HomeIntelligenceHero';
import type { HomeInsight, DailyAction } from '@/src/api';

const INTRO_SEEN_KEY = '@hometpm/hi_intro_seen_v1';
const NUCLEUS_FINAL_SIZE = 280;

export type SignalItem = { label: string; weight?: 'high' | 'normal' };

type Props = {
  visible: boolean;
  origin: NucleusOrigin | null;
  onDismiss: () => void;
  /** Minimal, REAL signals from the Home dashboard already in memory —
   * passed by the parent. Shown as peripheral chips during THINKING.
   * These are NOT a chain-of-thought: they are what Home Intelligence
   * is observing right now. */
  signals: SignalItem[];
  /** The result payload — once resolved, the Presence transitions to
   * COMMUNICATING and renders the message that is "born" from the
   * nucleus. If null, we stay in THINKING. */
  daily: DailyAction | null;
  insights: HomeInsight[];
  /** When true, loading is still in progress. Keeps the Presence in
   * THINKING until data arrives. */
  loading: boolean;
};

export default function HomeIntelligencePresence({
  visible,
  origin,
  onDismiss,
  signals,
  daily,
  insights,
  loading,
}: Props) {
  const { colors, dark } = useTheme();
  const { t } = useTranslation();
  const [reduceMotion, setReduceMotion] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [materialized, setMaterialized] = useState(false); // nucleus finished first ignition
  const [introSeenLoaded, setIntroSeenLoaded] = useState(false);
  const [showFirstTimeIntro, setShowFirstTimeIntro] = useState(false);
  const [introStep, setIntroStep] = useState(0); // 0..2 -> which intro line is visible
  const [currentPhase, setCurrentPhase] = useState<NucleusPhase>('activation');
  const win = Dimensions.get('window');
  const centerX = win.width / 2;
  const centerY = win.height * 0.42;

  // ------------- probe Reduce Motion -------------
  useEffect(() => {
    let m = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (m) setReduceMotion(v); });
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v) => { if (m) setReduceMotion(!!v); });
    return () => { m = false; sub?.remove?.(); };
  }, []);

  // ------------- first-time intro probe -------------
  useEffect(() => {
    if (!visible) return;
    (async () => {
      try {
        const seen = await AsyncStorage.getItem(INTRO_SEEN_KEY);
        setShowFirstTimeIntro(!seen);
      } catch { setShowFirstTimeIntro(false); }
      finally { setIntroSeenLoaded(true); }
    })();
  }, [visible]);

  // ------------- mount/unmount gate -------------
  useEffect(() => {
    if (visible) {
      setMounted(true);
      setMaterialized(false);
      setCurrentPhase('activation');
      setIntroStep(0);
    }
  }, [visible]);

  // ------------- animation drivers -------------
  // backdrop dim+blur
  const backdropA = useSharedValue(0);
  // nucleus wrap: position (translateX/Y) + scale from ORIGIN to CENTER
  const nx = useSharedValue(origin ? origin.x - centerX : 0);
  const ny = useSharedValue(origin ? origin.y - centerY : 0);
  const nScale = useSharedValue(origin ? origin.size / NUCLEUS_FINAL_SIZE : 1);
  // dismiss pan drag
  const dragY = useSharedValue(0);
  const dismissProgress = useSharedValue(0); // 0..1 how much we've dragged toward dismiss

  // When `visible` flips true (and we have a measured origin), start the
  // Presence sequence. All values live on the UI thread.
  useEffect(() => {
    if (!visible || !origin) return;
    // Snap initial position to the ORIGIN (reset in case previous open).
    nx.value = origin.x - centerX;
    ny.value = origin.y - centerY;
    nScale.value = origin.size / NUCLEUS_FINAL_SIZE;
    backdropA.value = 0;
    dragY.value = 0;
    dismissProgress.value = 0;

    if (reduceMotion) {
      // Collapse: snap to center, flash backdrop.
      nx.value = withTiming(0, { duration: 180 });
      ny.value = withTiming(0, { duration: 180 });
      nScale.value = withTiming(1, { duration: 180 });
      backdropA.value = withTiming(1, { duration: 180 });
      setMaterialized(true);
      return;
    }

    // Activation (0–600ms): origin orbit stays in place, backdrop
    // starts dimming (slower, 2000ms total). We do NOT translate the
    // nucleus yet — the growth IS the expansion. Only after a longer
    // delay the center converges, so the user clearly perceives the
    // nucleus GROWING from where it was tapped, not flying in.
    backdropA.value = withTiming(1, { duration: 2000, easing: Easing.out(Easing.cubic) });
    // Materialization — the nucleus GROWS where it is, THEN softly
    // converges to a composed center. Timings: ~2200ms scale, ~1500ms
    // translate starting after 480ms. Total materialization ~2200ms,
    // then the Skia ignition continues internally up to ~4.2s.
    nScale.value = withDelay(
      120,
      withTiming(1, { duration: 2100, easing: Easing.out(Easing.cubic) }),
    );
    nx.value = withDelay(
      480,
      withTiming(0, { duration: 1500, easing: Easing.inOut(Easing.cubic) }),
    );
    ny.value = withDelay(
      480,
      withTiming(0, { duration: 1500, easing: Easing.inOut(Easing.cubic) }),
    );
  }, [visible, origin, reduceMotion, centerX, centerY, nx, ny, nScale, backdropA, dragY, dismissProgress]);

  // ------------- phase transitions -------------
  // Activation → thinking (triggered by Skia nucleus `onActivationComplete`).
  const handleActivationComplete = useCallback(() => {
    setMaterialized(true);
    setCurrentPhase('thinking');
  }, []);

  // When loading finishes AFTER materialization → brief reacting pulse,
  // then communicating. If loading finishes BEFORE materialization, we
  // wait for materialization and then jump straight to reacting.
  // The reacting beat (contract+pulse+wave) now runs BEFORE the message
  // appears so the user clearly sees "nucleus decides → nucleus speaks"
  // rather than a parallel fade.
  const resultReady = !loading;
  useEffect(() => {
    if (!visible) return;
    if (!materialized) return;
    if (loading) {
      setCurrentPhase('thinking');
      return;
    }
    if (!resultReady) return;
    if (showFirstTimeIntro && introStep < 3) {
      // Introduce the AI first, THEN communicate the real state.
      setCurrentPhase('thinking');
      return;
    }
    // Fire the reacting pulse first — the message is withheld until the
    // pulse has started visibly contracting the core (320ms), creating
    // a clear "decision → emission" rhythm.
    setCurrentPhase('reacting');
    if (!reduceMotion) Haptics.selectionAsync().catch(() => {});
    const t = setTimeout(() => setCurrentPhase('communicating'), reduceMotion ? 80 : 360);
    return () => clearTimeout(t);
  }, [visible, materialized, loading, resultReady, reduceMotion, showFirstTimeIntro, introStep]);

  // First-time intro flow: three lines (greeting → mission → mode) that
  // precede the real content. Each line has its own dwell to give the
  // user enough time to read:
  //   greeting : ~3.2s
  //   mission  : ~4.8s
  //   mode     : ~5.0s
  // Transitions are ~0.4s (cross-fade of the message block). After the
  // last line we advance to introStep=3 which lets the normal result
  // flow take over.
  useEffect(() => {
    if (!visible || !materialized || !introSeenLoaded) return;
    if (!showFirstTimeIntro) return;
    if (introStep >= 3) {
      // Persist intro as seen when the whole sequence has played.
      AsyncStorage.setItem(INTRO_SEEN_KEY, '1').catch(() => {});
      return;
    }
    const timings = reduceMotion ? [800, 800, 800] : [3200, 4800, 5000];
    const d = timings[Math.min(introStep, timings.length - 1)];
    const timer = setTimeout(() => setIntroStep((s) => s + 1), d);
    return () => clearTimeout(timer);
  }, [visible, materialized, introSeenLoaded, showFirstTimeIntro, introStep, reduceMotion]);

  // ------------- dismiss plumbing -------------
  const finishDismiss = useCallback(() => {
    setMounted(false);
    onDismiss();
  }, [onDismiss]);

  const triggerDismiss = useCallback(() => {
    if (reduceMotion) {
      backdropA.value = withTiming(0, { duration: 180 }, (fin) => {
        'worklet';
        if (fin) runOnJS(finishDismiss)();
      });
      return;
    }
    const dur = 560;
    backdropA.value = withTiming(0, { duration: dur, easing: Easing.inOut(Easing.cubic) });
    // Shrink back toward the ORIGIN so the nucleus visually returns to
    // where it was born. If origin is lost (unlikely), we just scale to 0.
    if (origin) {
      nx.value = withTiming(origin.x - centerX, { duration: dur, easing: Easing.inOut(Easing.cubic) });
      ny.value = withTiming(origin.y - centerY, { duration: dur, easing: Easing.inOut(Easing.cubic) });
      nScale.value = withTiming(origin.size / NUCLEUS_FINAL_SIZE, { duration: dur, easing: Easing.inOut(Easing.cubic) }, (fin) => {
        'worklet';
        if (fin) runOnJS(finishDismiss)();
      });
    } else {
      nScale.value = withTiming(0, { duration: dur }, (fin) => {
        'worklet';
        if (fin) runOnJS(finishDismiss)();
      });
    }
    setCurrentPhase('activation'); // visual: no further "online" updates during exit
  }, [reduceMotion, origin, centerX, centerY, backdropA, nx, ny, nScale, finishDismiss]);

  // Pan-down gesture — intentional, not touchy. Threshold 60px, velocity
  // escape hatch at 900.
  const panGesture = useMemo(() => Gesture.Pan()
    .activeOffsetY(20)
    .failOffsetX([-30, 30])
    .onUpdate((e) => {
      'worklet';
      if (e.translationY > 0) {
        dragY.value = e.translationY;
        dismissProgress.value = Math.min(1, e.translationY / 220);
      }
    })
    .onEnd((e) => {
      'worklet';
      if (e.translationY > 60 || e.velocityY > 900) {
        runOnJS(triggerDismiss)();
      } else {
        dragY.value = withTiming(0, { duration: 220, easing: Easing.inOut(Easing.cubic) });
        dismissProgress.value = withTiming(0, { duration: 220, easing: Easing.inOut(Easing.cubic) });
      }
    }), [dragY, dismissProgress, triggerDismiss]);

  // Backdrop tap → dismiss.
  const handleBackdropPress = useCallback(() => { triggerDismiss(); }, [triggerDismiss]);

  // ------------- animated styles -------------
  const backdropStyle = useAnimatedStyle(() => {
    const a = backdropA.value * (1 - dismissProgress.value * 0.6);
    return {
      opacity: a,
    };
  });
  const dimStyle = useAnimatedStyle(() => {
    const a = backdropA.value * (1 - dismissProgress.value * 0.4);
    const alpha = (dark ? 0.56 : 0.42) * a;
    return {
      backgroundColor: dark ? `rgba(5,10,8,${alpha})` : `rgba(18,22,20,${alpha})`,
    };
  });
  const nucleusStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: nx.value },
      { translateY: ny.value + dragY.value * 0.4 },
      { scale: nScale.value * (1 - dismissProgress.value * 0.25) },
    ],
    opacity: Math.max(0, 1 - dismissProgress.value * 0.4),
  }));
  const messageStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - dismissProgress.value),
    transform: [{ translateY: dragY.value * 0.6 }],
  }));

  if (!mounted) return null;

  // ------------- content ------------
  // Which message is currently "spoken" by the nucleus.
  const introLines: { title: string; body?: string }[] = [
    { title: t('hi_presence.intro.greeting', { defaultValue: 'Ciao, sono Home Intelligence.' }) },
    { title: t('hi_presence.intro.mission', { defaultValue: 'Conosco la tua casa e tengo d\'occhio ciò che può richiedere la tua attenzione.' }) },
    { title: t('hi_presence.intro.mode', { defaultValue: 'Non devi controllarmi continuamente — quando noterò qualcosa di utile, te lo dirò io.' }) },
  ];

  const resolveMessage = (): { title: string; body?: string } | null => {
    if (!materialized) return null;
    if (!introSeenLoaded) return null;
    if (showFirstTimeIntro && introStep < 3) {
      return introLines[Math.min(introStep, introLines.length - 1)];
    }
    if (loading) {
      return { title: t('hi_presence.scanning', { defaultValue: 'Sto osservando la tua casa…' }) };
    }
    // Prefer the daily action, else a high-priority insight, else calm.
    if (daily && daily.family !== 'nothing') {
      return { title: daily.title, body: daily.subtitle };
    }
    const hi = insights.find((i) => i.priority === 'high');
    if (hi) {
      const aiT = (hi.body_vars as any)?.ai_title;
      const aiB = (hi.body_vars as any)?.ai_body;
      const title = String(aiT || t(hi.title_key || 'hi_presence.observed', { defaultValue: 'Ho notato qualcosa' }));
      const body = String(aiB || t(hi.body_key || '', { defaultValue: '', ...(hi.body_vars || {}) }) || '');
      return { title, body };
    }
    return {
      title: t('hi_presence.calm.title', { defaultValue: 'Casa tranquilla oggi' }),
      body: t('hi_presence.calm.body', { defaultValue: 'Non vedo nulla che richieda la tua attenzione.' }),
    };
  };

  const message = resolveMessage();
  const currentPhaseForNucleus: NucleusPhase =
    !materialized ? 'activation'
    : currentPhase === 'reacting' ? 'reacting'
    : 'thinking';

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {/* ---- Backdrop blur + dim (Home visible behind) ---- */}
      <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]} pointerEvents="auto">
        <BlurView
          intensity={reduceMotion ? 10 : 24}
          tint={dark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View style={[StyleSheet.absoluteFill, dimStyle]} />
      </Animated.View>

      {/* ---- Gesture layer (pan-down dismiss) ---- */}
      <GestureDetector gesture={panGesture}>
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          {/* The invisible tap-to-dismiss target. The nucleus and the
              message surface sit above it (pointerEvents=box-none on
              their wrappers, auto on themselves) so taps on them do
              NOT dismiss. */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={handleBackdropPress}
            accessibilityRole="button"
            accessibilityLabel={t('hi_presence.dismiss_a11y', { defaultValue: 'Chiudi Home Intelligence' })}
          />

          {/* ---- Signal field (peripheral chips, real data) ---- */}
          {materialized && currentPhase === 'thinking' && !loading && (
            <SignalField
              items={signals}
              centerX={centerX}
              centerY={centerY}
              reduceMotion={reduceMotion}
              color={colors.brandPrimary}
            />
          )}

          {/* ---- NUCLEUS (Skia, positioned absolutely) ---- */}
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                left: centerX - NUCLEUS_FINAL_SIZE / 2,
                top: centerY - NUCLEUS_FINAL_SIZE / 2,
                width: NUCLEUS_FINAL_SIZE,
                height: NUCLEUS_FINAL_SIZE,
              },
              nucleusStyle,
            ]}
          >
            <HomeIntelligenceSkiaNucleus
              size={NUCLEUS_FINAL_SIZE}
              phase={currentPhaseForNucleus}
              reduceMotion={reduceMotion}
              brandColor={colors.brandPrimary}
              onActivationComplete={handleActivationComplete}
            />
          </Animated.View>

          {/* ---- Message born from the nucleus ----
              Positioned clearly BELOW the nucleus's visual field (the
              bloom extends to ~0.46 * size from the center), with an
              additional 44pt of breathing room so the text never
              overlaps the sphere or its halo. */}
          {message && (
            <Animated.View
              key={`msg-${showFirstTimeIntro && introStep < 3 ? 'intro-' + introStep : (loading ? 'loading' : 'result')}`}
              entering={reduceMotion ? undefined : FadeIn.duration(640).delay(120)}
              exiting={reduceMotion ? undefined : FadeOut.duration(360)}
              style={[
                styles.messageWrap,
                {
                  top: centerY + NUCLEUS_FINAL_SIZE * 0.55 + 44,
                  width: win.width,
                },
                messageStyle,
              ]}
              pointerEvents="box-none"
            >
              <Text
                style={[
                  typography.title,
                  styles.messageTitle,
                  { color: colors.onSurface },
                ]}
                numberOfLines={3}
              >
                {message.title}
              </Text>
              {!!message.body && (
                <Text
                  style={[
                    typography.body,
                    styles.messageBody,
                    { color: colors.onSurfaceSecondary },
                  ]}
                  numberOfLines={4}
                >
                  {message.body}
                </Text>
              )}
            </Animated.View>
          )}

          {/* ---- Eyebrow (identifies the presence, no close chrome) ---- */}
          <Animated.View
            style={[styles.eyebrowWrap, { top: Math.max(44, win.height * 0.08) }, messageStyle]}
            pointerEvents="none"
          >
            <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.6 }]}>
              {t('intelligence.eyebrow', { defaultValue: 'Home Intelligence' })}
            </Text>
          </Animated.View>
        </View>
      </GestureDetector>
    </View>
  );
}

/**
 * SignalField — peripheral chips of REAL data from the home dashboard.
 *
 * Perf-conscious: at most 4 chips visible at a time, each with a long
 * stagger so they don't pile on at once (the previous "all 5 at once"
 * read as a HUD). Chips also have a gentle vertical drift via a cheap
 * Reanimated loop (per-chip shared value, UI-thread) so the field
 * looks like it is being observed, not pasted on screen.
 */
function SignalField({
  items, centerX, centerY, reduceMotion, color,
}: { items: SignalItem[]; centerX: number; centerY: number; reduceMotion: boolean; color: string }) {
  const positions = useMemo(() => {
    // Distribute up to 4 chips on a 360° orbit, biased toward the
    // horizontal spread so they don't crash into the message.
    const base = [220, 310, 140, 50];
    const r = 170;
    return items.slice(0, 4).map((it, i) => {
      const deg = base[i % base.length];
      const rad = (deg * Math.PI) / 180;
      return {
        label: it.label,
        weight: it.weight || 'normal',
        x: centerX + r * Math.cos(rad),
        y: centerY + r * Math.sin(rad),
      };
    });
  }, [items, centerX, centerY]);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {positions.map((p, i) => (
        <DriftingChip
          key={p.label + i}
          x={p.x}
          y={p.y}
          delay={i * 1100}
          color={color}
          weight={p.weight === 'high' ? '700' : '500'}
          label={p.label}
          reduceMotion={reduceMotion}
        />
      ))}
    </View>
  );
}

/**
 * DriftingChip — one signal label with a very subtle vertical drift.
 * Isolated as a component so its own `useSharedValue` + loop don't
 * get recreated on every re-render of the parent SignalField.
 */
function DriftingChip({
  x, y, delay, color, weight, label, reduceMotion,
}: {
  x: number; y: number; delay: number; color: string;
  weight: '500' | '700'; label: string; reduceMotion: boolean;
}) {
  const drift = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) return;
    // Each chip oscillates ~±5 pt on its own 6-second cycle. Cheap.
    const start = () => {
      drift.value = withTiming(1, { duration: 3400, easing: Easing.inOut(Easing.ease) }, () => {
        'worklet';
        drift.value = withTiming(0, { duration: 3400, easing: Easing.inOut(Easing.ease) }, (fin) => {
          'worklet';
          if (fin) {
            // Loop manually to avoid piling withRepeat callbacks.
            drift.value = withTiming(1, { duration: 3400, easing: Easing.inOut(Easing.ease) }, () => {
              'worklet';
              drift.value = withTiming(0, { duration: 3400, easing: Easing.inOut(Easing.ease) });
            });
          }
        });
      });
    };
    start();
  }, [reduceMotion, drift]);
  const driftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: drift.value * 6 - 3 }],
  }));
  return (
    <Animated.View
      entering={reduceMotion ? undefined : FadeIn.delay(delay).duration(900)}
      exiting={reduceMotion ? undefined : FadeOut.duration(420)}
      style={[
        {
          position: 'absolute',
          left: x - 70,
          top: y - 10,
          width: 140,
          alignItems: 'center',
          opacity: 0.7,
        },
        driftStyle,
      ]}
    >
      <Text
        style={{
          color,
          fontSize: 11,
          fontWeight: weight,
          letterSpacing: 0.6,
          textAlign: 'center',
        }}
        numberOfLines={1}
      >
        {label.toUpperCase()}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  messageWrap: {
    position: 'absolute',
    alignItems: 'center',
    paddingHorizontal: spacing.xxl,
  },
  messageTitle: {
    textAlign: 'center',
    fontSize: 22,
    lineHeight: 28,
  },
  messageBody: {
    textAlign: 'center',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  eyebrowWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
});
