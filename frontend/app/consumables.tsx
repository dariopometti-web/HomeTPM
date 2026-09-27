import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, ActivityIndicator, Alert, Modal, KeyboardAvoidingView, Platform, Keyboard, InputAccessoryView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Consumable } from '@/src/api';
import { confirm } from '@/src/utils/confirm';

// Consumables screen — one flat list of everything the user needs to
// re-stock. Sorted low-stock-first so the user immediately sees what to buy.
// The "add" flow is a bottom-sheet modal to stay coherent with the rest of
// the app (rooms/appliances/tasks all use modals or dedicated pages).

const CATEGORY_ICONS: Record<string, { icon: keyof typeof import('@expo/vector-icons').Ionicons.glyphMap; color: string }> = {
  filter:    { icon: 'funnel-outline',         color: '#5AC8FA' },
  detergent: { icon: 'water-outline',          color: '#248A59' },
  battery:   { icon: 'battery-charging-outline', color: '#34C759' },
  cartridge: { icon: 'print-outline',          color: '#AF52DE' },
  bag:       { icon: 'bag-outline',            color: '#8E4B2A' },
  bulb:      { icon: 'bulb-outline',           color: '#FFCC00' },
  cleaner:   { icon: 'sparkles-outline',       color: '#FF9500' },
  descaler:  { icon: 'flame-outline',          color: '#FF3B30' },
  cloth:     { icon: 'shirt-outline',          color: '#8E8E93' },
  sponge:    { icon: 'ellipse-outline',        color: '#FFCC00' },
  other:     { icon: 'cube-outline',           color: '#636366' },
};

const CATEGORIES = Object.keys(CATEGORY_ICONS);

export default function ConsumablesScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const [items, setItems] = useState<Consumable[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const list = await HomeTPM.consumables();
      // Low-stock first, then by name.
      list.sort((a, b) => (Number(b.low_stock) - Number(a.low_stock)) || a.name.localeCompare(b.name));
      setItems(list);
    } catch { /* offline fallback */ }
    finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onRefill = async (c: Consumable) => {
    Haptics.selectionAsync();
    try {
      await HomeTPM.refillConsumable(c.id, 1);
      load();
    } catch (e: any) {
      Alert.alert(t('common.retry'), String(e?.message || e));
    }
  };

  const onConsume = async (c: Consumable) => {
    if (c.quantity <= 0) return;
    Haptics.selectionAsync();
    try {
      await HomeTPM.consumeConsumable(c.id, 1);
      load();
    } catch (e: any) {
      Alert.alert(t('common.retry'), String(e?.message || e));
    }
  };

  const onDelete = async (c: Consumable) => {
    const ok = await confirm({
      title: t('consumables.delete_confirm', { name: c.name }),
      confirmText: t('common.delete'),
      destructive: true,
    });
    if (!ok) return;
    try { await HomeTPM.deleteConsumable(c.id); load(); }
    catch (e: any) { Alert.alert(t('common.retry'), String(e?.message || e)); }
  };

  const lowCount = items.filter(i => i.low_stock).length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} hitSlop={12}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('consumables.title')}</Text>
          <Pressable testID="consumable-add" onPress={() => { Haptics.selectionAsync(); setModalOpen(true); }} hitSlop={12}>
            <Ionicons name="add" size={26} color={colors.brandPrimary} />
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: 60, gap: spacing.md }}>
        {loading ? (
          <View style={{ padding: 40, alignItems: 'center' }}>
            <ActivityIndicator color={colors.brandPrimary} />
          </View>
        ) : items.length === 0 ? (
          <EmptyState colors={colors} t={t} onAdd={() => setModalOpen(true)} />
        ) : (
          <>
            {lowCount > 0 && (
              <View style={[styles.lowBanner, { backgroundColor: '#FF950018', borderColor: '#FF950055' }]}>
                <Ionicons name="alert-circle" size={20} color="#FF9500" />
                <Text style={{ color: '#FF9500', fontWeight: '700', marginLeft: 8, fontSize: 13 }}>
                  {t('consumables.low_banner', { count: lowCount })}
                </Text>
              </View>
            )}
            {items.map(item => (
              <ConsumableCard
                key={item.id}
                item={item}
                colors={colors}
                t={t}
                onRefill={() => onRefill(item)}
                onConsume={() => onConsume(item)}
                onDelete={() => onDelete(item)}
              />
            ))}
          </>
        )}
      </ScrollView>

      <AddConsumableModal
        visible={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={() => { setModalOpen(false); load(); }}
      />
    </View>
  );
}

function ConsumableCard({ item, colors, t, onRefill, onConsume, onDelete }: {
  item: Consumable; colors: any; t: any; onRefill: () => void; onConsume: () => void; onDelete: () => void;
}) {
  const meta = CATEGORY_ICONS[item.category] || CATEGORY_ICONS.other;
  return (
    <View style={[styles.card, {
      backgroundColor: colors.surfaceSecondary,
      borderLeftColor: item.low_stock ? '#FF9500' : meta.color,
    }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <View style={[styles.iconWrap, { backgroundColor: meta.color + '22' }]}>
          <Ionicons name={meta.icon} size={22} color={meta.color} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.onSurface, fontSize: 16, fontWeight: '700' }}>{item.name}</Text>
          <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
            {t(`consumables.category.${item.category}`, { defaultValue: item.category })}
            {item.next_due_at ? ' · ' + t('consumables.next_due', { d: new Date(item.next_due_at).toLocaleDateString() }) : ''}
          </Text>
        </View>
        <Pressable onPress={onDelete} hitSlop={10} style={{ padding: 4 }}>
          <Ionicons name="ellipsis-vertical" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: spacing.md, gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: item.low_stock ? '#FF9500' : colors.onSurface, fontSize: 22, fontWeight: '800' }}>
            {item.quantity} <Text style={{ fontSize: 13, color: colors.onSurfaceTertiary, fontWeight: '600' }}>
              {t(`consumables.unit.${item.unit}`, { defaultValue: item.unit })}
            </Text>
          </Text>
          {item.low_stock && (
            <Text style={{ color: '#FF9500', fontSize: 11, fontWeight: '700', marginTop: 2 }}>
              {t('consumables.low_stock')}
            </Text>
          )}
        </View>
        <Pressable testID={`consumable-consume-${item.id}`} onPress={onConsume} style={[styles.qtyBtn, { backgroundColor: colors.surface }]}>
          <Ionicons name="remove" size={18} color={colors.onSurface} />
        </Pressable>
        <Pressable testID={`consumable-refill-${item.id}`} onPress={onRefill} style={[styles.qtyBtn, { backgroundColor: colors.brandPrimary }]}>
          <Ionicons name="add" size={18} color={colors.onBrandPrimary} />
        </Pressable>
      </View>
    </View>
  );
}

function EmptyState({ colors, t, onAdd }: { colors: any; t: any; onAdd: () => void }) {
  return (
    <View style={{ padding: 40, alignItems: 'center' }}>
      <View style={[styles.iconWrap, { backgroundColor: colors.brandPrimary + '18', width: 64, height: 64, borderRadius: 32 }]}>
        <Ionicons name="cube-outline" size={30} color={colors.brandPrimary} />
      </View>
      <Text style={{ color: colors.onSurface, fontSize: 18, fontWeight: '700', marginTop: spacing.md, textAlign: 'center' }}>
        {t('consumables.empty_title')}
      </Text>
      <Text style={{ color: colors.onSurfaceSecondary, fontSize: 14, marginTop: 6, textAlign: 'center', lineHeight: 20 }}>
        {t('consumables.empty_body')}
      </Text>
      <Pressable onPress={onAdd} style={[styles.primaryBtn, { backgroundColor: colors.brandPrimary, marginTop: spacing.xl }]}>
        <Ionicons name="add" size={18} color={colors.onBrandPrimary} />
        <Text style={{ color: colors.onBrandPrimary, fontWeight: '800', marginLeft: 6 }}>{t('consumables.add_first')}</Text>
      </Pressable>
    </View>
  );
}

function AddConsumableModal({ visible, onClose, onCreated }: { visible: boolean; onClose: () => void; onCreated: () => void }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [category, setCategory] = useState('filter');
  const [quantity, setQuantity] = useState('2');
  const [threshold, setThreshold] = useState('1');
  const [freqDays, setFreqDays] = useState('');
  const [busy, setBusy] = useState(false);
  // Stable nativeID for the iOS numeric InputAccessoryView. All three
  // number-pad inputs share the same toolbar (single "Done" button).
  const NUMERIC_ACCESSORY_ID = 'consumable-numeric-accessory';

  const reset = () => { setName(''); setCategory('filter'); setQuantity('2'); setThreshold('1'); setFreqDays(''); };

  const create = async () => {
    if (!name.trim()) return;
    Haptics.selectionAsync();
    try {
      setBusy(true);
      await HomeTPM.createConsumable({
        name: name.trim(),
        category,
        quantity: parseInt(quantity, 10) || 0,
        threshold_low: parseInt(threshold, 10) || 1,
        refill_frequency_days: freqDays ? parseInt(freqDays, 10) : undefined,
      } as any);
      reset();
      onCreated();
    } catch (e: any) {
      Alert.alert(t('common.retry'), String(e?.response?.data?.detail || e?.message || 'error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      {/*
        Keyboard bug fix (June 2026):
        - `KeyboardAvoidingView` wraps the modalCard only (NOT the backdrop
          Pressable) so the backdrop dismisses the modal identically to
          before.
        - iOS uses behavior="padding" which pushes the modalCard up as the
          keyboard rises. Android is left with `behavior={undefined}` so
          the system default `adjustResize` (already declared in AndroidManifest)
          keeps handling things without double-avoidance.
        - `keyboardVerticalOffset={0}` is intentional: the modal is already
          anchored to the bottom of the screen via `justifyContent: flex-end`,
          so no additional offset is needed.
        - `maxHeight: 90%` was removed from `modalCard`: with KAV pushing
          the card up, a fixed % of the FULL screen makes the ScrollView
          taller than the visible area above the keyboard. The card now
          sizes to its content and the inner ScrollView handles the rest.
      */}
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} testID="consumable-modal-backdrop" />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={0}
          style={styles.kavWrapper}
          pointerEvents="box-none"
        >
          <View style={[styles.modalCard, { backgroundColor: colors.surface }]}>
            <View style={styles.grabber} />
            <ScrollView
              contentContainerStyle={{ padding: spacing.xl, paddingBottom: spacing.xl * 2 }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'on-drag' : 'none'}
            >
            <Text style={{ color: colors.onSurface, fontSize: 20, fontWeight: '800' }}>{t('consumables.new_title')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13, marginTop: 4 }}>{t('consumables.new_sub')}</Text>

            <Text style={styles.fieldLabel}>{t('consumables.field_name')}</Text>
            <TextInput
              testID="consumable-name"
              value={name}
              onChangeText={setName}
              placeholder={t('consumables.name_placeholder')}
              placeholderTextColor={colors.onSurfaceTertiary}
              returnKeyType="next"
              style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
            />

            <Text style={styles.fieldLabel}>{t('consumables.field_category')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
              {CATEGORIES.map(c => {
                const meta = CATEGORY_ICONS[c];
                const active = c === category;
                return (
                  <Pressable
                    key={c}
                    onPress={() => setCategory(c)}
                    style={[styles.catChip, {
                      backgroundColor: active ? meta.color + '22' : colors.surfaceSecondary,
                      borderColor: active ? meta.color : 'transparent',
                    }]}
                  >
                    <Ionicons name={meta.icon} size={14} color={active ? meta.color : colors.onSurfaceSecondary} />
                    <Text style={{ color: active ? meta.color : colors.onSurface, fontSize: 12, fontWeight: '700', marginLeft: 4 }}>
                      {t(`consumables.category.${c}`, { defaultValue: c })}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>{t('consumables.field_qty')}</Text>
                <TextInput
                  testID="consumable-qty"
                  value={quantity}
                  onChangeText={setQuantity}
                  keyboardType="number-pad"
                  inputAccessoryViewID={Platform.OS === 'ios' ? NUMERIC_ACCESSORY_ID : undefined}
                  style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>{t('consumables.field_threshold')}</Text>
                <TextInput
                  value={threshold}
                  onChangeText={setThreshold}
                  keyboardType="number-pad"
                  inputAccessoryViewID={Platform.OS === 'ios' ? NUMERIC_ACCESSORY_ID : undefined}
                  style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
                />
              </View>
            </View>

            <Text style={styles.fieldLabel}>{t('consumables.field_freq_days')}</Text>
            <TextInput
              value={freqDays}
              onChangeText={setFreqDays}
              keyboardType="number-pad"
              inputAccessoryViewID={Platform.OS === 'ios' ? NUMERIC_ACCESSORY_ID : undefined}
              placeholder={t('consumables.freq_placeholder')}
              placeholderTextColor={colors.onSurfaceTertiary}
              style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
            />

            <Pressable
              testID="consumable-save"
              onPress={create}
              disabled={busy || !name.trim()}
              style={[styles.primaryBtn, {
                backgroundColor: colors.brandPrimary,
                marginTop: spacing.xl,
                opacity: busy || !name.trim() ? 0.5 : 1,
              }]}
            >
              {busy
                ? <ActivityIndicator size="small" color={colors.onBrandPrimary} />
                : <>
                    <Ionicons name="checkmark" size={18} color={colors.onBrandPrimary} />
                    <Text style={{ color: colors.onBrandPrimary, fontWeight: '800', marginLeft: 6 }}>{t('consumables.save')}</Text>
                  </>}
            </Pressable>
            <Pressable onPress={onClose} style={{ alignItems: 'center', padding: spacing.md }}>
              <Text style={{ color: colors.onSurfaceSecondary, fontWeight: '600' }}>{t('common.cancel')}</Text>
            </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>

      {/*
        iOS-only toolbar with a localized "Done" button that dismisses the
        numeric keyboard. iOS's number-pad has no built-in return key so
        without this the user could get stuck with the keyboard open.
        `InputAccessoryView` renders NOTHING on Android — the native
        `Keyboard` component there already has an OK button on the IME.
      */}
      {Platform.OS === 'ios' && (
        <InputAccessoryView nativeID={NUMERIC_ACCESSORY_ID}>
          <View style={[styles.numericToolbar, { backgroundColor: colors.surfaceSecondary, borderTopColor: colors.divider }]}>
            <Pressable
              testID="consumable-numeric-done"
              onPress={() => Keyboard.dismiss()}
              hitSlop={12}
              style={styles.numericDoneBtn}
            >
              <Text style={{ color: colors.brandPrimary, fontSize: 16, fontWeight: '700' }}>{t('common.done')}</Text>
            </Pressable>
          </View>
        </InputAccessoryView>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.08)' },
  title: { fontSize: 17, fontWeight: '700' },
  card: { borderRadius: radius.md, padding: spacing.md, borderLeftWidth: 4, ...elevation.card },
  iconWrap: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  qtyBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  lowBanner: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: radius.md, borderWidth: 1 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 999 },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  // KAV wrapper — must NOT stretch the whole backdrop or it would swallow
  // taps meant for the absoluteFill dismiss Pressable behind it.
  kavWrapper: { width: '100%' },
  // Keyboard-fix (June 2026): `maxHeight: 90%` was removed. The modalCard
  // now sizes to its content; when the keyboard rises, KeyboardAvoidingView
  // pushes the card up and the inner ScrollView takes care of overflow.
  modalCard: { borderTopLeftRadius: 24, borderTopRightRadius: 24, ...elevation.card },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(0,0,0,0.15)', marginTop: 8 },
  fieldLabel: { fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6, color: '#8E8E93', marginTop: 14, marginBottom: 6 },
  input: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: radius.md, fontSize: 15 },
  catChip: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1.5 },
  // iOS numeric-keyboard accessory toolbar. Sits directly above the
  // system keyboard; a single "Done" button dismisses the keyboard.
  numericToolbar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  numericDoneBtn: { paddingHorizontal: 12, paddingVertical: 6 },
});
