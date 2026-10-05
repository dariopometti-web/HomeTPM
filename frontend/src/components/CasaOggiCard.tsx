/**
 * CasaOggiCard — Phase 2 / Blocco 2 (HARDENING PASS 3, Jun 2026)
 *
 * Single-slot surface that renders at most ONE "Daily Action" picked by
 * the backend resolver `/api/home/today`. The resolver is deterministic
 * and REUSES the existing rules engine, so this card never duplicates
 * weather/seasonal/observation insights.
 *
 * Contract (see /app/backend/intelligence_engine.py :: select_daily_action):
 *   - All strings are pre-localized by the backend (no template math).
 *   - CTA label is contextual: "Inizia · ~5 min" / "Rispondi" / "Controlla"
 *     / "Scopri" / "Vedi cosa c'è oggi" depending on family.
 *   - "nothing" is a valid, honest state — the card still renders a soft
 *     line, never a cheerleading message.
 *   - Dismiss is best-effort client-side only: hiding the card locally is
 *     fine because the resolver will rerun next time and may pick a
 *     different action.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/src/theme-context';
import { typography, spacing, radius, elevation } from '@/src/theme';
import { HomeTPM, type DailyAction } from '@/src/api';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';
import type { NucleusOrigin } from '@/src/components/HomeIntelligenceHero';
import { sanitizePresentationText, normalizeLang } from '@/src/utils/sanitizePresentation';

const FAMILY_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  safety: 'alert-circle-outline',
  important_maintenance: 'construct-outline',
  weather: 'rainy-outline',
  quick_action: 'flash-outline',
  check: 'eye-outline',
  optimize: 'leaf-outline',
  progressive_knowledge: 'help-circle-outline',
  discover: 'sparkles-outline',
  nothing: 'home-outline',
};

type Props = {
  reloadKey?: number;
  /** When provided, "open Home Intelligence" CTAs trigger the inline
   * Presence layer on the Home instead of a legacy navigation. The
   * card's own View ref is used to compute the origin so the nucleus
   * expands from this card, not from the Hero's orbital graphic. */
  onOpenPresence?: (origin: NucleusOrigin) => void;
};

export default function CasaOggiCard({ reloadKey, onOpenPresence }: Props) {
  const { colors } = useTheme();
  const router = useRouter();
  const { i18n } = useTranslation();
  const [data, setData] = useState<DailyAction | null>(null);
  const [loading, setLoading] = useState(true);
  const cardRef = useRef<View | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await HomeTPM.homeToday();
      setData(d);
    } catch {
      // Graceful: Home never breaks on this card.
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, reloadKey]);

  const openPresenceFromCard = useCallback(() => {
    if (!onOpenPresence || !cardRef.current) {
      // Legacy fallback: do nothing to avoid pushing a dead route.
      return;
    }
    cardRef.current.measureInWindow((x, y, w, h) => {
      // Approximate origin at the right-center of the Casa Oggi card —
      // feels natural because the nucleus visually "escapes" from the
      // card the user just tapped.
      const size = Math.min(w, h) || 120;
      onOpenPresence({ x: x + w * 0.78, y: y + h / 2, size: Math.min(140, size) });
    });
  }, [onOpenPresence]);

  // Loading placeholder keeps a stable height to prevent layout shifts
  // (same discipline as Pass 2 WeatherAdviceBlock fix).
  if (loading) {
    return (
      <View style={[styles.card, { backgroundColor: colors.surfaceSecondary, minHeight: 112 }]}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  if (!data) return null; // transient error — hide silently, resolver retries next focus

  const icon = FAMILY_ICON[data.family] || 'home-outline';
  const isNothing = data.family === 'nothing';

  // FINAL PRESENTATION SAFETY NET (Jun 2026) — Even though the backend
  // resolver already composes `title`/`subtitle` with pre-localized
  // strings, legacy drafts persisted by older engine versions can
  // surface in the next render tick when the resolver falls back on a
  // stale weather/check draft. The sanitizer silently strips any
  // `{{token}}` and promotes raw category slugs to their localized
  // noun before text reaches `<Text>`.
  const uiLang = normalizeLang(i18n?.language || undefined);
  const safeTitle = sanitizePresentationText(data.title, { lang: uiLang }) || data.title;
  const safeSubtitle = sanitizePresentationText(data.subtitle, { lang: uiLang }) || data.subtitle;
  const safeCta = sanitizePresentationText(data.cta_label, { lang: uiLang }) || data.cta_label;

  const onPressCta = () => {
    try { Haptics.selectionAsync(); } catch {}
    const act = data?.cta_action;
    if (!act || !act.type || act.type === 'none') return;
    if (act.type === 'open_task' && act.target_id) {
      router.push(`/task/${act.target_id}`);
    } else if (act.type === 'open_appliance' && act.target_id) {
      router.push(`/appliance/${act.target_id}`);
    } else if (act.type === 'open_knowledge_question' && act.target_id) {
      router.push(`/intelligence/question/${act.target_id}`);
    } else if (act.type === 'open_intelligence') {
      // PRESENCE (Jun 2026): open the Home Intelligence presence layer
      // inline on the Home — no page navigation. Legacy `router.push`
      // kept as fallback only if the parent did not wire the callback.
      openPresenceFromCard();
    } else if (act.type === 'open_insight') {
      openPresenceFromCard();
    }
  };

  return (
    <View ref={cardRef} collapsable={false} style={[styles.card, { backgroundColor: colors.surfaceSecondary }]} testID="casa-oggi-card">
      <View style={styles.headerRow}>
        <View style={[styles.iconWrap, { backgroundColor: colors.brandPrimary + '18' }]}>
          <Ionicons name={icon} size={18} color={colors.brandPrimary} />
        </View>
        <Text style={[typography.caption, { color: colors.onSurfaceTertiary, letterSpacing: 0.6 }]}>
          {safeTitle.toUpperCase()}
        </Text>
      </View>

      <Text style={[typography.body, { color: colors.onSurface, marginTop: spacing.sm, lineHeight: 20 }]}>
        {safeSubtitle}
      </Text>

      {!isNothing && (
        <Pressable
          onPress={onPressCta}
          style={({ pressed }) => [
            styles.cta,
            {
              backgroundColor: colors.brandPrimary,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
          testID="casa-oggi-cta"
        >
          <Text style={[typography.button, { color: colors.onBrandPrimary }]}>{safeCta}</Text>
          <Ionicons name="arrow-forward" size={16} color={colors.onBrandPrimary} />
        </Pressable>
      )}

      {isNothing && (
        <Pressable
          onPress={openPresenceFromCard}
          style={({ pressed }) => [
            styles.ctaGhost,
            { borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
          ]}
          testID="casa-oggi-cta-ghost"
        >
          <Text style={[typography.button, { color: colors.onSurface }]}>{safeCta}</Text>
          <Ionicons name="arrow-forward" size={16} color={colors.onSurface} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    minHeight: 112,
    ...elevation.card,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  iconWrap: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  cta: {
    marginTop: spacing.md,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 12, borderRadius: radius.md,
  },
  ctaGhost: {
    marginTop: spacing.md,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 11, borderRadius: radius.md,
    borderWidth: 1,
  },
});
