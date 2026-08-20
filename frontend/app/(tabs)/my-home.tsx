import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, Modal, TextInput, Alert } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius, elevation, accentForRoom, typography } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Room, Task, Appliance, HouseLayoutPlacement, translateRoomName, getApplianceDisplayName, translateApplianceCategory } from '@/src/api';
import { confirm } from '@/src/utils/confirm';
import HouseTwin from '@/src/components/premium/HouseTwin'; // eslint-disable-line @typescript-eslint/no-unused-vars
import { isoAsset } from '@/src/assets/roomIsoAssets';
import { canonicalRoom } from '@/src/assets/roomAssets';
import { TWIN_V2_ENABLED } from '@/src/twin-feature-flag';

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

// Icon mapping for appliance categories. We prefer the shape from
// MaterialCommunityIcons when it provides an unambiguous appliance
// silhouette (fridge, dishwasher, washer/dryer…) and fall back to
// Ionicons for the more generic categories.
type ApplianceIconSpec = { set: 'ionicons' | 'mci'; name: string; color: string };
const CATEGORY_ICONS: Record<string, ApplianceIconSpec> = {
  ac:           { set: 'ionicons', name: 'snow-outline',            color: '#5AC8FA' },
  washer:       { set: 'mci',      name: 'washing-machine',          color: '#248A59' },
  dryer:        { set: 'mci',      name: 'tumble-dryer',             color: '#FF9500' },
  fridge:       { set: 'mci',      name: 'fridge-outline',           color: '#AF52DE' },
  oven:         { set: 'mci',      name: 'stove',                    color: '#FF3B30' },
  dishwasher:   { set: 'mci',      name: 'dishwasher',               color: '#34C759' },
  coffee:       { set: 'ionicons', name: 'cafe-outline',             color: '#8E4B2A' },
  robot_vacuum: { set: 'mci',      name: 'robot-vacuum',             color: '#8E8E93' },
  tv:           { set: 'ionicons', name: 'tv-outline',               color: '#248A59' },
  boiler:       { set: 'mci',      name: 'water-boiler',             color: '#FF9F0A' },
  other:        { set: 'ionicons', name: 'hardware-chip-outline',    color: '#636366' },
};

// Tiny helper that renders the right icon set for a given appliance
// category. Keeps JSX at the call site clean and readable.
function ApplianceIcon({ spec, size, color }: { spec: ApplianceIconSpec; size: number; color?: string }) {
  const tint = color ?? spec.color;
  if (spec.set === 'mci') {
    return <MaterialCommunityIcons name={spec.name as never} size={size} color={tint} />;
  }
  return <Ionicons name={spec.name as never} size={size} color={tint} />;
}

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
    const applianceCount = appliances.filter(a => a.room_id === roomId).length;
    return { total: roomTasks.length, overdue, score, applianceCount };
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
            {/* Twin V2 entry — visible EXCLUSIVELY when the feature flag is
                ON. New users with zero rooms still see the "Casa 3D" pill
                so they can bootstrap the Digital Twin via /twin →
                /twin-onboarding. Legacy "Edit" pill remains gated by
                rooms.length > 0 because it makes no sense on an empty home. */}
            {TWIN_V2_ENABLED && (
              <View style={{
                flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                marginBottom: spacing.md,
              }}>
                <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.4 }]}>
                  {t('my_home.segment_rooms', { defaultValue: 'ROOMS' }).toUpperCase()}
                </Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <Pressable
                    testID="my-home-twin-v2"
                    onPress={() => { Haptics.selectionAsync(); router.push('/twin'); }}
                    hitSlop={12}
                    style={({ pressed }) => ({
                      opacity: pressed ? 0.55 : 1,
                      flexDirection: 'row', alignItems: 'center', gap: 6,
                      paddingHorizontal: 10, paddingVertical: 5,
                      borderRadius: 999,
                      backgroundColor: colors.brandPrimary,
                    })}
                  >
                    <Ionicons name="cube-outline" size={12} color="#FFF" />
                    <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>
                      {t('twin.v2_open', { defaultValue: 'Casa 3D' })}
                    </Text>
                  </Pressable>
                  {rooms.length > 0 && (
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
                        {t('twin.edit', { defaultValue: 'Edit' })}
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            )}
            {/* Legacy path (flag OFF): keep the Edit-only header when the user
                has rooms so the existing 3D editor entry doesn't disappear. */}
            {!TWIN_V2_ENABLED && rooms.length > 0 && (
              <View style={{
                flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                marginBottom: spacing.md,
              }}>
                <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.4 }]}>
                  {t('my_home.segment_rooms', { defaultValue: 'ROOMS' }).toUpperCase()}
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
                    {t('twin.edit', { defaultValue: 'Edit' })}
                  </Text>
                </Pressable>
              </View>
            )}

            <View style={styles.grid}>
              {rooms.map(r => {
                const s = roomStats(r.id);
                const overdueLabel = s.overdue > 0 ? t('my_home.overdue_count', { count: s.overdue }) : '';
                const accent = accentForRoom(r.key, dark);
                const key = canonicalRoom(r.key || r.name);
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
                    {/* 3D room thumbnail — reuses the existing alpha
                        iso asset (no new artwork generated). A soft
                        accent halo behind adds depth without a hard
                        rectangle. */}
                    <View style={[styles.roomThumb, { backgroundColor: accent.bg }]}>
                      <Image
                        source={isoAsset(key)}
                        style={StyleSheet.absoluteFill as any}
                        contentFit="contain"
                        contentPosition="center"
                      />
                    </View>
                    <Text style={[styles.name, { color: colors.onSurface, marginTop: spacing.sm }]} numberOfLines={1}>
                      {translateRoomName(r)}
                    </Text>
                    <Text style={[styles.metaSub, { color: colors.onSurfaceTertiary }]} numberOfLines={1}>
                      {t('my_home.tasks_count', { count: s.total })}{overdueLabel}
                      {s.applianceCount > 0 ? ` · ${t('my_home.devices_count', { count: s.applianceCount, defaultValue: `${s.applianceCount} devices` })}` : ''}
                    </Text>
                    <View style={[styles.bar, { backgroundColor: colors.surfaceTertiary }]}>
                      <View style={[styles.barFill, { width: `${s.score}%`, backgroundColor: s.score > 70 ? accent.fg : s.score > 40 ? colors.warning : colors.error }]} />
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
            // 1 appliance → single full-width horizontal card so half the
            // screen isn't empty. 2+ appliances → tight 2-col grid.
            <View style={appliances.length === 1 ? styles.stack : styles.grid}>
              {appliances.map(a => {
                const spec = CATEGORY_ICONS[a.category_key] || CATEGORY_ICONS.other;
                const warrantyDate = a.warranty_expiry ? new Date(a.warranty_expiry) : null;
                const warrantyActive = warrantyDate && warrantyDate > new Date();
                const room = rooms.find(rr => rr.id === a.room_id);
                const isSingle = appliances.length === 1;
                const cardStyle = isSingle ? styles.applianceHCard : styles.applianceCard;
                return (
                  <Pressable
                    key={a.id} testID={`appliance-card-${a.id}`}
                    onPress={() => { Haptics.selectionAsync(); router.push(`/appliance/${a.id}`); }}
                    style={({ pressed }) => [
                      cardStyle,
                      { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 },
                    ]}
                  >
                    {isSingle ? (
                      // Horizontal full-width card: icon on the left,
                      // dense info on the right, chevron at the end.
                      <>
                        {a.photo_base64 ? (
                          <View style={styles.hPhoto}>
                            <Image source={{ uri: a.photo_base64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
                          </View>
                        ) : (
                          <View style={[styles.hIcon, { backgroundColor: spec.color + '22' }]}>
                            <ApplianceIcon spec={spec} size={28} />
                          </View>
                        )}
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.name, { color: colors.onSurface }]} numberOfLines={1}>
                            {getApplianceDisplayName(a)}
                          </Text>
                          <Text style={[styles.metaSub, { color: colors.onSurfaceTertiary }]} numberOfLines={1}>
                            {room ? translateRoomName(room) : translateApplianceCategory(a.category_key)}
                            {a.brand ? ` · ${a.brand}` : ''}
                          </Text>
                          <View style={styles.applianceStatusRow}>
                            <View style={[styles.statusDot, { backgroundColor: warrantyDate && !warrantyActive ? colors.error : colors.brandPrimary }]} />
                            <Text style={[typography.caption, { color: colors.onSurfaceSecondary, fontWeight: '600' }]}>
                              {warrantyDate
                                ? (warrantyActive
                                    ? t('appliance.warranty_until', { date: warrantyDate.toLocaleDateString(undefined, { month: 'short', year: 'numeric' }), defaultValue: `Warranty until ${warrantyDate.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` })
                                    : t('appliance.warranty_expired', { defaultValue: 'Warranty expired' }))
                                : t('appliance.status_ok', { defaultValue: 'OK' })
                              }
                            </Text>
                          </View>
                        </View>
                        <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
                      </>
                    ) : (
                      // 2-col compact card: small icon halo, tight
                      // vertical stack, status pill.
                      <>
                        {a.photo_base64 ? (
                          <View style={styles.cardPhoto}>
                            <Image source={{ uri: a.photo_base64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
                          </View>
                        ) : (
                          <View style={[styles.icon, { backgroundColor: spec.color + '22' }]}>
                            <ApplianceIcon spec={spec} size={22} />
                          </View>
                        )}
                        <Text style={[styles.name, { color: colors.onSurface, fontSize: 15 }]} numberOfLines={1}>
                          {getApplianceDisplayName(a)}
                        </Text>
                        {(() => {
                          // Avoid the "Lavatrice / Lavatrice" duplicate when the
                          // appliance has no custom name and no room: in that
                          // case the title itself is already the category name.
                          const primary = getApplianceDisplayName(a);
                          const sub = room ? translateRoomName(room) : translateApplianceCategory(a.category_key);
                          if (!sub || sub === primary) return null;
                          return (
                            <Text style={[styles.metaSub, { color: colors.onSurfaceTertiary }]} numberOfLines={1}>
                              {sub}
                            </Text>
                          );
                        })()}
                        <View style={styles.applianceStatusRow}>
                          <View style={[styles.statusDot, { backgroundColor: warrantyDate && !warrantyActive ? colors.error : colors.brandPrimary }]} />
                          <Text style={[typography.caption, { color: colors.onSurfaceSecondary, fontWeight: '600', fontSize: 11 }]} numberOfLines={1}>
                            {warrantyDate && !warrantyActive
                              ? t('appliance.warranty_expired', { defaultValue: 'Warranty expired' })
                              : t('appliance.status_ok', { defaultValue: 'OK' })}
                          </Text>
                        </View>
                      </>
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
  stack: { gap: spacing.md },
  card: { width: '48%', borderRadius: radius.md, padding: spacing.lg, minHeight: 140, ...elevation.card },
  roomThumb: {
    height: 84, borderRadius: radius.md,
    alignItems: 'center', justifyContent: 'center',
    overflow: 'hidden',
    // Slight inner padding so the iso asset breathes inside the halo.
    padding: 4,
  },
  applianceCard: { width: '48%', borderRadius: radius.md, padding: spacing.lg, minHeight: 140, ...elevation.card },
  applianceHCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    borderRadius: radius.md, padding: spacing.lg,
    ...elevation.card,
  },
  cardPhoto: { height: 60, borderRadius: radius.md, overflow: 'hidden', marginBottom: spacing.sm },
  hPhoto: { width: 56, height: 56, borderRadius: radius.md, overflow: 'hidden' },
  hIcon: { width: 56, height: 56, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  applianceStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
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
