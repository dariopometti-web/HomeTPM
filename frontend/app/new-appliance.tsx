import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, ActivityIndicator, Alert, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeFlow, Room, MaintenanceSuggestion, translateRoomName } from '@/src/api';

const CATEGORIES: { key: string; icon: string; color: string }[] = [
  { key: 'ac', icon: 'snow-outline', color: '#5AC8FA' },
  { key: 'washer', icon: 'water-outline', color: '#248A59' },
  { key: 'dryer', icon: 'flame-outline', color: '#FF9500' },
  { key: 'fridge', icon: 'thermometer-outline', color: '#AF52DE' },
  { key: 'oven', icon: 'flame', color: '#FF3B30' },
  { key: 'dishwasher', icon: 'sparkles-outline', color: '#34C759' },
  { key: 'coffee', icon: 'cafe-outline', color: '#8E4B2A' },
  { key: 'robot_vacuum', icon: 'disc-outline', color: '#8E8E93' },
  { key: 'tv', icon: 'tv-outline', color: '#248A59' },
  { key: 'boiler', icon: 'flame-outline', color: '#FF9F0A' },
  { key: 'other', icon: 'hardware-chip-outline', color: '#636366' },
];

export default function NewAppliance() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  // When we come from the AI Vision scan flow we get the prefilled values here.
  const params = useLocalSearchParams<{ name?: string; category?: string; brand?: string; model?: string; from_ai?: string }>();

  const [name, setName] = useState((params.name as string) || '');
  const [categoryKey, setCategoryKey] = useState(((params.category as string) || 'washer').toLowerCase());
  const [brand, setBrand] = useState((params.brand as string) || '');
  const [model, setModel] = useState((params.model as string) || '');
  const [serial, setSerial] = useState('');
  const [notes, setNotes] = useState('');
  const fromAi = params.from_ai === '1';
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [purchaseDate, setPurchaseDate] = useState(''); // ISO YYYY-MM-DD
  const [warrantyDate, setWarrantyDate] = useState('');
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [manualBase64, setManualBase64] = useState<string | null>(null);
  const [manualFilename, setManualFilename] = useState<string | null>(null);
  const [invoiceBase64, setInvoiceBase64] = useState<string | null>(null);
  const [invoiceFilename, setInvoiceFilename] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Suggestions modal
  const [showSuggest, setShowSuggest] = useState(false);
  const [suggestList, setSuggestList] = useState<MaintenanceSuggestion[]>([]);
  const [suggestSelected, setSuggestSelected] = useState<Set<number>>(new Set());
  const [createdApplianceId, setCreatedApplianceId] = useState<string | null>(null);
  const [suggestBusy, setSuggestBusy] = useState(false);

  useEffect(() => { HomeFlow.rooms().then(setRooms).catch(() => {}); }, []);

  // Brand / model smart-input catalog (June 2026 — Fase 3)
  const [brandOptions, setBrandOptions] = useState<string[]>([]);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [brandCustom, setBrandCustom] = useState(false);

  useEffect(() => {
    setBrand(''); setModel(''); setBrandCustom(false); setModelOptions([]);
    HomeFlow.applianceBrands(categoryKey).then(setBrandOptions).catch(() => setBrandOptions([]));
  }, [categoryKey]);

  useEffect(() => {
    if (!brand || brandCustom) { setModelOptions([]); return; }
    HomeFlow.applianceModels(categoryKey, brand).then(setModelOptions).catch(() => setModelOptions([]));
  }, [brand, categoryKey, brandCustom]);

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (perm.status !== 'granted') return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.5,
      base64: true,
    });
    if (!res.canceled && res.assets[0]) {
      const asset = res.assets[0];
      const data = asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : null;
      setPhotoBase64(data);
    }
  };

  const pickDocument = async (target: 'manual' | 'invoice') => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      const mime = asset.mimeType || 'application/octet-stream';
      // Read file as base64
      let base64: string | null = null;
      try {
        base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
      } catch {
        base64 = null;
      }
      const dataUri = base64 ? `data:${mime};base64,${base64}` : null;
      if (target === 'manual') { setManualBase64(dataUri); setManualFilename(asset.name); }
      else { setInvoiceBase64(dataUri); setInvoiceFilename(asset.name); }
    } catch (e) {
      Alert.alert(String(e));
    }
  };

  const canSave = name.trim().length > 0;

  const saveAppliance = async () => {
    if (!canSave) return;
    setSaving(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const payload: any = {
        name: name.trim(),
        category_key: categoryKey,
        brand: brand || null,
        model: model || null,
        serial: serial || null,
        room_id: roomId,
        purchase_date: purchaseDate ? new Date(purchaseDate).toISOString() : null,
        warranty_expiry: warrantyDate ? new Date(warrantyDate).toISOString() : null,
        photo_base64: photoBase64,
        manual_base64: manualBase64,
        manual_filename: manualFilename,
        invoice_base64: invoiceBase64,
        invoice_filename: invoiceFilename,
        notes: notes || null,
      };
      const created = await HomeFlow.createAppliance(payload);
      setCreatedApplianceId(created.id);

      // Fetch suggestions for this category
      const s = await HomeFlow.maintenanceSuggestions(categoryKey);
      if (s.suggestions.length > 0) {
        setSuggestList(s.suggestions);
        setSuggestSelected(new Set(s.suggestions.map((_, i) => i))); // preselect all
        setShowSuggest(true);
      } else {
        router.back();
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
        const result = await HomeFlow.applySuggestions(createdApplianceId, indices);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (Platform.OS !== 'web') Alert.alert(t('appliance.suggest_added', { count: result.count }));
      }
    } catch (e) {
      Alert.alert(String(e));
    } finally {
      setSuggestBusy(false);
      setShowSuggest(false);
      router.back();
    }
  };

  const skipSuggestions = () => { setShowSuggest(false); router.back(); };

  const toggleSuggestion = (i: number) => {
    Haptics.selectionAsync();
    setSuggestSelected(prev => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="new-appliance-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="cancel-btn" onPress={() => router.back()}>
            <Text style={{ color: colors.brandPrimary, fontSize: 16, fontWeight: '600' }}>{t('common.cancel')}</Text>
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('appliance.add_title')}</Text>
          <Pressable testID="save-btn" onPress={saveAppliance} disabled={!canSave || saving}>
            {saving ? <ActivityIndicator color={colors.brandPrimary} /> :
              <Text style={{ color: canSave ? colors.brandPrimary : colors.onSurfaceTertiary, fontSize: 16, fontWeight: '700' }}>{t('common.save')}</Text>}
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 120, gap: spacing.lg }} showsVerticalScrollIndicator={false}>
        {/* AI Vision entry point — the primary "add appliance" path.
            Hidden once the user came in FROM the scan flow to avoid a loop. */}
        {!fromAi && (
          <Pressable
            testID="scan-appliance-cta"
            onPress={() => router.push('/appliance/scan')}
            style={[styles.scanCta, { backgroundColor: colors.brandPrimary }]}
          >
            <Ionicons name="camera" size={22} color={colors.onBrandPrimary} />
            <View style={{ flex: 1, marginLeft: spacing.md }}>
              <Text style={{ color: colors.onBrandPrimary, fontWeight: '800', fontSize: 15 }}>{t('appliance.scan_cta')}</Text>
              <Text style={{ color: colors.onBrandPrimary, fontSize: 12, opacity: 0.85, marginTop: 2 }}>{t('appliance.scan_cta_sub')}</Text>
            </View>
            <Ionicons name="arrow-forward" size={20} color={colors.onBrandPrimary} />
          </Pressable>
        )}

        {fromAi && (
          <View style={[styles.aiBanner, { backgroundColor: colors.brandPrimary + '18', borderColor: colors.brandPrimary + '44' }]}>
            <Ionicons name="sparkles" size={18} color={colors.brandPrimary} />
            <Text style={{ color: colors.brandPrimary, fontWeight: '700', fontSize: 13, marginLeft: 8, flex: 1 }}>
              {t('appliance.ai_prefilled')}
            </Text>
          </View>
        )}

        {/* Photo picker */}
        <Pressable testID="photo-picker" onPress={pickPhoto} style={[styles.photoWrap, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          {photoBase64 ? (
            <>
              <Image source={{ uri: photoBase64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
              <View style={styles.photoOverlay}>
                <Ionicons name="camera" size={18} color="#fff" />
                <Text style={{ color: '#fff', fontWeight: '600', marginLeft: 6 }}>{t('appliance.change_photo')}</Text>
              </View>
            </>
          ) : (
            <View style={{ alignItems: 'center' }}>
              <Ionicons name="camera-outline" size={30} color={colors.onSurfaceTertiary} />
              <Text style={{ color: colors.onSurfaceTertiary, marginTop: 6 }}>{t('appliance.attach_photo')}</Text>
            </View>
          )}
        </Pressable>

        <Field label={t('appliance.category')} colors={colors}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {CATEGORIES.map(c => (
              <CategoryChip key={c.key} cat={c} active={categoryKey === c.key} onPress={() => setCategoryKey(c.key)} label={t(`appliance.categories.${c.key}`)} colors={colors} />
            ))}
          </View>
        </Field>

        <Field label={t('appliance.name')} colors={colors}>
          <TextInput testID="name-input" value={name} onChangeText={setName} placeholder={t('appliance.name_placeholder')} placeholderTextColor={colors.onSurfaceTertiary}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]} />
        </Field>

        {/* Brand — picker with popular brands + custom option */}
        <Field label={t('appliance.brand')} colors={colors}>
          {brandOptions.length > 0 && !brandCustom ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingVertical: 4 }}>
              {brandOptions.map(b => (
                <SmallChip
                  key={b}
                  label={b}
                  active={brand === b}
                  onPress={() => { Haptics.selectionAsync(); setBrand(b); }}
                  colors={colors}
                />
              ))}
              <SmallChip
                label={`＋ ${t('appliance.custom_brand')}`}
                active={false}
                onPress={() => { Haptics.selectionAsync(); setBrandCustom(true); setBrand(''); }}
                colors={colors}
              />
            </ScrollView>
          ) : (
            <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
              <TextInput
                testID="brand-input"
                value={brand}
                onChangeText={setBrand}
                placeholder={t('appliance.brand_placeholder')}
                placeholderTextColor={colors.onSurfaceTertiary}
                style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface, flex: 1 }]}
              />
              {brandOptions.length > 0 && (
                <Pressable onPress={() => { setBrandCustom(false); setBrand(''); }} style={{ padding: 8 }}>
                  <Ionicons name="arrow-undo" size={20} color={colors.onSurfaceTertiary} />
                </Pressable>
              )}
            </View>
          )}
        </Field>

        {/* Model — chips of common models for the selected brand + custom */}
        <Field label={t('appliance.model')} colors={colors}>
          {modelOptions.length > 0 ? (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingVertical: 4 }}>
                {modelOptions.map(m => (
                  <SmallChip
                    key={m}
                    label={m}
                    active={model === m}
                    onPress={() => { Haptics.selectionAsync(); setModel(m); }}
                    colors={colors}
                  />
                ))}
              </ScrollView>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, marginTop: 6 }}>
                {t('appliance.custom_model_hint')}
              </Text>
              <TextInput
                testID="model-input"
                value={model}
                onChangeText={setModel}
                placeholder={t('appliance.model_placeholder')}
                placeholderTextColor={colors.onSurfaceTertiary}
                style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface, marginTop: 6 }]}
              />
            </>
          ) : (
            <TextInput
              testID="model-input"
              value={model}
              onChangeText={setModel}
              placeholder={t('appliance.model_placeholder')}
              placeholderTextColor={colors.onSurfaceTertiary}
              style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
            />
          )}
        </Field>

        <Field label={t('appliance.serial')} colors={colors}>
          <TextInput value={serial} onChangeText={setSerial} autoCapitalize="characters" placeholderTextColor={colors.onSurfaceTertiary}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]} />
        </Field>

        <Field label={t('appliance.room')} colors={colors}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
            <SmallChip label={t('common.none')} active={!roomId} onPress={() => setRoomId(null)} colors={colors} />
            {rooms.map(r => (
              <SmallChip key={r.id} label={translateRoomName(r)} active={roomId === r.id} onPress={() => setRoomId(r.id)} colors={colors} />
            ))}
          </ScrollView>
        </Field>

        <View style={{ flexDirection: 'row', gap: spacing.md }}>
          <View style={{ flex: 1 }}>
            <Field label={t('appliance.purchase_date')} colors={colors}>
              <TextInput value={purchaseDate} onChangeText={setPurchaseDate} placeholder="YYYY-MM-DD" placeholderTextColor={colors.onSurfaceTertiary}
                style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]} />
            </Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label={t('appliance.warranty_expiry')} colors={colors}>
              <TextInput value={warrantyDate} onChangeText={setWarrantyDate} placeholder="YYYY-MM-DD" placeholderTextColor={colors.onSurfaceTertiary}
                style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]} />
            </Field>
          </View>
        </View>

        <FileRow label={t('appliance.manual')} filename={manualFilename} onPick={() => pickDocument('manual')} onClear={() => { setManualBase64(null); setManualFilename(null); }} colors={colors} testID="manual-picker" />
        <FileRow label={t('appliance.invoice')} filename={invoiceFilename} onPick={() => pickDocument('invoice')} onClear={() => { setInvoiceBase64(null); setInvoiceFilename(null); }} colors={colors} testID="invoice-picker" />

        <Field label={t('appliance.notes')} colors={colors}>
          <TextInput value={notes} onChangeText={setNotes} multiline
            placeholderTextColor={colors.onSurfaceTertiary}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface, minHeight: 80, textAlignVertical: 'top' }]} />
        </Field>
      </ScrollView>

      {/* Suggestions overlay */}
      {showSuggest && (
        <View style={styles.overlayBackdrop} testID="suggest-modal">
          <View style={[styles.sheet, { backgroundColor: colors.surface }]}>
            <View style={styles.sheetHandle} />
            <ScrollView contentContainerStyle={{ padding: spacing.xl }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                <Ionicons name="sparkles" size={22} color={colors.brandPrimary} />
                <Text style={{ color: colors.onSurface, fontSize: 22, fontWeight: '700', letterSpacing: -0.3 }}>{t('appliance.suggest_title')}</Text>
              </View>
              <Text style={{ color: colors.onSurfaceTertiary, marginTop: 6, fontSize: 14 }}>{t('appliance.suggest_intro')}</Text>

              <View style={{ marginTop: spacing.lg, gap: spacing.sm }}>
                {suggestList.map((s, i) => {
                  const selected = suggestSelected.has(i);
                  const localizedName = s.name_key
                    ? (t(`presets.maintenance.${s.name_key}.name`, { defaultValue: s.default_name }) as string)
                    : s.default_name;
                  return (
                    <Pressable
                      key={i}
                      testID={`suggest-${i}`}
                      onPress={() => toggleSuggestion(i)}
                      style={[styles.suggestRow, { backgroundColor: selected ? colors.brandSecondary : colors.surfaceSecondary, borderColor: selected ? colors.brandPrimary : 'transparent' }]}
                    >
                      <View style={[styles.check, { borderColor: selected ? colors.brandPrimary : colors.borderStrong, backgroundColor: selected ? colors.brandPrimary : 'transparent' }]}>
                        {selected && <Ionicons name="checkmark" size={14} color={colors.onBrandPrimary} />}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.onSurface, fontWeight: '600', fontSize: 15 }}>{localizedName}</Text>
                        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
                          {t(`tasks.freq.${s.recurrence.frequency}`)} · {s.duration} min · {t(`tasks.difficulty_${s.difficulty}`)}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>

              <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.xl }}>
                <Pressable testID="suggest-skip" onPress={skipSuggestions} style={[styles.sheetBtn, { backgroundColor: colors.surfaceSecondary }]}>
                  <Text style={{ color: colors.onSurface, fontWeight: '700' }}>{t('appliance.suggest_skip')}</Text>
                </Pressable>
                <Pressable testID="suggest-apply" onPress={applySelectedSuggestions} disabled={suggestBusy || suggestSelected.size === 0}
                  style={[styles.sheetBtn, { backgroundColor: suggestSelected.size === 0 ? colors.surfaceTertiary : colors.brandPrimary }]}>
                  {suggestBusy ? <ActivityIndicator color={colors.onBrandPrimary} /> :
                    <Text style={{ color: suggestSelected.size === 0 ? colors.onSurfaceTertiary : colors.onBrandPrimary, fontWeight: '700' }}>
                      {t('appliance.suggest_add_selected')}{suggestSelected.size > 0 ? ` (${suggestSelected.size})` : ''}
                    </Text>}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      )}
    </View>
  );
}

function Field({ label, children, colors }: { label: string; children: React.ReactNode; colors: any }) {
  return (
    <View>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: spacing.sm }}>{label}</Text>
      {children}
    </View>
  );
}

function SmallChip({ label, active, onPress, colors }: { label: string; active: boolean; onPress: () => void; colors: any }) {
  return (
    <Pressable onPress={() => { Haptics.selectionAsync(); onPress(); }}
      style={{ height: 36, paddingHorizontal: spacing.md, borderRadius: radius.pill,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary,
        borderWidth: 1, borderColor: active ? colors.brandPrimary : colors.border, flexShrink: 0 }}>
      <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurfaceSecondary, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

function CategoryChip({ cat, active, onPress, label, colors }: { cat: any; active: boolean; onPress: () => void; label: string; colors: any }) {
  return (
    <Pressable onPress={() => { Haptics.selectionAsync(); onPress(); }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: spacing.md, borderRadius: radius.pill,
        backgroundColor: active ? cat.color + '22' : colors.surfaceSecondary,
        borderWidth: 1, borderColor: active ? cat.color : colors.border, flexShrink: 0 }}>
      <Ionicons name={cat.icon as any} size={14} color={active ? cat.color : colors.onSurfaceTertiary} />
      <Text style={{ color: active ? cat.color : colors.onSurfaceSecondary, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

function FileRow({ label, filename, onPick, onClear, colors, testID }: { label: string; filename: string | null; onPick: () => void; onClear: () => void; colors: any; testID?: string }) {
  const { t } = useTranslation();
  return (
    <View>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: spacing.sm }}>{label}</Text>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Pressable testID={testID} onPress={onPick} style={[styles.fileBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border, flex: 1 }]}>
          <Ionicons name={filename ? 'document-attach' : 'document-attach-outline'} size={18} color={filename ? colors.brandPrimary : colors.onSurfaceTertiary} />
          <Text style={{ color: colors.onSurface, fontWeight: '600', marginLeft: spacing.sm }} numberOfLines={1}>
            {filename ?? t('appliance.attach_file')}
          </Text>
        </Pressable>
        {filename && (
          <Pressable onPress={onClear} style={{ padding: spacing.md }}>
            <Ionicons name="close-circle" size={22} color={colors.onSurfaceTertiary} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(120,120,120,0.2)' },
  title: { fontSize: 18, fontWeight: '700' },
  input: { borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 15 },
  photoWrap: { height: 180, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 1 },
  scanCta: { flexDirection: 'row', alignItems: 'center', padding: spacing.lg, borderRadius: radius.md },
  aiBanner: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, borderRadius: radius.md, borderWidth: 1 },
  photoOverlay: { position: 'absolute', bottom: 12, right: 12, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill },
  fileBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1 },
  overlayBackdrop: { position: 'absolute', top: 0, right: 0, left: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '85%' },
  sheetHandle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(120,120,120,0.4)', marginTop: 8 },
  suggestRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1 },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  sheetBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: radius.md },
});
