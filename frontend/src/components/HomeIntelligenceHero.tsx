/**
 * HomeIntelligenceHero — Phase 3 (Nov 2026, HomeTPM 1.1).
 *
 * Semantically-dynamic Hero connected to the Home Intelligence engine.
 *
 * States (keep in sync with backend `_ie.hero_state_from_insight`):
 *   - calm         : nothing urgent, nothing new. Soft pulse, zen tone.
 *   - maintenance  : upcoming tasks within 7 days OR a non-question insight.
 *   - attention    : overdue tasks OR high-priority insight.
 *   - observation  : AI/rule observation that invites a read, not a tap.
 *   - question     : interactive insight that requests the user's input.
 *
 * The copy avoids chatbot register. The Hero is NOT a message list — it is
 * HomeTPM "watching over the home". A single primary insight can be surfaced
 * right under the Hero via a tap-through to the Interactive Insight sheet.
 *
 * Perf budget: ~60fps on iPhone SE 3. Transform/opacity only via Reanimated 3.
 * Respects system Reduced Motion.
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
import type { HeroState, HomeInsight } from '@/src/api';
import { sanitizeInsightCopy, normalizeLang } from '@/src/utils/sanitizePresentation';

export type NucleusOrigin = { x: number; y: number; size: number };

type Props = {
  state: HeroState;
  /** When set and state ∈ {question, observation, attention/high} the Hero
   * invites a tap-through to the Interactive Insight sheet. */
  primary?: HomeInsight | null;
  upcomingCount?: number;
  overdueCount?: number;
  /** Fallback tap handler, used when the Hero does NOT open the Home
   * Intelligence Presence (e.g. when a primary insight sheet should
   * open instead). */
  onPress?: () => void;
  /** Presence activation callback. When provided, tapping the card opens
   * the Home Intelligence Presence layer with the orbital graphic as its
   * REAL on-screen origin. If both `onPress` and `onActivatePresence`
   * are provided, `onPress` wins (used by the primary-insight sheet). */
  onActivatePresence?: (origin: NucleusOrigin) => void;
  /** When true, the Hero's own idle decorations are paused. Set this
   * while the Presence is active so the GPU isn't rendering the card's
   * orbital rotation + 3 pulse animations UNDER a heavy blur that
   * hides them anyway. The idle animations are DETERMINISTICALLY
   * restarted when this prop flips back to false. */
  paused?: boolean;
};

const ICON_PER_STATE: Record<HeroState, keyof typeof Ionicons.glyphMap> = {
  calm: 'leaf-outline',
  maintenance: 'calendar-outline',
  attention: 'alert-circle-outline',
  observation: 'eye-outline',
  question: 'help-circle-outline',
};

export default function HomeIntelligenceHero({
  state,
  primary,
  upcomingCount = 0,
  overdueCount = 0,
  onPress,
  onActivatePresence,
  paused = false,
}: Props) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const [reduceMotion, setReduceMotion] = useState(false);
  // Native handle for the orbital decoration — used to measure its
  // REAL window position when the user taps the card, so the Home
  // Intelligence Presence layer can expand from the exact pixel the
  // user was looking at (no estimates, no hardcoded coordinates).
  const orbRef = React.useRef<View | null>(null);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (mounted) setReduceMotion(v); });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => {
      if (mounted) setReduceMotion(v);
    });
    return () => { mounted = false; sub?.remove?.(); };
  }, []);

  // Idle animation values — these are NEVER touched by activation.
  const ringRotation = useSharedValue(0);
  const pulse1 = useSharedValue(1);
  const pulse2 = useSharedValue(1);
  const pulse3 = useSharedValue(1);
  // Activation BOOST channels — separate shared values that are ADDED
  // to the idle ones at render time. This way the idle `withRepeat`
  // loop is never replaced/killed by a one-shot `withSequence`, which
  // was the ROOT CAUSE of the "orbita congelata dopo dismiss" bug
  // reported on real device. Boosts always return to 0 so the idle
  // state is deterministic.
  const ringBoost = useSharedValue(0);
  const pulseBoost1 = useSharedValue(0);
  const pulseBoost2 = useSharedValue(0);
  const pulseBoost3 = useSharedValue(0);
  const activationScale = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion) return;
    if (paused) {
      // Presence active — kill idle animations under the blur to save
      // GPU. They will be deterministically restarted when `paused`
      // flips back to false (effect re-runs).
      cancelAnimation(ringRotation);
      cancelAnimation(pulse1);
      cancelAnimation(pulse2);
      cancelAnimation(pulse3);
      return;
    }
    // Faster scanning when state is "attention" / "question" to give a
    // subtle urgency without being annoying.
    const ringPeriod =
      state === 'attention' ? 5000 :
      state === 'question'  ? 6500 :
      state === 'maintenance' ? 8000 :
      state === 'observation' ? 9000 :
      12000; // calm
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
  }, [reduceMotion, paused, state, ringRotation, pulse1, pulse2, pulse3]);

  const ringStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: activationScale.value },
      // Idle rotation + one-shot boost — see note on `ringBoost`.
      { rotate: `${ringRotation.value + ringBoost.value}deg` },
    ],
  }));
  const p1Style = useAnimatedStyle(() => ({
    transform: [{ scale: pulse1.value + pulseBoost1.value }],
    opacity: 2 - (pulse1.value + pulseBoost1.value),
  }));
  const p2Style = useAnimatedStyle(() => ({
    transform: [{ scale: pulse2.value + pulseBoost2.value }],
    opacity: 2 - (pulse2.value + pulseBoost2.value),
  }));
  const p3Style = useAnimatedStyle(() => ({
    transform: [{ scale: pulse3.value + pulseBoost3.value }],
    opacity: 2 - (pulse3.value + pulseBoost3.value),
  }));

  // Accent colour per state.
  const accentColor =
    state === 'attention' ? (colors.warning || '#E89C3E') :
    state === 'question'  ? (colors.brandPrimary) :
    state === 'observation' ? (colors.brandPrimary) :
    colors.brandPrimary;

  // Resolve copy. AI insights carry their own copy via body_vars; rule
  // insights use i18n keys. When no primary insight is present we fall
  // back to the state-level copy.
  const uiLang = normalizeLang(i18n?.language || undefined);
  let title: string;
  let subtitle: string;
  if (primary) {
    const aiTitle = (primary.body_vars as any)?.ai_title;
    const aiBody = (primary.body_vars as any)?.ai_body;
    const bvHeadline = (primary.body_vars as any)?.headline;
    const bvSub = (primary.body_vars as any)?.sub;
    let rawTitle: string;
    let rawSubtitle: string;
    if (primary.source === 'ai' && (aiTitle || aiBody)) {
      rawTitle = String(aiTitle || t('home_intelligence.hero.observation.title'));
      rawSubtitle = String(aiBody || t('home_intelligence.hero.observation.subtitle'));
    } else if (bvHeadline || bvSub) {
      // HARDENING PASS 3 (Jun 2026) — A2/A3 structural leak-guard.
      // Backend-emitted pre-composed sentences bypass template math so
      // raw category keys / broken grammar can never reach the Hero.
      rawTitle = String(t(primary.title_key || `home_intelligence.hero.${state}.title`, primary.body_vars || {}));
      rawSubtitle = [bvHeadline, bvSub].filter(Boolean).join(' ').trim();
    } else {
      rawTitle = String(t(primary.title_key || `home_intelligence.hero.${state}.title`, primary.body_vars || {}));
      rawSubtitle = String(t(primary.body_key || `home_intelligence.hero.${state}.subtitle`, primary.body_vars || {}));
    }
    // FINAL SAFETY NET (Jun 2026) — Even after the above three branches
    // chose a shape, legacy Mongo rows persisted by older engine
    // versions can carry body_vars without a `headline`/`sub` key or
    // with a raw `category: "ac"` slug. The sanitizer runs here as a
    // last line of defense so no `{{headline}}` / `ac 1` ever reaches
    // the user's screen regardless of what shape the DB holds.
    const cleaned = sanitizeInsightCopy({
      title: rawTitle,
      body: rawSubtitle,
      body_vars: primary.body_vars || null,
      lang: uiLang,
      fallbacks: {
        title: t(`home_intelligence.hero.${state}.title` as const) as string,
        body: t(`home_intelligence.hero.${state}.subtitle` as const, {}) as string,
      },
    });
    title = cleaned.title;
    subtitle = cleaned.body;
  } else {
    title = t(`home_intelligence.hero.${state}.title` as const);
    const vars =
      state === 'maintenance' ? { count: upcomingCount } :
      state === 'attention' ? { count: overdueCount } :
      {};
    subtitle = t(`home_intelligence.hero.${state}.subtitle` as const, vars);
  }

  const iconName = ICON_PER_STATE[state];
  const ctaLabel =
    state === 'question' ? t('home_intelligence.hero.answer_cta') :
    state === 'observation' ? t('home_intelligence.hero.view_details') :
    state === 'attention' ? t('home_intelligence.hero.view_tasks') :
    state === 'maintenance' ? t('home_intelligence.hero.view_tasks') :
    '';

  // Activation handler — called when the user taps the card.
  // Jun 2026: HOME INTELLIGENCE AS A PRESENCE, NOT A PAGE.
  // When the parent provides `onActivatePresence`, we MEASURE the real
  // on-screen position of the orbital graphic (not of the whole card)
  // and hand that origin to the parent so the Presence layer can grow
  // the nucleus from EXACTLY that pixel. The previous behaviour (push
  // to a /intelligence screen with hardcoded entry coordinates) is kept
  // as a safety fallback.
  const handleActivation = React.useCallback(() => {
    // No activation at all if neither handler is wired.
    const hasPresence = !!onActivatePresence;
    const hasFallback = !!onPress;
    if (!hasPresence && !hasFallback) return;
    if (!reduceMotion) {
      // IMPORTANT: boosts live on SEPARATE shared values so the idle
      // `withRepeat` loops of ringRotation/pulse1/2/3 are NEVER
      // replaced. The one-shot boost returns to 0, leaving the idle
      // animation untouched.
      ringBoost.value = withSequence(
        withTiming(60,  { duration: 140, easing: Easing.out(Easing.ease) }),
        withTiming(120, { duration: 180, easing: Easing.inOut(Easing.ease) }),
        withTiming(0,   { duration: 420, easing: Easing.inOut(Easing.ease) }),
      );
      // Scale bump — small but noticeable, matches the overlay's entry.
      activationScale.value = withSequence(
        withTiming(1.08, { duration: 160, easing: Easing.out(Easing.ease) }),
        withTiming(1.0,  { duration: 220, easing: Easing.inOut(Easing.ease) }),
      );
      // Nodes burst — same pattern: boosts are additive and self-reset.
      pulseBoost1.value = withSequence(
        withTiming(0.5, { duration: 160, easing: Easing.out(Easing.ease) }),
        withTiming(0,   { duration: 260, easing: Easing.inOut(Easing.ease) }),
      );
      pulseBoost2.value = withSequence(
        withDelay(40, withTiming(0.5, { duration: 160, easing: Easing.out(Easing.ease) })),
        withTiming(0, { duration: 260, easing: Easing.inOut(Easing.ease) }),
      );
      pulseBoost3.value = withSequence(
        withDelay(80, withTiming(0.5, { duration: 160, easing: Easing.out(Easing.ease) })),
        withTiming(0, { duration: 260, easing: Easing.inOut(Easing.ease) }),
      );
    }
    // Forward to parent at the peak of the burst, so the overlay enters
    // while the orbital graphic is at its most active state.
    const delay = reduceMotion ? 0 : 180;
    setTimeout(() => {
      if (hasPresence && orbRef.current) {
        // Measure the ACTUAL orbital graphic position in the window.
        // measureInWindow fires async on the native side — the Presence
        // layer waits for the result to position its entry transform.
        orbRef.current.measureInWindow((x, y, w, h) => {
          // The orbital decoration is 160×160 and lives top-right of the
          // card (see `styles.ringWrap`). We center the origin on the
          // mid-point of the measured frame to avoid aim drift.
          const size = Math.min(w, h) || 160;
          onActivatePresence!({ x: x + w / 2, y: y + h / 2, size });
        });
      } else if (hasFallback) {
        onPress!();
      }
    }, delay);
  }, [onPress, onActivatePresence, reduceMotion, ringBoost, activationScale, pulseBoost1, pulseBoost2, pulseBoost3]);

  return (
    <Pressable
      onPress={handleActivation}
      accessibilityRole="header"
      accessibilityLabel={`${t('home_intelligence.title')} — ${title}`}
      accessibilityLiveRegion="polite"
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: colors.divider,
          opacity: pressed && onPress ? 0.92 : 1,
        },
      ]}
      testID="home-intelligence-hero"
    >
      <View ref={orbRef} style={styles.decoration} pointerEvents="none" collapsable={false}>
        <Animated.View style={[styles.ringWrap, ringStyle]}>
          <Svg width={160} height={160} viewBox="0 0 160 160">
            <Circle cx={80} cy={80} r={74} stroke={accentColor} strokeWidth={1} strokeOpacity={0.35} fill="none" strokeDasharray="4 10" />
            <Circle cx={80} cy={80} r={52} stroke={accentColor} strokeWidth={1} strokeOpacity={0.2} fill="none" strokeDasharray="2 6" />
          </Svg>
        </Animated.View>
        <Animated.View style={[styles.node, { backgroundColor: accentColor, top: 28, right: 44 }, p1Style]} />
        <Animated.View style={[styles.node, { backgroundColor: accentColor, top: 72, right: 18 }, p2Style]} />
        <Animated.View style={[styles.node, { backgroundColor: accentColor, top: 118, right: 56 }, p3Style]} />
      </View>

      <View style={styles.content}>
        <View style={styles.headerRow}>
          <Ionicons name={iconName} size={14} color={accentColor} />
          <Text style={[styles.eyebrow, { color: colors.onSurfaceTertiary }]}>
            {t('home_intelligence.title')}
          </Text>
        </View>
        <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.xs }]} numberOfLines={2}>
          {title}
        </Text>
        <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.xs, maxWidth: '82%' }]} numberOfLines={3}>
          {subtitle}
        </Text>
        {ctaLabel !== '' && onPress && (
          <View style={[styles.ctaRow, { marginTop: spacing.md }]}>
            <Text style={{ color: accentColor, fontWeight: '600', fontSize: 14 }}>
              {ctaLabel}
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
