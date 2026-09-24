import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, ActivityIndicator, Alert, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import Animated, { FadeIn, SlideInRight, SlideOutLeft } from 'react-native-reanimated';

import PlanGenerationOverlay from '@/src/components/PlanGenerationOverlay';
import WelcomeCarousel from '@/src/components/WelcomeCarousel';
import PremiumCard from '@/src/components/premium/PremiumCard';
import SelectableCard from '@/src/components/premium/SelectableCard';
import StepperCounter from '@/src/components/premium/StepperCounter';
import OnboardingProgress from '@/src/components/premium/OnboardingProgress';
import ProfileIllustration from '@/src/components/illustrations/ProfileIllustration';
import PaceIllustration from '@/src/components/illustrations/PaceIllustration';
import RobotIllustration from '@/src/components/illustrations/RobotIllustration';

import { spacing, radius, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, HouseProfile, DailyPace, RobotType } from '@/src/api';
import { storage } from '@/src/utils/storage';
import { HouseType } from '@/src/assets/houseHeroes';
import HouseTypeCarousel from '@/src/components/onboarding/HouseTypeCarousel';

const ONBOARDING_KEY = 'homeflow.onboarding.completed.v1';

// -----------------------------------------------------------------------
// Onboarding — full-flow premium redesign (Phase 1, June 2026).
//
// State model, API call and step count are unchanged; only the visual
// language has been rebuilt on the v2 Design System (PremiumCard,
// SelectableCard, StepperCounter, OnboardingProgress + SVG illustrations
// for Style/Pace/Robot). Emojis used as UI have been removed — they now
// only survive in translated free-form copy where users would expect them.
// -----------------------------------------------------------------------

type RoomOpt = { key: string; nameKey: string; icon: keyof typeof Ionicons.glyphMap; accent: string };
type ApplianceOpt = { key: string; nameKey: string; icon: keyof typeof Ionicons.glyphMap; accent: string };
type FeatureOpt = {
  key: string;
  labelKey: string;
  descKey: string;
  icon: keyof typeof Ionicons.glyphMap;
  accent: string;
  // If set, the feature toggle is only visible when at least ONE of these
  // room keys has count >= 1. Keeps the step contextually short.
  requiresAnyRoom?: string[];
};

const ROOM_OPTIONS: RoomOpt[] = [
  { key: 'kitchen',     nameKey: 'rooms.kitchen',     icon: 'restaurant-outline', accent: '#C97828' },
  { key: 'bathroom',    nameKey: 'rooms.bathroom',    icon: 'water-outline',      accent: '#4C86BE' },
  { key: 'bedroom',     nameKey: 'rooms.bedroom',     icon: 'bed-outline',        accent: '#7C5CD6' },
  { key: 'living_room', nameKey: 'rooms.living_room', icon: 'tv-outline',         accent: '#248A59' },
  { key: 'dining',      nameKey: 'rooms.dining',      icon: 'restaurant-outline', accent: '#D07A6A' },
  { key: 'studio',      nameKey: 'rooms.studio',      icon: 'book-outline',       accent: '#5856D6' },
  { key: 'laundry',     nameKey: 'rooms.laundry',     icon: 'shirt-outline',      accent: '#5F9EA0' },
  { key: 'entryway',    nameKey: 'rooms.entryway',    icon: 'walk-outline',       accent: '#059669' },
  { key: 'storage',     nameKey: 'rooms.storage',     icon: 'cube-outline',       accent: '#78716C' },
  { key: 'cellar',      nameKey: 'rooms.cellar',      icon: 'wine-outline',       accent: '#8E6E4E' },
  { key: 'attic',       nameKey: 'rooms.attic',       icon: 'triangle-outline',   accent: '#A2845E' },
  { key: 'loft',        nameKey: 'rooms.loft',        icon: 'triangle-outline',   accent: '#8E6E4E' },
  { key: 'garage',      nameKey: 'rooms.garage',      icon: 'car-outline',        accent: '#6E6E75' },
  { key: 'garden',      nameKey: 'rooms.garden',      icon: 'leaf-outline',       accent: '#5FA855' },
  { key: 'terrace',     nameKey: 'rooms.terrace',     icon: 'sunny-outline',      accent: '#E1A44A' },
  { key: 'balcony',     nameKey: 'rooms.balcony',     icon: 'sunny-outline',      accent: '#D3714E' },
];

const FEATURE_OPTIONS: FeatureOpt[] = [
  // Sep 2026 refactor — "My Home" is the source of truth for the real
  // structure of the house. This step only offers items that map 1:1 to
  // a physical thing the user can then see and manage inside "La mia
  // casa" (pool → real room; barbecue + fireplace → real appliances).
  // Items that used to be pure declarative flags with no manageable
  // counterpart (plants, hedges, outdoor_furniture, car) have been
  // removed. Retro-compat: existing users who already have those flags
  // saved keep them in `preferences.home_features` (never wiped).
  { key: 'pool',      labelKey: 'onboarding.features.pool.label',      descKey: 'onboarding.features.pool.desc',      icon: 'water-outline',    accent: '#4C86BE' },
  { key: 'barbecue',  labelKey: 'onboarding.features.barbecue.label',  descKey: 'onboarding.features.barbecue.desc',  icon: 'flame-outline',    accent: '#B3572A' },
  { key: 'fireplace', labelKey: 'onboarding.features.fireplace.label', descKey: 'onboarding.features.fireplace.desc', icon: 'flame-outline',    accent: '#D0623C' },
];

const APPLIANCE_OPTIONS: ApplianceOpt[] = [
  { key: 'ac',            nameKey: 'appliance.categories.ac',            icon: 'snow-outline',            accent: '#5AC8FA' },
  { key: 'washer',        nameKey: 'appliance.categories.washer',        icon: 'water-outline',           accent: '#248A59' },
  { key: 'dryer',         nameKey: 'appliance.categories.dryer',         icon: 'thermometer-outline',     accent: '#FF9500' },
  { key: 'fridge',        nameKey: 'appliance.categories.fridge',        icon: 'cube-outline',            accent: '#AF52DE' },
  { key: 'oven',          nameKey: 'appliance.categories.oven',          icon: 'flame-outline',           accent: '#FF3B30' },
  { key: 'dishwasher',    nameKey: 'appliance.categories.dishwasher',    icon: 'sparkles-outline',        accent: '#34C759' },
  { key: 'coffee',        nameKey: 'appliance.categories.coffee',        icon: 'cafe-outline',            accent: '#8E4B2A' },
  { key: 'robot_vacuum',  nameKey: 'appliance.categories.robot_vacuum',  icon: 'hardware-chip-outline',   accent: '#8E8E93' },
  { key: 'tv',            nameKey: 'appliance.categories.tv',            icon: 'tv-outline',              accent: '#248A59' },
  { key: 'boiler',        nameKey: 'appliance.categories.boiler',        icon: 'flame-outline',           accent: '#FF9F0A' },
];

// 4 house profiles — illustration-driven (no emojis).
const PROFILE_OPTIONS: { key: Exclude<HouseProfile, 'relax' | 'premium'>; accent: string }[] = [
  { key: 'minimalist', accent: '#9BB3A2' },
  { key: 'relaxed',    accent: '#34C759' },
  { key: 'balanced',   accent: '#0A84FF' },
  { key: 'impeccable', accent: '#AF52DE' },
];

// 4 daily-rhythm levels.
const PACE_OPTIONS: { key: DailyPace; accent: string }[] = [
  { key: 'minimum',  accent: '#9BB3A2' },
  { key: 'light',    accent: '#5FA855' },
  { key: 'steady',   accent: '#248A59' },
  { key: 'intense',  accent: '#C97828' },
];

// Robot vacuum: 3 states.
const ROBOT_OPTIONS: { key: RobotType; accent: string }[] = [
  { key: 'none',        accent: '#8E8E93' },
  { key: 'vacuum',      accent: '#4C86BE' },
  { key: 'vacuum_mop',  accent: '#248A59' },
];

// Narrative arc — quiet chapter labels shown above each step title so the
// flow feels editorial rather than clerical.
const CHAPTERS: string[] = [
  'onboarding.chapter.begin',      // 0 Welcome
  'onboarding.chapter.who',        // 1 Household
  'onboarding.chapter.space',      // 2 Rooms
  'onboarding.chapter.things',     // 3 Appliances
  'onboarding.chapter.helpers',    // 4 Robot
  'onboarding.chapter.style',      // 5 Profile
  'onboarding.chapter.identity',   // 6 House type (Sep 2026 — dedicated step)
  'onboarding.chapter.rhythm',     // 7 Pace
  'onboarding.chapter.details',    // 8 Home Features
  'onboarding.chapter.place',      // 9 Location
  'onboarding.chapter.ready',      // 10 Summary
];

const TOTAL_STEPS = CHAPTERS.length;

export default function OnboardingScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();

  const [step, setStep] = useState(0);
  const [household, setHousehold] = useState<number>(1);
  const [cats, setCats] = useState<number>(0);
  const [dogs, setDogs] = useState<number>(0);
  const [roomCounts, setRoomCounts] = useState<Record<string, number>>({
    kitchen: 1, bathroom: 1, bedroom: 1, living_room: 1,
    dining: 0, studio: 0, laundry: 0, entryway: 0, storage: 0,
    cellar: 0, attic: 0, loft: 0, garage: 0, garden: 0, terrace: 0, balcony: 0,
  });
  const [applianceKeys, setApplianceKeys] = useState<Set<string>>(new Set());
  const [homeFeatures, setHomeFeatures] = useState<Set<string>>(new Set());
  const [robotType, setRobotType] = useState<RobotType>('none');
  const [profile, setProfile] = useState<'minimalist' | 'relaxed' | 'balanced' | 'impeccable'>('balanced');
  const [houseType, setHouseType] = useState<HouseType | null>(null);
  const [pace, setPace] = useState<DailyPace>('light');
  const [locationQuery, setLocationQuery] = useState<string>('');
  const [locationResults, setLocationResults] = useState<any[]>([]);
  const [locationPicked, setLocationPicked] = useState<{ lat: number; lon: number; label: string; country_code?: string } | null>(null);
  const [searchingLoc, setSearchingLoc] = useState(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [genVisible, setGenVisible] = useState<boolean>(false);
  const [genApiDone, setGenApiDone] = useState<boolean>(false);
  const [showWelcome, setShowWelcome] = useState<boolean>(true);

  const totalRooms = Object.values(roomCounts).reduce((a, b) => a + Math.max(0, b), 0);

  const goNext = () => {
    Haptics.selectionAsync();
    if (step < TOTAL_STEPS - 1) setStep(step + 1);
  };
  const goBack = () => {
    Haptics.selectionAsync();
    if (step > 0) setStep(step - 1);
  };

  const submit = async () => {
    setBusy(true);
    setGenApiDone(false);
    setGenVisible(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      const compactRoomCounts: Record<string, number> = {};
      for (const [k, v] of Object.entries(roomCounts)) if (v > 0) compactRoomCounts[k] = v;
      // Ensure the authenticated account has a home_id before calling any
      // user-scoped endpoints. Idempotent: if the home already exists on the
      // server, this returns the existing one and rotates our access token.
      const { ensureHome } = await import('@/src/auth/store');
      await ensureHome('Casa');
      await HomeTPM.applyOnboarding({
        house_profile: profile,
        daily_pace: pace,
        robot_type: robotType,
        household_size: household,
        pet_counts: { cats, dogs },
        has_pets: (cats + dogs) > 0,
        room_counts: compactRoomCounts,
        appliance_keys: Array.from(applianceKeys),
        home_features: Array.from(homeFeatures),
        language: i18n.language,
        location: locationPicked ?? undefined,
      });
      // Persist decorative house type separately (independent from real
      // rooms/tasks/appliances). Fire-and-forget so a network hiccup on
      // this optional endpoint doesn't block onboarding completion.
      if (houseType) {
        try { await HomeTPM.updateHouseType(houseType); } catch (e) { console.warn('house_type save failed:', e); }
      }
      try { await storage.setItem(ONBOARDING_KEY, 'true'); } catch {}
      setGenApiDone(true);
    } catch (e) {
      setGenVisible(false);
      Alert.alert(t('common.retry'), String(e));
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    setBusy(true);
    try {
      // CRITICAL (June 2026): even when the user skips, they need a Home
      // bound to their account — otherwise the app-gate on next cold boot
      // sees `homeId=null` and sends them back to onboarding forever.
      // ensureHome is idempotent (returns the existing home if already
      // created) so this is safe to call every time.
      const { ensureHome } = await import('@/src/auth/store');
      try { await ensureHome('Casa'); } catch (e) { console.warn('ensureHome failed on skip:', e); }
      try { await HomeTPM.skipOnboarding(); } catch (e) { console.warn('skipOnboarding failed:', e); }
      try { await storage.setItem(ONBOARDING_KEY, 'true'); } catch {}
      router.replace('/(tabs)/home');
    } catch {
      router.replace('/(tabs)/home');
    } finally {
      setBusy(false);
    }
  };

  const estimatedTasks = useMemo(() => {
    const cleanings = totalRooms * 2.5;
    const maints = applianceKeys.size * 1.8;
    const petTasks = (cats > 0 ? 1 : 0) + (dogs > 0 ? 1 : 0) + ((cats > 0 || dogs > 0) ? 1 : 0);
    const mult = { minimalist: 0.55, relaxed: 0.75, balanced: 1.0, impeccable: 1.35 }[profile];
    return Math.round((cleanings + maints + petTasks) * mult);
  }, [totalRooms, applianceKeys, profile, cats, dogs]);

  const canNext = (() => {
    if (step === 2 && totalRooms === 0) return false;
    if (step === 9 && !locationPicked) return false;
    return true;
  })();

  // Debounced city search.
  React.useEffect(() => {
    // Location step index — this MUST stay in sync with the step layout
    // above (Sep 2026 refactor: house_type carousel was inserted at
    // step 6, shifting location from 8 → 9). If the location step is
    // ever moved again, update this constant.
    if (step !== 9) return;
    const q = locationQuery.trim();
    if (q.length < 2) { setLocationResults([]); return; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearchingLoc(true);
      try {
        const results = await HomeTPM.weatherSearch(q, i18n.language);
        if (!cancelled) setLocationResults(results);
      } catch {
        if (!cancelled) setLocationResults([]);
      } finally { if (!cancelled) setSearchingLoc(false); }
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [locationQuery, step, i18n.language]);

  const toggleAppliance = (key: string) => {
    Haptics.selectionAsync();
    setApplianceKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const toggleFeature = (key: string) => {
    Haptics.selectionAsync();
    setHomeFeatures(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  // Features are contextually filtered: some are only shown when relevant
  // rooms are present (e.g. "car" requires a garage). Non-contextual toggles
  // (plants, fireplace, barbecue, pool) always show.
  const visibleFeatures = useMemo(() => {
    return FEATURE_OPTIONS.filter(f => {
      if (!f.requiresAnyRoom) return true;
      return f.requiresAnyRoom.some(rk => (roomCounts[rk] || 0) >= 1);
    });
  }, [roomCounts]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="onboarding-screen">
      {showWelcome && (
        <WelcomeCarousel
          onFinished={() => setShowWelcome(false)}
          onSkipped={() => setShowWelcome(false)}
        />
      )}
      {!showWelcome && (<>
      <SafeAreaView edges={['top']} style={{ paddingTop: 4 }}>
        <View style={styles.header}>
          {/* Left cluster: Back arrow (step > 0) + brand mark.
              Sep 2026: an explicit Back is now surfaced next to the brand
              so users don't have to rely on the OS swipe gesture. The
              gesture still works — this only adds visual affordance. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            {step > 0 && (
              <Pressable
                testID="onboarding-back"
                onPress={goBack}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={t('onboarding.back_a11y', { defaultValue: (i18n.language || 'it').startsWith('it') ? 'Torna allo step precedente' : 'Go back to previous step' })}
                style={{ padding: spacing.xs, marginLeft: -spacing.xs }}
              >
                <Ionicons name="chevron-back" size={24} color={colors.onSurface} />
              </Pressable>
            )}
            <View style={[styles.brandDot, { backgroundColor: colors.brandPrimary }]} />
            <Text style={[typography.emphasized, { color: colors.onSurface, letterSpacing: -0.2 }]}>HomeTPM</Text>
          </View>
          {/* Right cluster: global "Skip onboarding" — intentionally
              HIDDEN on the location step (step 9) so it isn't confused
              with "skip only the city". The location step has its own
              inline "Configura più tardi" secondary CTA below the
              search field. Also hidden on step 0 (welcome) and the
              final summary. */}
          {step > 0 && step < TOTAL_STEPS - 1 && step !== 9 && (
            <Pressable testID="onboarding-skip" onPress={skip} hitSlop={12}>
              <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>{t('onboarding.skip')}</Text>
            </Pressable>
          )}
        </View>
        <View style={{ paddingTop: spacing.xs, paddingBottom: spacing.md }}>
          <OnboardingProgress step={step} total={TOTAL_STEPS} />
        </View>
      </SafeAreaView>

      <Animated.View
        key={step}
        entering={SlideInRight.duration(260)}
        exiting={SlideOutLeft.duration(200)}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.scrollBody} showsVerticalScrollIndicator={false}>
          {/* Chapter eyebrow — sets the editorial tone */}
          <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
            {t(CHAPTERS[step], { defaultValue: '' })}
          </Text>

          {/* ---------------- STEP 0 · Welcome ---------------- */}
          {step === 0 && (
            <Animated.View entering={FadeIn.duration(320)}>
              <Text style={[typography.display, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.welcome.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.lg }]}>
                {t('onboarding.welcome.body')}
              </Text>
              <View style={{ marginTop: spacing.xxl }}>
                <NarrativeChip icon="home-outline" text={t('onboarding.welcome.chip_1', { defaultValue: 'We start from your rooms' })} colors={colors} />
                <NarrativeChip icon="pulse-outline"  text={t('onboarding.welcome.chip_2', { defaultValue: 'We learn how you live' })} colors={colors} />
                <NarrativeChip icon="sparkles-outline" text={t('onboarding.welcome.chip_3', { defaultValue: 'We build your care plan' })} colors={colors} />
              </View>
            </Animated.View>
          )}

          {/* ---------------- STEP 1 · Household ---------------- */}
          {step === 1 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.household.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('onboarding.household.body')}
              </Text>

              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                <StepperCounter
                  testID="hh"
                  icon="people-outline"
                  label={t('onboarding.household.people_label')}
                  value={household}
                  onChange={setHousehold}
                  min={1}
                  max={10}
                />
                <StepperCounter
                  testID="cats"
                  icon="paw-outline"
                  label={t('onboarding.household.cats')}
                  value={cats}
                  onChange={setCats}
                  min={0}
                  max={5}
                />
                <StepperCounter
                  testID="dogs"
                  icon="paw-outline"
                  label={t('onboarding.household.dogs')}
                  value={dogs}
                  onChange={setDogs}
                  min={0}
                  max={5}
                />
              </View>
            </>
          )}

          {/* ---------------- STEP 2 · Rooms ---------------- */}
          {step === 2 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.rooms.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('onboarding.rooms.body')}
              </Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                {ROOM_OPTIONS.map(r => (
                  <StepperCounter
                    key={r.key}
                    testID={`room-${r.key}`}
                    icon={r.icon}
                    label={t(r.nameKey)}
                    accent={r.accent}
                    value={roomCounts[r.key] || 0}
                    onChange={(n) => setRoomCounts(prev => ({ ...prev, [r.key]: n }))}
                    min={0}
                    max={9}
                    compact
                  />
                ))}
              </View>
              <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: spacing.lg, textAlign: 'center' }]}>
                {t('onboarding.rooms.total', { count: totalRooms, defaultValue: `${totalRooms} rooms` })}
              </Text>
            </>
          )}

          {/* ---------------- STEP 3 · Appliances ---------------- */}
          {step === 3 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.appliances.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('onboarding.appliances.body')}
              </Text>
              <View style={styles.applianceGrid}>
                {APPLIANCE_OPTIONS.map(a => {
                  const active = applianceKeys.has(a.key);
                  return (
                    <ApplianceTile
                      key={a.key}
                      testID={`appliance-chip-${a.key}`}
                      icon={a.icon}
                      label={t(a.nameKey)}
                      accent={a.accent}
                      selected={active}
                      onPress={() => toggleAppliance(a.key)}
                      colors={colors}
                    />
                  );
                })}
              </View>
              {/* Discreet reassurance so users understand this list isn't
                  exhaustive and won't lock them out of future extras
                  (barbecue, camino, stufa, robot, depuratore, piscina, …). */}
              <View style={[styles.appliancesHint, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
                <Ionicons name="information-circle-outline" size={16} color={colors.onSurfaceTertiary} />
                <Text style={[typography.caption, { color: colors.onSurfaceSecondary, marginLeft: spacing.sm, flex: 1 }]}>
                  {t('onboarding.appliances.hint')}
                </Text>
              </View>
            </>
          )}

          {/* ---------------- STEP 4 · Robot ---------------- */}
          {step === 4 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.robot.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('onboarding.robot.body')}
              </Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                {ROBOT_OPTIONS.map(r => (
                  <SelectableCard
                    key={r.key}
                    testID={`robot-${r.key}`}
                    title={t(`onboarding.robot.${r.key}.title`)}
                    subtitle={t(`onboarding.robot.${r.key}.desc`)}
                    selected={robotType === r.key}
                    accent={r.accent}
                    onPress={() => setRobotType(r.key)}
                    renderIcon={() => <RobotIllustration variant={r.key} size={44} color={robotType === r.key ? colors.onBrandPrimary : r.accent} />}
                  />
                ))}
              </View>
            </>
          )}

          {/* ---------------- STEP 5 · House style ---------------- */}
          {step === 5 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.profile.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('onboarding.profile.body')}
              </Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                {PROFILE_OPTIONS.map(p => (
                  <SelectableCard
                    key={p.key}
                    testID={`profile-${p.key}`}
                    title={t(`onboarding.profile.${p.key}.title`)}
                    subtitle={t(`onboarding.profile.${p.key}.desc`)}
                    selected={profile === p.key}
                    accent={p.accent}
                    onPress={() => setProfile(p.key)}
                    renderIcon={() => (
                      <ProfileIllustration
                        variant={p.key}
                        size={44}
                        color={profile === p.key ? colors.onBrandPrimary : p.accent}
                      />
                    )}
                  />
                ))}
              </View>
            </>
          )}

          {/* ---------------- STEP 6 · House type (dedicated carousel) ---------------- */}
          {step === 6 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.house_type.title', {
                  defaultValue: (i18n.language || 'it').startsWith('it')
                    ? 'Che tipo di casa hai?'
                    : 'What type of home is yours?',
                })}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('onboarding.house_type.body', {
                  defaultValue: (i18n.language || 'it').startsWith('it')
                    ? "Scegli l'abitazione che rappresenta meglio la tua casa."
                    : 'Pick the home that best represents yours.',
                })}
              </Text>
              {/* Carousel is intentionally rendered OUTSIDE the padded step
                  container in the parent ScrollView-content — but here we
                  keep it inside since horizontal FlatList handles its own
                  paging. The card width already accounts for the outer
                  padding. */}
              <View style={{ marginTop: spacing.xl, marginHorizontal: -spacing.xl }}>
                <HouseTypeCarousel
                  value={houseType}
                  onSelect={(t) => setHouseType(t)}
                />
              </View>
            </>
          )}

          {/* ---------------- STEP 7 · Daily pace ---------------- */}
          {step === 7 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.pace.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('onboarding.pace.body')}
              </Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                {PACE_OPTIONS.map(opt => (
                  <SelectableCard
                    key={opt.key}
                    testID={`pace-${opt.key}`}
                    title={t(`onboarding.pace.${opt.key}.title`)}
                    subtitle={t(`onboarding.pace.${opt.key}.desc`)}
                    selected={pace === opt.key}
                    accent={opt.accent}
                    onPress={() => setPace(opt.key)}
                    renderIcon={() => (
                      <PaceIllustration
                        variant={opt.key}
                        size={44}
                        color={pace === opt.key ? colors.onBrandPrimary : opt.accent}
                      />
                    )}
                  />
                ))}
              </View>
            </>
          )}

          {/* ---------------- STEP 8 · Home features (optional) ---------------- */}
          {step === 8 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.features.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('onboarding.features.body')}
              </Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                {visibleFeatures.map(f => {
                  const selected = homeFeatures.has(f.key);
                  return (
                    <FeatureRow
                      key={f.key}
                      testID={`feature-${f.key}`}
                      icon={f.icon}
                      accent={f.accent}
                      label={t(f.labelKey)}
                      description={t(f.descKey)}
                      selected={selected}
                      onPress={() => toggleFeature(f.key)}
                      colors={colors}
                    />
                  );
                })}
              </View>
              {homeFeatures.size === 0 && (
                <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: spacing.xl, textAlign: 'center' }]}>
                  {t('onboarding.features.optional_hint')}
                </Text>
              )}
            </>
          )}

          {/* ---------------- STEP 9 · Location ---------------- */}
          {step === 9 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.location.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('onboarding.location.body')}
              </Text>

              <View style={{ marginTop: spacing.xl }}>
                <PremiumCard padded={false} elevated="soft" bordered style={{ paddingHorizontal: spacing.lg, paddingVertical: 14, flexDirection: 'row', alignItems: 'center' }}>
                  <Ionicons name="search-outline" size={20} color={colors.onSurfaceTertiary} />
                  <TextInput
                    testID="location-search-input"
                    value={locationQuery}
                    onChangeText={setLocationQuery}
                    placeholder={t('onboarding.location.placeholder')}
                    placeholderTextColor={colors.onSurfaceTertiary}
                    style={{ flex: 1, marginLeft: spacing.md, color: colors.onSurface, fontSize: 16 }}
                  />
                  {searchingLoc && <ActivityIndicator color={colors.brandPrimary} size="small" />}
                </PremiumCard>

                {locationPicked && (
                  <Animated.View entering={FadeIn.duration(220)} style={{ marginTop: spacing.md }}>
                    <PremiumCard
                      padded={false}
                      elevated="floating"
                      bordered
                      style={{ paddingHorizontal: spacing.lg, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.brandPrimary + '14', borderColor: colors.brandPrimary, borderWidth: 1.5 }}
                    >
                      <View style={[styles.locationDot, { backgroundColor: colors.brandPrimary }]}>
                        <Ionicons name="location" size={18} color={colors.onBrandPrimary} />
                      </View>
                      <View style={{ flex: 1, marginLeft: spacing.md }}>
                        <Text style={[typography.emphasized, { color: colors.onSurface }]}>{locationPicked.label}</Text>
                        <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 2 }]}>
                          {locationPicked.lat.toFixed(2)}, {locationPicked.lon.toFixed(2)}
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => { Haptics.selectionAsync(); setLocationPicked(null); }}
                        hitSlop={10}
                      >
                        <Ionicons name="close-circle" size={22} color={colors.brandPrimary} />
                      </Pressable>
                    </PremiumCard>
                  </Animated.View>
                )}

                {!locationPicked && locationResults.length > 0 && (
                  <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
                    {locationResults.map((r, idx) => (
                      <PremiumCard
                        key={`${r.name}-${idx}`}
                        testID={`loc-result-${idx}`}
                        onPress={() => {
                          Haptics.selectionAsync();
                          const label = [r.name, r.admin1, r.country].filter(Boolean).join(', ');
                          setLocationPicked({ lat: r.lat, lon: r.lon, label, country_code: r.country_code });
                          setLocationQuery('');
                          setLocationResults([]);
                        }}
                        padded={false}
                        elevated="soft"
                        bordered
                        style={{ paddingHorizontal: spacing.lg, paddingVertical: 14, flexDirection: 'row', alignItems: 'center' }}
                      >
                        <Ionicons name="navigate-outline" size={18} color={colors.onSurfaceTertiary} />
                        <View style={{ flex: 1, marginLeft: spacing.md }}>
                          <Text style={[typography.emphasized, { color: colors.onSurface }]}>{r.name}</Text>
                          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 2 }]}>
                            {[r.admin1, r.country].filter(Boolean).join(', ')}
                          </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
                      </PremiumCard>
                    ))}
                  </View>
                )}

                {/* Inline "Configure later" — Sep 2026 UX fix. This
                    replaces the ambiguous global "Skip" on the location
                    step. It ONLY skips the city selection: all previous
                    step inputs are preserved, the flow advances to the
                    summary, and the Home + task plan are generated
                    normally. Location can be added later from
                    Settings → Location. */}
                {!locationPicked && (
                  <Pressable
                    testID="onboarding-location-skip"
                    onPress={() => {
                      Haptics.selectionAsync();
                      setLocationPicked(null);
                      setLocationQuery('');
                      setLocationResults([]);
                      goNext();
                    }}
                    style={{
                      alignSelf: 'center',
                      marginTop: spacing.xl,
                      paddingHorizontal: spacing.lg,
                      paddingVertical: 10,
                    }}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('onboarding.location.skip_a11y', {
                      defaultValue: (i18n.language || 'it').startsWith('it')
                        ? 'Salta solo questo passo e configura la posizione più tardi'
                        : 'Skip just this step and configure location later',
                    })}
                  >
                    <Text style={[typography.body, {
                      color: colors.brandPrimary,
                      textDecorationLine: 'underline',
                      fontWeight: '600',
                    }]}>
                      {t('onboarding.location.skip_cta', {
                        defaultValue: (i18n.language || 'it').startsWith('it')
                          ? 'Configura più tardi'
                          : 'Configure later',
                      })}
                    </Text>
                  </Pressable>
                )}
              </View>
            </>
          )}

          {/* ---------------- STEP 10 · Ready ---------------- */}
          {step === 10 && (
            <>
              <Text style={[typography.display, { color: colors.onSurface, marginTop: spacing.md }]}>
                {t('onboarding.summary.title')}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.md }]}>
                {t('onboarding.summary.body')}
              </Text>

              <PremiumCard
                elevated="floating"
                bordered
                style={{ marginTop: spacing.xl, padding: spacing.xl }}
              >
                <SummaryLine icon="home-outline"       label={t('onboarding.summary.rooms_count', { count: totalRooms })} colors={colors} />
                <SummaryLine icon="people-outline"     label={t('onboarding.summary.people_count', { count: household })} colors={colors} />
                {(cats + dogs) > 0 && (
                  <SummaryLine icon="paw-outline"      label={t('onboarding.summary.pets_line', { cats, dogs })} colors={colors} />
                )}
                <SummaryLine icon="cube-outline"       label={t('onboarding.summary.appliances_count', { count: applianceKeys.size })} colors={colors} />
                {homeFeatures.size > 0 && (
                  <SummaryLine icon="sparkles-outline" label={t('onboarding.summary.features_count', { count: homeFeatures.size })} colors={colors} />
                )}
                {robotType !== 'none' && (
                  <SummaryLine icon="hardware-chip-outline" label={t(`onboarding.robot.${robotType}.title`)} colors={colors} />
                )}
                <SummaryLine icon="pulse-outline"      label={t(`onboarding.profile.${profile}.title`)} colors={colors} />
                <SummaryLine icon="speedometer-outline" label={t(`onboarding.pace.${pace}.title`)} colors={colors} />
                {locationPicked && (
                  <SummaryLine icon="location-outline" label={locationPicked.label} colors={colors} />
                )}
              </PremiumCard>

              <View style={[styles.estimateBox, { backgroundColor: colors.brandPrimary + '14', borderColor: colors.brandPrimary + '35' }]}>
                <Ionicons name="checkmark-done-outline" size={18} color={colors.brandPrimary} />
                <Text style={[typography.emphasized, { color: colors.onSurface, marginLeft: spacing.sm, flex: 1 }]}>
                  {t('onboarding.summary.estimated_tasks', { n: estimatedTasks })}
                </Text>
              </View>
            </>
          )}
        </ScrollView>
      </Animated.View>

      {/* Footer CTAs */}
      <SafeAreaView edges={['bottom']} style={[styles.footer, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
        {step > 0 && (
          <Pressable testID="onboarding-back" onPress={goBack} disabled={busy} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
            <Text style={[typography.emphasized, { color: colors.onSurface }]}>{t('onboarding.back')}</Text>
          </Pressable>
        )}
        <Pressable
          testID="onboarding-next"
          onPress={step === TOTAL_STEPS - 1 ? submit : goNext}
          disabled={busy || !canNext}
          style={({ pressed }) => [
            styles.primaryBtn,
            {
              backgroundColor: canNext ? colors.brandPrimary : colors.surfaceTertiary,
              opacity: pressed || busy ? 0.85 : 1,
            },
            shadows.floating,
          ]}
        >
          {busy ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
            <>
              <Text style={[typography.emphasized, { color: canNext ? colors.onBrandPrimary : colors.onSurfaceTertiary }]}>
                {step === 0 ? t('onboarding.welcome.cta') : step === TOTAL_STEPS - 1 ? t('onboarding.generate') : t('onboarding.next')}
              </Text>
              <Ionicons name="arrow-forward" size={18} color={canNext ? colors.onBrandPrimary : colors.onSurfaceTertiary} />
            </>
          )}
        </Pressable>
      </SafeAreaView>
      </>)}

      <PlanGenerationOverlay
        visible={genVisible}
        apiFinished={genApiDone}
        onDone={() => {
          setGenVisible(false);
          // Post Digital Twin pivot: jump directly to the main home.
          router.replace('/(tabs)/home');
        }}
      />
    </View>
  );
}

// ─── Small helper components ──────────────────────────────────────────────

function NarrativeChip({ icon, text, colors }: { icon: keyof typeof Ionicons.glyphMap; text: string; colors: any }) {
  return (
    <View style={[styles.narrativeChip, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
      <View style={[styles.narrativeDot, { backgroundColor: colors.brandPrimary + '22' }]}>
        <Ionicons name={icon} size={16} color={colors.brandPrimary} />
      </View>
      <Text style={[typography.body, { color: colors.onSurfaceSecondary, flex: 1, marginLeft: spacing.md }]}>{text}</Text>
    </View>
  );
}

function SummaryLine({ icon, label, colors }: { icon: keyof typeof Ionicons.glyphMap; label: string; colors: any }) {
  return (
    <View style={styles.summaryRow}>
      <View style={[styles.summaryDot, { backgroundColor: colors.brandPrimary + '18' }]}>
        <Ionicons name={icon} size={15} color={colors.brandPrimary} />
      </View>
      <Text style={[typography.body, { color: colors.onSurface, flex: 1, marginLeft: spacing.md }]}>{label}</Text>
    </View>
  );
}

function ApplianceTile({
  icon, label, accent, selected, onPress, colors, testID,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  accent: string;
  selected: boolean;
  onPress: () => void;
  colors: any;
  testID?: string;
}) {
  return (
    <PremiumCard
      onPress={onPress}
      testID={testID}
      elevated={selected ? 'floating' : 'soft'}
      bordered
      padded={false}
      style={{
        width: '31%',
        aspectRatio: 1,
        alignItems: 'center',
        justifyContent: 'center',
        borderColor: selected ? accent : colors.border,
        borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
        backgroundColor: selected ? accent + '14' : colors.surfaceSecondary,
      }}
    >
      <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? accent : accent + '18' }}>
        <Ionicons name={icon} size={22} color={selected ? colors.onBrandPrimary : accent} />
      </View>
      <Text style={[typography.caption, { color: colors.onSurface, marginTop: 8, textAlign: 'center', paddingHorizontal: 4 }]} numberOfLines={2}>
        {label}
      </Text>
    </PremiumCard>
  );
}

// Feature row — visually consistent with the SelectableCard family used
// elsewhere in the onboarding (Robot/Profile/Pace steps). Left circular
// icon slot in the pastel accent tint + label/description + right check.
function FeatureRow({
  icon, accent, label, description, selected, onPress, colors, testID,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  accent: string;
  label: string;
  description: string;
  selected: boolean;
  onPress: () => void;
  colors: any;
  testID?: string;
}) {
  return (
    <PremiumCard
      onPress={onPress}
      testID={testID}
      elevated={selected ? 'floating' : 'soft'}
      bordered
      padded={false}
      style={{
        paddingHorizontal: spacing.lg,
        paddingVertical: 14,
        flexDirection: 'row',
        alignItems: 'center',
        borderColor: selected ? accent : colors.border,
        borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
        backgroundColor: selected ? accent + '14' : colors.surfaceSecondary,
      }}
    >
      <View style={{
        width: 44, height: 44, borderRadius: 22,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: selected ? accent : accent + '1F',
      }}>
        <Ionicons name={icon} size={22} color={selected ? colors.onBrandPrimary : accent} />
      </View>
      <View style={{ flex: 1, marginLeft: spacing.md }}>
        <Text style={[typography.emphasized, { color: colors.onSurface }]} numberOfLines={1}>{label}</Text>
        <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 2 }]} numberOfLines={2}>{description}</Text>
      </View>
      <View style={{
        width: 24, height: 24, borderRadius: 12,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: selected ? accent : 'transparent',
        borderWidth: selected ? 0 : 1.5,
        borderColor: colors.border,
      }}>
        {selected && <Ionicons name="checkmark" size={16} color={colors.onBrandPrimary} />}
      </View>
    </PremiumCard>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.xl, paddingVertical: spacing.lg,
  },
  brandDot: { width: 10, height: 10, borderRadius: 5 },
  scrollBody: {
    paddingHorizontal: spacing.xl,
    // Extra top padding so the chapter eyebrow doesn't hug the progress
    // bar. Combined with the eyebrow's own line-height this gives ~24px
    // of clean breathing room even on notched devices.
    paddingTop: spacing.xl,
    // Enough bottom padding so the last card is never covered by the
    // floating CTA footer (which uses insets.bottom + 100px approx).
    paddingBottom: 160,
  },
  narrativeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: spacing.md,
  },
  narrativeDot: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  applianceGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    marginTop: spacing.xl,
    justifyContent: 'flex-start',
  },
  appliancesHint: {
    marginTop: spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  summaryRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 10,
  },
  summaryDot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  estimateBox: {
    marginTop: spacing.lg,
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  locationDot: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  footer: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    paddingHorizontal: spacing.xl, paddingVertical: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row', gap: spacing.md, alignItems: 'center',
  },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 12, paddingHorizontal: 8 },
  primaryBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing.sm, paddingVertical: 15, borderRadius: 999,
  },
});
