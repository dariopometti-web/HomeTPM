import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, ActivityIndicator, Alert, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import Animated, { SlideInRight, SlideOutLeft } from 'react-native-reanimated';
import PlanGenerationOverlay from '@/src/components/PlanGenerationOverlay';
import WelcomeCarousel from '@/src/components/WelcomeCarousel';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, HouseProfile, DailyPace, RobotType } from '@/src/api';
import { storage } from '@/src/utils/storage';

const ONBOARDING_KEY = 'homeflow.onboarding.completed.v1';

const ROOM_OPTIONS: { key: string; nameKey: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'kitchen', nameKey: 'rooms.kitchen', icon: 'restaurant-outline' },
  { key: 'bathroom', nameKey: 'rooms.bathroom', icon: 'water-outline' },
  { key: 'bedroom', nameKey: 'rooms.bedroom', icon: 'bed-outline' },
  { key: 'living_room', nameKey: 'rooms.living_room', icon: 'tv-outline' },
  { key: 'laundry', nameKey: 'rooms.laundry', icon: 'shirt-outline' },
  { key: 'garage', nameKey: 'rooms.garage', icon: 'car-outline' },
  { key: 'garden', nameKey: 'rooms.garden', icon: 'leaf-outline' },
  { key: 'balcony', nameKey: 'rooms.balcony', icon: 'sunny-outline' },
];

const APPLIANCE_OPTIONS: { key: string; nameKey: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'ac', nameKey: 'appliance.categories.ac', icon: 'snow-outline' },
  { key: 'washer', nameKey: 'appliance.categories.washer', icon: 'water-outline' },
  { key: 'dryer', nameKey: 'appliance.categories.dryer', icon: 'thermometer-outline' },
  { key: 'fridge', nameKey: 'appliance.categories.fridge', icon: 'cube-outline' },
  { key: 'oven', nameKey: 'appliance.categories.oven', icon: 'flame-outline' },
  { key: 'dishwasher', nameKey: 'appliance.categories.dishwasher', icon: 'restaurant-outline' },
  { key: 'coffee', nameKey: 'appliance.categories.coffee', icon: 'cafe-outline' },
  { key: 'robot_vacuum', nameKey: 'appliance.categories.robot_vacuum', icon: 'hardware-chip-outline' },
  { key: 'tv', nameKey: 'appliance.categories.tv', icon: 'tv-outline' },
  { key: 'boiler', nameKey: 'appliance.categories.boiler', icon: 'flame-outline' },
];

// 4 elegant house profiles (June 2026 rebrand)
const PROFILE_OPTIONS: { key: Exclude<HouseProfile, 'relax' | 'premium'>; emoji: string; color: string }[] = [
  { key: 'minimalist', emoji: '🍃', color: '#9BB3A2' },
  { key: 'relaxed', emoji: '🌿', color: '#34C759' },
  { key: 'balanced', emoji: '✨', color: '#0A84FF' },
  { key: 'impeccable', emoji: '💎', color: '#AF52DE' },
];

// 4 qualitative pace levels (replaces raw minute ranges)
const PACE_OPTIONS: { key: DailyPace; emoji: string }[] = [
  { key: 'minimum', emoji: '🌱' },
  { key: 'light', emoji: '🌿' },
  { key: 'steady', emoji: '⚡' },
  { key: 'intense', emoji: '🔥' },
];

// Single robot question with 3 states
const ROBOT_OPTIONS: { key: RobotType; emoji: string }[] = [
  { key: 'none', emoji: '🚫' },
  { key: 'vacuum', emoji: '🌀' },
  { key: 'vacuum_mop', emoji: '💧' },
];

const TOTAL_STEPS = 9;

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
    laundry: 0, garage: 0, garden: 0, balcony: 0,
  });
  const [applianceKeys, setApplianceKeys] = useState<Set<string>>(new Set());
  const [robotType, setRobotType] = useState<RobotType>('none');
  const [profile, setProfile] = useState<'minimalist' | 'relaxed' | 'balanced' | 'impeccable'>('balanced');
  const [pace, setPace] = useState<DailyPace>('light');
  // Location step (mandatory for AI Assistant / Weather)
  const [locationQuery, setLocationQuery] = useState<string>('');
  const [locationResults, setLocationResults] = useState<any[]>([]);
  const [locationPicked, setLocationPicked] = useState<{ lat: number; lon: number; label: string; country_code?: string } | null>(null);
  const [searchingLoc, setSearchingLoc] = useState(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [genVisible, setGenVisible] = useState<boolean>(false);
  const [genApiDone, setGenApiDone] = useState<boolean>(false);
  // The welcome carousel plays before step 1 for first-time users. Skippable.
  const [showWelcome, setShowWelcome] = useState<boolean>(true);

  const progress = (step + 1) / TOTAL_STEPS;
  const totalRooms = Object.values(roomCounts).reduce((a, b) => a + Math.max(0, b), 0);

  const bumpRoom = (key: string, delta: number) => {
    Haptics.selectionAsync();
    setRoomCounts(rc => ({ ...rc, [key]: Math.max(0, Math.min(9, (rc[key] || 0) + delta)) }));
  };

  const toggle = (setter: (v: Set<string>) => void, current: Set<string>, key: string) => {
    Haptics.selectionAsync();
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    setter(next);
  };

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
      // Drop 0-count entries so the backend gets a compact payload.
      const compactRoomCounts: Record<string, number> = {};
      for (const [k, v] of Object.entries(roomCounts)) if (v > 0) compactRoomCounts[k] = v;
      await HomeTPM.applyOnboarding({
        house_profile: profile,
        daily_pace: pace,
        robot_type: robotType,
        household_size: household,
        pet_counts: { cats, dogs },
        has_pets: (cats + dogs) > 0,
        room_counts: compactRoomCounts,
        appliance_keys: Array.from(applianceKeys),
        language: i18n.language,
        location: locationPicked ?? undefined,
      });
      try { await storage.setItem(ONBOARDING_KEY, 'true'); } catch {}
      setGenApiDone(true);
      // The overlay's onDone callback will handle the actual navigation
      // once both the API and the 4s narrative animation are complete.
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
      await HomeTPM.skipOnboarding();
      try { await storage.setItem(ONBOARDING_KEY, 'true'); } catch {}
      router.replace('/(tabs)/home');
    } catch (e) {
      // fail-open: still let the user in
      router.replace('/(tabs)/home');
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
    if (step === 7 && !locationPicked) return false; // mandatory location
    return true;
  })();

  // Debounced city search when the user types in the location step.
  React.useEffect(() => {
    if (step !== 7) return;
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

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="onboarding-screen">
      {showWelcome && (
        <WelcomeCarousel
          onFinished={() => setShowWelcome(false)}
          onSkipped={() => setShowWelcome(false)}
        />
      )}
      {!showWelcome && (<>
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <View style={[styles.dot, { backgroundColor: colors.brandPrimary }]} />
            <Text style={{ color: colors.onSurface, fontWeight: '700' }}>HomeTPM</Text>
          </View>
          {step > 0 && step < TOTAL_STEPS - 1 && (
            <Pressable testID="onboarding-skip" onPress={skip} hitSlop={12}>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13 }}>{t('onboarding.skip')}</Text>
            </Pressable>
          )}
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progress * 100}%`, backgroundColor: colors.brandPrimary }]} />
        </View>
      </SafeAreaView>

      <Animated.View key={step} entering={SlideInRight.duration(220)} exiting={SlideOutLeft.duration(160)} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
          {step === 0 && (
            <View style={{ marginTop: spacing.xl * 2 }}>
              <Text style={[styles.eyebrow, { color: colors.brandPrimary }]}>{t('onboarding.welcome.eyebrow')}</Text>
              <Text style={[styles.heroTitle, { color: colors.onSurface }]}>{t('onboarding.welcome.title')}</Text>
              <Text style={[styles.body, { color: colors.onSurfaceSecondary, marginTop: spacing.lg }]}>
                {t('onboarding.welcome.body')}
              </Text>
            </View>
          )}

          {step === 1 && (
            <View>
              <Text style={[styles.title, { color: colors.onSurface }]}>{t('onboarding.household.title')}</Text>
              <Text style={[styles.body, { color: colors.onSurfaceTertiary }]}>{t('onboarding.household.body')}</Text>

              <Text style={[styles.section, { color: colors.onSurface, marginTop: spacing.xl }]}>{t('onboarding.household.people_label')}</Text>
              <View style={styles.counterRow}>
                <Pressable
                  testID="hh-minus"
                  onPress={() => { Haptics.selectionAsync(); setHousehold(Math.max(1, household - 1)); }}
                  style={[styles.counterBtn, { backgroundColor: colors.surfaceSecondary }]}
                >
                  <Ionicons name="remove" size={22} color={colors.onSurface} />
                </Pressable>
                <Text style={[styles.counterValue, { color: colors.onSurface }]}>{household}</Text>
                <Pressable
                  testID="hh-plus"
                  onPress={() => { Haptics.selectionAsync(); setHousehold(Math.min(10, household + 1)); }}
                  style={[styles.counterBtn, { backgroundColor: colors.surfaceSecondary }]}
                >
                  <Ionicons name="add" size={22} color={colors.onSurface} />
                </Pressable>
              </View>

              <Text style={[styles.section, { color: colors.onSurface, marginTop: spacing.xl }]}>
                {t('onboarding.household.pets_label')}
              </Text>
              <PetCounter
                testID="cats"
                icon="paw-outline"
                label={t('onboarding.household.cats')}
                value={cats}
                onChange={setCats}
                colors={colors}
              />
              <View style={{ height: spacing.sm }} />
              <PetCounter
                testID="dogs"
                icon="paw-outline"
                label={t('onboarding.household.dogs')}
                value={dogs}
                onChange={setDogs}
                colors={colors}
              />
            </View>
          )}

          {step === 2 && (
            <View>
              <Text style={[styles.title, { color: colors.onSurface }]}>{t('onboarding.rooms.title')}</Text>
              <Text style={[styles.body, { color: colors.onSurfaceTertiary }]}>{t('onboarding.rooms.body')}</Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.sm }}>
                {ROOM_OPTIONS.map(r => (
                  <View key={r.key} style={[styles.roomCounterRow, { backgroundColor: colors.surfaceSecondary }]}>
                    <Ionicons name={r.icon} size={20} color={colors.brandPrimary} />
                    <Text style={{ color: colors.onSurface, fontWeight: '600', flex: 1, marginLeft: spacing.md }}>
                      {t(r.nameKey)}
                    </Text>
                    <Pressable
                      testID={`room-minus-${r.key}`}
                      onPress={() => bumpRoom(r.key, -1)}
                      style={[styles.smallBtn, { backgroundColor: colors.surface }]}
                    >
                      <Ionicons name="remove" size={16} color={roomCounts[r.key] > 0 ? colors.onSurface : colors.onSurfaceTertiary} />
                    </Pressable>
                    <Text testID={`room-value-${r.key}`} style={{ color: colors.onSurface, fontWeight: '700', minWidth: 24, textAlign: 'center' }}>
                      {roomCounts[r.key] || 0}
                    </Text>
                    <Pressable
                      testID={`room-plus-${r.key}`}
                      onPress={() => bumpRoom(r.key, 1)}
                      style={[styles.smallBtn, { backgroundColor: colors.brandPrimary }]}
                    >
                      <Ionicons name="add" size={16} color={colors.onBrandPrimary} />
                    </Pressable>
                  </View>
                ))}
              </View>
            </View>
          )}

          {step === 3 && (
            <View>
              <Text style={[styles.title, { color: colors.onSurface }]}>{t('onboarding.appliances.title')}</Text>
              <Text style={[styles.body, { color: colors.onSurfaceTertiary }]}>{t('onboarding.appliances.body')}</Text>
              <View style={styles.chipGrid}>
                {APPLIANCE_OPTIONS.map(a => {
                  const active = applianceKeys.has(a.key);
                  return (
                    <Pressable
                      key={a.key}
                      testID={`appliance-chip-${a.key}`}
                      onPress={() => toggle(setApplianceKeys, applianceKeys, a.key)}
                      style={[styles.chip, { backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}
                    >
                      <Ionicons name={a.icon} size={18} color={active ? colors.onBrandPrimary : colors.onSurface} />
                      <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurface, fontWeight: '600' }}>{t(a.nameKey)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {step === 4 && (
            <View>
              <Text style={[styles.title, { color: colors.onSurface }]}>{t('onboarding.robot.title')}</Text>
              <Text style={[styles.body, { color: colors.onSurfaceTertiary }]}>{t('onboarding.robot.body')}</Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                {ROBOT_OPTIONS.map(r => {
                  const active = robotType === r.key;
                  return (
                    <Pressable
                      key={r.key}
                      testID={`robot-${r.key}`}
                      onPress={() => { Haptics.selectionAsync(); setRobotType(r.key); }}
                      style={[styles.profileCard, { backgroundColor: active ? colors.brandPrimary + '15' : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}
                    >
                      <Text style={{ fontSize: 24 }}>{r.emoji}</Text>
                      <View style={{ flex: 1, marginLeft: spacing.md }}>
                        <Text style={{ color: colors.onSurface, fontSize: 17, fontWeight: '700' }}>{t(`onboarding.robot.${r.key}.title`)}</Text>
                        <Text style={{ color: colors.onSurfaceSecondary, fontSize: 13, marginTop: 2 }}>{t(`onboarding.robot.${r.key}.desc`)}</Text>
                      </View>
                      {active && <Ionicons name="checkmark-circle" size={22} color={colors.brandPrimary} />}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {step === 5 && (
            <View>
              <Text style={[styles.title, { color: colors.onSurface }]}>{t('onboarding.profile.title')}</Text>
              <Text style={[styles.body, { color: colors.onSurfaceTertiary }]}>{t('onboarding.profile.body')}</Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                {PROFILE_OPTIONS.map(p => {
                  const active = profile === p.key;
                  return (
                    <Pressable
                      key={p.key}
                      testID={`profile-${p.key}`}
                      onPress={() => { Haptics.selectionAsync(); setProfile(p.key); }}
                      style={[styles.profileCard, { backgroundColor: active ? colors.brandPrimary + '15' : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}
                    >
                      <Text style={{ fontSize: 24 }}>{p.emoji}</Text>
                      <View style={{ flex: 1, marginLeft: spacing.md }}>
                        <Text style={{ color: colors.onSurface, fontSize: 17, fontWeight: '700' }}>{t(`onboarding.profile.${p.key}.title`)}</Text>
                        <Text style={{ color: colors.onSurfaceSecondary, fontSize: 13, marginTop: 2 }}>{t(`onboarding.profile.${p.key}.desc`)}</Text>
                      </View>
                      {active && <Ionicons name="checkmark-circle" size={22} color={colors.brandPrimary} />}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {step === 6 && (
            <View>
              <Text style={[styles.title, { color: colors.onSurface }]}>{t('onboarding.pace.title')}</Text>
              <Text style={[styles.body, { color: colors.onSurfaceTertiary }]}>{t('onboarding.pace.body')}</Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                {PACE_OPTIONS.map(opt => {
                  const active = pace === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      testID={`pace-${opt.key}`}
                      onPress={() => { Haptics.selectionAsync(); setPace(opt.key); }}
                      style={[styles.profileCard, { backgroundColor: active ? colors.brandPrimary + '15' : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}
                    >
                      <Text style={{ fontSize: 24 }}>{opt.emoji}</Text>
                      <View style={{ flex: 1, marginLeft: spacing.md }}>
                        <Text style={{ color: colors.onSurface, fontSize: 17, fontWeight: '700' }}>{t(`onboarding.pace.${opt.key}.title`)}</Text>
                        <Text style={{ color: colors.onSurfaceSecondary, fontSize: 13, marginTop: 2 }}>{t(`onboarding.pace.${opt.key}.desc`)}</Text>
                      </View>
                      {active && <Ionicons name="checkmark-circle" size={22} color={colors.brandPrimary} />}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {step === 7 && (
            <View>
              <Text style={[styles.title, { color: colors.onSurface }]}>{t('onboarding.location.title')}</Text>
              <Text style={[styles.body, { color: colors.onSurfaceTertiary }]}>{t('onboarding.location.body')}</Text>
              <View style={{ marginTop: spacing.xl }}>
                <View style={[styles.profileCard, { backgroundColor: colors.surfaceSecondary }]}>
                  <Ionicons name="search-outline" size={20} color={colors.onSurfaceTertiary} />
                  <TextInput
                    testID="location-search-input"
                    value={locationQuery}
                    onChangeText={setLocationQuery}
                    placeholder={t('onboarding.location.placeholder')}
                    placeholderTextColor={colors.onSurfaceTertiary}
                    style={{ flex: 1, marginLeft: spacing.sm, color: colors.onSurface, fontSize: 16 }}
                  />
                  {searchingLoc && <ActivityIndicator color={colors.brandPrimary} size="small" />}
                </View>

                {locationPicked && (
                  <View style={[styles.profileCard, { backgroundColor: colors.brandPrimary + '18', borderColor: colors.brandPrimary, marginTop: spacing.md }]}>
                    <Ionicons name="location" size={20} color={colors.brandPrimary} />
                    <View style={{ flex: 1, marginLeft: spacing.sm }}>
                      <Text style={{ color: colors.onSurface, fontWeight: '700' }}>{locationPicked.label}</Text>
                      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>
                        {locationPicked.lat.toFixed(2)}, {locationPicked.lon.toFixed(2)}
                      </Text>
                    </View>
                    <Ionicons name="checkmark-circle" size={22} color={colors.brandPrimary} />
                  </View>
                )}

                {!locationPicked && locationResults.map((r, idx) => (
                  <Pressable
                    key={`${r.name}-${idx}`}
                    testID={`loc-result-${idx}`}
                    onPress={() => {
                      Haptics.selectionAsync();
                      const label = [r.name, r.admin1, r.country].filter(Boolean).join(', ');
                      setLocationPicked({ lat: r.lat, lon: r.lon, label, country_code: r.country_code });
                      setLocationQuery('');
                      setLocationResults([]);
                    }}
                    style={[styles.profileCard, { backgroundColor: colors.surfaceSecondary, marginTop: spacing.sm }]}
                  >
                    <Ionicons name="location-outline" size={18} color={colors.onSurfaceTertiary} />
                    <View style={{ flex: 1, marginLeft: spacing.sm }}>
                      <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{r.name}</Text>
                      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>
                        {[r.admin1, r.country].filter(Boolean).join(', ')}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {step === 8 && (
            <View>
              <Text style={[styles.title, { color: colors.onSurface }]}>{t('onboarding.summary.title')}</Text>
              <Text style={[styles.body, { color: colors.onSurfaceTertiary }]}>{t('onboarding.summary.body')}</Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                <SummaryRow icon="home-outline" label={t('onboarding.summary.rooms_count', { count: totalRooms })} colors={colors} />
                <SummaryRow icon="people-outline" label={t('onboarding.summary.people_count', { count: household })} colors={colors} />
                {(cats + dogs) > 0 && (
                  <SummaryRow icon="paw-outline" label={t('onboarding.summary.pets_line', { cats, dogs })} colors={colors} />
                )}
                <SummaryRow icon="cube-outline" label={t('onboarding.summary.appliances_count', { count: applianceKeys.size })} colors={colors} />
                {robotType !== 'none' && (
                  <SummaryRow icon="hardware-chip-outline" label={t(`onboarding.robot.${robotType}.title`)} colors={colors} />
                )}
                <SummaryRow icon="pulse-outline" label={t(`onboarding.profile.${profile}.title`)} colors={colors} />
                <SummaryRow icon="time-outline" label={t(`onboarding.pace.${pace}.title`)} colors={colors} />
                {locationPicked && (
                  <SummaryRow icon="location-outline" label={locationPicked.label} colors={colors} />
                )}
                <SummaryRow icon="checkmark-done-outline" label={t('onboarding.summary.estimated_tasks', { n: estimatedTasks })} colors={colors} />
              </View>
            </View>
          )}
        </ScrollView>
      </Animated.View>

      {/* Footer CTAs */}
      <SafeAreaView edges={['bottom']} style={[styles.footer, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
        {step > 0 && (
          <Pressable testID="onboarding-back" onPress={goBack} disabled={busy} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
            <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('onboarding.back')}</Text>
          </Pressable>
        )}
        <Pressable
          testID="onboarding-next"
          onPress={step === TOTAL_STEPS - 1 ? submit : goNext}
          disabled={busy || !canNext}
          style={({ pressed }) => [
            styles.primaryBtn,
            { backgroundColor: canNext ? colors.brandPrimary : colors.surfaceTertiary, opacity: pressed || busy ? 0.75 : 1 },
          ]}
        >
          {busy ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
            <>
              <Text style={{ color: colors.onBrandPrimary, fontWeight: '700', fontSize: 16 }}>
                {step === 0 ? t('onboarding.welcome.cta') : step === TOTAL_STEPS - 1 ? t('onboarding.generate') : t('onboarding.next')}
              </Text>
              <Ionicons name="arrow-forward" size={18} color={colors.onBrandPrimary} />
            </>
          )}
        </Pressable>
      </SafeAreaView>
      </>)}

      <PlanGenerationOverlay
        visible={genVisible}
        apiFinished={genApiDone}
        onDone={() => { setGenVisible(false); router.replace('/(tabs)/home'); }}
      />
    </View>
  );
}

function SummaryRow({ icon, label, colors }: { icon: any; label: string; colors: any }) {
  return (
    <View style={[stylesRow.row, { backgroundColor: colors.surfaceSecondary }]}>
      <Ionicons name={icon} size={18} color={colors.brandPrimary} />
      <Text style={{ color: colors.onSurface, fontWeight: '600', flex: 1, marginLeft: spacing.md }}>{label}</Text>
    </View>
  );
}

function PetCounter({ testID, icon, label, value, onChange, colors }: { testID: string; icon: any; label: string; value: number; onChange: (n: number) => void; colors: any }) {
  return (
    <View style={[stylesRow.row, { backgroundColor: colors.surfaceSecondary }]}>
      <Ionicons name={icon} size={20} color={colors.brandPrimary} />
      <Text style={{ color: colors.onSurface, fontWeight: '600', flex: 1, marginLeft: spacing.md }}>{label}</Text>
      <Pressable
        testID={`pet-${testID}-minus`}
        onPress={() => { Haptics.selectionAsync(); onChange(Math.max(0, value - 1)); }}
        style={[styles.smallBtn, { backgroundColor: colors.surface }]}
      >
        <Ionicons name="remove" size={16} color={value > 0 ? colors.onSurface : colors.onSurfaceTertiary} />
      </Pressable>
      <Text testID={`pet-${testID}-value`} style={{ color: colors.onSurface, fontWeight: '700', minWidth: 24, textAlign: 'center' }}>{value}</Text>
      <Pressable
        testID={`pet-${testID}-plus`}
        onPress={() => { Haptics.selectionAsync(); onChange(Math.min(5, value + 1)); }}
        style={[styles.smallBtn, { backgroundColor: colors.brandPrimary }]}
      >
        <Ionicons name="add" size={16} color={colors.onBrandPrimary} />
      </Pressable>
    </View>
  );
}

const stylesRow = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, borderRadius: radius.md },
});

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xl, paddingVertical: spacing.md },
  dot: { width: 10, height: 10, borderRadius: 5 },
  progressTrack: { height: 3, backgroundColor: 'rgba(120,120,128,0.15)', marginHorizontal: spacing.xl, borderRadius: 999, overflow: 'hidden' },
  progressFill: { height: 3, borderRadius: 999 },
  eyebrow: { fontSize: 13, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase' },
  heroTitle: { fontSize: 34, fontWeight: '800', lineHeight: 40, marginTop: spacing.md },
  title: { fontSize: 24, fontWeight: '800', marginTop: spacing.lg },
  body: { fontSize: 15, lineHeight: 22, marginTop: spacing.sm },
  section: { fontSize: 13, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: spacing.md },
  counterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xl },
  counterBtn: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  counterValue: { fontSize: 32, fontWeight: '800', minWidth: 60, textAlign: 'center' },
  petsRow: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, borderRadius: radius.md, marginTop: spacing.xl },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xl },
  chip: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 10, borderRadius: radius.pill, borderWidth: 1 },
  profileCard: { flexDirection: 'row', alignItems: 'center', padding: spacing.lg, borderRadius: radius.md, borderWidth: 1 },
  roomCounterRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: spacing.md, borderRadius: radius.md, gap: 8 },
  smallBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 12, paddingHorizontal: 8 },
  primaryBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingVertical: 14, borderRadius: radius.pill },
});
