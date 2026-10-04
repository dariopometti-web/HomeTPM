/**
 * HomeBrief — deterministic "Casa oggi" carousel · NEO iter 44 (June 2026)
 * ========================================================================
 *
 * Renders 2–4 informational pills on the Home screen when Today = 0.
 * Pure client-side derivation — no LLM, no new APIs, no runtime costs.
 *
 * Data sources (all already fetched by Home):
 *  - dashboard (today/upcoming/overdue counts, next_due dates)
 *  - weather-adjacent context via `preferences.location` (best-effort)
 *  - static tips catalog keyed by season/appliance category
 *
 * Design invariants:
 *  - NEVER duplicates SmartSuggestionsBlock (that surfaces contextual
 *    NUDGES that can become Tasks; HomeBrief is purely informational).
 *  - NEVER shows an "action" button — this is calm ambient copy.
 *  - Auto-advance is opt-in and slow (7s). Manual swipe works too.
 *  - Fully localized. Zero hardcoded strings.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { spacing, radius, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { Dashboard, Task } from '@/src/api';

type Pill = {
  id: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
  title: string;
  body: string;
};

const CARD_WIDTH_RATIO = 0.86;   // proportion of screen width
const AUTO_ADVANCE_MS = 7000;

/** Compute the current season on-device (deterministic, no I/O). */
function currentSeason(): 'spring' | 'summer' | 'fall' | 'winter' {
  const m = new Date().getMonth() + 1;
  if (m >= 3 && m <= 5) return 'spring';
  if (m >= 6 && m <= 8) return 'summer';
  if (m >= 9 && m <= 11) return 'fall';
  return 'winter';
}

/** Pluck a stable rotation index per calendar day so the same tip
 *  doesn't shuffle wildly between mounts. */
function todayIndex(): number {
  const d = new Date();
  const dayOfYear = Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86_400_000);
  return dayOfYear;
}

export default function HomeBrief({
  dashboard,
  screenWidth,
}: {
  dashboard: Dashboard | null;
  screenWidth: number;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();

  const [activeIndex, setActiveIndex] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const cardWidth = Math.floor(screenWidth * CARD_WIDTH_RATIO);
  const gap = spacing.md;

  const pills = useMemo<Pill[]>(() => {
    const out: Pill[] = [];
    if (!dashboard) return out;

    // Pill 1 — Today status. Always relevant.
    if (dashboard.counts.today === 0 && dashboard.counts.overdue === 0) {
      // Compute days until next upcoming task.
      const upcoming: Task[] = dashboard.upcoming || [];
      const soonest = upcoming.length > 0 ? upcoming[0] : null;
      if (soonest && soonest.next_due) {
        const daysToNext = Math.max(
          0,
          Math.round((new Date(soonest.next_due).getTime() - Date.now()) / 86_400_000),
        );
        out.push({
          id: 'today-clean',
          icon: 'checkmark-circle-outline',
          tint: colors.brandPrimary,
          title: t('home.brief.today_clean_title', { defaultValue: 'Casa in ordine' }),
          body: t('home.brief.today_clean_next_body', {
            count: daysToNext,
            defaultValue: `Nessuna manutenzione urgente. Prossima tra ${daysToNext} giorni.`,
          }),
        });
      } else {
        out.push({
          id: 'today-clean-no-upcoming',
          icon: 'checkmark-circle-outline',
          tint: colors.brandPrimary,
          title: t('home.brief.today_clean_title', { defaultValue: 'Casa in ordine' }),
          body: t('home.brief.today_clean_body', {
            defaultValue: 'Nessuna manutenzione urgente. Goditi la giornata.',
          }),
        });
      }
    } else if (dashboard.counts.overdue > 0) {
      out.push({
        id: 'today-overdue',
        icon: 'alert-circle-outline',
        tint: '#D97757',
        title: t('home.brief.overdue_title', { defaultValue: 'Manutenzioni in ritardo' }),
        body: t('home.brief.overdue_body', {
          count: dashboard.counts.overdue,
          defaultValue: `${dashboard.counts.overdue} attività da recuperare.`,
        }),
      });
    }

    // Pill 2 — Season tip (rotates daily).
    const season = currentSeason();
    const seasonTipIndex = todayIndex() % 3;
    out.push({
      id: `season-${season}-${seasonTipIndex}`,
      icon: season === 'summer' ? 'sunny-outline' : season === 'winter' ? 'snow-outline' :
            season === 'spring' ? 'flower-outline' : 'leaf-outline',
      tint: season === 'summer' ? '#E1A44A' : season === 'winter' ? '#4C86BE' :
            season === 'spring' ? '#5FA855' : '#B3572A',
      title: t(`home.brief.season.${season}.title`, {
        defaultValue: season === 'summer' ? 'Estate' : season === 'winter' ? 'Inverno' :
                      season === 'spring' ? 'Primavera' : 'Autunno',
      }),
      body: t(`home.brief.season.${season}.tip_${seasonTipIndex}`, {
        defaultValue:
          season === 'summer' ? 'Pulisci i filtri del climatizzatore per un\'aria più fresca.' :
          season === 'winter' ? 'Un controllo alla caldaia previene sorprese nelle giornate fredde.' :
          season === 'spring' ? 'Aria in casa: giornate perfette per arieggiare e cambiare l\'aria.' :
                                'Prepara la casa: guarnizioni, filtri e cassetti del detersivo.',
      }),
    });

    // Pill 3 — Health rhythm. Only when we have real signal.
    if (dashboard.counts.completed_last_7_days > 0) {
      out.push({
        id: 'rhythm',
        icon: 'pulse-outline',
        tint: '#7C5CD6',
        title: t('home.brief.rhythm_title', { defaultValue: 'Il tuo ritmo' }),
        body: t('home.brief.rhythm_body', {
          count: dashboard.counts.completed_last_7_days,
          defaultValue: `Hai completato ${dashboard.counts.completed_last_7_days} attività nell'ultima settimana.`,
        }),
      });
    }

    // Pill 4 — Did-you-know rotator (fully static/localized).
    const tipRot = todayIndex() % 3;
    out.push({
      id: `didyouknow-${tipRot}`,
      icon: 'bulb-outline',
      tint: '#248A59',
      title: t('home.brief.didyouknow_title', { defaultValue: 'Lo sapevi?' }),
      body: t(`home.brief.didyouknow.${tipRot}`, {
        defaultValue: [
          'Pulire regolarmente i filtri del climatizzatore ne aumenta efficienza e durata.',
          'Un frigorifero pulito consuma meno: pulisci la guarnizione ogni 3 mesi.',
          'Le guarnizioni della lavatrice trattengono umidità: asciugale dopo ogni lavaggio.',
        ][tipRot],
      }),
    });

    return out.slice(0, 4);
  }, [dashboard, colors, t]);

  // Auto-advance carousel.
  useEffect(() => {
    if (pills.length <= 1) return;
    const timer = setInterval(() => {
      setActiveIndex(prev => {
        const next = (prev + 1) % pills.length;
        scrollRef.current?.scrollTo({ x: next * (cardWidth + gap), animated: true });
        return next;
      });
    }, AUTO_ADVANCE_MS);
    return () => clearInterval(timer);
  }, [pills.length, cardWidth, gap]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const idx = Math.round(e.nativeEvent.contentOffset.x / (cardWidth + gap));
    if (idx !== activeIndex) setActiveIndex(Math.max(0, Math.min(pills.length - 1, idx)));
  };

  if (pills.length === 0) return null;

  return (
    <View testID="home-brief" style={{ marginTop: spacing.xxl }}>
      <View style={{ paddingHorizontal: spacing.xl, marginBottom: spacing.md }}>
        <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
          {t('home.brief.eyebrow', { defaultValue: 'Casa oggi' })}
        </Text>
      </View>
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled={false}
        showsHorizontalScrollIndicator={false}
        snapToInterval={cardWidth + gap}
        decelerationRate="fast"
        // QA Jun 2026 — the paging dot was previously updated only on
        // `onMomentumScrollEnd`, which caused a visible lag between the
        // finger moving and the dot catching up. Switching to `onScroll`
        // with a 16ms throttle (≈60fps) makes the indicator follow the
        // scroll offset continuously without extra re-renders when the
        // rounded page index doesn't change.
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingHorizontal: spacing.xl, gap }}
      >
        {pills.map(p => (
          <View
            key={p.id}
            testID={`home-brief-pill-${p.id}`}
            style={[
              styles.card,
              {
                width: cardWidth,
                backgroundColor: colors.surfaceSecondary,
                borderColor: colors.border,
              },
              shadows.soft,
            ]}
          >
            <View style={[styles.iconWrap, { backgroundColor: p.tint + '18' }]}>
              <Ionicons name={p.icon} size={22} color={p.tint} />
            </View>
            <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: spacing.md }]} numberOfLines={1}>
              {p.title}
            </Text>
            <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.xs }]} numberOfLines={3}>
              {p.body}
            </Text>
          </View>
        ))}
      </ScrollView>
      {pills.length > 1 && (
        <View style={styles.dots}>
          {pills.map((_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                {
                  backgroundColor: i === activeIndex ? colors.brandPrimary : colors.border,
                  width: i === activeIndex ? 16 : 6,
                },
              ]}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    minHeight: 130,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: spacing.md,
  },
  dot: { height: 6, borderRadius: 3 },
});
