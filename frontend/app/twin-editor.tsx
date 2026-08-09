import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, ActivityIndicator,
  ScrollView, Alert, Image as RNImage,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue, useAnimatedStyle, withSpring, withTiming, runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Svg, { Path } from 'react-native-svg';
import { useTranslation } from 'react-i18next';

import { spacing, typography, shadows, motion } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Room, HouseLayoutPlacement, translateRoomName } from '@/src/api';
import { canonicalRoom } from '@/src/assets/roomAssets';
import { isoAsset } from '@/src/assets/roomIsoAssets';
import { cellCenterPx, renderRectForCell } from '@/src/components/premium/HouseTwin';

// Twin Editor v3 — always-visible iso grid + uniform module + cell snap.
const TILE_W = 100;
const GRID_COLS = 5;
const GRID_ROWS = 5;
const CANVAS_H = 480;
const PALETTE_TILE = 78;

function screenToCell(sx: number, sy: number): { gx: number; gy: number } {
  const gx = (sx / (TILE_W / 2) + sy / (TILE_W / 4)) / 2;
  const gy = (sy / (TILE_W / 4) - sx / (TILE_W / 2)) / 2;
  return { gx: Math.round(gx), gy: Math.round(gy) };
}

export default function TwinEditor() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ from?: string }>();
  const fromOnboarding = params.from === 'onboarding';

  const [rooms, setRooms] = useState<Room[]>([]);
  const [placements, setPlacements] = useState<HouseLayoutPlacement[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hover, setHover] = useState<{ gx: number; gy: number } | null>(null);
  const [canvasW, setCanvasW] = useState(0);
  const canvasRectRef = useRef({ x: 0, y: 0, width: 0, height: 0 });

  const load = useCallback(async () => {
    try {
      const [r, layoutResp] = await Promise.all([
        HomeTPM.rooms(),
        HomeTPM.houseLayout().catch(() => ({ placements: [] as HouseLayoutPlacement[] })),
      ]);
      setRooms(r);
      const stored = layoutResp?.placements ?? [];
      const initial = stored.length > 0
        ? stored.filter(p => r.some(rr => rr.id === p.room_id)).map(p => ({ ...p, w: 1, h: 1 }))
        : r.map((rr, i) => ({ room_id: rr.id, gx: i % GRID_COLS, gy: Math.floor(i / GRID_COLS), w: 1, h: 1, rotation: 0 }));
      setPlacements(initial);
    } catch (e) { console.log('editor load err', e); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const roomById = useMemo(() => new Map(rooms.map(r => [r.id, r])), [rooms]);
  const placedIds = useMemo(() => new Set(placements.map(p => p.room_id)), [placements]);
  const unplaced = useMemo(() => rooms.filter(r => !placedIds.has(r.id)), [rooms, placedIds]);

  // Center the 5x5 grid.
  const originX = canvasW > 0 ? canvasW / 2 : 0;
  const originY = TILE_W * 0.8;

  const cellAt = (gx: number, gy: number) => placements.find(p => p.gx === gx && p.gy === gy);

  const commitDrop = (roomId: string, pageX: number, pageY: number, from: 'palette' | 'canvas') => {
    setHover(null);
    const rect = canvasRectRef.current;
    const inside = pageX >= rect.x && pageX <= rect.x + rect.width &&
                   pageY >= rect.y && pageY <= rect.y + rect.height;
    if (!inside) {
      if (from === 'canvas') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setPlacements(prev => prev.filter(p => p.room_id !== roomId));
      }
      return;
    }
    const sx = pageX - rect.x - originX;
    const sy = pageY - rect.y - originY;
    const cell = screenToCell(sx, sy);
    if (cell.gx < 0 || cell.gy < 0 || cell.gx >= GRID_COLS || cell.gy >= GRID_ROWS) return;
    const conflict = placements.some(p => p.room_id !== roomId && p.gx === cell.gx && p.gy === cell.gy);
    if (conflict) { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning); return; }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setPlacements(prev => {
      const others = prev.filter(p => p.room_id !== roomId);
      return [...others, { room_id: roomId, gx: cell.gx, gy: cell.gy, w: 1, h: 1, rotation: 0 }];
    });
  };

  const onDragMove = (roomId: string, pageX: number, pageY: number) => {
    const rect = canvasRectRef.current;
    const inside = pageX >= rect.x && pageX <= rect.x + rect.width &&
                   pageY >= rect.y && pageY <= rect.y + rect.height;
    if (!inside) { setHover(null); return; }
    const sx = pageX - rect.x - originX;
    const sy = pageY - rect.y - originY;
    const cell = screenToCell(sx, sy);
    if (cell.gx < 0 || cell.gy < 0 || cell.gx >= GRID_COLS || cell.gy >= GRID_ROWS) { setHover(null); return; }
    setHover(h => (h && h.gx === cell.gx && h.gy === cell.gy) ? h : cell);
  };

  const save = async () => {
    setSaving(true);
    try {
      await HomeTPM.updateHouseLayout(placements);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (fromOnboarding) router.replace('/(tabs)/home'); else router.back();
    } catch (e) { Alert.alert('Error', String(e)); }
    finally { setSaving(false); }
  };

  if (loading) return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;

  const sortedPlacements = [...placements].sort((a, b) => (a.gy + a.gx) - (b.gy + b.gx));

  // Draw grid cells.
  const cells: React.ReactNode[] = [];
  for (let gy = 0; gy < GRID_ROWS; gy++) {
    for (let gx = 0; gx < GRID_COLS; gx++) {
      const c = cellCenterPx(gx, gy, TILE_W);
      const hi = hover && hover.gx === gx && hover.gy === gy;
      const occupied = !!cellAt(gx, gy);
      const d = `M ${originX + c.x} ${originY + c.y - TILE_W / 4}
                 L ${originX + c.x + TILE_W / 2} ${originY + c.y}
                 L ${originX + c.x} ${originY + c.y + TILE_W / 4}
                 L ${originX + c.x - TILE_W / 2} ${originY + c.y} Z`;
      cells.push(
        <Path key={`c-${gx}-${gy}`} d={d}
          stroke={colors.brandPrimary}
          strokeOpacity={hi ? 0.9 : (occupied ? 0 : 0.35)}
          strokeWidth={hi ? 2 : 1}
          fill={colors.brandPrimary}
          fillOpacity={hi ? 0.24 : (occupied ? 0 : 0.06)}
        />
      );
    }
  }

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.surface }}>
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable onPress={() => { Haptics.selectionAsync(); router.back(); }} hitSlop={12}
            style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
            <Ionicons name={fromOnboarding ? 'close' : 'chevron-back'} size={20} color={colors.onSurface} />
          </Pressable>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>{t('twin.editor_eyebrow', { defaultValue: 'Twin Editor' })}</Text>
            <Text style={[typography.heading, { color: colors.onSurface }]}>{t('twin.editor_title', { defaultValue: 'Compose your home' })}</Text>
          </View>
          <View style={{ width: 40 }} />
        </View>
      </SafeAreaView>

      <View
        style={[styles.canvas, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border, height: CANVAS_H }]}
        onLayout={(e) => setCanvasW(e.nativeEvent.layout.width)}
        collapsable={false}
        ref={(node) => {
          if (node) {
            const m = () => (node as any).measureInWindow?.((x: number, y: number, w: number, h: number) => {
              canvasRectRef.current = { x, y, width: w, height: h };
            });
            m(); setTimeout(m, 350);
          }
        }}
      >
        <Svg width="100%" height={CANVAS_H} style={StyleSheet.absoluteFill} pointerEvents="none">{cells}</Svg>

        {sortedPlacements.map(p => {
          const r = roomById.get(p.room_id);
          if (!r) return null;
          const key = canonicalRoom(r.key || r.name);
          const rect = renderRectForCell(p.gx, p.gy, key, TILE_W);
          return (
            <IsoDraggable
              key={p.room_id}
              roomId={p.room_id}
              assetKey={key}
              screenX={originX + rect.x} screenY={originY + rect.y}
              width={rect.width} height={rect.height}
              zIndex={Math.round(rect.z * 100)}
              onDragMove={(x, y) => onDragMove(p.room_id, x, y)}
              onDragEnd={(x, y) => commitDrop(p.room_id, x, y, 'canvas')}
              onCancel={() => setHover(null)}
            />
          );
        })}
      </View>

      <View style={[styles.palette, { backgroundColor: colors.surface, borderColor: colors.border, paddingBottom: insets.bottom + spacing.md }]}>
        <View style={styles.paletteHeader}>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>{t('twin.palette_eyebrow', { defaultValue: 'Rooms to place' })}</Text>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>{t('twin.palette_hint', { defaultValue: 'Long-press & drag' })}</Text>
        </View>
        {unplaced.length === 0 ? (
          <View style={{ paddingHorizontal: spacing.xl, paddingVertical: spacing.md }}>
            <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary }]}>
              {t('twin.palette_all_placed', { defaultValue: 'All rooms are on the canvas.' })}
            </Text>
          </View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: spacing.xl, gap: spacing.md, paddingVertical: spacing.sm }}>
            {unplaced.map(r => (
              <PaletteItem key={r.id} room={r} colors={colors}
                onDragMove={(x, y) => onDragMove(r.id, x, y)}
                onDragEnd={(x, y) => commitDrop(r.id, x, y, 'palette')}
                onCancel={() => setHover(null)}
              />
            ))}
          </ScrollView>
        )}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.md }}>
          <Pressable testID="twin-editor-save" onPress={save} disabled={saving}
            style={({ pressed }) => [styles.saveBtn, { backgroundColor: colors.brandPrimary, opacity: pressed || saving ? 0.85 : 1 }, shadows.floating]}>
            {saving ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
              <>
                <Ionicons name="checkmark-circle" size={22} color={colors.onBrandPrimary} />
                <Text style={[typography.emphasized, { color: colors.onBrandPrimary, marginLeft: spacing.sm }]}>
                  {fromOnboarding ? t('twin.save_and_finish', { defaultValue: 'Save & Finish' }) : t('twin.save', { defaultValue: 'Save layout' })}
                </Text>
              </>
            )}
          </Pressable>
          {fromOnboarding && (
            <Pressable onPress={() => router.replace('/(tabs)/home')} hitSlop={12} style={{ paddingVertical: spacing.md, alignItems: 'center' }}>
              <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>{t('twin.skip_for_now', { defaultValue: 'Skip for now' })}</Text>
            </Pressable>
          )}
        </View>
      </View>
    </GestureHandlerRootView>
  );
}

function IsoDraggable({
  roomId, assetKey, screenX, screenY, width, height, zIndex,
  onDragMove, onDragEnd, onCancel,
}: any) {
  const tx = useSharedValue(0); const ty = useSharedValue(0);
  const scale = useSharedValue(1); const opacity = useSharedValue(1);
  const pan = Gesture.Pan().activateAfterLongPress(180)
    .onStart(() => { runOnJS(Haptics.selectionAsync)(); scale.value = withSpring(1.05, motion.springSnappy); opacity.value = withTiming(0.9, { duration: 140 }); })
    .onUpdate(e => { tx.value = e.translationX; ty.value = e.translationY; runOnJS(onDragMove)(e.absoluteX, e.absoluteY); })
    .onEnd(e => { runOnJS(onDragEnd)(e.absoluteX, e.absoluteY); tx.value = withSpring(0, motion.springSoft); ty.value = withSpring(0, motion.springSoft); scale.value = withSpring(1, motion.springSoft); opacity.value = withTiming(1, { duration: 180 }); })
    .onFinalize((_, s) => { if (!s) runOnJS(onCancel)(); });
  const style = useAnimatedStyle(() => ({
    position: 'absolute', left: screenX, top: screenY, width, height, zIndex, opacity: opacity.value,
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={style}>
        <RNImage source={isoAsset(assetKey)} style={{ width: '100%', height: '100%' }} resizeMode="stretch" />
      </Animated.View>
    </GestureDetector>
  );
}

function PaletteItem({ room, colors, onDragMove, onDragEnd, onCancel }: any) {
  const tx = useSharedValue(0); const ty = useSharedValue(0);
  const scale = useSharedValue(1); const active = useSharedValue(0);
  const pan = Gesture.Pan().activateAfterLongPress(180)
    .onStart(() => { runOnJS(Haptics.selectionAsync)(); scale.value = withSpring(1.15, motion.springSnappy); active.value = withTiming(1, { duration: 140 }); })
    .onUpdate(e => { tx.value = e.translationX; ty.value = e.translationY; runOnJS(onDragMove)(e.absoluteX, e.absoluteY); })
    .onEnd(e => { runOnJS(onDragEnd)(e.absoluteX, e.absoluteY); tx.value = withSpring(0, motion.springSoft); ty.value = withSpring(0, motion.springSoft); scale.value = withSpring(1, motion.springSoft); active.value = withTiming(0, { duration: 180 }); })
    .onFinalize((_, s) => { if (!s) runOnJS(onCancel)(); });
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
    zIndex: active.value > 0.5 ? 10 : 1, elevation: active.value > 0.5 ? 20 : 3,
  }));
  const key = canonicalRoom(room.key || room.name);
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[{ alignItems: 'center' }, style]}>
        <View style={{
          width: PALETTE_TILE, height: PALETTE_TILE, borderRadius: 20,
          borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
          backgroundColor: colors.surfaceSecondary,
          alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
        }}>
          <RNImage source={isoAsset(key)} style={{ width: PALETTE_TILE - 10, height: PALETTE_TILE - 10 }} resizeMode="contain" />
        </View>
        <Text numberOfLines={1} style={[typography.caption, { color: colors.onSurface, marginTop: 4, maxWidth: PALETTE_TILE + 8, textAlign: 'center' }]}>
          {translateRoomName(room)}
        </Text>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xl, paddingVertical: spacing.md },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  canvas: { marginHorizontal: spacing.lg, marginBottom: spacing.md, borderRadius: 28, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', position: 'relative' },
  palette: { paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  paletteHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xl, marginBottom: spacing.sm },
  saveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 56, borderRadius: 28, paddingHorizontal: spacing.xl },
});
