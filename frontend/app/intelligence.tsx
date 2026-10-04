/**
 * Home Intelligence — nucleus-first overlay (Jun 2026, Skia revision).
 *
 * CINEMATIC ACTIVATION EXPERIENCE
 * -------------------------------
 * The user taps the Home Intelligence card. The orbital graphic in the
 * card briefly accelerates (handled inside HomeIntelligenceHero), the
 * overlay opens TRANSPARENTLY over the Home (no page change) and the
 * nucleus is BORN from the top-right of the screen — the same corner
 * where the card's orbital graphic lives — then flies to the center as
 * it scales up. From there the Skia-powered nucleus plays the full
 * ignition sequence:
 *
 *   WAKE (orbits accelerate)
 *   RELEASE (orbits expand, Home dims)
 *   EXPANSION (particles converge, archs intensify)
 *   CORE IGNITION (spark → volumetric sphere grows with real bloom)
 *   ONLINE (nucleus alive, internal nebula swirl, breathing)
 *
 * Total: ~3.6s. Reduce Motion collapses the sequence to a soft fade.
 *
 * The Home is NEVER fully covered: the backdrop stays semi-transparent
 * so the user keeps the mental model "I am still on Home, Home
 * Intelligence has just activated above it".
 *
 * Zero new business logic. Zero new AI calls. Only the Skia nucleus
 * component is new; everything else (fetch, trio builder, i18n, CTA
 * routing) stays identical to the previous overlay.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import Animated, {
  Easing, FadeIn, FadeInDown, cancelAnimation,
  useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/src/theme-context';
import { typography, spacing, radius } from '@/src/theme';
import { HomeTPM, type DailyAction, type HomeInsight } from '@/src/api';
import HomeIntelligenceSkiaNucleus, {
  type NucleusPhase,
} from '@/src/components/HomeIntelligenceSkiaNucleus';

type TrioItem = {
  slot: 'now' | 'notice' | 'learn';
  title: string;
  subtitle: string;
  cta?: { label: string; onPress: () => void };
};

export default function IntelligenceScreen() {
  const { colors, dark } = useTheme();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  // i18n language is read directly by `t()` calls — we only need the hook
  // reference to subscribe to language changes.
  void i18n;

  const [reduceMotion, setReduceMotion] = useState(false);
  const [daily, setDaily] = useState<DailyAction | null>(null);
  const [insights, setInsights] = useState<HomeInsight[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [arrived, setArrived] = useState(false);     // data has landed (any status)
  const [activationDone, setActivationDone] = useState(false); // nucleus finished igniting

  // Reduce Motion probe + listener (recomputes if the user toggles it
  // while the overlay is open on iOS).
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const rm = await AccessibilityInfo.isReduceMotionEnabled();
        if (mounted) {
          setReduceMotion(rm);
          if (rm) setActivationDone(true); // skip the whole cinematic
        }
      } catch {}
    })();
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (rm) => {
      if (mounted) setReduceMotion(!!rm);
    });
    return () => { mounted = false; sub?.remove?.(); };
  }, []);

  // Fetch in parallel with the activation animation (brief, per spec).
  const reload = React.useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [d, ins] = await Promise.all([
        HomeTPM.homeToday().catch(() => null),
        HomeTPM.intelligenceInsights('active', 10).catch(() => ({ insights: [] as HomeInsight[] })),
      ]);
      setDaily(d);
      setInsights(ins.insights || []);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
      setArrived(true);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  // Build at most 3 informative lines from REAL HI data.
  const trio = useMemo<TrioItem[]>(() => {
    const items: TrioItem[] = [];
    if (daily && daily.family !== 'nothing') {
      items.push({
        slot: 'now',
        title: daily.title,
        subtitle: daily.subtitle,
        cta: daily.cta_action?.type === 'open_knowledge_question'
          ? { label: daily.cta_label, onPress: () => {
              const fk = (daily.cta_action as any).target_id;
              if (fk) router.push(`/intelligence/question/${fk}`);
            }}
          : undefined,
      });
    }
    const notice = insights.find(i => i.priority === 'high');
    if (notice) {
      const aiTitle = notice.body_vars?.ai_title;
      const aiBody = notice.body_vars?.ai_body;
      const title = (aiTitle && String(aiTitle))
        || t(notice.title_key || '', { defaultValue: t('intelligence.slot_notice', { defaultValue: 'Ho notato' }) });
      const body = (aiBody && String(aiBody))
        || t(notice.body_key || '', { defaultValue: '', ...(notice.body_vars || {}) });
      items.push({
        slot: 'notice',
        title: String(title || t('intelligence.slot_notice', { defaultValue: 'Ho notato' })),
        subtitle: String(body || '').slice(0, 160),
      });
    }
    const learn = insights.find(i => (i.type === 'enrichment' || i.priority === 'low') && i !== notice);
    if (learn) {
      const aiTitle = learn.body_vars?.ai_title;
      const aiBody = learn.body_vars?.ai_body;
      const title = (aiTitle && String(aiTitle))
        || t(learn.title_key || '', { defaultValue: t('intelligence.slot_learn', { defaultValue: 'Posso imparare' }) });
      const body = (aiBody && String(aiBody))
        || t(learn.body_key || '', { defaultValue: '', ...(learn.body_vars || {}) });
      items.push({
        slot: 'learn',
        title: String(title || t('intelligence.slot_learn', { defaultValue: 'Posso imparare' })),
        subtitle: String(body || '').slice(0, 160),
      });
    }
    return items.slice(0, 3);
  }, [daily, insights, router, t]);

  const isEmpty = !loading && !loadError && trio.length === 0;

  // Nucleus phase.
  //   activation : the first cinematic sequence (ignition from scratch)
  //   reacting   : one-time glow bump when real data lands (if it comes
  //                AFTER activation already finished)
  //   thinking   : steady alive breathing (default once we are past
  //                activation and no reaction is pending)
  const nucleusPhase: NucleusPhase =
    !activationDone ? 'activation'
    : (arrived && !loading) ? 'reacting'
    : 'thinking';

  // Trigger a one-off haptic + reset of the reacting state when data
  // arrives post-activation.
  useEffect(() => {
    if (!reduceMotion && activationDone && arrived && !loading) {
      Haptics.selectionAsync().catch(() => {});
    }
  }, [activationDone, arrived, loading, reduceMotion]);

  // ---------------- backdrop + overlay (Home stays visible behind) ----------------
  // Backdrop dim ramps up DURING the activation so the user perceives the
  // room darkening around the nucleus, not an abrupt panel appearing.
  // We animate the alpha via Reanimated instead of a static color so we
  // never ship a near-opaque surface that would hide the Home.
  const backdropAlpha = useSharedValue(reduceMotion ? (dark ? 0.68 : 0.42) : 0);
  useEffect(() => {
    if (reduceMotion) {
      backdropAlpha.value = dark ? 0.68 : 0.42;
      return;
    }
    // Dim gradually across the first ~2 seconds, settling at the final
    // alpha. The Home always stays perceptible underneath.
    backdropAlpha.value = withTiming(dark ? 0.68 : 0.46, {
      duration: 1800,
      easing: Easing.out(Easing.cubic),
    });
    return () => cancelAnimation(backdropAlpha);
  }, [backdropAlpha, dark, reduceMotion]);

  const backdropStyle = useAnimatedStyle(() => ({
    backgroundColor: dark
      ? `rgba(8,12,10,${backdropAlpha.value})`
      : `rgba(24,30,25,${backdropAlpha.value})`,
  }));

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      {/* Animated dim — closes the overlay on tap (secondary close
          affordance; primary is the X below). The Home remains visible
          underneath because this is a semi-transparent dim, not an opaque
          panel. */}
      <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel={t('common.close', { defaultValue: 'Chiudi' })}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        {/* X close — explicitly placed below the safe-area top so it
            never fights the status bar / Dynamic Island on iPhone. */}
        <View style={[styles.closeRow, { paddingTop: Math.max(insets.top, 12) + 4 }]}>
          <Pressable
            testID="hi-close"
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('common.close', { defaultValue: 'Chiudi' })}
            hitSlop={{ top: 20, left: 20, right: 20, bottom: 20 }}
            style={[styles.closeBtn, { backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)' }]}
          >
            <Ionicons name="close" size={22} color={colors.onSurface} />
          </Pressable>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.2 }]}>
            {t('intelligence.eyebrow', { defaultValue: 'Home Intelligence' })}
          </Text>
          <View style={{ width: 44 }} />
        </View>

        <ScrollView
          contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.xxxl }}
          showsVerticalScrollIndicator={false}
        >
          {/* The nucleus — permanent protagonist. Enters from the
              approximate position of the Home Intelligence card's
              orbital graphic (upper-right of the Home) and travels
              to the center while scaling up. Reduce Motion collapses
              this to a plain fade. */}
          <NucleusEntryWrap reduceMotion={reduceMotion}>
            <HomeIntelligenceSkiaNucleus
              size={300}
              phase={nucleusPhase}
              reduceMotion={reduceMotion}
              brandColor={colors.brandPrimary}
              onActivationComplete={() => setActivationDone(true)}
            />
          </NucleusEntryWrap>

          {/* Microcopy under the nucleus — appears only AFTER the
              ignition sequence has landed, so the sphere has the stage
              during the trasformazione. */}
          {activationDone && (
            <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(360)}>
              <Text
                style={[typography.title, {
                  color: colors.onSurface, textAlign: 'center', marginTop: spacing.lg,
                }]}
              >
                {loadError
                  ? t('intelligence.error_title', { defaultValue: 'Non riesco a leggere i dati' })
                  : loading
                    ? t('intelligence.scanning', { defaultValue: 'Sto osservando la tua casa…' })
                    : isEmpty
                      ? t('intelligence.quiet_title', { defaultValue: 'Casa tranquilla oggi' })
                      : t('intelligence.ready_title', { defaultValue: 'Ecco cosa ho osservato' })}
              </Text>

              {!loadError && !loading && (
                <Text
                  style={[typography.bodySoft, {
                    color: colors.onSurfaceSecondary, textAlign: 'center',
                    marginTop: spacing.xs, paddingHorizontal: spacing.md,
                  }]}
                >
                  {isEmpty
                    ? t('intelligence.quiet_sub', {
                        defaultValue: 'Non vedo nulla che richieda la tua attenzione.',
                      })
                    : t('intelligence.subtitle', { defaultValue: 'Segnali reali dalla tua casa.' })}
                </Text>
              )}
            </Animated.View>
          )}

          {/* Error state — human copy + retry. */}
          {activationDone && loadError && (
            <Animated.View
              entering={reduceMotion ? undefined : FadeInDown.duration(360)}
              style={{ marginTop: spacing.xl, alignItems: 'center' }}
            >
              <Text
                style={[typography.bodySoft, {
                  color: colors.onSurfaceSecondary, textAlign: 'center',
                  marginBottom: spacing.md, paddingHorizontal: spacing.md,
                }]}
              >
                {t('intelligence.error_body', { defaultValue: 'Riprova tra un attimo.' })}
              </Text>
              <Pressable
                onPress={() => { Haptics.selectionAsync(); reload(); }}
                style={{
                  paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
                  borderRadius: radius.pill, backgroundColor: colors.brandPrimary,
                }}
              >
                <Text style={[typography.button, { color: colors.onBrandPrimary }]}>
                  {t('common.retry', { defaultValue: 'Riprova' })}
                </Text>
              </Pressable>
            </Animated.View>
          )}

          {/* Trio of real HI findings — fades in UNDER the nucleus. */}
          {activationDone && !loadError && !loading && trio.length > 0 && (
            <View style={{ marginTop: spacing.xxl, gap: spacing.md }}>
              {trio.map((it, idx) => (
                <Animated.View
                  key={it.slot + idx}
                  entering={reduceMotion ? undefined : FadeInDown.delay(idx * 110).duration(380)}
                  style={[styles.card, { backgroundColor: colors.surfaceSecondary }]}
                >
                  <View style={styles.cardHeader}>
                    <View style={[styles.rank, { backgroundColor: colors.brandPrimary + '20' }]}>
                      <Text style={[typography.caption, { color: colors.brandPrimary, fontWeight: '700' }]}>
                        {idx + 1}
                      </Text>
                    </View>
                    <Text
                      style={[typography.caption, {
                        color: colors.onSurfaceTertiary,
                        letterSpacing: 0.6, flex: 1, textTransform: 'uppercase',
                      }]}
                      numberOfLines={1}
                    >
                      {it.title}
                    </Text>
                  </View>
                  <Text style={[typography.body, {
                    color: colors.onSurface, lineHeight: 20, marginTop: spacing.sm,
                  }]}>
                    {it.subtitle}
                  </Text>
                  {it.cta && (
                    <Pressable
                      onPress={() => { Haptics.selectionAsync(); it.cta!.onPress(); }}
                      style={{
                        marginTop: spacing.md, alignSelf: 'flex-start',
                        paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
                        borderRadius: radius.pill, backgroundColor: colors.brandPrimary,
                        flexDirection: 'row', alignItems: 'center', gap: 6,
                      }}
                    >
                      <Text style={[typography.button, { color: colors.onBrandPrimary }]}>
                        {it.cta.label}
                      </Text>
                      <Ionicons name="arrow-forward" size={14} color={colors.onBrandPrimary} />
                    </Pressable>
                  )}
                </Animated.View>
              ))}
            </View>
          )}

          {/* Loading placeholder shown ONLY while activation is complete
              but data is still coming — the nucleus is still on screen,
              so this is only a visual reassurance. */}
          {activationDone && loading && (
            <View style={{ marginTop: spacing.xl, alignItems: 'center' }}>
              <ActivityIndicator color={colors.brandPrimary + 'AA'} />
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------
// NucleusEntryWrap — fakes the "escape from the card" by starting the
// nucleus small, up-right (≈ where the orbital graphic lives inside the
// Home card: right-aligned, slightly above the vertical center), then
// expanding to full scale at the center of the overlay. Pure Reanimated
// transforms, no measure/portal — the illusion only has to be good
// enough for the brain to accept visual continuity, not pixel-perfect.
// ---------------------------------------------------------------------
function NucleusEntryWrap({ reduceMotion, children }: { reduceMotion: boolean; children: React.ReactNode }) {
  const scale = useSharedValue(reduceMotion ? 1 : 0.42);
  // Negative Y so the nucleus starts "up" (where the card orbital was)
  // and translates down to the natural centered position. We also start
  // slightly to the RIGHT because the orbital graphic lives on the right
  // side of the Home card.
  const translateY = useSharedValue(reduceMotion ? 0 : -140);
  const translateX = useSharedValue(reduceMotion ? 0 : 90);
  const opacity = useSharedValue(reduceMotion ? 1 : 0.55);

  useEffect(() => {
    if (reduceMotion) return;
    const dur = 820;
    scale.value = withTiming(1, { duration: dur, easing: Easing.out(Easing.cubic) });
    translateY.value = withTiming(0, { duration: dur, easing: Easing.out(Easing.cubic) });
    translateX.value = withTiming(0, { duration: dur, easing: Easing.out(Easing.cubic) });
    opacity.value = withTiming(1, { duration: 420, easing: Easing.out(Easing.ease) });
    return () => {
      cancelAnimation(scale);
      cancelAnimation(translateY);
      cancelAnimation(translateX);
      cancelAnimation(opacity);
    };
  }, [reduceMotion, scale, translateY, translateX, opacity]);

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return (
    <View style={styles.coreWrap}>
      <Animated.View style={style}>{children}</Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  closeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  closeBtn: {
    width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
  },
  coreWrap: {
    alignItems: 'center',
    marginTop: spacing.xl,
  },
  card: {
    padding: spacing.lg,
    borderRadius: radius.md,
  },
  cardHeader: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  rank: {
    width: 24, height: 24, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center',
  },
});
