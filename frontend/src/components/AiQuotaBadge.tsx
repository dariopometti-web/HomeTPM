/**
 * AiQuotaBadge — discreet monthly AI usage indicator.
 *
 * Displays a small progress hint in Settings / Premium screens. NEVER shows
 * USD, token counts, or internal details — only the human-friendly count
 * (`used / limit`) plus a reset date.
 *
 * States:
 *   - normal: "42 / 300 · Si rinnovano il 1 ott"
 *   - near-limit (≥80%): amber tint + "near_limit" warning
 *   - exhausted (used == limit): red tint + full exhausted_body
 *
 * The badge lives silently: no toast, no modal. It's the caller's job to
 * decide where to render it. The exhausted message is surfaced by any
 * screen that catches a 429 quota_exceeded response.
 */
import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { HomeTPM } from '@/src/api';
import { useTheme } from '@/src/theme-context';
import { spacing, radius, typography } from '@/src/theme';

type Quota = Awaited<ReturnType<typeof HomeTPM.aiQuota>>;

// Nov 2026 · 1.1 — visibility policy: only Free users see the counter.
// Premium users hit an INTERNAL fair-use ceiling that must not be surfaced.
// Backend `/api/ai/quota` now returns `visible: true|false` to drive this.
function isVisiblePolicy(q: Quota): boolean {
  const v = (q as any)?.visible;
  if (typeof v === 'boolean') return v;
  // Fallback for older backends: infer from tier.
  return String(q.tier || 'free').toLowerCase() === 'free';
}

function formatDate(iso: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
      .format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function AiQuotaBadge({ testID = 'ai-quota-badge' }: { testID?: string }) {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const [q, setQ] = useState<Quota | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await HomeTPM.aiQuota();
      setQ(data);
    } catch {
      // Silently ignore — this is a discrete indicator, not a blocker.
      // If the endpoint is unreachable we just don't render.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  if (loading && !q) {
    return (
      <View style={[styles.wrap, { backgroundColor: colors.surfaceSecondary }]} testID={testID}>
        <ActivityIndicator size="small" color={colors.brandPrimary} />
      </View>
    );
  }
  if (!q) return null;
  // Premium fair-use ceiling is INTERNAL — never render the badge for them.
  if (!isVisiblePolicy(q)) return null;

  const pct = q.limit > 0 ? Math.min(100, (q.used / q.limit) * 100) : 0;
  const exhausted = q.remaining <= 0;
  const nearLimit = !exhausted && pct >= 80;

  const tint = exhausted ? colors.error
             : nearLimit ? colors.warning
             : colors.brandPrimary;

  const resetLabel = formatDate(q.reset_at, i18n.language || 'en');

  return (
    <Pressable
      testID={testID}
      onPress={refresh}
      style={[styles.wrap, {
        backgroundColor: colors.surfaceSecondary,
        borderColor: exhausted ? colors.error + '40' : 'transparent',
        borderWidth: exhausted ? 1 : 0,
      }]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Ionicons
          name={exhausted ? 'alert-circle-outline' : 'sparkles-outline'}
          size={16}
          color={tint}
        />
        <Text style={[typography.caption, { color: colors.onSurface, fontWeight: '700' }]}>
          {t('ai_quota.title')}
        </Text>
      </View>
      <View style={styles.trackWrap}>
        <View style={[styles.track, { backgroundColor: colors.border }]}>
          <View style={[styles.fill, {
            width: `${pct}%`, backgroundColor: tint,
          }]} />
        </View>
      </View>
      <Text style={[typography.caption, { color: colors.onSurfaceSecondary }]}>
        {t('ai_quota.used_of', { used: q.used, limit: q.limit })} · {t('ai_quota.reset_hint', { date: resetLabel })}
      </Text>
      {exhausted ? (
        <Text
          testID={`${testID}-exhausted`}
          style={[typography.caption, { color: colors.error, marginTop: 4 }]}
        >
          {t('ai_quota.exhausted_body', { date: resetLabel })}
        </Text>
      ) : nearLimit ? (
        <Text
          testID={`${testID}-near`}
          style={[typography.caption, { color: colors.warning, marginTop: 4 }]}
        >
          {t('ai_quota.near_limit')}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    padding: spacing.md,
    borderRadius: radius.md,
    marginVertical: spacing.sm,
  },
  trackWrap: {
    marginTop: spacing.sm,
    marginBottom: 4,
  },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  fill: {
    height: 6,
    borderRadius: 3,
  },
});
