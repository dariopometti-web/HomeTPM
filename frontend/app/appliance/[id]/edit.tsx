import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, ActivityIndicator, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import {
  HomeFlow,
  Appliance,
  Room,
  translateRoomName,
  translateApplianceCategory,
} from '@/src/api';
import { pickCompletionPhoto } from '@/src/utils/photo';

// Edit an existing appliance. Fields not touched are left unchanged on the server.
export default function EditAppliance() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const { colors } = useTheme();

  const [appliance, setAppliance] = useState<Appliance | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);

  // Draft state (single object so we can compute a "dirty" flag cheaply).
  const [draft, setDraft] = useState<Partial<Appliance>>({});

  // Smart-input catalog (brand + model pickers) — same UX as new-appliance.tsx.
  // If the loaded appliance already has a brand not in the picker list, we
  // start in "custom" mode so the user still sees their existing value.
  const [brandOptions, setBrandOptions] = useState<string[]>([]);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [brandCustom, setBrandCustom] = useState(false);

  useEffect(() => {
    (async () => {
      if (!id) return;
      try {
        const [a, r] = await Promise.all([HomeFlow.appliance(id), HomeFlow.rooms()]);
        setAppliance(a);
        setRooms(r);
        // Seed draft with the raw name from the DB. If it equals the raw category_key
        // (auto-generated onboarding placeholder), start with an empty custom name so
        // the user can add one from scratch.
        const looksLikeCategory = a.name && a.name === a.category_key;
        setDraft({
          name: looksLikeCategory ? '' : (a.name || ''),
          brand: a.brand || '',
          model: a.model || '',
          serial: a.serial || '',
          room_id: a.room_id || null,
          purchase_date: a.purchase_date || '',
          warranty_expiry: a.warranty_expiry || '',
          notes: a.notes || '',
          photo_base64: a.photo_base64 || null,
        });
        // Fetch brand catalog for the appliance's category. If the current
        // brand isn't in the catalog we start in custom mode.
        try {
          const brands = await HomeFlow.applianceBrands(a.category_key);
          setBrandOptions(brands);
          if (a.brand && !brands.includes(a.brand)) setBrandCustom(true);
        } catch { setBrandOptions([]); }
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  // Refresh model catalog whenever the selected brand changes (unless the
  // user is typing a custom brand — then there's no catalog to look up).
  useEffect(() => {
    if (!appliance || !draft.brand || brandCustom) { setModelOptions([]); return; }
    HomeFlow.applianceModels(appliance.category_key, draft.brand)
      .then(setModelOptions)
      .catch(() => setModelOptions([]));
  }, [appliance, draft.brand, brandCustom]);

  const onSave = async () => {
    if (!appliance) return;
    setSaving(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      // Trim strings and convert empties to null so the DB doesn't keep noise.
      const clean: Record<string, any> = {};
      for (const [k, v] of Object.entries(draft)) {
        if (typeof v === 'string') {
          const trimmed = v.trim();
          clean[k] = trimmed.length > 0 ? trimmed : null;
        } else {
          clean[k] = v;
        }
      }
      // If the user cleared the name, keep the category_key as a stable fallback so
      // display logic can still resolve a nice localised label.
      if (!clean.name) clean.name = appliance.category_key || appliance.name;
      await HomeFlow.updateAppliance(appliance.id, clean);
      router.back();
    } catch (e) {
      Alert.alert(t('common.retry'), String(e));
    } finally { setSaving(false); }
  };

  const onPickPhoto = async () => {
    setPhotoBusy(true);
    try {
      const uri = await pickCompletionPhoto();
      if (uri) setDraft(d => ({ ...d, photo_base64: uri }));
    } finally { setPhotoBusy(false); }
  };

  if (loading || !appliance) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface }}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="edit-appliance-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.iconBtn}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('appliance.edit_title')}</Text>
          <View style={{ width: 26 }} />
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
        {/* Photo */}
        <Pressable onPress={onPickPhoto} disabled={photoBusy} style={[styles.photoWrap, { backgroundColor: colors.surfaceSecondary }]}>
          {draft.photo_base64 ? (
            <>
              <Image source={{ uri: draft.photo_base64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
              <View style={styles.photoOverlay}>
                <Ionicons name="camera" size={22} color="#fff" />
                <Text style={{ color: '#fff', fontWeight: '600' }}>{t('appliance.change_photo')}</Text>
              </View>
            </>
          ) : photoBusy ? (
            <ActivityIndicator color={colors.brandPrimary} />
          ) : (
            <>
              <Ionicons name="camera-outline" size={30} color={colors.brandPrimary} />
              <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('appliance.attach_photo')}</Text>
            </>
          )}
        </Pressable>

        {/* Category is read-only in edit mode */}
        <Text style={[styles.section, { color: colors.onSurfaceTertiary, marginTop: spacing.xl }]}>
          {t('appliance.category').toUpperCase()}
        </Text>
        <View style={[styles.readonlyBox, { backgroundColor: colors.surfaceSecondary }]}>
          <Text style={{ color: colors.onSurface, fontWeight: '600' }}>
            {translateApplianceCategory(appliance.category_key)}
          </Text>
        </View>

        <Field label={t('appliance.name')} colors={colors}>
          <TextInput
            testID="edit-name"
            value={draft.name || ''}
            onChangeText={v => setDraft(d => ({ ...d, name: v }))}
            placeholder={t('appliance.custom_name_placeholder')}
            placeholderTextColor={colors.onSurfaceTertiary}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
          />
          <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, marginTop: 4 }}>{t('appliance.custom_name_hint')}</Text>
        </Field>

        <Field label={t('appliance.brand')} colors={colors}>
          {brandOptions.length > 0 && !brandCustom ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingVertical: 4 }}>
              {brandOptions.map(b => {
                const active = draft.brand === b;
                return (
                  <Pressable
                    key={b}
                    onPress={() => { Haptics.selectionAsync(); setDraft(d => ({ ...d, brand: b, model: '' })); }}
                    style={[styles.smallChip, { backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}
                  >
                    <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurface, fontSize: 13, fontWeight: '600' }}>{b}</Text>
                  </Pressable>
                );
              })}
              <Pressable
                onPress={() => { Haptics.selectionAsync(); setBrandCustom(true); setDraft(d => ({ ...d, brand: '' })); }}
                style={[styles.smallChip, { backgroundColor: colors.surfaceSecondary, borderColor: 'transparent' }]}
              >
                <Text style={{ color: colors.onSurface, fontSize: 13, fontWeight: '600' }}>{`＋ ${t('appliance.custom_brand')}`}</Text>
              </Pressable>
            </ScrollView>
          ) : (
            <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
              <TextInput
                testID="edit-brand"
                value={draft.brand || ''}
                onChangeText={v => setDraft(d => ({ ...d, brand: v }))}
                placeholder={t('appliance.brand_placeholder')}
                placeholderTextColor={colors.onSurfaceTertiary}
                style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface, flex: 1 }]}
              />
              {brandOptions.length > 0 && (
                <Pressable onPress={() => { setBrandCustom(false); setDraft(d => ({ ...d, brand: '' })); }} style={{ padding: 8 }}>
                  <Ionicons name="arrow-undo" size={20} color={colors.onSurfaceTertiary} />
                </Pressable>
              )}
            </View>
          )}
        </Field>

        <Field label={t('appliance.model')} colors={colors}>
          {modelOptions.length > 0 ? (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingVertical: 4 }}>
                {modelOptions.map(m => {
                  const active = draft.model === m;
                  return (
                    <Pressable
                      key={m}
                      onPress={() => { Haptics.selectionAsync(); setDraft(d => ({ ...d, model: m })); }}
                      style={[styles.smallChip, { backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}
                    >
                      <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurface, fontSize: 13, fontWeight: '600' }}>{m}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, marginTop: 6 }}>{t('appliance.custom_model_hint')}</Text>
              <TextInput
                testID="edit-model"
                value={draft.model || ''}
                onChangeText={v => setDraft(d => ({ ...d, model: v }))}
                placeholder={t('appliance.model_placeholder')}
                placeholderTextColor={colors.onSurfaceTertiary}
                style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface, marginTop: 6 }]}
              />
            </>
          ) : (
            <TextInput
              testID="edit-model"
              value={draft.model || ''}
              onChangeText={v => setDraft(d => ({ ...d, model: v }))}
              placeholder={t('appliance.model_placeholder')}
              placeholderTextColor={colors.onSurfaceTertiary}
              style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
            />
          )}
        </Field>

        <Field label={t('appliance.serial')} colors={colors}>
          <TextInput
            testID="edit-serial"
            value={draft.serial || ''}
            onChangeText={v => setDraft(d => ({ ...d, serial: v }))}
            placeholder={t('appliance.serial_placeholder')}
            placeholderTextColor={colors.onSurfaceTertiary}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
            autoCapitalize="characters"
          />
        </Field>

        <Field label={t('appliance.room')} colors={colors}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <RoomChip active={draft.room_id === null} label={t('appliance.no_room')} onPress={() => setDraft(d => ({ ...d, room_id: null }))} colors={colors} />
            {rooms.map(r => (
              <RoomChip
                key={r.id}
                active={draft.room_id === r.id}
                label={translateRoomName(r)}
                onPress={() => setDraft(d => ({ ...d, room_id: r.id }))}
                colors={colors}
              />
            ))}
          </View>
        </Field>

        <Field label={t('appliance.purchase_date')} colors={colors}>
          <TextInput
            testID="edit-purchase"
            value={(draft.purchase_date || '').slice(0, 10)}
            onChangeText={v => setDraft(d => ({ ...d, purchase_date: v }))}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={colors.onSurfaceTertiary}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
          />
        </Field>

        <Field label={t('appliance.warranty_expiry')} colors={colors}>
          <TextInput
            testID="edit-warranty"
            value={(draft.warranty_expiry || '').slice(0, 10)}
            onChangeText={v => setDraft(d => ({ ...d, warranty_expiry: v }))}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={colors.onSurfaceTertiary}
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
          />
        </Field>

        <Field label={t('appliance.notes')} colors={colors}>
          <TextInput
            testID="edit-notes"
            value={draft.notes || ''}
            onChangeText={v => setDraft(d => ({ ...d, notes: v }))}
            placeholder={t('appliance.notes_placeholder')}
            placeholderTextColor={colors.onSurfaceTertiary}
            multiline
            style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface, minHeight: 80, textAlignVertical: 'top' }]}
          />
        </Field>
      </ScrollView>

      <SafeAreaView edges={['bottom']} style={[styles.footer, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
        <Pressable
          testID="save-btn"
          onPress={onSave}
          disabled={saving}
          style={({ pressed }) => [styles.saveBtn, { backgroundColor: colors.brandPrimary, opacity: pressed || saving ? 0.75 : 1 }]}
        >
          {saving ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
            <>
              <Ionicons name="checkmark" size={20} color={colors.onBrandPrimary} />
              <Text style={{ color: colors.onBrandPrimary, fontWeight: '700', fontSize: 16 }}>{t('appliance.save')}</Text>
            </>
          )}
        </Pressable>
      </SafeAreaView>
    </View>
  );
}

function Field({ label, colors, children }: { label: string; colors: any; children: React.ReactNode }) {
  return (
    <View style={{ marginTop: spacing.lg }}>
      <Text style={[styles.section, { color: colors.onSurfaceTertiary }]}>{label.toUpperCase()}</Text>
      {children}
    </View>
  );
}

function RoomChip({ active, label, onPress, colors }: { active: boolean; label: string; onPress: () => void; colors: any }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, { backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}>
      <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurface, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  iconBtn: { padding: spacing.sm },
  title: { fontSize: 17, fontWeight: '700' },
  section: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, marginBottom: spacing.sm },
  input: { padding: spacing.md, borderRadius: radius.md, fontSize: 15 },
  readonlyBox: { padding: spacing.md, borderRadius: radius.md },
  chip: { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1 },
  smallChip: { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1.5 },
  photoWrap: { height: 200, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', gap: spacing.sm },
  photoOverlay: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.55)', paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  saveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingVertical: 14, borderRadius: radius.pill },
});
