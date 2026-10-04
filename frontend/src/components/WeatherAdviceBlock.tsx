import React, { useCallback, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Alert } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { useSubscription } from '@/src/subscription-context';
import { HomeTPM, WeatherPayload, AiTip, AiDailyAdviceResponse } from '@/src/api';
import TipDetailSheet from '@/src/components/TipDetailSheet';

// WMO codes → Ionicons name, so the card can render a nice glyph inline.
const WMO_TO_ICON: Record<number, keyof typeof import('@expo/vector-icons').Ionicons.glyphMap> = {
  0: 'sunny-outline', 1: 'partly-sunny-outline', 2: 'partly-sunny-outline', 3: 'cloud-outline',
  45: 'cloudy-outline', 48: 'cloudy-outline',
  51: 'rainy-outline', 53: 'rainy-outline', 55: 'rainy-outline',
  56: 'snow-outline', 57: 'snow-outline',
  61: 'rainy-outline', 63: 'rainy-outline', 65: 'rainy-outline',
  66: 'snow-outline', 67: 'snow-outline',
  71: 'snow-outline', 73: 'snow-outline', 75: 'snow-outline', 77: 'snow-outline',
  80: 'rainy-outline', 81: 'rainy-outline', 82: 'thunderstorm-outline',
  85: 'snow-outline', 86: 'snow-outline',
  95: 'thunderstorm-outline', 96: 'thunderstorm-outline', 99: 'thunderstorm-outline',
};

function codeToIcon(code?: number | null): keyof typeof import('@expo/vector-icons').Ionicons.glyphMap {
  if (code == null) return 'partly-sunny-outline';
  return WMO_TO_ICON[code] || 'partly-sunny-outline';
}

function aqiLabel(v?: number | null, t?: any): { label: string; color: string } {
  const n = v ?? -1;
  if (n < 0) return { label: '—', color: '#8E8E93' };
  if (n <= 20) return { label: t('weather.aqi_excellent'), color: '#34C759' };
  if (n <= 40) return { label: t('weather.aqi_good'), color: '#7BC950' };
  if (n <= 60) return { label: t('weather.aqi_moderate'), color: '#FFCC00' };
  if (n <= 80) return { label: t('weather.aqi_poor'), color: '#FF9500' };
  return { label: t('weather.aqi_bad'), color: '#FF3B30' };
}

// Human-readable relative time (compact, no external dep).
function relTime(iso: string | null | undefined, t: any): string {
  if (!iso) return '';
  const d = new Date(iso).getTime();
  if (isNaN(d)) return '';
  const diff = Math.max(0, (Date.now() - d) / 1000);
  if (diff < 60) return t('advice.just_now');
  if (diff < 3600) return t('advice.min_ago', { n: Math.floor(diff / 60) });
  if (diff < 86400) return t('advice.hr_ago', { n: Math.floor(diff / 3600) });
  return t('advice.d_ago', { n: Math.floor(diff / 86400) });
}

export default function WeatherAdviceBlock({ locationLabel }: { locationLabel?: string }) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { isPremium } = useSubscription();
  const [weather, setWeather] = useState<WeatherPayload | null>(null);
  // HARDENING PASS 2 (June 2026) — SWR stale-closure fix.
  // The old `load` useCallback captured `weather` from state via closure
  // AND listed it in deps. That caused two bugs:
  //   1. Infinite re-renders: every `setWeather(w)` recreated `load`,
  //      which `useFocusEffect` would re-run, which called `load` again…
  //   2. Stale decisions inside the same `load()` run: after reading the
  //      cache + `setWeather(cached)`, subsequent `if (!weather)` checks
  //      still saw the pre-update value (null) and either forced a loader
  //      or wiped visible data on error.
  // Fix: track "do we currently have a weather payload" via a ref that is
  // mutated synchronously whenever we set weather. Keep `weather` in state
  // for render, drop it from `load`'s deps.
  const weatherRef = useRef<WeatherPayload | null>(null);
  const [advice, setAdvice] = useState<AiDailyAdviceResponse | null>(null);
  const [loadingW, setLoadingW] = useState(true);
  const [loadingA, setLoadingA] = useState(true);
  const [refreshingA, setRefreshingA] = useState(false);
  const [errorW, setErrorW] = useState<string | null>(null);
  const [errorA, setErrorA] = useState<string | null>(null);
  const [selectedTip, setSelectedTip] = useState<AiTip | null>(null);
  const [busyTipId, setBusyTipId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const loadAdvice = useCallback(async (force = false) => {
    if (!isPremium) { setAdvice(null); setLoadingA(false); return; }
    try {
      if (force) setRefreshingA(true); else setLoadingA(true);
      setErrorA(null);
      const a = force
        ? await HomeTPM.aiDailyAdviceRefresh(i18n.language)
        : await HomeTPM.aiDailyAdvice(i18n.language);
      setAdvice(a);
    } catch (e: any) {
      // On refresh errors (rate-limit, network), keep the previously visible
      // advice — only reset on the *first* load so we still show a fallback UI.
      if (!force) setAdvice(null);
      const raw = e?.response?.data?.detail;
      const detail = typeof raw === 'string' ? raw : (raw?.code || 'advice_unavailable');
      setErrorA(detail);
      if (String(detail).startsWith('rate_limited')) {
        const parts = String(detail).split(':');
        const mins = Number(parts[1]) || 60;
        Alert.alert(t('advice.rate_limit_title'), t('advice.rate_limit_body', { n: mins }));
      }
    } finally {
      setLoadingA(false); setRefreshingA(false);
    }
  }, [isPremium, i18n.language, t]);

  const load = useCallback(async () => {
    // SWR strategy (Phase 1, Oct 2026 · "Meteo non disponibile" fix —
    // hardened Jun 2026 after TestFlight 161 report of weather card
    // disappearing on slow/failed networks).
    // 1. Read AsyncStorage cache immediately so the user sees the LAST good
    //    reading without any network wait. Dramatically reduces the "Meteo
    //    non disponibile" window on cold start / slow mobile networks.
    // 2. Then revalidate via /api/weather. On success → update + persist.
    // 3. On failure → KEEP the previous reading (DO NOT setWeather(null)).
    //    The decision is driven by `weatherRef.current`, mutated
    //    synchronously, so stale closures can't accidentally wipe the UI.
    // 4. The backend also serves last-known-good with _meta.stale=true;
    //    the UI shows a soft "updated Xmin ago" badge in that case.
    try {
      setErrorW(null);
      // --- Phase 1a: hydrate from local cache (instant UI) --------------
      try {
        const { storage } = await import('@/src/utils/storage');
        const cachedStr = await storage.getItem<string | null>('weather:v1', null);
        if (cachedStr) {
          const cached = JSON.parse(cachedStr) as { payload: WeatherPayload; fetched_at: number };
          if (cached && cached.payload) {
            const ageMs = Date.now() - (cached.fetched_at || 0);
            if (ageMs < 24 * 3600 * 1000) {
              const hydrated = { ...cached.payload, _meta: { stale: ageMs > 15 * 60 * 1000, fetched_at: Math.floor(cached.fetched_at / 1000) } } as any;
              setWeather(hydrated);
              weatherRef.current = hydrated;
              setLoadingW(false);
            }
          }
        }
      } catch { /* cache read failure non-fatal */ }
      // --- Phase 1b: revalidate from backend ---------------------------
      if (!weatherRef.current) setLoadingW(true);
      const w = await HomeTPM.weather(undefined, undefined, i18n.language);
      setWeather(w);
      weatherRef.current = w;
      // Persist for next cold start.
      try {
        const { storage } = await import('@/src/utils/storage');
        await storage.setItem('weather:v1', JSON.stringify({ payload: w, fetched_at: Date.now() }));
      } catch { /* persist failure non-fatal */ }
    } catch (e: any) {
      // CRITICAL: do NOT clear `weather` on a transient refresh error.
      // Set error ONLY when we have literally nothing to show (cold cache
      // + first fetch failed). Otherwise keep the previous reading and let
      // the "stale" badge communicate freshness.
      const detail = e?.response?.data?.detail || 'weather_unavailable';
      if (!weatherRef.current) {
        setErrorW(detail);
      }
      // else: silent — stale data stays on screen
    } finally { setLoadingW(false); }
    await loadAdvice(false);
  }, [i18n.language, loadAdvice]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const dismissTip = useCallback(async (tip: AiTip) => {
    if (!tip.tip_id) return;
    setBusyTipId(tip.tip_id);
    try {
      await HomeTPM.aiAdviceDismiss(tip.tip_id);
      // Optimistically remove from the local list.
      setAdvice(prev => prev ? { ...prev, tips: prev.tips.filter(x => x.tip_id !== tip.tip_id) } : prev);
      setSelectedTip(null);
    } catch {
      Alert.alert(t('common.retry'), t('advice.action_error'));
    } finally { setBusyTipId(null); }
  }, [t]);

  const toggleSave = useCallback(async (tip: AiTip) => {
    if (!tip.tip_id) return;
    const nextSaved = !tip.saved;
    setSavingId(tip.tip_id);
    // Optimistic
    setAdvice(prev => prev ? {
      ...prev,
      tips: prev.tips.map(x => x.tip_id === tip.tip_id ? { ...x, saved: nextSaved } : x),
    } : prev);
    setSelectedTip(prev => prev && prev.tip_id === tip.tip_id ? { ...prev, saved: nextSaved } : prev);
    try {
      await HomeTPM.aiAdviceSave(tip.tip_id, nextSaved);
    } catch {
      // Rollback on error
      setAdvice(prev => prev ? {
        ...prev,
        tips: prev.tips.map(x => x.tip_id === tip.tip_id ? { ...x, saved: !nextSaved } : x),
      } : prev);
      setSelectedTip(prev => prev && prev.tip_id === tip.tip_id ? { ...prev, saved: !nextSaved } : prev);
      Alert.alert(t('common.retry'), t('advice.action_error'));
    } finally { setSavingId(null); }
  }, [t]);

  // If no location is configured → invite user to Settings.
  if (errorW === 'no_location_configured') {
    return (
      <Pressable
        onPress={() => router.push('/settings')}
        style={[styles.card, { backgroundColor: colors.surfaceSecondary, alignItems: 'center', flexDirection: 'row', gap: spacing.md }]}
        testID="weather-empty-card"
      >
        <Ionicons name="location-outline" size={24} color={colors.brandPrimary} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.onSurface, fontWeight: '700' }}>{t('weather.set_location_title')}</Text>
          <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>{t('weather.set_location_sub')}</Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.onSurfaceTertiary} />
      </Pressable>
    );
  }

  const cur = weather?.current;
  const air = weather?.air;
  const aq = aqiLabel(air?.aqi_eu ?? air?.aqi_us, t);
  const tips = advice?.tips || [];

  return (
    <View testID="weather-advice-block">
      {/* Weather card */}
      <View style={[styles.weatherCard, { backgroundColor: colors.surfaceSecondary, minHeight: 112 }]}>
        {loadingW ? (
          // HARDENING PASS 2 (Jun 2026) — layout-shift fix. The loading
          // spinner used to collapse the card to its minimum padding
          // height (~40px) and then jump to ~112–180px when weather
          // resolved, producing the visible "Home shifts/jumps on cold
          // start" symptom. Pinning `minHeight` on the parent card
          // keeps the box stable while the data hydrates in place.
          <View style={{ minHeight: 72, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={colors.brandPrimary} />
          </View>
        ) : weather && cur ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <View style={[styles.weatherIconWrap, { backgroundColor: colors.brandPrimary + '18' }]}>
                <Ionicons name={codeToIcon(cur.code)} size={30} color={colors.brandPrimary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase', fontWeight: '700' }}>
                  {locationLabel || ''}
                </Text>
                <Text style={{ color: colors.onSurface, fontSize: 28, fontWeight: '700', letterSpacing: -0.5 }}>
                  {Math.round(cur.temp)}°
                </Text>
                <Text style={{ color: colors.onSurfaceSecondary, fontSize: 12 }}>
                  {t('weather.feels_like', { n: Math.round(cur.feels_like) })} · {t('weather.humidity', { n: Math.round(cur.humidity) })}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <View style={[styles.aqiPill, { backgroundColor: aq.color + '22', borderColor: aq.color }]}>
                  <Text style={{ color: aq.color, fontWeight: '700', fontSize: 11 }}>AQI · {aq.label}</Text>
                </View>
                <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, marginTop: 6 }}>
                  💨 {Math.round(cur.wind_kmh)} km/h
                </Text>
              </View>
            </View>

            {/* Next 4 days forecast */}
            {weather.daily && weather.daily.length > 1 && (
              <View style={styles.forecastRow}>
                {weather.daily.slice(1, 5).map((d) => {
                  const dt = new Date(d.date);
                  const wd = dt.toLocaleDateString(i18n.language, { weekday: 'short' });
                  return (
                    <View key={d.date} style={styles.forecastCell}>
                      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, fontWeight: '600' }}>{wd}</Text>
                      <Ionicons name={codeToIcon(d.code)} size={20} color={colors.onSurface} style={{ marginVertical: 4 }} />
                      <Text style={{ color: colors.onSurface, fontSize: 12, fontWeight: '600' }}>{Math.round(d.tmax)}°</Text>
                      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11 }}>{Math.round(d.tmin)}°</Text>
                    </View>
                  );
                })}
              </View>
            )}
          </>
        ) : (
          <Text style={{ color: colors.onSurfaceTertiary }}>{t('weather.error')}</Text>
        )}
      </View>

      {/* AI Advice horizontal cards — Premium-only. Free users see a teaser. */}
      {!isPremium ? (
        <Pressable
          testID="advice-premium-teaser"
          onPress={() => router.push('/premium')}
          style={[styles.weatherCard, {
            backgroundColor: colors.brandPrimary + '12',
            borderColor: colors.brandPrimary + '55',
            borderWidth: 1,
            marginTop: 0,
          }]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <View style={[styles.weatherIconWrap, { backgroundColor: colors.brandPrimary }]}>
              <Ionicons name="sparkles" size={24} color={colors.onBrandPrimary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.brandPrimary, fontSize: 10, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' }}>
                {t('advice.premium_pill')}
              </Text>
              <Text style={{ color: colors.onSurface, fontSize: 16, fontWeight: '700', marginTop: 2 }}>
                {t('advice.teaser_title')}
              </Text>
              <Text style={{ color: colors.onSurfaceSecondary, fontSize: 12, marginTop: 4, lineHeight: 17 }} numberOfLines={2}>
                {t('advice.teaser_body')}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.brandPrimary} />
          </View>
        </Pressable>
      ) : (
        // HARDENING PASS 3 (Jun 2026) — A8 ridondanza empty states.
        // Previously an EMPTY `Consigli di oggi` section rendered a
        // 100px card saying "Nessun consiglio disponibile", adding yet
        // another "nothing to do" surface alongside the Home Intelligence
        // empty state and the consolidated Weekly empty state. We now
        // hide the ENTIRE Advice section when premium users have zero
        // tips AND no error — the AI genuinely had nothing to say today,
        // which is a perfectly valid state and does not need a card to
        // announce itself. If an error is present (quota / provider down)
        // we DO surface the message so the user understands why.
        (tips.length > 0 || loadingA || errorA) ? (
        <>
          <View style={styles.adviceHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.adviceTitle, { color: colors.onSurface }]}>{t('advice.title')}</Text>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>
                {advice?.last_refresh_at
                  ? t('advice.updated_x', { when: relTime(advice.last_refresh_at, t) })
                  : t('advice.subtitle')}
              </Text>
            </View>
            <Pressable
              testID="advice-refresh"
              onPress={() => { Haptics.selectionAsync(); loadAdvice(true); }}
              disabled={refreshingA || loadingA}
              style={[styles.iconChip, { backgroundColor: colors.surfaceSecondary, opacity: (refreshingA || loadingA) ? 0.5 : 1 }]}
            >
              {refreshingA ? (
                <ActivityIndicator size="small" color={colors.brandPrimary} />
              ) : (
                <Ionicons name="refresh" size={16} color={colors.onSurface} />
              )}
            </Pressable>
            <Pressable
              onPress={() => router.push('/(tabs)/assistant')}
              style={[styles.chatPill, { backgroundColor: colors.brandPrimary }]}
              testID="open-chat-btn"
            >
              <Ionicons name="sparkles" size={14} color={colors.onBrandPrimary} />
              <Text style={{ color: colors.onBrandPrimary, fontSize: 12, fontWeight: '700', marginLeft: 4 }}>{t('advice.chat_cta')}</Text>
            </Pressable>
          </View>

          {loadingA ? (
            <View style={[styles.adviceCard, { backgroundColor: colors.surfaceSecondary, alignItems: 'center', justifyContent: 'center', minHeight: 140 }]}>
              <ActivityIndicator color={colors.brandPrimary} />
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 8 }}>{t('advice.generating')}</Text>
            </View>
          ) : tips.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: spacing.md, paddingRight: spacing.xl }}
              testID="advice-scroll"
            >
              {tips.map((tip, i) => {
                const prColor =
                  tip.priority === 'high' ? '#FF3B30' :
                  tip.priority === 'medium' ? '#FF9500' : colors.brandPrimary;
                return (
                  <Pressable
                    key={tip.tip_id || i}
                    testID={`tip-${i}`}
                    onPress={() => { Haptics.selectionAsync(); setSelectedTip(tip); }}
                    style={[styles.adviceCard, { backgroundColor: colors.surfaceSecondary, borderLeftColor: prColor }]}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                      <View style={[styles.tipIcon, { backgroundColor: prColor + '22' }]}>
                        <Ionicons name={(tip.icon as any) || 'sparkles-outline'} size={18} color={prColor} />
                      </View>
                      <Text style={{ color: prColor, fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, flex: 1 }}>
                        {tip.category}
                      </Text>
                      {tip.saved && (
                        <Ionicons name="bookmark" size={14} color={colors.brandPrimary} />
                      )}
                    </View>
                    <Text style={{ color: colors.onSurface, fontSize: 15, fontWeight: '700', marginTop: 8 }} numberOfLines={2}>
                      {tip.title}
                    </Text>
                    <Text style={{ color: colors.onSurfaceSecondary, fontSize: 13, marginTop: 4, lineHeight: 18 }} numberOfLines={5}>
                      {tip.body}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm }}>
                      <Text style={{ color: colors.brandPrimary, fontSize: 11, fontWeight: '700' }}>
                        {t('advice.read_more')}
                      </Text>
                      <Ionicons name="chevron-forward" size={12} color={colors.brandPrimary} style={{ marginLeft: 2 }} />
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : (
            <View style={[styles.adviceCard, { backgroundColor: colors.surfaceSecondary, minHeight: 100, justifyContent: 'center' }]}>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13, textAlign: 'center' }}>
                {errorA === 'ai_temporarily_unavailable'
                  ? t('ai_quota.temporarily_unavailable')
                  : errorA === 'quota_exceeded'
                    ? t('ai_quota.exhausted_body', { date: '' })
                    : t('advice.empty')}
              </Text>
            </View>
          )}
        </>
        ) : null
      )}

      <TipDetailSheet
        visible={!!selectedTip}
        tip={selectedTip}
        onClose={() => setSelectedTip(null)}
        onDismiss={dismissTip}
        onToggleSave={toggleSave}
        dismissingId={busyTipId}
        savingId={savingId}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.md, padding: spacing.lg, ...elevation.card },
  weatherCard: { borderRadius: radius.lg, padding: spacing.lg, marginBottom: spacing.md, ...elevation.card },
  weatherIconWrap: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  aqiPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  forecastRow: { flexDirection: 'row', marginTop: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(0,0,0,0.08)', paddingTop: spacing.md, justifyContent: 'space-between' },
  forecastCell: { flex: 1, alignItems: 'center' },
  adviceHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  adviceTitle: { fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  chatPill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  iconChip: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  adviceCard: { width: 280, borderRadius: radius.md, padding: spacing.lg, borderLeftWidth: 4, ...elevation.card },
  tipIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});
