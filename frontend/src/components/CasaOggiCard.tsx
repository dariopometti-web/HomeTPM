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

// ─── i18n PRIMARY ROUTING (Jun 2026) ─────────────────────────────────────
// Reason codes whose backend subtitle is composed as
//    "<prefix> {task_name} <suffix>"
// where `task_name` is the raw DB task name (potentially stored in
// English from an EN-seeded onboarding). For these codes we re-compose
// the subtitle from scratch using:
//    stable preset key  →  presets.{tasks|maintenance}.<key>.name
//    then                 →  home.today_card.<reason>.subtitle
//
// NOTE (Nov 2026): the namespace was renamed from `home.today` →
// `home.today_card` because `home.today` is a scalar section label
// ("Casa oggi"/"Today"/"Hoy"/...) used elsewhere in the Home. Keeping
// it as a namespace broke the IT/EN renderer with the warning
// "KEY 'HOME.TODAY (IT)' RETURNED AN OBJECT INSTEAD OF STRING".
//
// This is the PRIMARY localization path. `localizeDynamicText`
// (via `sanitizePresentationText`) remains ONLY as a fallback for
// legacy rows that have no `source_task_key` or whose key is unknown
// to the current i18n JSON. We never guess — unknown keys fall
// through to the sanitizer, which pass-through if nothing matches.
const DAILY_PRESET_TEMPLATES: Record<string, string> = {
  'daily.overdue_core': 'home.today_card.overdue_core.subtitle',
  'daily.core_imminent': 'home.today_card.core_imminent.subtitle',
  'daily.quick_action': 'home.today_card.quick_action.subtitle',
};
const DAILY_TITLE_TEMPLATES: Record<string, string> = {
  'daily.overdue_core': 'home.today_card.overdue_core.title',
  'daily.core_imminent': 'home.today_card.core_imminent.title',
  'daily.quick_action': 'home.today_card.quick_action.title',
};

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
  const { t, i18n } = useTranslation();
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

  // i18n PRIMARY ROUTING (Jun 2026) — resolve the localized task name
  // from the stable preset key. Tries both `presets.tasks.<key>.name`
  // and `presets.maintenance.<key>.name` because the two preset trees
  // don't share namespaces (a key like `empty_robot_bin` only exists
  // under `presets.maintenance`). Returns null if neither matches so
  // the caller can fall through to the sanitizer.
  const resolvePresetTaskName = useCallback((key?: string | null): string | null => {
    const k = (key || '').trim();
    if (!k) return null;
    for (const section of ['presets.tasks', 'presets.maintenance']) {
      const path = `${section}.${k}.name`;
      // i18next's `exists()` is synchronous and does not fire a missing-key
      // warning — safe to call on an unknown key.
      if (i18n.exists(path)) {
        const translated = t(path);
        if (typeof translated === 'string' && translated.trim() && translated !== path) {
          return translated;
        }
      }
    }
    return null;
  }, [i18n, t]);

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

  // ─── i18n PRIMARY ROUTING ────────────────────────────────────────────
  // When the backend's reason_code maps to a known template AND we
  // have a stable preset key, re-compose both title and subtitle
  // from the IT/EN i18n JSON. This is the authoritative localization
  // path for KNOWN presets. Dynamic/legacy fallback via the sanitizer
  // runs only when `resolvedTaskName` is null (unknown preset).
  let primaryTitle: string | null = null;
  let primarySubtitle: string | null = null;
  if (data.reason_code && data.source_task_key) {
    const titleKey = DAILY_TITLE_TEMPLATES[data.reason_code];
    const subKey = DAILY_PRESET_TEMPLATES[data.reason_code];
    const taskName = resolvePresetTaskName(data.source_task_key);
    if (taskName && titleKey && subKey && i18n.exists(titleKey) && i18n.exists(subKey)) {
      primaryTitle = String(t(titleKey));
      primarySubtitle = String(t(subKey, { task_name: taskName }));
    }
  }

  const safeTitle = primaryTitle
    ?? (sanitizePresentationText(data.title, { lang: uiLang }) || data.title);
  const safeSubtitle = primarySubtitle
    ?? (sanitizePresentationText(data.subtitle, { lang: uiLang }) || data.subtitle);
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
