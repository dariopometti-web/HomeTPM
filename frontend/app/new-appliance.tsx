import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, ActivityIndicator, Alert, Platform, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import Animated, { FadeIn, SlideInRight, SlideOutLeft } from 'react-native-reanimated';

import { spacing, radius, typography, shadows, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { useSubscription } from '@/src/subscription-context';
import { HomeTPM, Room, MaintenanceSuggestion, localizedFrequencyLabel, translateRoomName, translateApplianceCategory } from '@/src/api';
import PremiumCard from '@/src/components/premium/PremiumCard';
import SelectableCard from '@/src/components/premium/SelectableCard';
import OnboardingProgress from '@/src/components/premium/OnboardingProgress';
import ApplianceIllustration from '@/src/components/illustrations/ApplianceIllustration';

// -----------------------------------------------------------------------
// Add-Appliance Wizard — 5-step premium flow (Phase 2, June 2026).
//   Step 1 — Category (visual grid, live illustration preview)
//   Step 2 — Brand & Model (smart-input from backend catalog)
//   Step 3 — Room
//   Step 4 — Details (photo, purchase date, warranty, notes)
//   Step 5 — Ready → Save + maintenance suggestions
// The old form's state, API calls and suggestions modal are unchanged.
// -----------------------------------------------------------------------

const CATEGORIES: { key: string; accent: string }[] = [
  { key: 'ac',            accent: '#5AC8FA' },
  { key: 'washer',        accent: '#248A59' },
  { key: 'dryer',         accent: '#FF9500' },
  { key: 'fridge',        accent: '#AF52DE' },
  { key: 'oven',          accent: '#FF3B30' },
  { key: 'dishwasher',    accent: '#34C759' },
  { key: 'coffee',        accent: '#8E4B2A' },
  { key: 'robot_vacuum',  accent: '#8E8E93' },
  { key: 'tv',            accent: '#248A59' },
  { key: 'boiler',        accent: '#FF9F0A' },
  { key: 'microwave',     accent: '#0A84FF' },
  { key: 'hood',          accent: '#6E6E75' },
  // Escape hatch — lets the user register anything we don't have a preset
  // for. Category defaults to 'other', accent uses a neutral warm tone so
  // it visually reads as a placeholder that AI Vision can enrich later.
  { key: 'other',         accent: '#78716C' },
];

const TOTAL_STEPS = 5;

export default function NewAppliance() {
  const { colors } = useTheme();
  const { isPremium } = useSubscription();
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ name?: string; category?: string; brand?: string; model?: string; from_ai?: string }>();

  const [step, setStep] = useState(0);

  // ── Data model (unchanged from the previous single-form version) ──
  const [name, setName] = useState((params.name as string) || '');
  const [categoryKey, setCategoryKey] = useState(((params.category as string) || 'washer').toLowerCase());
  const [customCategoryKey, setCustomCategoryKey] = useState('');   // free-text or extended-catalog key
  const [customCategoryLabel, setCustomCategoryLabel] = useState(''); // human-readable label
  const [extendedCats, setExtendedCats] = useState<{ key: string; group: string }[]>([]);
  const [brand, setBrand] = useState((params.brand as string) || '');
  const [model, setModel] = useState((params.model as string) || '');
  const [serial, setSerial] = useState('');
  const [notes, setNotes] = useState('');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [purchaseDate, setPurchaseDate] = useState('');
  const [warrantyDate, setWarrantyDate] = useState('');
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Brand / model catalogs (unchanged behaviour)
  const [brandOptions, setBrandOptions] = useState<string[]>([]);
  const [modelOptions, setModelOptions] = useState<string[]>([]);

  // Suggestions modal
  const [showSuggest, setShowSuggest] = useState(false);
  const [suggestList, setSuggestList] = useState<MaintenanceSuggestion[]>([]);
  const [suggestSelected, setSuggestSelected] = useState<Set<number>>(new Set());
  const [createdApplianceId, setCreatedApplianceId] = useState<string | null>(null);
  const [suggestBusy, setSuggestBusy] = useState(false);
  // FASE 3 (June 2026) — last maintenance timing. Applies to ALL selected
  // suggestions of this appliance. `unknown` (default) creates
  // is_suggestion=True tasks that DO NOT hurt the health score.
  const [lastServiceOption, setLastServiceOption] = useState<'unknown' | 'recent' | 'weeks' | 'months'>('unknown');

  useEffect(() => { HomeTPM.rooms().then(setRooms).catch(() => {}); }, []);

  // Load extended catalog once; used as chip suggestions in the "Other" flow.
  useEffect(() => {
    HomeTPM.applianceCategories()
      .then(list => setExtendedCats(list.filter(c => !c.shortcut).map(c => ({ key: c.key, group: c.group }))))
      .catch(() => {});
  }, []);

  // When the user manually SWITCHES category (chip tap) we clear brand/model
  // because the brand catalog changes. But we must NEVER clear brand/model
  // on the INITIAL mount, otherwise pre-filled data from AI Vision (or any
  // future deep-link pre-fill) gets wiped before it can be persisted.
  const isInitialMount = useRef(true);
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
    } else {
      setBrand('');
      setModel('');
    }
    setModelOptions([]);
    HomeTPM.applianceBrands(categoryKey).then(setBrandOptions).catch(() => setBrandOptions([]));
  }, [categoryKey]);

  useEffect(() => {
    if (!brand) { setModelOptions([]); return; }
    HomeTPM.applianceModels(categoryKey, brand).then(setModelOptions).catch(() => setModelOptions([]));
  }, [brand, categoryKey]);

  const activeCategory = useMemo(() => CATEGORIES.find(c => c.key === categoryKey) || CATEGORIES[1], [categoryKey]);
  const displayName = name.trim() || [brand, model].filter(Boolean).join(' ') || translateApplianceCategory(categoryKey);

  const goNext = () => { Haptics.selectionAsync(); if (step < TOTAL_STEPS - 1) setStep(step + 1); };
  const goBack = () => { Haptics.selectionAsync(); if (step > 0) setStep(step - 1); else router.back(); };

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (perm.status !== 'granted') return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true, quality: 0.5, base64: true,
    });
    if (!res.canceled && res.assets[0]?.base64) {
      setPhotoBase64(`data:image/jpeg;base64,${res.assets[0].base64}`);
    }
  };

  const saveAppliance = async () => {
    setSaving(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      // For custom "other" flow: the actual saved category is what the user
      // typed / picked as chip. `device_category` is the structural key used
      // by the maintenance intelligence; `name` is the human-friendly device
      // name (e.g. "Purificatore camera Gaia").
      const finalCategoryKey = categoryKey === 'other'
        ? (customCategoryKey.trim() || 'other')
        : categoryKey;
      const payload: any = {
        name: displayName,
        category_key: finalCategoryKey,
        brand: brand || null,
        model: model || null,
        serial: serial || null,
        room_id: roomId,
        purchase_date: purchaseDate ? new Date(purchaseDate).toISOString() : null,
        warranty_expiry: warrantyDate ? new Date(warrantyDate).toISOString() : null,
        photo_base64: photoBase64,
        notes: notes || null,
      };
      const created = await HomeTPM.createAppliance(payload);
      setCreatedApplianceId(created.id);

      const s = await HomeTPM.maintenanceSuggestions(categoryKey);
      if (s.suggestions.length > 0) {
        setSuggestList(s.suggestions);
        setSuggestSelected(new Set(s.suggestions.map((_, i) => i)));
        setShowSuggest(true);
      } else {
        router.replace(`/appliance/${created.id}`);
      }
    } catch (e) {
      Alert.alert(String(e));
    } finally {
      setSaving(false);
    }
  };

  const applySelectedSuggestions = async () => {
    if (!createdApplianceId) { router.back(); return; }
    setSuggestBusy(true);
    try {
      const indices = Array.from(suggestSelected);
      if (indices.length > 0) {
        // Map the coarse "last maintenance" chip into a concrete ISO date
        // (or null for "unknown"). The backend will set is_suggestion=True
        // when a date is missing so the task doesn't dent the health score.
        const isoOffset = (days: number) => {
          const d = new Date();
          d.setDate(d.getDate() - days);
          return d.toISOString();
        };
        const dateForOption = () => {
          switch (lastServiceOption) {
            case 'recent': return isoOffset(3);
            case 'weeks': return isoOffset(21);
            case 'months': return isoOffset(90);
            default: return null;
          }
        };
        const value = dateForOption();
        const last_done: Record<string, string | null> = {};
        for (const i of indices) last_done[String(i)] = value;

        const result = await HomeTPM.applySuggestions(createdApplianceId, indices, last_done);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (Platform.OS !== 'web') Alert.alert(t('appliance.suggest_added', { count: result.count }));
      }
    } catch (e) {
      Alert.alert(String(e));
    } finally {
      setSuggestBusy(false);
      setShowSuggest(false);
      router.replace(`/appliance/${createdApplianceId}`);
    }
  };

  const skipSuggestions = () => {
    setShowSuggest(false);
    if (createdApplianceId) router.replace(`/appliance/${createdApplianceId}`);
    else router.back();
  };

  const toggleSuggestion = (i: number) => {
    Haptics.selectionAsync();
    setSuggestSelected(prev => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });
  };

  const canNext = (() => {
    if (step === 0) {
      if (!categoryKey) return false;
      if (categoryKey === 'other' && !customCategoryLabel.trim()) return false;
      return true;
    }
    return true;
  })();

  const chapter = ['category', 'brand_model', 'room', 'details', 'ready'][step];

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="new-appliance-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="cancel-btn" onPress={() => router.back()} hitSlop={10}>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>{t('common.cancel')}</Text>
          </Pressable>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <View style={[styles.brandDot, { backgroundColor: activeCategory.accent }]} />
            <Text style={[typography.emphasized, { color: colors.onSurface }]}>{t('appliance.add_title')}</Text>
          </View>
          <View style={{ width: 40 }} />
        </View>
        <OnboardingProgress step={step} total={TOTAL_STEPS} />
      </SafeAreaView>

      <Animated.View key={step} entering={SlideInRight.duration(240)} exiting={SlideOutLeft.duration(180)} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          <Text style={[typography.eyebrow, { color: activeCategory.accent }]}>
            {t(`appliance.wizard.${chapter}.eyebrow`, { defaultValue: 'Step' })}
          </Text>

          {/* STEP 1 — Category */}
          {step === 0 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.sm }]}>
                {t('appliance.wizard.category.title', { defaultValue: 'What are we adding?' })}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('appliance.wizard.category.body', { defaultValue: 'Pick a category. We will build the right maintenance plan for it.' })}
              </Text>

              {/* AI Vision CTA — PREMIUM. Free users see the affordance
                  with a PRO badge and land on /premium when tapped. No
                  Claude call is made on the free path. */}
              <Pressable
                testID="scan-ai-cta"
                onPress={() => {
                  Haptics.selectionAsync();
                  if (!isPremium) { router.push('/premium'); return; }
                  router.push('/appliance/scan');
                }}
                style={({ pressed }) => [
                  styles.scanCta,
                  {
                    backgroundColor: colors.brandPrimary + (isPremium ? 'FF' : '18'),
                    borderColor: colors.brandPrimary,
                    borderWidth: isPremium ? 0 : StyleSheet.hairlineWidth,
                    opacity: pressed ? 0.86 : 1,
                    marginTop: spacing.lg,
                  },
                ]}
              >
                <Ionicons name={isPremium ? 'sparkles' : 'lock-closed'} size={20} color={isPremium ? colors.onBrandPrimary : colors.brandPrimary} />
                <View style={{ flex: 1, marginLeft: spacing.md }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={{ color: isPremium ? colors.onBrandPrimary : colors.brandPrimary, fontWeight: '800', fontSize: 15 }}>
                      {t('appliance.scan_cta', { defaultValue: 'Scan with AI' })}
                    </Text>
                    {!isPremium && (
                      <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: colors.brandPrimary + '30' }}>
                        <Text style={{ color: colors.brandPrimary, fontSize: 9, fontWeight: '900', letterSpacing: 0.8 }}>PRO</Text>
                      </View>
                    )}
                  </View>
                  <Text style={{ color: isPremium ? colors.onBrandPrimary : colors.brandPrimary, fontSize: 12, opacity: 0.85, marginTop: 2 }}>
                    {isPremium
                      ? t('appliance.scan_cta_sub', { defaultValue: 'Photo or barcode — magic in 3 seconds' })
                      : t('appliance.scan_cta_locked_sub', { defaultValue: 'Unlock instant appliance recognition with Premium' })}
                  </Text>
                </View>
                <Ionicons name="arrow-forward" size={18} color={isPremium ? colors.onBrandPrimary : colors.brandPrimary} />
              </Pressable>

              <View style={styles.grid}>
                {CATEGORIES.map(c => (
                  <CategoryTile
                    key={c.key}
                    accent={c.accent}
                    label={c.key === 'other' ? t('appliance.categories.other', { defaultValue: 'Other' }) : translateApplianceCategory(c.key)}
                    selected={categoryKey === c.key}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setCategoryKey(c.key);
                      // Reset custom fields when leaving the "other" flow.
                      if (c.key !== 'other') { setCustomCategoryKey(''); setCustomCategoryLabel(''); }
                    }}
                    testID={`cat-${c.key}`}
                    colors={colors}
                    isOther={c.key === 'other'}
                  />
                ))}
              </View>

              {/* Sub-step: only visible when the user selected "Other". */}
              {categoryKey === 'other' && (
                <Animated.View entering={FadeIn.duration(240)} style={{ marginTop: spacing.xl }}>
                  <Text style={[typography.eyebrow, { color: activeCategory.accent, marginBottom: 4 }]}>
                    {t('appliance.wizard.category.other_eyebrow', { defaultValue: 'Tell us more' })}
                  </Text>
                  <Text style={[typography.emphasized, { color: colors.onSurface }]}>
                    {t('appliance.wizard.category.other_title', { defaultValue: 'What kind of device is it?' })}
                  </Text>
                  <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 4 }]}>
                    {t('appliance.wizard.category.other_body', { defaultValue: 'Type a category or pick a suggestion — we\'ll learn how to look after it.' })}
                  </Text>

                  <PremiumCard elevated="soft" bordered padded={false} style={{ paddingHorizontal: spacing.lg, paddingVertical: 12, marginTop: spacing.md }}>
                    <TextInput
                      testID="custom-category-input"
                      value={customCategoryLabel}
                      onChangeText={(txt) => {
                        setCustomCategoryLabel(txt);
                        // Slugify to a stable device_category key.
                        setCustomCategoryKey(txt.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''));
                      }}
                      placeholder={t('appliance.wizard.category.other_placeholder', { defaultValue: 'e.g. Air purifier' })}
                      placeholderTextColor={colors.onSurfaceTertiary}
                      style={{ fontSize: 16, color: colors.onSurface }}
                    />
                  </PremiumCard>

                  {extendedCats.length > 0 && (
                    <View style={{ marginTop: spacing.md }}>
                      <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: 6 }]}>
                        {t('appliance.wizard.category.other_suggested', { defaultValue: 'Or pick a suggestion' })}
                      </Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                        {extendedCats.slice(0, 18).map(ec => {
                          const label = translateApplianceCategory(ec.key);
                          const active = customCategoryKey === ec.key;
                          return (
                            <Pressable
                              key={ec.key}
                              onPress={() => {
                                Haptics.selectionAsync();
                                setCustomCategoryKey(ec.key);
                                setCustomCategoryLabel(label);
                              }}
                              style={[styles.suggChip, {
                                backgroundColor: active ? activeCategory.accent + '18' : colors.surfaceSecondary,
                                borderColor: active ? activeCategory.accent : colors.border,
                              }]}
                            >
                              <Text style={[typography.caption, { color: active ? activeCategory.accent : colors.onSurface }]}>
                                {label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  )}
                </Animated.View>
              )}
            </>
          )}

          {/* STEP 2 — Brand & Model */}
          {step === 1 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.sm }]}>
                {t('appliance.wizard.brand_model.title', { defaultValue: 'Which one is it?' })}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('appliance.wizard.brand_model.body', { defaultValue: 'Brand and model help us tailor the schedule and suggestions.' })}
              </Text>

              {/* Live preview */}
              <Animated.View entering={FadeIn.duration(240)} style={{ alignItems: 'center', marginTop: spacing.xl }}>
                <ApplianceIllustration kind={categoryKey} color={activeCategory.accent} size={140} />
                <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: spacing.sm }]}>
                  {displayName}
                </Text>
                <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>
                  {translateApplianceCategory(categoryKey)}
                </Text>
              </Animated.View>

              <Text style={[typography.eyebrow, { color: colors.onSurfaceTertiary, marginTop: spacing.xl }]}>
                {t('appliance.brand')}
              </Text>
              <PremiumCard elevated="soft" bordered padded={false} style={{ paddingHorizontal: spacing.lg, paddingVertical: 12, marginTop: 6 }}>
                <TextInput
                  testID="wizard-brand-input"
                  placeholder={t('appliance.brand_placeholder', { defaultValue: 'e.g. Bosch, Samsung' })}
                  placeholderTextColor={colors.onSurfaceTertiary}
                  value={brand}
                  onChangeText={setBrand}
                  style={{ fontSize: 16, color: colors.onSurface }}
                />
              </PremiumCard>
              {brandOptions.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipStrip}>
                  {brandOptions.map(b => (
                    <Pressable
                      key={b}
                      onPress={() => { Haptics.selectionAsync(); setBrand(b); }}
                      style={[styles.suggChip, { backgroundColor: brand === b ? activeCategory.accent + '18' : colors.surfaceSecondary, borderColor: brand === b ? activeCategory.accent : colors.border }]}
                    >
                      <Text style={[typography.caption, { color: brand === b ? activeCategory.accent : colors.onSurface }]}>{b}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}

              <Text style={[typography.eyebrow, { color: colors.onSurfaceTertiary, marginTop: spacing.lg }]}>
                {t('appliance.model')}
              </Text>
              <PremiumCard elevated="soft" bordered padded={false} style={{ paddingHorizontal: spacing.lg, paddingVertical: 12, marginTop: 6 }}>
                <TextInput
                  testID="wizard-model-input"
                  placeholder={t('appliance.model_placeholder', { defaultValue: 'e.g. WQG23507IT' })}
                  placeholderTextColor={colors.onSurfaceTertiary}
                  value={model}
                  onChangeText={setModel}
                  style={{ fontSize: 16, color: colors.onSurface }}
                />
              </PremiumCard>
              {modelOptions.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipStrip}>
                  {modelOptions.map(m => (
                    <Pressable
                      key={m}
                      onPress={() => { Haptics.selectionAsync(); setModel(m); }}
                      style={[styles.suggChip, { backgroundColor: model === m ? activeCategory.accent + '18' : colors.surfaceSecondary, borderColor: model === m ? activeCategory.accent : colors.border }]}
                    >
                      <Text style={[typography.caption, { color: model === m ? activeCategory.accent : colors.onSurface }]}>{m}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
            </>
          )}

          {/* STEP 3 — Room */}
          {step === 2 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.sm }]}>
                {t('appliance.wizard.room.title', { defaultValue: 'Where does it live?' })}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('appliance.wizard.room.body', { defaultValue: 'Assign a room so its tasks appear in the right place.' })}
              </Text>
              <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
                <SelectableCard
                  title={t('appliance.no_room', { defaultValue: 'No specific room' })}
                  subtitle={t('appliance.no_room_desc', { defaultValue: 'Leave unassigned for now.' })}
                  selected={roomId === null}
                  onPress={() => setRoomId(null)}
                  icon="close-circle-outline"
                  accent={colors.onSurfaceTertiary}
                />
                {rooms.map(r => (
                  <SelectableCard
                    key={r.id}
                    testID={`wizard-room-${r.id}`}
                    title={translateRoomName(r)}
                    selected={roomId === r.id}
                    onPress={() => setRoomId(r.id)}
                    icon={(r.icon as any) || 'home-outline'}
                    accent={r.color || activeCategory.accent}
                  />
                ))}
              </View>
            </>
          )}

          {/* STEP 4 — Details */}
          {step === 3 && (
            <>
              <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.sm }]}>
                {t('appliance.wizard.details.title', { defaultValue: 'A little more?' })}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.sm }]}>
                {t('appliance.wizard.details.body', { defaultValue: 'All optional. Skip anything you don\'t need.' })}
              </Text>

              {/* Photo */}
              <Pressable
                onPress={pickPhoto}
                style={[styles.photoDrop, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
              >
                {photoBase64 ? (
                  <>
                    <Image source={{ uri: photoBase64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
                    <View style={styles.photoOverlay}>
                      <Ionicons name="camera-outline" size={22} color="#FFF" />
                    </View>
                  </>
                ) : (
                  <>
                    <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: activeCategory.accent + '18', alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="camera-outline" size={22} color={activeCategory.accent} />
                    </View>
                    <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: spacing.sm }]}>
                      {t('appliance.add_photo', { defaultValue: 'Add a photo' })}
                    </Text>
                    <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]}>
                      {t('appliance.photo_hint', { defaultValue: 'Optional — makes the passport prettier.' })}
                    </Text>
                  </>
                )}
              </Pressable>

              <Field label={t('appliance.custom_name', { defaultValue: 'Custom name' })} value={name} onChange={setName} placeholder={displayName} colors={colors} />
              <Field label={t('appliance.serial')} value={serial} onChange={setSerial} placeholder="—" colors={colors} />
              <Field label={t('appliance.purchase_date')} value={purchaseDate} onChange={setPurchaseDate} placeholder="YYYY-MM-DD" colors={colors} />
              <Field label={t('appliance.warranty_expiry', { defaultValue: 'Warranty expires' })} value={warrantyDate} onChange={setWarrantyDate} placeholder="YYYY-MM-DD" colors={colors} />
              <Field label={t('appliance.notes')} value={notes} onChange={setNotes} placeholder="—" colors={colors} multiline />
            </>
          )}

          {/* STEP 5 — Ready */}
          {step === 4 && (
            <>
              <Text style={[typography.display, { color: colors.onSurface, marginTop: spacing.sm }]}>
                {t('appliance.wizard.ready.title', { defaultValue: 'Ready to add' })}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: spacing.md }]}>
                {t('appliance.wizard.ready.body', { defaultValue: 'Preview your new digital passport.' })}
              </Text>

              <Animated.View entering={FadeIn.duration(320)}>
                <PremiumCard
                  elevated="floating"
                  bordered
                  padded={false}
                  style={{
                    marginTop: spacing.xl,
                    padding: spacing.xl,
                    backgroundColor: activeCategory.accent + '10',
                    borderColor: activeCategory.accent + '35',
                    borderWidth: 1,
                    alignItems: 'center',
                  }}
                >
                  {photoBase64 ? (
                    <View style={[styles.previewPhoto, { borderColor: activeCategory.accent + '30' }]}>
                      <Image source={{ uri: photoBase64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
                    </View>
                  ) : (
                    <ApplianceIllustration kind={categoryKey} color={activeCategory.accent} size={140} />
                  )}
                  <Text style={[typography.title, { color: colors.onSurface, marginTop: spacing.md, textAlign: 'center' }]}>{displayName}</Text>
                  <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 4, textAlign: 'center' }]}>
                    {translateApplianceCategory(categoryKey)}
                    {roomId && rooms.find(r => r.id === roomId) ? ` · ${translateRoomName(rooms.find(r => r.id === roomId)!)}` : ''}
                  </Text>
                </PremiumCard>
              </Animated.View>
            </>
          )}
        </ScrollView>
      </Animated.View>

      {/* Footer CTAs */}
      <SafeAreaView edges={['bottom']} style={[styles.footer, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Pressable testID="wizard-back" onPress={goBack} disabled={saving} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
          <Text style={[typography.emphasized, { color: colors.onSurface }]}>{step === 0 ? t('common.cancel') : t('onboarding.back')}</Text>
        </Pressable>
        <Pressable
          testID={step === TOTAL_STEPS - 1 ? 'save-btn' : 'wizard-next'}
          onPress={step === TOTAL_STEPS - 1 ? saveAppliance : goNext}
          disabled={saving || !canNext}
          style={({ pressed }) => [
            styles.primaryBtn,
            {
              backgroundColor: canNext ? activeCategory.accent : colors.surfaceTertiary,
              opacity: pressed || saving ? 0.85 : 1,
            },
            shadows.floating,
          ]}
        >
          {saving ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
            <>
              <Text style={[typography.emphasized, { color: canNext ? colors.onBrandPrimary : colors.onSurfaceTertiary }]}>
                {step === TOTAL_STEPS - 1 ? t('appliance.create', { defaultValue: 'Create passport' }) : t('onboarding.next')}
              </Text>
              <Ionicons name={step === TOTAL_STEPS - 1 ? 'checkmark' : 'arrow-forward'} size={18} color={canNext ? colors.onBrandPrimary : colors.onSurfaceTertiary} />
            </>
          )}
        </Pressable>
      </SafeAreaView>

      {/* Suggestions modal — kept identical semantically to the previous flow */}
      <Modal visible={showSuggest} animationType="slide" transparent onRequestClose={skipSuggestions}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.suggestSheet, { backgroundColor: colors.surface }]}>
            <View style={{ padding: spacing.xl, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
              <Text style={[typography.heading, { color: colors.onSurface }]}>
                {t('appliance.suggest_title')}
              </Text>
              <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 4 }]}>
                {t('appliance.suggest_body')}
              </Text>
              {/* FASE 3 — last maintenance timing. "Unknown" defaults to
                  is_suggestion=True so the tasks don't hurt the health score
                  until the user confirms them. */}
              <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: spacing.md, letterSpacing: 0.4, textTransform: 'uppercase' }]}>
                {t('appliance.last_service_title', { defaultValue: 'When was this last serviced?' })}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm }}>
                {(['unknown', 'recent', 'weeks', 'months'] as const).map(opt => {
                  const active = lastServiceOption === opt;
                  const label = t(`appliance.last_service_opt.${opt}`, {
                    defaultValue: opt === 'unknown' ? "I'm not sure"
                      : opt === 'recent' ? 'Recently'
                      : opt === 'weeks' ? 'Weeks ago'
                      : 'Months ago',
                  });
                  return (
                    <Pressable
                      key={opt}
                      testID={`last-service-${opt}`}
                      onPress={() => { Haptics.selectionAsync(); setLastServiceOption(opt); }}
                      style={[
                        styles.lastServiceChip,
                        {
                          backgroundColor: active ? activeCategory.accent + '20' : colors.surfaceSecondary,
                          borderColor: active ? activeCategory.accent : 'transparent',
                          borderWidth: 1,
                        },
                      ]}
                    >
                      <Text style={{ color: active ? activeCategory.accent : colors.onSurfaceSecondary, fontWeight: '600', fontSize: 13 }}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {lastServiceOption === 'unknown' && (
                <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: spacing.sm }]}>
                  {t('appliance.last_service_unknown_hint', { defaultValue: "We'll add them as gentle suggestions that don't affect your Health score." })}
                </Text>
              )}
            </View>
            <ScrollView contentContainerStyle={{ padding: spacing.xl, gap: spacing.sm }}>
              {suggestList.map((s, i) => {
                const active = suggestSelected.has(i);
                return (
                  <PremiumCard
                    key={i}
                    onPress={() => toggleSuggestion(i)}
                    elevated={active ? 'floating' : 'soft'}
                    bordered
                    padded={false}
                    style={{
                      padding: spacing.md,
                      backgroundColor: active ? activeCategory.accent + '14' : colors.surfaceSecondary,
                      borderColor: active ? activeCategory.accent : colors.border,
                      borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                      flexDirection: 'row', alignItems: 'center', gap: spacing.md,
                    }}
                  >
                    <View style={[styles.suggestIcon, { backgroundColor: active ? activeCategory.accent : activeCategory.accent + '18' }]}>
                      <Ionicons name={active ? 'checkmark' : 'add'} size={18} color={active ? colors.onBrandPrimary : activeCategory.accent} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[typography.emphasized, { color: colors.onSurface }]}>
                        {t(`presets.maintenance.${s.name_key}.name`, { defaultValue: s.default_name })}
                      </Text>
                      <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]}>
                        {localizedFrequencyLabel(s.recurrence, t('tasks.freq.every_n_days', { n: s.recurrence?.interval || 1, defaultValue: `Every ${s.recurrence?.interval || 1} days` }))} · {s.duration} min
                      </Text>
                    </View>
                  </PremiumCard>
                );
              })}
            </ScrollView>
            <View style={styles.suggestFooter}>
              <Pressable onPress={skipSuggestions} style={[styles.suggestSkip, { backgroundColor: colors.surfaceSecondary }]}>
                <Text style={[typography.emphasized, { color: colors.onSurface }]}>{t('common.skip', { defaultValue: 'Skip' })}</Text>
              </Pressable>
              <Pressable
                onPress={applySelectedSuggestions}
                disabled={suggestBusy}
                style={[styles.suggestApply, { backgroundColor: activeCategory.accent }, shadows.floating]}
              >
                {suggestBusy ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
                  <>
                    <Text style={[typography.emphasized, { color: colors.onBrandPrimary }]}>
                      {t('appliance.suggest_apply', { count: suggestSelected.size, defaultValue: `Add ${suggestSelected.size}` })}
                    </Text>
                    <Ionicons name="arrow-forward" size={18} color={colors.onBrandPrimary} />
                  </>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────

function CategoryTile({
  accent, label, selected, onPress, testID, colors, isOther,
}: {
  accent: string;
  label: string;
  selected: boolean;
  onPress: () => void;
  testID?: string;
  colors: any;
  isOther?: boolean;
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
        alignItems: 'center',
        paddingVertical: spacing.md,
        paddingHorizontal: 6,
        backgroundColor: selected ? accent + '14' : colors.surfaceSecondary,
        borderColor: selected ? accent : colors.border,
        borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
      }}
    >
      {isOther ? (
        <View style={{ width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', backgroundColor: accent + '18', borderWidth: 1, borderColor: accent + '40', borderStyle: 'dashed' }}>
          <Ionicons name="add" size={26} color={accent} />
        </View>
      ) : (
        <ApplianceIllustration kind={label} color={accent} size={54} />
      )}
      <Text style={[typography.caption, { color: colors.onSurface, marginTop: 6, textAlign: 'center' }]} numberOfLines={2}>
        {label}
      </Text>
    </PremiumCard>
  );
}

function Field({
  label, value, onChange, placeholder, colors, multiline,
}: {
  label: string; value: string; onChange: (v: string) => void; placeholder: string; colors: any; multiline?: boolean;
}) {
  return (
    <View style={{ marginTop: spacing.md }}>
      <Text style={[typography.eyebrow, { color: colors.onSurfaceTertiary, marginBottom: 6 }]}>{label}</Text>
      <PremiumCard elevated="soft" bordered padded={false} style={{ paddingHorizontal: spacing.lg, paddingVertical: 12 }}>
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={colors.onSurfaceTertiary}
          multiline={multiline}
          style={{ fontSize: 16, color: colors.onSurface, minHeight: multiline ? 60 : undefined }}
        />
      </PremiumCard>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.xl, paddingVertical: spacing.md,
  },
  brandDot: { width: 10, height: 10, borderRadius: 5 },
  body: { paddingHorizontal: spacing.xl, paddingBottom: 140, paddingTop: spacing.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.xl },
  chipStrip: { gap: spacing.sm, paddingTop: spacing.sm, paddingRight: spacing.xl },
  suggChip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1 },
  scanCta: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: spacing.lg, paddingVertical: 14,
    borderRadius: radius.md,
    ...elevation.card,
  },
  photoDrop: {
    marginTop: spacing.xl,
    height: 160, borderRadius: radius.lg,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  photoOverlay: { position: 'absolute', bottom: spacing.md, right: spacing.md, backgroundColor: 'rgba(0,0,0,0.5)', padding: spacing.sm, borderRadius: 999 },
  previewPhoto: {
    width: 160, height: 160, borderRadius: 80, overflow: 'hidden',
    borderWidth: 3,
  },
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
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  suggestSheet: {
    borderTopLeftRadius: 28, borderTopRightRadius: 28,
    maxHeight: '85%',
  },
  suggestIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  suggestFooter: {
    flexDirection: 'row', gap: spacing.md,
    padding: spacing.xl,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#00000012',
  },
  suggestSkip: { flex: 1, paddingVertical: 15, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  suggestApply: { flex: 2, flexDirection: 'row', gap: 6, paddingVertical: 15, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  lastServiceChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
});
