import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, Modal, TextInput, Alert } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius, elevation, accentForRoom, typography } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Room, Task, Appliance, HouseLayoutPlacement, translateRoomName, getApplianceDisplayName, translateApplianceCategory } from '@/src/api';
import { confirm } from '@/src/utils/confirm';
import HouseTwin from '@/src/components/premium/HouseTwin';

type Segment = 'rooms' | 'appliances';

// Room types available when creating a new room. Each entry maps to a preset
// backend `key` that triggers auto-generation of default tasks for that type.
// "custom" is a special value that sends no key → free-form empty room.
const ROOM_TYPE_OPTIONS: { key: string; icon: keyof typeof Ionicons.glyphMap; color: string }[] = [
  { key: 'kitchen', icon: 'restaurant-outline', color: '#FF9500' },
  { key: 'bathroom', icon: 'water-outline', color: '#5AC8FA' },
  { key: 'bedroom', icon: 'bed-outline', color: '#AF52DE' },
  { key: 'living_room', icon: 'tv-outline', color: '#248A59' },
  { key: 'dining', icon: 'restaurant-outline', color: '#DC2626' },
  { key: 'laundry', icon: 'shirt-outline', color: '#FF3B30' },
  { key: 'studio', icon: 'book-outline', color: '#5856D6' },
  { key: 'entryway', icon: 'walk-outline', color: '#059669' },
  { key: 'garage', icon: 'car-outline', color: '#8E8E93' },
  { key: 'cellar', icon: 'wine-outline', color: '#8E8E93' },
  { key: 'attic', icon: 'triangle-outline', color: '#A2845E' },
  { key: 'storage', icon: 'cube-outline', color: '#78716C' },
  { key: 'terrace', icon: 'sunny-outline', color: '#FFCC00' },
  { key: 'balcony', icon: 'sunny-outline', color: '#FF9F0A' },
  { key: 'garden', icon: 'leaf-outline', color: '#34C759' },
  { key: 'custom', icon: 'add-circle-outline', color: '#636366' },
];

const CATEGORY_ICONS: Record<string, { icon: string; color: string }> = {
  ac: { icon: 'snow-outline', color: '#5AC8FA' },
  washer: { icon: 'water-outline', color: '#248A59' },
  dryer: { icon: 'flame-outline', color: '#FF9500' },
  fridge: { icon: 'thermometer-outline', color: '#AF52DE' },
  oven: { icon: 'flame', color: '#FF3B30' },
  dishwasher: { icon: 'sparkles-outline', color: '#34C759' },
  coffee: { icon: 'cafe-outline', color: '#8E4B2A' },
  robot_vacuum: { icon: 'disc-outline', color: '#8E8E93' },
  tv: { icon: 'tv-outline', color: '#248A59' },
  boiler: { icon: 'flame-outline', color: '#FF9F0A' },
  other: { icon: 'hardware-chip-outline', color: '#636366' },
};

export default function MyHomeScreen() {
  const { colors, dark } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [segment, setSegment] = useState<Segment>('rooms');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [appliances, setAppliances] = useState<Appliance[]>([]);
  const [houseLayout, setHouseLayout] = useState<HouseLayoutPlacement[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // Room CRUD modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'rename'>('create');
  const [modalRoomId, setModalRoomId] = useState<string | null>(null);
  const [modalName, setModalName] = useState('');
  const [modalKey, setModalKey] = useState<string | null>(null); // preset key for auto-gen
  const [modalBusy, setModalBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, ts, a] = await Promise.all([HomeTPM.rooms(), HomeTPM.tasks(), HomeTPM.appliances()]);
      setRooms(r); setTasks(ts); setAppliances(a);
      try {
        const layout = await HomeTPM.houseLayout();
        setHouseLayout(layout.placements);
      } catch { /* twin falls back to auto-layout */ }
    } catch (e) { console.log(e); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const roomStats = (roomId: string) => {
    const roomTasks = tasks.filter(t => t.room_id === roomId);
    const now = new Date();
    const overdue = roomTasks.filter(t => new Date(t.next_due) < now).length;
    const total = Math.max(1, roomTasks.length);
    const score = Math.round(Math.max(0, 1 - overdue / total) * 100);
    return { total: roomTasks.length, overdue, score };
  };

  const openCreateRoom = () => {
    Haptics.selectionAsync();
    setModalMode('create');
    setModalRoomId(null);
    setModalName('');
    setModalKey(null);
    setModalOpen(true);
  };

  const openRenameRoom = (r: Room) => {
    Haptics.selectionAsync();
    setModalMode('rename');
    setModalRoomId(r.id);
    setModalName(translateRoomName(r));
    setModalKey(null);
    setModalOpen(true);
  };

  const pickRoomType = (key: string) => {
    Haptics.selectionAsync();
    setModalKey(key);
    if (key === 'custom') {
      setModalName('');
    } else {
      // Prefill name with the localised default so the user can just tap Save.
      setModalName(t(`rooms.${key}`, { defaultValue: '' }));
    }
  };

  const submitRoom = async () => {
    const name = modalName.trim();
    if (!name) return;
    setModalBusy(true);
    try {
      if (modalMode === 'create') {
        const opt = ROOM_TYPE_OPTIONS.find(o => o.key === modalKey);
        const key = modalKey && modalKey !== 'custom' ? modalKey : undefined;
        const icon = opt ? String(opt.icon) : 'home-outline';
        const color = opt ? opt.color : '#248A59';
        await HomeTPM.createRoom({ name, icon, color, key });
      } else if (modalRoomId) {
        await HomeTPM.updateRoom(modalRoomId, { name });
      }
      setModalOpen(false);
      await load();
    } catch (e) {
      Alert.alert(t('common.retry'));
    } finally { setModalBusy(false); }
  };

  const deleteRoom = async (r: Room) => {
    const ok = await confirm({
      title: t('my_home.delete_room_title'),
      message: t('my_home.delete_room_body'),
      confirmText: t('common.delete'),
      destructive: true,
    });
    if (!ok) return;
    try {
      await HomeTPM.deleteRoom(r.id);
      await load();
    } catch (e) { Alert.alert(t('common.retry')); }
  };

  if (loading) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="myhome-screen">
      <SafeAreaView edges={['top']}>
        <View style={{ paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: spacing.md }}>
          <Text style={[styles.h1, { color: colors.onSurface }]}>{t('my_home.title')}</Text>
          <Text style={[styles.sub, { color: colors.onSurfaceTertiary }]}>{t('my_home.subtitle')}</Text>
          <View style={[styles.segment, { backgroundColor: colors.surfaceSecondary }]}>
            {(['rooms', 'appliances'] as Segment[]).map(s => (
              <Pressable
                key={s} testID={`segment-${s}`}
                onPress={() => { Haptics.selectionAsync(); setSegment(s); }}
                style={[styles.segItem, segment === s && { backgroundColor: colors.surface }]}
              >
                <Text style={[styles.segText, { color: segment === s ? colors.onSurface : colors.onSurfaceTertiary }]}>
                  {s === 'rooms' ? t('my_home.segment_rooms') : t('my_home.segment_appliances')}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={{ padding: spacing.xl, paddingBottom: 140 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.brandPrimary} />}
      >
        {/* Cross-cut shortcut to the flat Consumables inventory. Placed
            above both segments because refills logically span rooms +
            appliances (a laundry pod isn't tied to just one place). */}
        <Pressable
          testID="my-home-consumables"
          onPress={() => { Haptics.selectionAsync(); router.push('/consumables'); }}
          style={{
            flexDirection: 'row', alignItems: 'center', gap: spacing.md,
            padding: spacing.md, borderRadius: 14,
            backgroundColor: colors.surfaceSecondary, marginBottom: spacing.lg,
          }}
        >
          <View style={{
            width: 40, height: 40, borderRadius: 20,
            backgroundColor: colors.brandPrimary + '22',
            alignItems: 'center', justifyContent: 'center',
          }}>
            <Ionicons name="cube-outline" size={20} color={colors.brandPrimary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.onSurface, fontWeight: '700', fontSize: 15 }}>{t('consumables.title')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 1 }}>
              {t('consumables.empty_body')}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        {segment === 'rooms' && (
          <>
            {/* Read-only 2.5D mini-map of the house — a scenic preview
                that mirrors the composition on the Home tab. Tapping a
                room jumps into its detail screen. Tapping the pencil in
                the corner opens the Twin Editor. */}
            {rooms.length > 0 && (
              <View style={{ marginBottom: spacing.lg }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm }}>
                  <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.4 }]}>
                    {t('my_home.mini_map_eyebrow', { defaultValue: 'PANORAMICA' })}
                  </Text>
                  <Pressable
                    testID="my-home-twin-editor"
                    onPress={() => { Haptics.selectionAsync(); router.push('/twin-editor'); }}
                    hitSlop={12}
                    style={({ pressed }) => ({
                      opacity: pressed ? 0.55 : 1,
                      flexDirection: 'row', alignItems: 'center', gap: 6,
                      paddingHorizontal: 10, paddingVertical: 5,
                      borderRadius: 999,
                      backgroundColor: colors.brandPrimary + '14',
                    })}
                  >
                    <Ionicons name="grid-outline" size={12} color={colors.brandPrimary} />
                    <Text style={{ color: colors.brandPrimary, fontWeight: '700', fontSize: 12 }}>
                      {t('twin.edit', { defaultValue: 'Modifica' })}
                    </Text>
                  </Pressable>
                </View>
                <HouseTwin
                  rooms={rooms}
                  layout={houseLayout}
                  variant="mini"
                  interactive={false}
                  onPressRoom={(id) => router.push(`/room/${id}`)}
                  testID="my-home-mini-map"
                />
              </View>
            )}

            <View style={styles.grid}>
              {rooms.map(r => {
                const s = roomStats(r.id);
                const overdueLabel = s.overdue > 0 ? t('my_home.overdue_count', { count: s.overdue }) : '';
                return (
                  <Pressable
                    key={r.id} testID={`room-card-${r.id}`}
                    onPress={() => { Haptics.selectionAsync(); router.push(`/room/${r.id}`); }}
                    onLongPress={() => {
                      Haptics.selectionAsync();
                      Alert.alert(translateRoomName(r), undefined, [
                        { text: t('common.cancel'), style: 'cancel' },
                        { text: t('my_home.rename'), onPress: () => openRenameRoom(r) },
                        { text: t('common.delete'), style: 'destructive', onPress: () => deleteRoom(r) },
                      ]);
                    }}
                    style={({ pressed }) => [styles.card, { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 }]}
                  >
                    <View style={[styles.icon, { backgroundColor: accentForRoom(r.key, dark).bg }]}>
                      <Ionicons name={r.icon as any} size={26} color={accentForRoom(r.key, dark).fg} />
                    </View>
                    <Text style={[styles.name, { color: colors.onSurface }]}>{translateRoomName(r)}</Text>
                    <Text style={[styles.metaSub, { color: colors.onSurfaceTertiary }]}>
                      {t('my_home.tasks_count', { count: s.total })}{overdueLabel}
                    </Text>
                    <View style={[styles.bar, { backgroundColor: colors.surfaceTertiary }]}>
                      <View style={[styles.barFill, { width: `${s.score}%`, backgroundColor: s.score > 70 ? accentForRoom(r.key, dark).fg : s.score > 40 ? colors.warning : colors.error }]} />
                    </View>
                    <Text style={[styles.score, { color: colors.onSurfaceSecondary }]}>{t('my_home.health_label', { n: s.score })}</Text>
                  </Pressable>
                );
              })}
              {/* Add room card */}
              <Pressable
                testID="add-room-btn"
                onPress={openCreateRoom}
                style={({ pressed }) => [styles.card, styles.addCard, { borderColor: colors.border, opacity: pressed ? 0.8 : 1 }]}
              >
                <Ionicons name="add-circle-outline" size={32} color={colors.brandPrimary} />
                <Text style={{ color: colors.brandPrimary, fontWeight: '700', marginTop: 6 }}>{t('my_home.add_room')}</Text>
              </Pressable>
            </View>
          </>
        )}

        {segment === 'appliances' && (
          appliances.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: spacing.xxxl }}>
              <Ionicons name="hardware-chip-outline" size={44} color={colors.onSurfaceTertiary} />
              <Text style={{ color: colors.onSurface, fontSize: 16, fontWeight: '600', marginTop: spacing.md }}>{t('appliance.empty_title')}</Text>
              <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.xs, textAlign: 'center', paddingHorizontal: spacing.lg }}>
                {t('appliance.empty_body')}
              </Text>
            </View>
          ) : (
            <View style={styles.grid}>
              {appliances.map(a => {
                const cat = CATEGORY_ICONS[a.category_key] || CATEGORY_ICONS.other;
                const warrantyDate = a.warranty_expiry ? new Date(a.warranty_expiry) : null;
                const warrantyActive = warrantyDate && warrantyDate > new Date();
                return (
                  <Pressable
                    key={a.id} testID={`appliance-card-${a.id}`}
                    onPress={() => { Haptics.selectionAsync(); router.push(`/appliance/${a.id}`); }}
                    style={({ pressed }) => [styles.card, { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 }]}
                  >
                    {a.photo_base64 ? (
                      <View style={styles.cardPhoto}>
                        <Image source={{ uri: a.photo_base64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
                      </View>
                    ) : (
                      <View style={[styles.icon, { backgroundColor: cat.color + '22' }]}>
                        <Ionicons name={cat.icon as any} size={22} color={cat.color} />
                      </View>
                    )}
                    <Text style={[styles.name, { color: colors.onSurface }]} numberOfLines={1}>{getApplianceDisplayName(a)}</Text>
                    <Text style={[styles.metaSub, { color: colors.onSurfaceTertiary }]} numberOfLines={1}>
                      {translateApplianceCategory(a.category_key)}{a.brand && !a.model ? ` · ${a.brand}` : ''}
                    </Text>
                    {warrantyDate && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 }}>
                        <Ionicons name={warrantyActive ? 'shield-checkmark' : 'alert-circle'} size={12} color={warrantyActive ? colors.brandPrimary : colors.error} />
                        <Text style={{ color: warrantyActive ? colors.brandPrimary : colors.error, fontSize: 11, fontWeight: '600' }}>
                          {warrantyDate.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}
                        </Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          )
        )}
      </ScrollView>

      {segment === 'appliances' && (
        <Pressable
          testID="add-appliance-fab"
          onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); router.push('/new-appliance'); }}
          style={({ pressed }) => [styles.fab, { backgroundColor: colors.brandPrimary, bottom: 84 + insets.bottom / 2 + spacing.md, opacity: pressed ? 0.9 : 1 }]}
        >
          <Ionicons name="add" size={28} color={colors.onBrandPrimary} />
        </Pressable>
      )}

      {/* Room create/rename modal — the create flow shows a type picker so
          each new room auto-generates a sensible default task list. */}
      <Modal visible={modalOpen} transparent animationType="fade" onRequestClose={() => setModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface }]}>
            <Text style={{ color: colors.onSurface, fontSize: 18, fontWeight: '700' }}>
              {modalMode === 'create' ? t('my_home.new_room_title') : t('my_home.rename_room')}
            </Text>

            {modalMode === 'create' && (
              <>
                <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 8 }}>
                  {t('my_home.pick_room_type')}
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: spacing.sm, paddingVertical: spacing.md }}
                >
                  {ROOM_TYPE_OPTIONS.map(opt => {
                    const active = modalKey === opt.key;
                    return (
                      <Pressable
                        key={opt.key}
                        testID={`room-type-${opt.key}`}
                        onPress={() => pickRoomType(opt.key)}
                        style={[styles.typeChip, { backgroundColor: active ? opt.color + '22' : colors.surfaceSecondary, borderColor: active ? opt.color : 'transparent' }]}
                      >
                        <Ionicons name={opt.icon} size={18} color={opt.color} />
                        <Text style={{ color: colors.onSurface, fontSize: 12, fontWeight: '600', marginTop: 4 }}>
                          {opt.key === 'custom' ? t('my_home.type_custom') : t(`rooms.${opt.key}`, { defaultValue: opt.key })}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            )}

            <TextInput
              testID="room-name-input"
              value={modalName}
              onChangeText={setModalName}
              placeholder={t('my_home.new_room_placeholder')}
              placeholderTextColor={colors.onSurfaceTertiary}
              autoFocus={modalMode === 'rename'}
              style={[styles.modalInput, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
            />

            {modalMode === 'create' && modalKey && modalKey !== 'custom' && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <Ionicons name="sparkles-outline" size={14} color={colors.brandPrimary} />
                <Text style={{ color: colors.brandPrimary, fontSize: 12, fontWeight: '600' }}>
                  {t('my_home.autogen_hint')}
                </Text>
              </View>
            )}

            <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
              <Pressable
                onPress={() => setModalOpen(false)}
                style={[styles.modalBtn, { backgroundColor: colors.surfaceSecondary, flex: 1 }]}
              >
                <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('common.cancel')}</Text>
              </Pressable>
              <Pressable
                testID="room-save-btn"
                onPress={submitRoom}
                disabled={modalBusy || !modalName.trim()}
                style={[styles.modalBtn, { backgroundColor: colors.brandPrimary, flex: 1, opacity: modalBusy || !modalName.trim() ? 0.6 : 1 }]}
              >
                {modalBusy ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
                  <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>
                    {modalMode === 'create' ? t('common.confirm') : t('my_home.rename')}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  h1: { fontSize: 34, fontWeight: '700', letterSpacing: -0.8 },
  sub: { fontSize: 14, marginTop: 2 },
  segment: { flexDirection: 'row', borderRadius: radius.md, padding: 3, marginTop: spacing.md },
  segItem: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: radius.md - 3 },
  segText: { fontSize: 14, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  card: { width: '48%', borderRadius: radius.md, padding: spacing.lg, minHeight: 140, ...elevation.card },
  cardPhoto: { height: 60, borderRadius: radius.md, overflow: 'hidden', marginBottom: spacing.sm },
  icon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  name: { fontSize: 16, fontWeight: '700', letterSpacing: -0.3 },
  metaSub: { fontSize: 12, marginTop: 2 },
  bar: { height: 6, borderRadius: 3, marginTop: spacing.md, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3 },
  score: { fontSize: 12, marginTop: 6, fontWeight: '600' },
  fab: { position: 'absolute', right: spacing.xl, width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  addCard: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', backgroundColor: 'transparent' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  modalCard: { width: '100%', maxWidth: 400, borderRadius: radius.lg, padding: spacing.xl },
  modalInput: { padding: spacing.md, borderRadius: radius.md, fontSize: 16, marginTop: spacing.md },
  modalBtn: { paddingVertical: 12, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  typeChip: { width: 76, minHeight: 68, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 10, borderRadius: radius.md, borderWidth: 1.5 },
});
