import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Pressable, ActivityIndicator, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';

import { spacing, radius, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Dashboard, Room, translateRoomName, type Preferences, type HomeInsight, type HeroState, type DailyAction } from '@/src/api';
import { storage } from '@/src/utils/storage';
import { HI_FIRST_REVEAL_PENDING_KEY } from '@/src/utils/storage-keys';
import { consumeFirstRevealHandoffPending } from '@/src/utils/firstRevealHandoff';
import TaskRow from '@/src/components/TaskRow';
import WeatherAdviceBlock from '@/src/components/WeatherAdviceBlock';
import SmartSuggestionsBlock from '@/src/components/SmartSuggestionsBlock';
import HomeBrief from '@/src/components/HomeBrief';
import EmptyState from '@/src/components/premium/EmptyState';
import HeroHome from '@/src/components/premium/HeroHome';
import HomeIntelligenceHero, { type NucleusOrigin } from '@/src/components/HomeIntelligenceHero';
import HomeIntelligenceHeroSkeleton from '@/src/components/HomeIntelligenceHeroSkeleton';
import HomeIntelligenceSection, { type HomeIntelligenceSectionHandle } from '@/src/components/HomeIntelligenceSection';
import HomeIntelligencePresence, { type SignalItem } from '@/src/components/HomeIntelligencePresence';
import CasaOggiCard from '@/src/components/CasaOggiCard';
import { ensurePermissions, syncSchedule, areNotificationsEnabled } from '@/src/notifications';
import { maybeRegisterPushContextual } from '@/src/notifications/push';

// -----------------------------------------------------------------------
// Home (Phase 3) — final editorial layout.
//
// Vertical rhythm:
//   ① App bar
//   ② HeroHome — premium ambient background + Health Ring integrated
//   ③ HouseTwin — interactive 2.5D diorama of the user's home
//   ④ Focus of today
//   ⑤ Weather + AI Insight
//   ⑥ Secondary lists (Overdue · Today · Upcoming)
// -----------------------------------------------------------------------

export default function HomeScreen() {
  const { colors } = useTheme();
  const { width: winWidth } = useWindowDimensions();
  const { t, i18n } = useTranslation();
  const router = useRouter();

  const [data, setData] = useState<Dashboard | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  // FIRST REVEAL (Jun 2026) — we need to retain the full Preferences
  // payload (not just the location label) so the Home Intelligence
  // first-reveal cinematic can read household composition, pace,
  // pets, home features, etc. as REAL facts. All of these are already
  // in state after the parallel `preferences()` call in `load()`.
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [locationLabel, setLocationLabel] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [intel, setIntel] = useState<{
    primary: HomeInsight | null;
    secondary: HomeInsight[];
    heroState: HeroState;
  }>({ primary: null, secondary: [], heroState: 'calm' });
  // P1 HYDRATION FLICKER FIX (Jun 2026) — the initial `intel` value above is
  // intentionally a safe default (`calm`, no primary), but it is INDISTINGUISHABLE
  // from a legitimate "calm + no primary" result returned by the backend. On
  // real-device cold launch, the dashboard call resolved ~370ms before the
  // intelligence call, so after `setLoading(false)` the Home rendered the
  // Intelligence Hero with `state='calm'` → "Tutto sotto controllo", only to
  // swap it to "Benvenuto in HomeTPM" a few hundred ms later when the real
  // insights payload arrived. That transient card is semantically wrong and
  // visible as a flicker.
  //
  // We introduce a strict loaded flag that goes from `false` → `true` ONCE
  // (after the first intel fetch, success OR error, in the finally block).
  // The Home renders a skeleton Hero of IDENTICAL height while `false` so no
  // layout jump occurs. On warm launches / re-focus the flag stays `true` and
  // the previously-resolved `intel` state is reused — no reset to default
  // and therefore no flicker. We do NOT add any artificial timeout.
  const [intelLoaded, setIntelLoaded] = useState(false);
  const lastNotifSyncRef = useRef<number>(0);
  const lastIntelRefreshRef = useRef<number>(0);
  // HARDENING PASS 2 (June 2026) — expose Section's `openPrimary()` method
  // so the Hero CTA can actually DO something when a primary insight is
  // present. Fixes the "Vedi attività / Rispondi" dead-tap bug reported on
  // TestFlight build 161.
  const intelSectionRef = useRef<HomeIntelligenceSectionHandle | null>(null);

  // ─── Home Intelligence PRESENCE (Jun 2026 — presence-not-page revision) ───
  // Home Intelligence is NOT a page. It is an AI presence that lives on top
  // of the Home. When the user taps the HI card, we measure the real
  // on-screen position of the orbital graphic and open the Presence layer
  // inline here. The Home stays mounted underneath with its scroll offset
  // intact; only the Presence layer renders above with blur/dim backdrop.
  const [presenceVisible, setPresenceVisible] = useState(false);
  const [presenceOrigin, setPresenceOrigin] = useState<NucleusOrigin | null>(null);
  const [presenceDaily, setPresenceDaily] = useState<DailyAction | null>(null);
  const [presenceInsights, setPresenceInsights] = useState<HomeInsight[]>([]);
  // CARD BYPASS FIX (Jun 2026, P0) — the backend-ranked primary insight
  // is carried alongside the full insight list so the Presence can show
  // the EXACT same item the Hero used to show in its (now-removed)
  // interactive sheet. Zero new ranking logic, zero new source of truth.
  const [presencePrimary, setPresencePrimary] = useState<HomeInsight | null>(null);
  const [presenceLoading, setPresenceLoading] = useState(false);
  // SAME-SESSION REPLAY FIX (Jun 2026) — Every intentional tap on the
  // Home Intelligence hero must play the FULL cinematic activation from
  // frame zero, no matter how many times the user already opened and
  // dismissed the Presence in the same app session. We achieve this
  // deterministically by remounting the entire Presence tree (which
  // owns the Skia nucleus, timers, Reanimated shared values and local
  // transient state) on every open — React handles the full teardown
  // for us when the `key` changes. A monotonically-increasing counter
  // is sufficient: it is per-activation, not per-launch, so even a
  // 2-seconds-later re-tap gets a fresh session. We also carry the id
  // down to the Presence so any JS-side timer callback can self-check
  // and bail out if it belongs to a stale activation (defense in
  // depth, in case a timer scheduled on activation #1 fires AFTER the
  // user has already triggered activation #2 somehow — this is the
  // "callback from the past" class of bug flagged in the brief).
  const [presenceActivationId, setPresenceActivationId] = useState(0);

  // ─── FIRST REVEAL state machine (Jun 2026) ───────────────────────────────
  // After a successful onboarding completion (NOT a skip), onboarding.tsx
  // writes `HI_FIRST_REVEAL_PENDING_KEY = '1'`. On this screen's first
  // mount, after the initial dashboard + intel hydration lands, we read
  // and CONSUME the flag, then auto-open the Presence with a dedicated
  // `firstRevealFacts` payload so the user sees the Home Intelligence
  // "being born" with facts she just told HomeTPM about her home.
  //
  // Design rules:
  //   • Fires ONCE per app install (flag cleared on first trigger).
  //   • Uses REAL data only — if the fact is unavailable, the chip is
  //     skipped (never fabricated).
  //   • `firstRevealArmed` is a bool that gates the auto-open; once we
  //     flip it we never re-fire in the same session.
  //   • The 600ms "let the Home breathe" delay happens AFTER both
  //     `loading` and `intelLoaded` are stable, so there is no race
  //     with the normal data hydration.
  const [firstRevealArmed, setFirstRevealArmed] = useState(false);
  const [firstRevealActive, setFirstRevealActive] = useState(false);
  const firstRevealCheckedRef = useRef(false);
  const firstRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // SAME-SESSION TERMINAL GUARD (Oct 2026 polish v6) — once the user has
  // seen the First Reveal in THIS session (by tapping the CTA, Skip,
  // backdrop, or swipe-dismiss), this ref flips to true and NO code
  // path can re-arm the auto-open for the rest of the session. The
  // cold-start one-shot persistence (via `HI_FIRST_REVEAL_PENDING_KEY`
  // in storage) is unchanged and continues to be the source of truth
  // across app restarts. This ref is INTENTIONALLY a `useRef`, not
  // state: it must survive re-renders, must not trigger effects, and
  // must be synchronously readable from any event handler.
  //
  // Why a ref and not another boolean state: adding another piece of
  // state would still require a re-render + state propagation + effect
  // dep management, which is EXACTLY the lifecycle shape that caused
  // this bug in the first place. A ref is terminal and race-free.
  const firstRevealConsumedRef = useRef(false);

  // POST-ONBOARDING CONTINUITY HINT (Oct 2026 polish v9) — synchronous
  // in-memory flag set by onboarding.tsx right before `router.replace`.
  // Consumed ONCE in a `useState` initializer so it is naturally
  // single-shot and NEVER re-reads a persistent source. This replaces
  // the previous `?firstReveal=1` query-param architecture (TestFlight
  // 171 bug): the URL param kept `firstRevealHint===true` forever,
  // which made the holding backdrop survive the Skip/CTA dismiss and
  // left the whole app blocked by a dark overlay until the user
  // force-quit.
  //
  // Semantics:
  //   - true on the FIRST render after onboarding completion.
  //   - flips to false either (a) when the user taps Skip/CTA, or
  //     (b) when the authoritative async storage check resolves to
  //     "not pending" (the hint retires on its own), or (c) when the
  //     Presence mounts (the Presence takes over the dark layer).
  //
  // The hint ONLY controls the holding backdrop visibility. It does
  // NOT touch the terminal `firstRevealConsumedRef` session guard, it
  // does NOT drive the Presence open, it does NOT race with
  // `firstRevealArmed`. It is a pure visual anti-flash shield for the
  // very first paint tick.
  const [firstRevealHint, setFirstRevealHint] = useState<boolean>(() => consumeFirstRevealHandoffPending());
  // Retire the hint from any terminal path (Skip, CTA, dismiss). The
  // retirement is unconditional: once the user has interacted with the
  // reveal, the holding backdrop MUST NOT remain painted even if some
  // other state has not caught up yet.
  const retireFirstRevealHint = useCallback(() => {
    setFirstRevealHint(false);
  }, []);

  const loadIntel = useCallback(async (allowRefresh: boolean) => {
    try {
      // Debounce: engine refresh (which may call AI) is throttled to at
      // most once every 5 minutes from the client side. The server has
      // its own cooldown/fingerprint check — this is just to avoid
      // spamming the endpoint on tab switches.
      const now = Date.now();
      if (allowRefresh && now - lastIntelRefreshRef.current > 5 * 60_000) {
        lastIntelRefreshRef.current = now;
        try { await HomeTPM.intelligenceRefresh(); } catch { /* non-fatal */ }
      }
      const r = await HomeTPM.intelligenceInsights('active', 20);
      setIntel({ primary: r.primary, secondary: r.secondary || [], heroState: r.hero_state });
    } catch (e) {
      // Non-fatal — Hero will fall back to deterministic state from counts.
    } finally {
      // P1 HYDRATION FLICKER FIX (Jun 2026) — mark intel as loaded whether we
      // got a payload or hit an error. On error the fallback state (`calm` /
      // `maintenance` / `attention` from task counts) is semantically honest
      // and NOT a transient card, so showing it is correct. The flag only
      // flips once; subsequent refreshes keep the previously-rendered Hero
      // alive and simply swap in new content when the next payload arrives
      // (no reset to default → no flicker).
      setIntelLoaded(true);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      // HARDENING PASS 2 (Jun 2026) — parallelize independent requests so
      // the Home does not serialize dashboard→rooms→preferences. All three
      // are cheap read-only endpoints and had been firing sequentially in
      // part of the chain; running them in parallel cuts the perceived
      // boot time on slower networks without touching any backend logic.
      // `preferences` is wrapped in `.catch(null)` because it is strictly
      // non-blocking (used only for the weather locationLabel chip).
      const [d, r, p] = await Promise.all([
        HomeTPM.dashboard(),
        HomeTPM.rooms(),
        HomeTPM.preferences().catch(() => null),
      ]);
      setData(d);
      setRooms(r);
      // FIRST REVEAL (Jun 2026) — retain the whole Preferences payload
      // (not just locationLabel) so facts for the first-reveal cinematic
      // can be derived without a second API round-trip.
      if (p) setPreferences(p);
      if (p?.location?.label) setLocationLabel(p.location.label);
      // Home Intelligence pull (silent; allowed to refresh on each focus).
      // Fired-and-forgotten so dashboard rendering is not blocked on it.
      loadIntel(true);
      (async () => {
        try {
          const now = Date.now();
          if (now - lastNotifSyncRef.current < 5 * 60_000) return;
          if (!(await areNotificationsEnabled())) return;
          await ensurePermissions(true);
          const all = await HomeTPM.tasks();
          await syncSchedule(all);
          lastNotifSyncRef.current = now;
          // FASE 5 — once local permission is granted (or already granted),
          // register the native push token with the backend relay. This is
          // the contextual moment the UX framework calls for: the user
          // just opened Home, so the connection to "we might notify you"
          // is clear.
          try { await maybeRegisterPushContextual(); } catch { /* non-fatal */ }
        } catch (e) {
          console.log('notif sync error', e);
        }
      })();
    } catch (e) {
      console.log('dashboard error', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [loadIntel]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onRefresh = () => { setRefreshing(true); Haptics.selectionAsync(); load(); };
  const roomById = (id?: string | null) => translateRoomName(rooms.find(r => r.id === id));

  // ─── PRESENCE: open callback + real signal field + dismiss ────────────
  const openPresence = useCallback(async (origin: NucleusOrigin) => {
    Haptics.selectionAsync().catch(() => {});
    // Bump the activation id BEFORE flipping visibility — this guarantees
    // that the key change (used on <HomeIntelligencePresence />) causes a
    // full unmount of the previous Presence instance and a fresh mount
    // of the new one, so every tap plays the cinematic activation from
    // frame zero. Payload state is reset here as well so there is no
    // stale `daily`/`insights` carried over from the previous session.
    setPresenceActivationId((n) => n + 1);
    setPresenceOrigin(origin);
    setPresenceVisible(true);
    setPresenceLoading(true);
    setPresenceDaily(null);
    setPresenceInsights([]);
    setPresencePrimary(null);
    try {
      // Fetch in parallel. We already have `intel` in state but we re-pull
      // to make sure the Presence sees the freshest reading. The fetch is
      // cheap and HI is already cooldown-protected server-side.
      const [daily, ins] = await Promise.all([
        HomeTPM.homeToday().catch(() => null),
        HomeTPM.intelligenceInsights('active', 10).catch(() => ({ insights: [] as HomeInsight[], primary: null as HomeInsight | null })),
      ]);
      setPresenceDaily(daily);
      setPresenceInsights(ins.insights || []);
      // Use the backend-ranked `primary` directly — same ranking the Hero
      // uses, no second source of truth.
      setPresencePrimary((ins as any).primary ?? null);
    } finally {
      setPresenceLoading(false);
    }
  }, []);
  const closePresence = useCallback(() => {
    setPresenceVisible(false);
    setPresenceOrigin(null);
    // SAME-SESSION TERMINAL (Oct 2026 polish v6) — any dismiss of the
    // Presence while the First Reveal is in flight (CTA tap, Skip tap,
    // backdrop tap, swipe-down) terminates it for the current session.
    //
    // Previously `closePresence` cleared `firstRevealActive` and the
    // storage flag but LEFT `firstRevealArmed=true`. Because
    //    `firstRevealReady = firstRevealArmed && preferences !== null`
    // the auto-open effect would then re-fire its setTimeout and
    // re-open the Presence — the exact "First Reveal restarting in the
    // same session" bug Emergent support flagged on TestFlight 1.1.17.
    //
    // Fix is terminal: flip the consumed ref FIRST (so even if a stale
    // render path tries to re-arm, the arming effect guards on this
    // ref and bails out), then reset both state booleans + storage.
    if (firstRevealActive) {
      firstRevealConsumedRef.current = true;
      setFirstRevealActive(false);
      setFirstRevealArmed(false);
      storage.removeItem(HI_FIRST_REVEAL_PENDING_KEY).catch(() => {});
    }
    // POLISH v9 — ALWAYS retire the visual hint on dismiss, even when
    // `firstRevealActive` has already been cleared. The hint must not
    // outlive any terminal interaction with the Presence.
    retireFirstRevealHint();
  }, [firstRevealActive, retireFirstRevealHint]);

  // FIRST REVEAL — on first ever landing in the Home after a completed
  // onboarding, consume the flag and auto-open the Presence AS SOON AS
  // POSSIBLE. Handoff speedup (Oct 2026 polish v4):
  //   • Pending flag is now resolved on the FIRST mount tick, not after
  //     `loading===false && intelLoaded`. This arms the state before
  //     the Home has painted so we can mount a full-screen blocking
  //     backdrop immediately (see render path).
  //   • `firstRevealReady` flips when the minimum data to compose the
  //     facts (preferences + rooms) is available. This triggers the
  //     Presence open — we no longer wait for the full dashboard or
  //     the intel refresh (those continue in background and are
  //     consumed after the CTA tap).
  //   • The auto-open delay is reduced from 600ms → 180ms. 600ms made
  //     users on real devices see the Home populating.
  useEffect(() => {
    if (firstRevealCheckedRef.current) return;
    firstRevealCheckedRef.current = true;
    (async () => {
      try {
        // SAME-SESSION TERMINAL GUARD — if the user has already seen
        // (and dismissed) the First Reveal within this session, do
        // NOT re-check pending. The guard flips on dismiss/CTA/Skip
        // and lives in-memory for the session only; cold-starts come
        // in with ref=false and resume the normal check against the
        // persistent storage key.
        if (firstRevealConsumedRef.current) return;
        const pending = await storage.getItem<string>(HI_FIRST_REVEAL_PENDING_KEY, '');
        if (pending !== '1') {
          // POLISH v9 — storage confirmed there is NO pending reveal
          // in this session. The sync hint must retire so the holding
          // backdrop does not survive an accidental cold-start into
          // the Home tab (e.g. a warm restart that still has the
          // module-level flag set from a previous activation that
          // crashed before the storage flag was consumed).
          retireFirstRevealHint();
          return;
        }
        if (firstRevealConsumedRef.current) return; // race-safe re-check
        setFirstRevealArmed(true);
      } catch { /* non-fatal — just skip the reveal */ }
    })();
  }, [retireFirstRevealHint]);

  // Fires once the preferences / rooms needed to compose the First
  // Reveal facts have hydrated. `firstRevealArmed` was set earlier
  // (before data was fetched) so this is the actual go-ahead.
  const firstRevealReady = firstRevealArmed && preferences !== null;

  // When armed AND minimum data is ready, schedule the auto-open 180ms
  // later. The short delay lets React commit the state transition so
  // `firstRevealActive` → `firstRevealFacts` → Presence mount all land
  // on the same frame without flicker.
  useEffect(() => {
    if (!firstRevealReady) return;
    if (presenceVisible) return;
    // SAME-SESSION TERMINAL GUARD — bail out hard. Even if a stale
    // hydration race somehow re-sets `firstRevealArmed=true` after a
    // dismiss (new focus, delayed storage callback, strict-mode
    // double-mount), this ref blocks the auto-open for the rest of
    // the session.
    if (firstRevealConsumedRef.current) return;
    if (firstRevealTimerRef.current) return;
    firstRevealTimerRef.current = setTimeout(() => {
      firstRevealTimerRef.current = null;
      if (firstRevealConsumedRef.current) return; // race-safe late check
      setFirstRevealActive(true);
      // Use a safe center-of-screen fallback origin. The Presence Skia
      // nucleus does not require pixel-perfect origin for the first
      // reveal — the cinematic feels like it emerges from the center.
      // ORIGIN FIELD-NAME FIX (Oct 2026 polish v9) — the previous
      // version passed `{ cx, cy, r }` here, but `NucleusOrigin` is
      // declared as `{ x: number; y: number; size: number }` (see
      // HomeIntelligenceHero.tsx). TypeScript flagged the mismatch but
      // Metro bundled anyway, so at runtime `origin.size` was
      // undefined and `nScale = origin.size / NUCLEUS_FINAL_SIZE`
      // computed to NaN. Reanimated then propagated NaN through the
      // scale transform, which the native View renderer interprets as
      // "no transform" — the nucleus wrap mounted at FULL size at the
      // screen center from frame 0, with no scale-up transition. This
      // was a strong contributor to the "nucleus already formed"
      // report on TestFlight 171. The field names are now correct and
      // the scale animation (`nScale.value = withTiming(1,...)`)
      // starts from an actual 44/280 ≈ 0.16 ratio.
      const origin: NucleusOrigin = { x: winWidth / 2, y: 260, size: 44 };
      openPresence(origin);
    }, 180);
    return () => {
      if (firstRevealTimerRef.current) {
        clearTimeout(firstRevealTimerRef.current);
        firstRevealTimerRef.current = null;
      }
    };
  }, [firstRevealReady, presenceVisible, openPresence, winWidth]);

  // ─── First reveal facts (derived from REAL onboarding data) ──────────
  // Max 5 chips. Each entry corresponds to a real datum the user told
  // HomeTPM during onboarding; missing data = skipped chip, never
  // fabricated. If NO fact is available the user still sees the final
  // "pronta" copy — i.e. the reveal does not deadlock on empty input.
  const firstRevealFacts = useMemo<{ key: string; label: string }[]>(() => {
    if (!firstRevealActive) return [];
    const out: { key: string; label: string }[] = [];
    const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');
    const roomsCount = rooms.length;
    if (roomsCount > 0) {
      out.push({
        key: 'rooms',
        label: isIT
          ? `${roomsCount} ${roomsCount === 1 ? 'ambiente' : 'ambienti'}`
          : `${roomsCount} ${roomsCount === 1 ? 'room' : 'rooms'}`,
      });
    }
    const hhSize = preferences?.household_size ?? 0;
    if (hhSize > 0) {
      out.push({
        key: 'people',
        label: isIT
          ? `${hhSize} ${hhSize === 1 ? 'persona' : 'persone'}`
          : `${hhSize} ${hhSize === 1 ? 'person' : 'people'}`,
      });
    }
    const pets = (preferences?.pet_counts?.cats ?? 0) + (preferences?.pet_counts?.dogs ?? 0);
    if (pets > 0) {
      out.push({
        key: 'pets',
        label: isIT
          ? `${pets} ${pets === 1 ? 'animale' : 'animali'}`
          : `${pets} ${pets === 1 ? 'pet' : 'pets'}`,
      });
    }
    if (preferences?.daily_pace) {
      // DYNAMIC i18n (Jun 2026) — use the ALREADY-TRANSLATED onboarding
      // keys so the UI never shows the raw enum ("steady", "balanced",
      // "intense", "minimum") in Italian. The DB value stays untouched
      // (steady/balanced/intense/minimum) — only the display label is
      // localized. Fallback: if the enum is unknown, we skip the chip
      // rather than show the raw value.
      const title = t(`onboarding.pace.${preferences.daily_pace}.title`, { defaultValue: '' });
      const localized = typeof title === 'string' && title.trim() ? title : '';
      if (localized) {
        out.push({
          key: 'pace',
          label: isIT ? `Ritmo ${localized.toLowerCase()}` : `Pace: ${localized.toLowerCase()}`,
        });
      }
    }
    if (preferences?.house_profile) {
      // Same approach as `daily_pace`: `onboarding.profile.${v}.title`
      // (minimalist/relaxed/balanced/impeccable) already resolves to the
      // localized human name. normalizeHouseProfile() upstream collapses
      // legacy "relax"/"premium" into the canonical four values.
      const title = t(`onboarding.profile.${preferences.house_profile}.title`, { defaultValue: '' });
      const localized = typeof title === 'string' && title.trim() ? title : '';
      if (localized) {
        out.push({
          key: 'profile',
          label: isIT ? `Pulizia ${localized.toLowerCase()}` : `Cleaning: ${localized.toLowerCase()}`,
        });
      }
    }
    const features = preferences?.home_features?.length ?? 0;
    if (features > 0 && out.length < 5) {
      out.push({
        key: 'features',
        label: isIT
          ? `${features} ${features === 1 ? 'dettaglio' : 'dettagli'}`
          : `${features} ${features === 1 ? 'detail' : 'details'}`,
      });
    }
    // Max 5 entries.
    return out.slice(0, 5);
  }, [firstRevealActive, rooms, preferences, i18n.language, t]);

  // ONE-SHOT (Oct 2026 polish v5) — Fired when the user taps either the
  // CTA at the end of the First Reveal OR the discreet "Salta" button.
  // State transitions: pending → playing → completed/skipped. Clearing
  // the storage key is IDEMPOTENT and is the single source of truth —
  // once removed, the auto-trigger `useEffect` will not re-arm on the
  // next launch (the arming check reads `pending === '1'`).
  //
  // The brief for this release:
  //   • CTA tap = completed. Presence is dismissed by the caller
  //     (see `onDismiss` wired next to the CTA/Skip handlers). We do
  //     NOT transition to a second HI activation inside the same mount.
  //   • Skip tap = skipped. Same effect, same storage state.
  //   • Dismiss during First Reveal = seen enough; also clears pending
  //     (handled by `closePresence` which checks `firstRevealActive`).
  const handleFirstRevealCta = useCallback(() => {
    // SAME-SESSION TERMINAL — flip FIRST, before any state transition.
    // This ensures that if a late render path reads
    // `firstRevealReady && !presenceVisible` it will still bail out
    // via the arming-effect guard.
    firstRevealConsumedRef.current = true;
    storage.removeItem(HI_FIRST_REVEAL_PENDING_KEY).catch(() => {});
    setFirstRevealActive(false);
    setFirstRevealArmed(false);
    // POLISH v9 — retire the visual hint on both CTA and Skip taps.
    // Without this the holding backdrop (gated on firstRevealHint OR
    // firstRevealArmed) would survive the user's intentional dismiss
    // and leave the app blocked by a dark overlay (TestFlight 171).
    retireFirstRevealHint();
  }, [retireFirstRevealHint]);

  // ONE-SHOT ROBUSTNESS — as soon as the Presence actually OPENS in
  // First Reveal mode, we proactively clear the pending flag so that
  // a mid-playback crash / force-quit does NOT replay the cinematic
  // on the next launch. The user already "started seeing" it, which
  // is the user-facing semantic of a one-shot moment.
  useEffect(() => {
    if (!firstRevealActive) return;
    if (!presenceVisible) return;
    storage.removeItem(HI_FIRST_REVEAL_PENDING_KEY).catch(() => {});
  }, [firstRevealActive, presenceVisible]);

  // Signals = REAL counts from the dashboard. Strict: no invented numbers,
  // no AI reasoning. Only shown as discreet labels peripheral to the
  // nucleus during THINKING.
  const presenceSignals = useMemo<SignalItem[]>(() => {
    const overdueCount = data?.overdue?.length ?? 0;
    const upcomingCount = data?.upcoming?.length ?? data?.today?.length ?? 0;
    const roomsCount = rooms.length;
    const items: SignalItem[] = [];
    items.push({
      label: overdueCount === 0
        ? t('hi_presence.signal.no_alert', { defaultValue: 'Nessun alert' })
        : t('hi_presence.signal.alerts', { defaultValue: '{{count}} da verificare', count: overdueCount }),
      weight: overdueCount > 0 ? 'high' : 'normal',
    });
    items.push({
      label: upcomingCount === 0
        ? t('hi_presence.signal.no_upcoming', { defaultValue: 'Niente in arrivo' })
        : t('hi_presence.signal.upcoming', { defaultValue: '{{count}} in arrivo', count: upcomingCount }),
    });
    if (roomsCount > 0) {
      items.push({ label: t('hi_presence.signal.rooms', { defaultValue: '{{count}} ambienti', count: roomsCount }) });
    }
    items.push({ label: t('hi_presence.signal.home_label', { defaultValue: 'Casa' }) });
    items.push({ label: t('hi_presence.signal.observing', { defaultValue: 'Osservazione' }) });
    return items;
  }, [data, rooms, t]);

  // HARDENING PASS 3 Phase 2 (Jun 2026) — `focusTask` was deprecated by
  // the new Casa Oggi resolver which picks a Daily Action from a 9-family
  // priority chain on the backend. We keep the local memo stripped to a
  // noop so any downstream snapshot/debug reader stays stable, but the
  // UI no longer renders the "Focus di oggi" card.
  // (Removal, not refactor: see /app/memory/HARDENING_PASS_3_REPORT.md § B9.)

  // Room-level status: `statusById` era usato solo dal legacy HouseTwin che
  // non è più montato nella Home. Lasciato commentato come rollback tecnico.
  // const statusById: Record<string, RoomStatus> = useMemo(() => { ... }, [data, rooms]);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 6) return t('home.greeting_night', { defaultValue: 'Good night' });
    if (h < 12) return t('home.greeting_morning', { defaultValue: 'Good morning' });
    if (h < 18) return t('home.greeting_afternoon', { defaultValue: 'Good afternoon' });
    return t('home.greeting_evening', { defaultValue: 'Good evening' });
  }, [t]);

  // QA Jun 2026 — micro temporal context on the Hero. Uses the device's
  // active locale via toLocaleDateString, so IT and EN get natural output
  // ("Dom 5 ott" vs "Sun 5 Oct") without hand-rolled translations. We
  // memoize per-day so the string doesn't churn on every render.
  const dateLabel = useMemo(() => {
    try {
      const now = new Date();
      const locale = (i18n.language || 'it').toLowerCase().startsWith('en') ? 'en-GB' : 'it-IT';
      const s = now.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
      return s.replace(/\.$/, '');
    } catch {
      return '';
    }
    // Re-compute at least when the language toggles — the day change is
    // naturally picked up on the next Home focus (useFocusEffect reloads).
  }, [i18n.language]);

  const headline = useMemo(() => {
    if (!data) return t('home.headline_gentle');
    // v5: when the home is in "learning" state the score is null — show
    // a dedicated copy instead of trying to classify a missing score.
    if (data.health_score === null || data.health_status === 'learning') {
      return t('home.headline_learning', { defaultValue: 'Sto conoscendo la tua casa.' });
    }
    const s = data.health_score;
    if (s >= 90) return t('home.headline_excellent');
    if (s >= 75) return t('home.headline_great');
    if ((data.counts.overdue ?? 0) >= 5) return t('home.headline_catchup');
    if (s >= 60) return t('home.headline_good');
    return t('home.headline_gentle');
  }, [data, t]);

  const statusLine = useMemo(() => {
    if (!data) return '';
    if (data.health_status === 'learning' || data.health_score === null) {
      return t('home.status_learning', { defaultValue: 'Aggiungi attività per vedere lo stato della casa.' });
    }
    if (data.is_new_user) return t('home.status_new_home', { defaultValue: 'Your home starts here.' });
    const parts: string[] = [];
    if (data.counts.overdue > 0) parts.push(t('home.n_overdue', { count: data.counts.overdue, defaultValue: `${data.counts.overdue} overdue` }));
    if (data.counts.today > 0) parts.push(t('home.n_today', { count: data.counts.today, defaultValue: `${data.counts.today} today` }));
    if (data.counts.upcoming > 0) parts.push(t('home.n_upcoming', { count: data.counts.upcoming, defaultValue: `${data.counts.upcoming} upcoming` }));
    if (parts.length === 0) return t('home.status_all_good', { defaultValue: 'Everything on track.' });
    return parts.join(' · ');
  }, [data, t]);

  if (loading) {
    // POLISH v9 — when a First Reveal handoff is in flight, the Home
    // must NEVER be visible before the Presence takes over. The
    // previous version returned a surface-coloured ActivityIndicator
    // during the dashboard fetch, which painted a bright splash
    // between onboarding completion and Presence mount. We now paint
    // an OPAQUE dark surface during the handoff so the user never
    // sees the Home background flash. The authoritative async check
    // (`firstRevealArmed`) is also respected so a cold-start into a
    // pending reveal still shows dark.
    if (firstRevealHint || firstRevealArmed) {
      return (
        <View style={[styles.center, { backgroundColor: 'rgba(5, 10, 10, 1)' }]} />
      );
    }
    return (
      <View style={[styles.center, { backgroundColor: colors.surface }]}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="dashboard-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.appBar}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <View style={[styles.brandDot, { backgroundColor: colors.brandPrimary }]} />
            <Text style={[typography.emphasized, { color: colors.onSurface, letterSpacing: -0.2 }]}>HomeTPM</Text>
          </View>
          <Pressable
            testID="settings-btn"
            onPress={() => { Haptics.selectionAsync(); router.push('/settings'); }}
            style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
          >
            <Ionicons name="settings-outline" size={18} color={colors.onSurface} />
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={{ paddingBottom: spacing.xxxl }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brandPrimary} />}
        showsVerticalScrollIndicator={false}
      >
        {/* ① HERO PREMIUM */}
        <HeroHome
          greeting={greeting}
          headline={headline}
          status={statusLine}
          dateLabel={dateLabel}
          // HARDENING PASS 3 (Jun 2026) A1 fix — pass `null` while dashboard
          // is still loading so the Hero shows "—/100" instead of a
          // misleading "100/100" that disagreed with the Health detail
          // screen on real devices. Source of truth is `compute_health_score()`
          // which is the SAME function behind /api/dashboard, /api/stats
          // and /api/health-score — no divergence possible on the backend.
          healthScore={data ? data.health_score : null}
          healthStatus={data?.health_status}
          onPress={() => router.push('/health-detail')}
          testID="hero-home"
        />

        {/* ② HOME INTELLIGENCE HERO — HomeTPM 1.1 (Phase 3, Nov 2026).
            Semantic Hero connected to the real Intelligence engine. Falls
            back to a deterministic state (`calm` / `maintenance` / `attention`)
            computed from task counts when the Intelligence pull hasn't
            resolved yet or when no insights are present. */}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
          {(() => {
            // P1 HYDRATION FLICKER FIX (Jun 2026) — until the first intel
            // fetch resolves (success OR error → `intelLoaded=true`), render
            // a same-height skeleton instead of the real Hero. This avoids
            // the transient "Tutto sotto controllo" card that was visible
            // for ~370ms on real-device cold launch before the real payload
            // ("Benvenuto in HomeTPM" / primary insight / etc) arrived. No
            // artificial timeout — the skeleton stays only as long as the
            // real fetch is in flight. On warm launches / re-focus the flag
            // is already `true`, so the real Hero mounts synchronously with
            // the previously-resolved `intel` state — no flicker.
            if (!intelLoaded) {
              return <HomeIntelligenceHeroSkeleton />;
            }
            const overdueCount = data?.overdue?.length ?? 0;
            const upcomingCount = data?.upcoming?.length ?? data?.today?.length ?? 0;
            // When the backend already told us the semantic state, trust it.
            // When it hasn't yet, derive a safe fallback from the counts.
            const fallbackState: HeroState =
              overdueCount > 0 ? 'attention' : upcomingCount > 0 ? 'maintenance' : 'calm';
            const heroState: HeroState = intel.heroState || fallbackState;
            return (
              <HomeIntelligenceHero
                state={heroState}
                primary={intel.primary}
                overdueCount={overdueCount}
                upcomingCount={upcomingCount}
                paused={presenceVisible}
                // CARD BYPASS FIX (Jun 2026, P0) — PRIOR BUG: when a primary
                // insight was pending (welcome, missing-info question, etc.)
                // the Hero `onPress` opened the InteractiveInsightSheet
                // DIRECTLY, completely bypassing the cinematic Presence.
                // Real-device evidence (10-05 recording) confirmed this is
                // the single cause of "no cinematic when there is a card".
                //
                // The brief contract is non-negotiable: EVERY intentional
                // tap on the Home Intelligence Hero MUST ALWAYS start the
                // cinematic Presence. The presence of content decides WHAT
                // Home Intelligence shows AFTER materialization, never
                // WHETHER the cinematic plays.
                //
                // Fix: route EVERY tap through `openPresence`. The Presence
                // already pulls `intelligenceInsights('active', 10)` in
                // parallel with the cinematic, so the same primary insight
                // the sheet used to show will now surface inside the
                // Presence — same source of truth, no duplication.
                //
                // We intentionally remove the `onPress` branch; the Hero
                // falls through to its `onActivatePresence` path which
                // measures the real on-screen origin for the Skia nucleus
                // transition.
                onActivatePresence={openPresence}
              />
            );
          })()}
        </View>

        {/* HOME INTELLIGENCE SECTION — Phase 3. Primary + secondary insights
            with interactive bottom sheet, Premium teaser for Free users,
            and elegant empty state. Insight ≠ Suggestion ≠ Task.
            P1 HYDRATION FLICKER FIX (Jun 2026) — gate on `intelLoaded` so
            the empty-state ("Tutto tranquillo…") never flashes before the
            real primary insight ("Benvenuto in HomeTPM" / observation /
            question) arrives from the backend on cold launch. On warm
            launches / re-focus the flag stays `true` and the already-
            resolved content is reused with zero flicker. */}
        {intelLoaded && (
          <HomeIntelligenceSection
            ref={intelSectionRef}
            primary={intel.primary}
            secondary={intel.secondary}
            onChanged={() => loadIntel(false)}
          />
        )}
        {/* ③ CASA OGGI — Daily Home Action (HARDENING PASS 3 Phase 2, Jun 2026).
            Single-slot deterministic resolver. REPLACES the standalone
            "Focus di oggi" PremiumCard: the old card was ALWAYS a task
            pulled from `dashboard.focus` without a priority chain, so it
            could outrank an overdue CORE task. The new Casa Oggi picks
            from a 9-family ordered chain (safety → maintenance → weather
            → quick → check → optimize → learn → discover → nothing). */}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
          <CasaOggiCard reloadKey={refreshing ? Date.now() : 0} onOpenPresence={openPresence} />
        </View>

        {/* ④ WEATHER + AI */}
        <View style={{ marginTop: spacing.xxl, paddingHorizontal: spacing.xl }}>
          <WeatherAdviceBlock locationLabel={locationLabel} />
        </View>

        {/* ④bis SMART SUGGESTIONS — deterministic rule engine (BLOCCO D).
            Free-tier contextual hints. Never Tasks, never Health Score,
            never notifications. Rendered as a compact horizontal carousel
            so the Home stays scannable even with many active items. */}
        <SmartSuggestionsBlock />

        {/* NEO iter 44 — HomeBrief: 2–4 informational pills for empty
            Today. Deterministic (season/dashboard/tips catalog), zero
            LLM. Rendered AFTER Suggestions so actionable nudges retain
            visual priority. Hidden by the component when no pill fires. */}
        <HomeBrief dashboard={data} screenWidth={winWidth} />

        {/* ⑤ SECONDARY — Overdue / Today / Upcoming
            HARDENING PASS 2 (Jun 2026) — empty-state consolidation.
            Previously when both `today` and `upcoming` were empty we
            stacked two near-identical "Nothing to do" blocks with
            icon+title+body each, which the user flagged as redundant.
            We now show a SINGLE consolidated "Everything on track"
            block, and only split the two sections when at least one of
            them has content. We never redesign copy, we just avoid
            printing the same message twice. */}
        {data && data.overdue.length > 0 && (
          <Section title={t('home.overdue')} colors={colors}>
            {data.overdue.map(tk => (
              <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
            ))}
          </Section>
        )}

        {data && data.today.length === 0 && data.upcoming.length === 0 ? (
          <Section title={t('home.upcoming_week')} colors={colors}>
            <EmptyState
              compact
              icon="calendar-outline"
              title={t('home.empty_week_title', { defaultValue: t('home.empty_upcoming_title') })}
              body={t('home.empty_week_body', { defaultValue: t('home.empty_upcoming_body') })}
            />
          </Section>
        ) : (
          <>
            <Section title={t('home.today')} colors={colors}>
              {data && data.today.length === 0 ? (
                <EmptyState
                  compact
                  icon="sunny-outline"
                  title={t('home.empty_today_title')}
                  body={t('home.empty_today_body')}
                />
              ) : (
                data?.today.map(tk => (
                  <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
                ))
              )}
            </Section>

            <Section title={t('home.upcoming_week')} colors={colors}>
              {data && data.upcoming.length === 0 ? (
                <EmptyState
                  compact
                  icon="calendar-outline"
                  title={t('home.empty_upcoming_title')}
                  body={t('home.empty_upcoming_body')}
                />
              ) : (
                data?.upcoming.slice(0, 6).map(tk => (
                  <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
                ))
              )}
            </Section>
          </>
        )}

        {/* Timeline discreet link */}
        <Pressable
          testID="timeline-btn"
          onPress={() => { Haptics.selectionAsync(); router.push('/timeline'); }}
          style={({ pressed }) => [
            styles.timelineBtn,
            { backgroundColor: colors.surfaceSecondary, borderColor: colors.border, opacity: pressed ? 0.85 : 1 },
            shadows.soft,
          ]}
        >
          <View style={[styles.timelineIcon, { backgroundColor: colors.brandSecondary }]}>
            <Ionicons name="time-outline" size={18} color={colors.onBrandSecondary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[typography.emphasized, { color: colors.onSurface }]}>{t('timeline.title')}</Text>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]}>{t('timeline.subtitle')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>
      </ScrollView>

      {/* ─── FIRST REVEAL HOLDING BACKDROP (polish v10) ────────────────
          Full-screen opaque dim OVER the Home. Painted on the FIRST
          render tick (synchronous `firstRevealHint`) OR after the
          async storage check confirms a pending reveal
          (`firstRevealArmed`). Both trigger conditions are visual-
          only — they do NOT drive the Presence lifecycle.

          🧨 LAYER-STACK ROOT CAUSE (TestFlight 172 "interactive but
          invisible" bug): The previous polish v9 set `zIndex: 500`
          here AND removed the `!presenceVisible` gate so the two
          dark layers would overlap. On the real device this made the
          holding backdrop paint OVER the Presence (which has no
          zIndex), hiding nucleus, Signal Field and narrative text,
          while the backdrop's `pointerEvents="none"` let taps fall
          through to the Pressable BELOW — producing a fully
          interactive but fully invisible Presence.

          Fix: the holding backdrop is now at `zIndex: 400`, strictly
          BELOW the Presence (`zIndex: 500`, applied via a wrapper
          below). It still covers the ScrollView content, but the
          Presence always wins the paint. The two layers can overlap
          safely because they are both dark; the Presence's own
          backdrop can start fully transparent and ramp in without
          exposing the Home behind it. */}
      {(firstRevealHint || firstRevealArmed) && (
        <View
          pointerEvents="none"
          testID="first-reveal-backdrop"
          style={{
            position: 'absolute',
            top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(5, 10, 10, 1)',
            zIndex: 400,
          }}
        />
      )}

      {/* ─── HOME INTELLIGENCE PRESENCE LAYER ─────────────────────────────
          Absolute overlay rendered as a sibling of the ScrollView. The
          Home stays mounted BEHIND it (same scroll offset preserved).
          Dismisses via tap on empty backdrop or swipe-down gesture.
          POLISH v10 — wrapped in a zIndex:500 absolute shell so the
          Presence paint strictly beats the holding backdrop
          (zIndex:400). pointerEvents="box-none" lets the Presence's
          own gesture layer handle taps without creating a dead-zone. */}
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          top: 0, left: 0, right: 0, bottom: 0,
          zIndex: 500,
        }}
      >
        <HomeIntelligencePresence
          key={`hi-presence-${presenceActivationId}`}
          activationId={presenceActivationId}
          visible={presenceVisible}
          origin={presenceOrigin}
          onDismiss={closePresence}
          signals={presenceSignals}
          daily={presenceDaily}
          insights={presenceInsights}
          primary={presencePrimary}
          loading={presenceLoading}
          firstRevealFacts={firstRevealFacts}
          onFirstRevealCta={handleFirstRevealCta}
        />
      </View>
    </View>
  );
}

function Section({ title, children, colors }: { title: string; children: React.ReactNode; colors: any }) {
  return (
    <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
      <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.md }]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  appBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.xl, paddingVertical: spacing.sm,
  },
  brandDot: { width: 10, height: 10, borderRadius: 5 },
  iconBtn: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  focusIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  timelineBtn: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    marginHorizontal: spacing.xl, marginTop: spacing.xl,
    padding: spacing.lg, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  timelineIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  // ---- Twin V2 entry card (Aug 2026) ----
  twinV2Card: {
    marginTop: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    ...shadows.floating,
  },
  twinV2Left: {
    width: 56, height: 56,
    alignItems: 'center', justifyContent: 'center',
  },
  twinV2IconWrap: {
    width: 56, height: 56,
    borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  // Legacy Digital Twin backdrop (non più usato, mantenuto come rollback).
  twinStage: {
    position: 'relative',
    marginTop: spacing.xs,
    borderRadius: radius.lg,
    overflow: 'hidden',
    paddingVertical: spacing.md,
    ...shadows.floating,
  },
  twinFloorShadow: {
    position: 'absolute',
    left: '10%',
    right: '10%',
    bottom: '6%',
    height: 18,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.28)',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 8 },
    transform: [{ scaleY: 0.35 }],
  },
});
