import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable, Modal, TextInput, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import Animated, { FadeIn } from 'react-native-reanimated';

import { spacing, radius, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Room, Task, Appliance, Consumable, RoomPreset, translateRoomName, translateTaskName, getApplianceDisplayName, translateApplianceCategory } from '@/src/api';
import TaskRow from '@/src/components/TaskRow';
import PremiumCard from '@/src/components/premium/PremiumCard';
import EmptyState from '@/src/components/premium/EmptyState';
import ApplianceIllustration from '@/src/components/illustrations/ApplianceIllustration';
// `expo-image` + `roomAsset` were used only by the 3D-render Hero, which
// has been removed (Sep 2026). Nothing else on this screen renders a
// raster, so both imports are gone.

// Curated icons for the edit-room picker.
const ICON_CHOICES: { icon: keyof typeof Ionicons.glyphMap; color: string }[] = [
  { icon: 'restaurant-outline', color: '#FF9500' },
  { icon: 'water-outline', color: '#5AC8FA' },
  { icon: 'bed-outline', color: '#AF52DE' },
  { icon: 'tv-outline', color: '#248A59' },
  { icon: 'shirt-outline', color: '#FF3B30' },
  { icon: 'car-outline', color: '#8E8E93' },
  { icon: 'leaf-outline', color: '#34C759' },
  { icon: 'sunny-outline', color: '#FF9F0A' },
  { icon: 'book-outline', color: '#5856D6' },
  { icon: 'wine-outline', color: '#8E44AD' },
  { icon: 'triangle-outline', color: '#A2845E' },
  { icon: 'cube-outline', color: '#78716C' },
  { icon: 'walk-outline', color: '#059669' },
  { icon: 'home-outline', color: '#0A84FF' },
  { icon: 'briefcase-outline', color: '#EA580C' },
  { icon: 'brush-outline', color: '#EC4899' },
];

type Tab = 'tasks' | 'appliances' | 'consumables' | 'suggested';

export default function RoomDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const [room, setRoom] = useState<Room | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [appliances, setAppliances] = useState<Appliance[]>([]);
  const [consumables, setConsumables] = useState<Consumable[]>([]);
  const [suggested, setSuggested] = useState<RoomPreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('tasks');

  // Edit modal state
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editIcon, setEditIcon] = useState('home-outline');
  const [editColor, setEditColor] = useState('#0A84FF');
  const [savingEdit, setSavingEdit] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const [rooms, ts, apps] = await Promise.all([
      HomeTPM.rooms(),
      HomeTPM.tasks({ room_id: id }),
      HomeTPM.appliances(id),
    ]);
    const r = rooms.find(x => x.id === id) ?? null;
    setRoom(r);
    setTasks(ts);
    setAppliances(apps);

    // Consumables filtered by appliance ids of this room.
    try {
      const allCons = await HomeTPM.consumables();
      const appIds = new Set(apps.map(a => a.id));
      setConsumables(allCons.filter(c => c.appliance_id && appIds.has(c.appliance_id)));
    } catch { setConsumables([]); }

    if (r?.key) {
      try {
        const presets = await HomeTPM.roomPresets(r.key);
        const existingKeys = new Set(ts.map(tk => tk.key).filter(Boolean));
        setSuggested(presets.filter(p => !existingKeys.has(p.key)));
      } catch { setSuggested([]); }
    } else {
      setSuggested([]);
    }
    setLoading(false);
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const now = new Date();
  const overdueCount = useMemo(() => tasks.filter(tk => new Date(tk.next_due) < now).length, [tasks, now]);
  const healthScore = tasks.length === 0 ? 100 : Math.round(Math.max(0, 1 - overdueCount / tasks.length) * 100);
  const lowConsumables = useMemo(() => consumables.filter(c => c.low_stock || (c.quantity ?? 0) <= (c.threshold_low ?? 0)).length, [consumables]);

  const openEdit = () => {
    if (!room) return;
    Haptics.selectionAsync();
    setEditName(translateRoomName(room));
    setEditIcon(room.icon || 'home-outline');
    setEditColor(room.color || '#0A84FF');
    setEditOpen(true);
  };

  const saveEdit = async () => {
    if (!room || !editName.trim()) return;
    setSavingEdit(true);
    try {
      await HomeTPM.updateRoom(room.id, { name: editName.trim(), icon: editIcon, color: editColor });
      setEditOpen(false);
      await load();
    } catch {
      Alert.alert(t('common.retry'));
    } finally { setSavingEdit(false); }
  };

  const addSuggested = async (preset: RoomPreset) => {
    if (!room) return;
    Haptics.selectionAsync();
    try {
      await HomeTPM.addPresetToRoom(room.id, preset.key);
      await load();
    } catch { Alert.alert(t('common.retry')); }
  };

  if (loading || !room) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  const accent = room.color || colors.brandPrimary;
  const options = [
    { key: 'tasks' as const,       label: t('room.seg_tasks',       { defaultValue: 'Tasks' }),       icon: 'checkmark-done-outline' as const, badge: overdueCount },
    { key: 'appliances' as const,  label: t('room.seg_appliances',  { defaultValue: 'Devices' }),     icon: 'cube-outline' as const },
    { key: 'consumables' as const, label: t('room.seg_consumables', { defaultValue: 'Consumables' }), icon: 'flask-outline' as const, badge: lowConsumables },
    { key: 'suggested' as const,   label: t('room.seg_suggested',   { defaultValue: 'Suggested' }),   icon: 'sparkles-outline' as const },
  ];

  if (!loading && !room) {
    // Deep-link or stale ID: show a graceful empty state instead of a
    // white page.
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface }}>
        <SafeAreaView edges={['top']}>
          <View style={styles.header}>
            <Pressable testID="back-btn" onPress={() => router.back()} style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
              <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
            </Pressable>
            <View style={{ flex: 1 }} />
          </View>
        </SafeAreaView>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl }}>
          <Ionicons name="home-outline" size={48} color={colors.onSurfaceTertiary} />
          <Text style={{ color: colors.onSurface, fontWeight: '700', fontSize: 18, marginTop: spacing.md, textAlign: 'center' }}>
            {t('room.not_found_title', { defaultValue: 'Stanza non disponibile' })}
          </Text>
          <Text style={{ color: colors.onSurfaceSecondary, marginTop: spacing.sm, textAlign: 'center' }}>
            {t('room.not_found_body', { defaultValue: 'Questa stanza è stata eliminata o non esiste.' })}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="room-detail">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
            <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
          </Pressable>
          <Text style={[typography.emphasized, { color: colors.onSurface }]} numberOfLines={1}>{translateRoomName(room)}</Text>
          <Pressable testID="edit-room-btn" onPress={openEdit} style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
            <Ionicons name="create-outline" size={18} color={colors.onSurface} />
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        {/* Room header — compact, native (Sep 2026).
            Replaces the previous 3D-render Hero (which shipped a
            baked-in checkerboard background) with an icon+name+health
            row. Preserves the exact same data (accent color, room icon,
            health score, overdue count, task/appliance counts) — just
            renders it as a first-class UI instead of a raster asset.
            The 4:3 hero area is gone, so users see the tabs and content
            immediately without scrolling. */}
        <Animated.View entering={FadeIn.duration(280)} style={{ paddingHorizontal: spacing.xl, marginTop: spacing.md }}>
          <View style={styles.roomHeaderRow}>
            {/* Big rounded icon square using the room's own accent color. */}
            <View style={[styles.roomIconTile, { backgroundColor: accent + '1F', borderColor: accent + '33' }]}>
              <Ionicons
                name={(room.icon as any) || 'home-outline'}
                size={30}
                color={accent}
              />
            </View>
            {/* Name + status text. Occupies the middle. */}
            <View style={{ flex: 1, marginLeft: spacing.md }}>
              <Text
                style={[typography.title, { color: colors.onSurface, fontSize: 22 }]}
                numberOfLines={1}
                accessibilityRole="header"
              >
                {translateRoomName(room)}
              </Text>
              <Text style={[typography.body, {
                color: overdueCount === 0 ? colors.onSurfaceSecondary : colors.error,
                marginTop: 2,
                fontSize: 14,
              }]}>
                {overdueCount === 0
                  ? t('room.health_all_good', { defaultValue: 'All good' })
                  : t('room.health_overdue', { count: overdueCount, defaultValue: `${overdueCount} overdue` })}
              </Text>
              <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]}>
                {t('room.tasks_count', { count: tasks.length, defaultValue: `${tasks.length} tasks` })}
                {appliances.length > 0 ? ` · ${t('room.appliances_count', { count: appliances.length, defaultValue: `${appliances.length} devices` })}` : ''}
              </Text>
            </View>
            {/* Right-hand health mini-ring — same component used before,
                just placed inline with the header. */}
            <View style={{ marginLeft: spacing.md, alignItems: 'center' }}>
              <HealthMini value={healthScore} accent={accent} colors={colors} />
              <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 4, fontSize: 11 }]}>
                {t('room.health_eyebrow', { defaultValue: 'Room health' })}
              </Text>
            </View>
          </View>
        </Animated.View>

        {/* Segmented control — horizontal scroll so labels never truncate */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl, gap: spacing.sm }}
        >
          {options.map(opt => {
            const active = tab === opt.key;
            return (
              <Pressable
                key={opt.key}
                testID={`room-tab-${opt.key}`}
                onPress={() => { Haptics.selectionAsync(); setTab(opt.key); }}
                style={[styles.tabPill, {
                  backgroundColor: active ? accent : colors.surfaceSecondary,
                  borderColor: active ? accent : colors.border,
                }]}
              >
                <Ionicons
                  name={opt.icon as any}
                  size={15}
                  color={active ? colors.onBrandPrimary : colors.onSurfaceSecondary}
                />
                <Text style={[typography.caption, {
                  color: active ? colors.onBrandPrimary : colors.onSurface,
                  fontWeight: active ? '700' : '600',
                }]}>
                  {opt.label}
                </Text>
                {opt.badge && opt.badge > 0 ? (
                  <View style={[styles.tabBadge, { backgroundColor: active ? colors.onBrandPrimary : colors.error }]}>
                    <Text style={{ color: active ? accent : colors.onBrandPrimary, fontSize: 10, fontWeight: '800' }}>
                      {opt.badge > 9 ? '9+' : opt.badge}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Content per tab */}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
          {tab === 'tasks' && (
            tasks.length === 0 ? (
              <EmptyState
                icon="clipboard-outline"
                title={t('room.tasks_empty_title', { defaultValue: 'No tasks yet' })}
                body={t('room.tasks_empty_body', { defaultValue: 'Add one from the FAB or pick a suggestion.' })}
              />
            ) : (
              <View style={{ gap: spacing.sm }}>
                {tasks.map(tk => <TaskRow key={tk.id} task={tk} onPress={() => router.push(`/task/${tk.id}`)} />)}
              </View>
            )
          )}

          {tab === 'appliances' && (
            appliances.length === 0 ? (
              <EmptyState
                icon="cube-outline"
                title={t('room.appliances_empty_title', { defaultValue: 'No devices here' })}
                body={t('room.appliances_empty_body', { defaultValue: 'Add an appliance to unlock its maintenance plan.' })}
                action={
                  <Pressable
                    onPress={() => router.push('/new-appliance')}
                    style={[styles.ctaBtn, { backgroundColor: accent }, shadows.floating]}
                  >
                    <Ionicons name="add" size={18} color={colors.onBrandPrimary} />
                    <Text style={[typography.emphasized, { color: colors.onBrandPrimary }]}>
                      {t('room.add_appliance', { defaultValue: 'Add appliance' })}
                    </Text>
                  </Pressable>
                }
              />
            ) : (
              <View style={{ gap: spacing.md }}>
                {appliances.map(a => (
                  <PremiumCard
                    key={a.id}
                    testID={`room-appliance-${a.id}`}
                    onPress={() => router.push(`/appliance/${a.id}`)}
                    elevated="soft"
                    bordered
                    padded={false}
                    style={{ padding: spacing.md, flexDirection: 'row', alignItems: 'center' }}
                  >
                    <ApplianceIllustration kind={a.category_key} color={accent} size={60} />
                    <View style={{ flex: 1, marginLeft: spacing.md }}>
                      <Text style={[typography.emphasized, { color: colors.onSurface }]} numberOfLines={1}>
                        {getApplianceDisplayName(a)}
                      </Text>
                      <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]} numberOfLines={1}>
                        {translateApplianceCategory(a.category_key)}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
                  </PremiumCard>
                ))}
              </View>
            )
          )}

          {tab === 'consumables' && (
            consumables.length === 0 ? (
              <EmptyState
                icon="flask-outline"
                title={t('room.consumables_empty_title', { defaultValue: 'No consumables tracked' })}
                body={t('room.consumables_empty_body', { defaultValue: 'Track filters, detergents and batteries linked to your devices.' })}
              />
            ) : (
              <View style={{ gap: spacing.sm }}>
                {consumables.map(c => (
                  <ConsumableRow key={c.id} c={c} accent={accent} colors={colors} onPress={() => router.push('/consumables')} />
                ))}
              </View>
            )
          )}

          {tab === 'suggested' && (
            suggested.length === 0 ? (
              <EmptyState
                icon="checkmark-circle-outline"
                title={t('room.suggested_empty_title', { defaultValue: "You're all caught up" })}
                body={t('room.suggested_empty_body', { defaultValue: 'No further suggestions for this room.' })}
              />
            ) : (
              <View style={{ gap: spacing.sm }}>
                {suggested.map(preset => {
                  const localName = translateTaskName({ key: preset.key, name: preset.name } as any);
                  return (
                    <PremiumCard
                      key={preset.key}
                      elevated="soft"
                      bordered
                      padded={false}
                      style={{ padding: spacing.md, flexDirection: 'row', alignItems: 'center' }}
                    >
                      <View style={[styles.suggestedIcon, { backgroundColor: accent + '18' }]}>
                        <Ionicons name={preset.icon as any} size={20} color={accent} />
                      </View>
                      <View style={{ flex: 1, marginLeft: spacing.md }}>
                        <Text style={[typography.emphasized, { color: colors.onSurface }]} numberOfLines={1}>{localName}</Text>
                        <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginTop: 3 }]}>
                          {t('room.est_min', { n: preset.estimated_duration_min })}
                        </Text>
                      </View>
                      <Pressable
                        testID={`add-preset-${preset.key}`}
                        onPress={() => addSuggested(preset)}
                        style={[styles.addBtn, { backgroundColor: accent }]}
                      >
                        <Ionicons name="add" size={20} color={colors.onBrandPrimary} />
                      </Pressable>
                    </PremiumCard>
                  );
                })}
              </View>
            )
          )}
        </View>
      </ScrollView>

      {/* Edit modal */}
      <Modal visible={editOpen} transparent animationType="fade" onRequestClose={() => setEditOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface }]}>
            <Text style={[typography.heading, { color: colors.onSurface }]}>{t('room.edit_title')}</Text>

            <Text style={[styles.label, { color: colors.onSurfaceTertiary }]}>{t('room.name_label')}</Text>
            <TextInput
              testID="edit-room-name"
              value={editName}
              onChangeText={setEditName}
              placeholder={t('my_home.new_room_placeholder')}
              placeholderTextColor={colors.onSurfaceTertiary}
              style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
            />

            <Text style={[styles.label, { color: colors.onSurfaceTertiary }]}>{t('room.icon_label')}</Text>
            <View style={styles.iconGrid}>
              {ICON_CHOICES.map((c, i) => {
                const active = editIcon === c.icon && editColor === c.color;
                return (
                  <Pressable
                    key={`${c.icon}-${i}`}
                    testID={`icon-${c.icon}`}
                    onPress={() => { Haptics.selectionAsync(); setEditIcon(String(c.icon)); setEditColor(c.color); }}
                    style={[styles.iconTile, {
                      backgroundColor: active ? c.color + '30' : colors.surfaceSecondary,
                      borderColor: active ? c.color : 'transparent',
                    }]}
                  >
                    <Ionicons name={c.icon} size={22} color={c.color} />
                  </Pressable>
                );
              })}
            </View>

            <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg }}>
              <Pressable
                onPress={() => setEditOpen(false)}
                style={[styles.modalBtn, { backgroundColor: colors.surfaceSecondary, flex: 1 }]}
              >
                <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('common.cancel')}</Text>
              </Pressable>
              <Pressable
                testID="edit-room-save"
                onPress={saveEdit}
                disabled={savingEdit || !editName.trim()}
                style={[styles.modalBtn, { backgroundColor: colors.brandPrimary, flex: 1, opacity: savingEdit || !editName.trim() ? 0.6 : 1 }]}
              >
                <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>{t('common.save')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Sub components ─────────────────────────────────────────────────────

function HealthMini({ value, accent, colors }: { value: number; accent: string; colors: any }) {
  return (
    <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: accent + '18', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: accent + '55' }}>
      <Text style={[typography.number, { fontSize: 20, lineHeight: 22, color: colors.onSurface }]}>{value}</Text>
      <Text style={[typography.caption, { fontSize: 9, color: colors.onSurfaceTertiary, marginTop: -2 }]}>/ 100</Text>
    </View>
  );
}

function ConsumableRow({ c, accent, colors, onPress }: { c: Consumable; accent: string; colors: any; onPress: () => void }) {
  const low = c.low_stock || (c.quantity ?? 0) <= (c.threshold_low ?? 0);
  return (
    <PremiumCard
      onPress={onPress}
      elevated="soft"
      bordered
      padded={false}
      style={{ padding: spacing.md, flexDirection: 'row', alignItems: 'center' }}
    >
      <View style={[styles.suggestedIcon, { backgroundColor: (low ? colors.error : accent) + '18' }]}>
        <Ionicons name={low ? 'alert-circle-outline' : 'flask-outline'} size={20} color={low ? colors.error : accent} />
      </View>
      <View style={{ flex: 1, marginLeft: spacing.md }}>
        <Text style={[typography.emphasized, { color: colors.onSurface }]} numberOfLines={1}>{c.name}</Text>
        <Text style={[typography.caption, { color: low ? colors.error : colors.onSurfaceTertiary, marginTop: 3 }]}>
          {`${c.quantity ?? 0} · ${c.category ?? ''}`}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
    </PremiumCard>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
  },
  iconBtn: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  suggestedIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  addBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  // Compact room header (Sep 2026 — replaces the 3D-render Hero).
  roomHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
  },
  roomIconTile: {
    width: 60,
    height: 60,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  // roomHealthRow removed Sep 2026 — the room health block now lives
  // inline inside roomHeaderRow.
  tabPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 14, paddingVertical: 10,
    borderRadius: 999, borderWidth: StyleSheet.hairlineWidth,
    minHeight: 36,
  },
  tabBadge: {
    minWidth: 18, height: 18, borderRadius: 9,
    paddingHorizontal: 5, marginLeft: 2,
    alignItems: 'center', justifyContent: 'center',
  },
  ctaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 12,
    paddingHorizontal: spacing.lg,
    borderRadius: 999,
  },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  modalCard: { width: '100%', maxWidth: 400, borderRadius: radius.lg, padding: spacing.xl },
  label: { fontSize: 12, fontWeight: '600', marginTop: spacing.md, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.4 },
  input: { padding: spacing.md, borderRadius: radius.md, fontSize: 16 },
  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  iconTile: { width: 48, height: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  modalBtn: { paddingVertical: 12, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
