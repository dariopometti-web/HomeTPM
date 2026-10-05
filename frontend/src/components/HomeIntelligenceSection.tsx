/**
 * HomeIntelligenceSection — Phase 3 (Nov 2026, HomeTPM 1.1).
 *
 * The section that lives under the HomeIntelligenceHero and renders:
 *   - secondary insights as compact cards
 *   - an interactive bottom-sheet when the primary insight asks a question
 *   - a Premium teaser for Free users (visual blur + "Discover Premium" CTA)
 *   - a soft empty state when there is literally nothing to say
 *
 * Insight ≠ Suggestion ≠ Task — this component NEVER creates a Task
 * directly: the user either answers (yes / no / dont_remember / later) and,
 * if they say "No, schedule it", we route them to the existing Suggestion→Task
 * flow (`/suggestions`), and if they say "Yes", we may offer them a
 * baseline-when prompt. We NEVER create a fake completion.
 */
import React, {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useState,
} from 'react';
import {
  View, Text, Pressable, StyleSheet, Modal, ScrollView, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';
import { BlurView } from 'expo-blur';
import { useRouter } from 'expo-router';

import { HomeTPM, type HomeInsight, type HomeInsightAnswerChoice } from '@/src/api';
import { useTheme } from '@/src/theme-context';
import { spacing, radius, typography } from '@/src/theme';
import { useSubscription } from '@/src/subscription-context';
import { storage } from '@/src/utils/storage';
import { sanitizeInsightCopy } from '@/src/utils/sanitizePresentation';

// FASE 5 — key read on mount to open an Insight sheet after a push tap.
// Must match the key used in app/_layout.tsx (`PENDING_INSIGHT_KEY`).
const PENDING_INSIGHT_STORAGE_KEY = 'homeflow.push.pending_insight_id';

type Props = {
  primary: HomeInsight | null;
  secondary: HomeInsight[];
  onChanged: () => void;                              // refetch upstream
};

// Imperative handle so parents (e.g. HomeIntelligenceHero's onPress on the
// Home screen) can request opening the primary Insight sheet without having
// to lift all the sheet state up. HARDENING PASS 2 (June 2026) — fixes the
// dead "Vedi attività / Rispondi" CTA on the Hero when a primary insight
// was present. Before this fix the Hero's onPress was a no-op lambda, so
// nothing happened on tap.
export type HomeIntelligenceSectionHandle = {
  openPrimary: () => void;
};

function renderInsightCopy(it: HomeInsight, t: (k: string, v?: any) => string, lang: string | undefined) {
  const aiTitle = (it.body_vars as any)?.ai_title;
  const aiBody = (it.body_vars as any)?.ai_body;
  let rawTitle: string;
  let rawBody: string;
  if (it.source === 'ai' && (aiTitle || aiBody)) {
    rawTitle = String(aiTitle || '');
    rawBody = String(aiBody || '');
  } else {
    // HARDENING PASS 3 (Jun 2026) — A2/A3 structural leak-guard.
    // The backend now emits pre-composed `headline` + `sub` strings for the
    // appliance_missing_brand rule (and will do so for future rules too) so
    // the UI never has to compose preposition+article+noun. If those slots
    // are present we use them verbatim, bypassing the i18n template entirely
    // — this guarantees that stale/legacy `category` fields can NEVER leak
    // raw category keys like "ac" or broken grammar like "di del tuo".
    const bv: any = it.body_vars || {};
    if (bv.headline || bv.sub) {
      rawTitle = t(it.title_key, bv);
      const parts: string[] = [];
      if (bv.headline) parts.push(String(bv.headline));
      if (bv.sub) parts.push(String(bv.sub));
      rawBody = parts.join(' ').trim();
    } else {
      // Legacy pathway (deprecated — kept until all stored insights refresh).
      rawTitle = t(it.title_key, it.body_vars || {});
      rawBody = t(it.body_key, it.body_vars || {});
    }
  }
  // Final presentation sanitizer — strips any `{{token}}` that leaked
  // through i18n and upgrades raw appliance slugs ("ac", "washer") to
  // localized nouns. Protects us from legacy Mongo rows without a
  // destructive migration.
  const cleaned = sanitizeInsightCopy({
    title: rawTitle,
    body: rawBody,
    body_vars: it.body_vars || null,
    lang,
    fallbacks: { title: '', body: '' },
  });
  return { title: cleaned.title, body: cleaned.body };
}

export default forwardRef<HomeIntelligenceSectionHandle, Props>(function HomeIntelligenceSection(
  { primary, secondary, onChanged }: Props,
  ref,
) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const sub = useSubscription();
  const isPremium = sub?.isPremium === true;

  const [openId, setOpenId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Imperative API for the Hero CTA. Opens the primary insight sheet if a
  // primary exists; otherwise, falls back to the first secondary insight.
  // No-op when the Section has nothing to show (Hero should route to
  // /(tabs)/tasks in that case — handled on the Home screen).
  useImperativeHandle(ref, () => ({
    openPrimary: () => {
      if (primary?.id) {
        setOpenId(primary.id);
      } else if (secondary.length > 0) {
        setOpenId(secondary[0].id);
      }
    },
  }), [primary, secondary]);

  const openInsight = useMemo<HomeInsight | null>(() => {
    if (!openId) return null;
    if (primary?.id === openId) return primary;
    return secondary.find((i) => i.id === openId) || null;
  }, [openId, primary, secondary]);

  const openSheet = useCallback((id: string) => {
    Haptics.selectionAsync();
    setOpenId(id);
  }, []);
  const closeSheet = useCallback(() => setOpenId(null), []);

  // FASE 5 — if the app was launched from a push notification tap, the
  // deep-link handler stored the target insight id. Open the matching
  // sheet as soon as the Insight list hydrates. We clear the key in a
  // single pass so a second navigation doesn't re-open it.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pending = await storage.getItem<string>(PENDING_INSIGHT_STORAGE_KEY, '');
        if (!pending || cancelled) return;
        const match = primary?.id === pending ? primary : secondary.find((i) => i.id === pending);
        if (match) {
          setOpenId(match.id);
          try { await storage.removeItem(PENDING_INSIGHT_STORAGE_KEY); } catch {}
        }
      } catch { /* silent */ }
    })();
    return () => { cancelled = true; };
  }, [primary, secondary]);

  const submit = useCallback(async (choice: HomeInsightAnswerChoice, followup?: Record<string, any>) => {
    if (!openInsight) return;
    setSubmitting(true);
    try {
      await HomeTPM.intelligenceAnswer(openInsight.id, choice, followup);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setOpenId(null);
      onChanged();
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setSubmitting(false);
    }
  }, [openInsight, onChanged]);

  const dismiss = useCallback(async (id: string) => {
    Haptics.selectionAsync();
    try {
      await HomeTPM.intelligenceDismiss(id);
      onChanged();
    } catch { /* non-fatal */ }
  }, [onChanged]);

  // ---- Premium teaser for Free users ------------------------------------
  // We still SHOW deterministic rule insights to Free users (they're not AI
  // costs — only the AI-sourced ones are gated). The teaser is purely a
  // discovery nudge when the Hero is in a calm state and we have no insights.
  const showPremiumTeaser = !isPremium && (secondary.length === 0 && primary == null);

  // ---- Empty state ------------------------------------------------------
  if (!primary && secondary.length === 0 && !showPremiumTeaser) {
    return (
      <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.md }}>
        <View style={[styles.emptyState, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <Ionicons name="leaf-outline" size={18} color={colors.brandPrimary} />
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginLeft: 8 }]}>
            {t('home_intelligence.section.empty')}
          </Text>
        </View>
      </View>
    );
  }

  if (showPremiumTeaser) {
    return (
      <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
        <View style={[styles.teaserWrap, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
          <BlurView intensity={30} tint="light" style={StyleSheet.absoluteFill} />
          <View style={styles.teaserInner}>
            <Ionicons name="sparkles" size={18} color={colors.brandPrimary} />
            <Text style={[typography.subtitle, { color: colors.onSurface, marginTop: 6 }]}>
              {t('home_intelligence.teaser.title')}
            </Text>
            <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: 4 }]}>
              {t('home_intelligence.teaser.body')}
            </Text>
            <Pressable
              onPress={() => { Haptics.selectionAsync(); router.push('/premium'); }}
              style={[styles.teaserCta, { backgroundColor: colors.brandPrimary }]}
            >
              <Text style={{ color: colors.onBrandPrimary, fontWeight: '600' }}>
                {t('home_intelligence.teaser.cta')}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <>
      {secondary.length > 0 && (() => {
        // REGRESSION FIX (Jun 2026, P1-A + section 8 of the brief) —
        // Suppress blank/empty-content cards defensively. A legacy
        // Mongo row persisted by an older engine version may carry
        // body = "{{headline}} {{sub}}" with body_vars that don't
        // contain `headline`/`sub`; after sanitization title+body
        // collapse to "". The parent View would still render its
        // padding and the eyebrow, leaving a visually "empty card
        // container" below Home Intelligence. We pre-compute the
        // sanitized copy per insight and ONLY render the section (and
        // only the specific cards) that have truly meaningful
        // visible content. If every secondary insight sanitizes to
        // empty, the whole section is omitted — no padding, no margin,
        // no eyebrow, no reserved vertical space.
        const renderable = secondary
          .map((it) => ({ it, copy: renderInsightCopy(it, t, i18n?.language) }))
          .filter(({ copy }) => {
            const safeTitle = (copy.title || '').trim();
            const safeBody = (copy.body || '').trim();
            return safeTitle.length > 0 || safeBody.length > 0;
          });
        if (renderable.length === 0) return null;
        return (
          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.sm }]}>
              {t('home_intelligence.section.title')}
            </Text>
            {renderable.map(({ it, copy }) => {
              const title = copy.title;
              const body = copy.body;
              const isQuestion = it.recommended_action?.type === 'ask_user';
              return (
                <Pressable
                  key={it.id}
                  onPress={() => openSheet(it.id)}
                  style={({ pressed }) => [
                    styles.insightCard,
                    { backgroundColor: colors.surface, borderColor: colors.divider, opacity: pressed ? 0.92 : 1 },
                  ]}
                  testID={`insight-card-${it.reason_code}`}
                >
                  <View style={styles.insightHeader}>
                    <Ionicons
                      name={isQuestion ? 'help-circle-outline' : 'eye-outline'}
                      size={16}
                      color={it.priority === 'high' ? (colors.warning || '#E89C3E') : colors.brandPrimary}
                    />
                    <Text
                      style={[typography.subtitle, { color: colors.onSurface, marginLeft: 8, flex: 1 }]}
                      numberOfLines={1}
                    >
                      {title}
                    </Text>
                    <Pressable
                      onPress={() => dismiss(it.id)}
                      hitSlop={10}
                      accessibilityLabel={t('home_intelligence.action.dismiss')}
                      testID={`insight-dismiss-${it.reason_code}`}
                    >
                      <Ionicons name="close" size={16} color={colors.onSurfaceTertiary} />
                    </Pressable>
                  </View>
                  {body ? (
                    <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: 4 }]} numberOfLines={3}>
                      {body}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        );
      })()}

      <InteractiveInsightSheet
        insight={openInsight}
        onClose={closeSheet}
        onSubmit={submit}
        onDismiss={(id) => { dismiss(id); setOpenId(null); }}
        submitting={submitting}
      />
    </>
  );
});

// ---------------------------------------------------------------------------
// Interactive Insight Sheet — bottom sheet with Y/N/Dont-remember/Later.
// On "Yes" asks optional "when approx" baseline. On "No" offers to schedule
// a Suggestion→Task (never auto-creates).
// ---------------------------------------------------------------------------

type SheetProps = {
  insight: HomeInsight | null;
  onClose: () => void;
  onSubmit: (choice: HomeInsightAnswerChoice, followup?: Record<string, any>) => void;
  onDismiss: (id: string) => void;
  submitting: boolean;
};

function InteractiveInsightSheet({ insight, onClose, onSubmit, onDismiss, submitting }: SheetProps) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const [stage, setStage] = useState<'root' | 'when' | 'schedule'>('root');

  // Reset stage when insight changes.
  useEffect(() => { setStage('root'); }, [insight?.id]);

  if (!insight) {
    return null;
  }
  const { title, body } = renderInsightCopy(insight, t, i18n?.language);
  const actionType = insight.recommended_action?.type;
  const isQuestion = actionType === 'ask_user';
  // Phase 4.1 (Nov 2026) — Progressive Knowledge deep-link.
  // When the insight suggests enriching an appliance via AI Vision, surface
  // a dedicated primary CTA that routes to the Appliance Detail with the
  // Vision sheet pre-opened. We NEVER auto-start camera / AI call — the
  // user still has to tap "Take a photo" in the Vision sheet.
  const isVisionEnrichment = actionType === 'ai_vision_enrichment' && !!insight.appliance_id;

  const whenOptions: { key: string; label: string }[] = [
    { key: 'within_7d', label: t('home_intelligence.when.within_7d') },
    { key: 'within_30d', label: t('home_intelligence.when.within_30d') },
    { key: 'within_90d', label: t('home_intelligence.when.within_90d') },
    { key: 'over_90d', label: t('home_intelligence.when.over_90d') },
  ];

  return (
    <Modal
      visible={!!insight}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: colors.surface }]}>
        <View style={styles.handle} />
        <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
          <View style={{ paddingHorizontal: spacing.xl, paddingTop: spacing.md }}>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary, textTransform: 'uppercase', letterSpacing: 0.6 }]}>
              {t('home_intelligence.title')}
            </Text>
            <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.xs }]}>
              {title}
            </Text>
            <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
              {body}
            </Text>
          </View>

          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg, gap: spacing.sm }}>
            {stage === 'root' && isQuestion && (
              <>
                <SheetButton
                  variant="primary"
                  disabled={submitting}
                  label={t('home_intelligence.answer.yes')}
                  onPress={() => setStage('when')}
                  testID="insight-answer-yes"
                />
                <SheetButton
                  variant="secondary"
                  disabled={submitting}
                  label={t('home_intelligence.answer.no')}
                  onPress={() => setStage('schedule')}
                  testID="insight-answer-no"
                />
                <SheetButton
                  variant="ghost"
                  disabled={submitting}
                  label={t('home_intelligence.answer.dont_remember')}
                  onPress={() => onSubmit('dont_remember')}
                  testID="insight-answer-dont-remember"
                />
                <SheetButton
                  variant="ghost"
                  disabled={submitting}
                  label={t('home_intelligence.answer.later')}
                  onPress={() => onSubmit('later')}
                  testID="insight-answer-later"
                />
              </>
            )}

            {stage === 'root' && !isQuestion && !isVisionEnrichment && (
              <>
                <SheetButton
                  variant="primary"
                  disabled={submitting}
                  label={t('home_intelligence.answer.ok')}
                  onPress={() => onSubmit('ok')}
                  testID="insight-answer-ok"
                />
                <SheetButton
                  variant="ghost"
                  disabled={submitting}
                  label={t('home_intelligence.answer.later')}
                  onPress={() => onSubmit('later')}
                  testID="insight-answer-later"
                />
              </>
            )}

            {stage === 'root' && isVisionEnrichment && (
              <>
                <SheetButton
                  variant="primary"
                  disabled={submitting}
                  label={t('home_intelligence.answer.vision_enrich', { defaultValue: 'Snap the label' })}
                  onPress={() => {
                    // Phase 4.1 Progressive Knowledge handshake.
                    // Mark the insight as answered (choice=ok, followup
                    // records the user chose to enrich) and deep-link to
                    // the Appliance Detail with ?openVision=1. The sheet
                    // itself does NOT open the camera — the user must
                    // tap "Take a photo" in the Vision sheet.
                    onSubmit('ok', { route: 'ai_vision_enrichment' });
                    try {
                      router.push(`/appliance/${insight.appliance_id}?openVision=1`);
                    } catch { /* non-fatal */ }
                  }}
                  testID="insight-answer-vision"
                />
                <SheetButton
                  variant="ghost"
                  disabled={submitting}
                  label={t('home_intelligence.answer.later')}
                  onPress={() => onSubmit('later')}
                  testID="insight-answer-later"
                />
              </>
            )}

            {stage === 'when' && (
              <>
                <Text style={[typography.subtitle, { color: colors.onSurface, marginBottom: 8 }]}>
                  {t('home_intelligence.when.question')}
                </Text>
                {whenOptions.map((opt) => (
                  <SheetButton
                    key={opt.key}
                    variant="secondary"
                    disabled={submitting}
                    label={opt.label}
                    onPress={() => onSubmit('yes', { when_approx: opt.key })}
                    testID={`insight-when-${opt.key}`}
                  />
                ))}
                <SheetButton
                  variant="ghost"
                  disabled={submitting}
                  label={t('home_intelligence.when.skip')}
                  onPress={() => onSubmit('yes')}
                  testID="insight-when-skip"
                />
              </>
            )}

            {stage === 'schedule' && (
              <>
                <Text style={[typography.subtitle, { color: colors.onSurface, marginBottom: 8 }]}>
                  {t('home_intelligence.schedule.question')}
                </Text>
                <SheetButton
                  variant="primary"
                  disabled={submitting}
                  label={t('home_intelligence.schedule.go_to_suggestions')}
                  onPress={() => {
                    // Record the "no, but schedule" answer first; the backend
                    // will mark the insight as answered with the followup payload.
                    onSubmit('no', { route: 'schedule' });
                    // Phase 3.1 routing — route to the most specific place
                    // where the Suggestion→Task flow is available, in order
                    // of preference. HomeTPM NEVER converts an Insight directly
                    // into a Task — the user still has to tap "Schedule" on the
                    // Suggestion card at the destination.
                    try {
                      if (insight.appliance_id) {
                        // Appliance detail renders maintenance suggestions
                        // specific to that appliance → best deep-link.
                        router.push(`/appliance/${insight.appliance_id}`);
                      } else if (insight.room_id) {
                        router.push(`/room/${insight.room_id}`);
                      } else {
                        // Fallback: the Home has the global SmartSuggestionsBlock.
                        router.push('/(tabs)/home');
                      }
                    } catch { /* non-fatal */ }
                  }}
                  testID="insight-schedule-go"
                />
                <SheetButton
                  variant="ghost"
                  disabled={submitting}
                  label={t('home_intelligence.schedule.not_now')}
                  onPress={() => onSubmit('no')}
                  testID="insight-schedule-skip"
                />
              </>
            )}
          </View>

          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg, flexDirection: 'row', justifyContent: 'space-between' }}>
            <Pressable onPress={() => onDismiss(insight.id)} hitSlop={10}>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13 }}>
                {t('home_intelligence.action.dismiss_forever')}
              </Text>
            </Pressable>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13 }}>
                {t('common.close')}
              </Text>
            </Pressable>
          </View>

          {submitting && (
            <View style={styles.sheetSpinner}>
              <ActivityIndicator color={colors.brandPrimary} />
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

function SheetButton({
  variant, label, onPress, disabled, testID,
}: {
  variant: 'primary' | 'secondary' | 'ghost';
  label: string; onPress: () => void; disabled?: boolean; testID?: string;
}) {
  const { colors } = useTheme();
  const bg =
    variant === 'primary' ? colors.brandPrimary :
    variant === 'secondary' ? colors.surfaceSecondary :
    'transparent';
  const fg =
    variant === 'primary' ? colors.onBrandPrimary :
    variant === 'secondary' ? colors.onSurface :
    colors.onSurfaceSecondary;
  const borderColor =
    variant === 'secondary' ? colors.divider :
    'transparent';
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.sheetBtn,
        { backgroundColor: bg, borderColor, opacity: pressed ? 0.88 : disabled ? 0.6 : 1 },
      ]}
      testID={testID}
    >
      <Text style={{ color: fg, fontWeight: '600', fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  insightCard: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 10,
  },
  insightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  emptyState: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  teaserWrap: {
    borderWidth: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
    minHeight: 128,
  },
  teaserInner: {
    padding: spacing.lg,
  },
  teaserCta: {
    marginTop: 12,
    alignSelf: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  backdrop: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  sheet: {
    position: 'absolute',
    bottom: 0, left: 0, right: 0,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: 10,
    maxHeight: '85%',
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D0D0D0',
    marginBottom: 8,
  },
  sheetBtn: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetSpinner: {
    marginTop: spacing.md,
    alignItems: 'center',
  },
});
