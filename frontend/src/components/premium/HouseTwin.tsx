import React, { useMemo, useState } from 'react';
import { View, StyleSheet, LayoutChangeEvent, Image as RNImage, Pressable } from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming, runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';

import { Room, HouseLayoutPlacement } from '@/src/api';
import { canonicalRoom, CanonicalRoom } from '@/src/assets/roomAssets';
import { isoAsset } from '@/src/assets/roomIsoAssets';
import { useTheme } from '@/src/theme-context';
import { autoLayout, layoutBBox, reconcileLayout } from '@/src/houseLayout';

// ─── Uniform Module Renderer (Twin Grid v5, June 2026) ──────────────
// One room = one grid cell. All rooms share the same iso orientation.
// Home hides the grid, Editor shows it.
const TILE_W_BASE = 128;
const ROOM_FLOOR = { center_u: 0.5, center_v: 0.67, half_w: 0.5 } as const;
const REF_SIZE: Record<CanonicalRoom, [number, number]> = {
  bedroom: [873, 792], living_room: [913, 889], kitchen: [871, 740],
  bathroom: [814, 724], laundry: [745, 714], office: [849, 890],
  garage: [897, 873], garden: [818, 776], balcony: [842, 706],
};
const CONTENT_SCALE: Record<CanonicalRoom, number> = {
  bedroom: 1.0, living_room: 1.006, kitchen: 0.993, bathroom: 1.007,
  laundry: 0.984, office: 0.963, garage: 0.979, garden: 1.073, balcony: 1.020,
};
export function cellCenterPx(gx: number, gy: number, tileW: number) {
  return { x: (gx - gy) * (tileW / 2), y: (gx + gy) * (tileW / 4) };
}
export function renderRectForCell(gx: number, gy: number, key: CanonicalRoom, tileW: number) {
  const c = cellCenterPx(gx, gy, tileW);
  const [aw, ah] = REF_SIZE[key];
  const cs = CONTENT_SCALE[key];
  const scale = ((tileW / 2) / (ROOM_FLOOR.half_w * aw)) * cs;
  const w = aw * scale;
  const h = ah * scale;
  return {
    x: c.x - ROOM_FLOOR.center_u * w,
    y: c.y - ROOM_FLOOR.center_v * h,
    width: w, height: h,
    z: gx + gy,
  };
}

export type RoomStatus = 'good' | 'upcoming' | 'overdue' | 'muted';
const STATUS_COLOR: Record<RoomStatus, string> = {
  good: '#248A59', upcoming: '#D97A16', overdue: '#C53030', muted: '#9CA3AF',
};

type TwinVariant = 'card' | 'airy' | 'mini';

type Props = {
  rooms: Room[];
  layout?: HouseLayoutPlacement[] | null;
  statusById?: Record<string, RoomStatus>;
  onPressRoom?: (roomId: string) => void;
  variant?: TwinVariant;      // card=default box, airy=no card, mini=compact readonly
  interactive?: boolean;      // when false, disables pinch/pan (used for mini-map)
  height?: number;            // override canvas height
  testID?: string;
};

const CANVAS_H_DEFAULT = 340;
const CANVAS_H_MINI = 200;

export default function HouseTwin({
  rooms, layout, statusById, onPressRoom,
  variant = 'card', interactive = true, height, testID,
}: Props) {
  const { colors } = useTheme();
  const [containerW, setContainerW] = useState(0);
  const CANVAS_H = height ?? (variant === 'mini' ? CANVAS_H_MINI : CANVAS_H_DEFAULT);

  const placements = useMemo(() => {
    if (layout && layout.length > 0) return reconcileLayout(rooms, layout);
    return autoLayout(rooms);
  }, [rooms, layout]);

  const bbox = useMemo(() => layoutBBox(placements), [placements]);

  // Auto-fit tileW so the whole house sits in the viewport.
  const fit = useMemo(() => {
    if (!containerW || bbox.cols === 0) return { tileW: TILE_W_BASE, ox: 0, oy: 0 };
    const sideCells = Math.max(bbox.cols + bbox.rows, 3);
    const cellFromW = (containerW * 0.9 * 2) / sideCells;
    const cellFromH = (CANVAS_H * 0.75 * 4) / sideCells;
    const tileW = Math.max(48, Math.min(TILE_W_BASE, Math.min(cellFromW, cellFromH)));
    const minX = (bbox.min_x - bbox.max_y) * tileW / 2;
    const maxX = (bbox.max_x - bbox.min_y) * tileW / 2;
    const minY = (bbox.min_x + bbox.min_y) * tileW / 4;
    const maxY = (bbox.max_x + bbox.max_y) * tileW / 4;
    const ox = (containerW - (maxX - minX)) / 2 - minX;
    const oy = (CANVAS_H - (maxY - minY)) / 2 - minY - tileW * 0.25;
    return { tileW, ox, oy };
  }, [containerW, bbox, CANVAS_H]);

  const scale = useSharedValue(1);
  const startScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const startTx = useSharedValue(0);
  const startTy = useSharedValue(0);

  const pinch = Gesture.Pinch()
    .enabled(interactive)
    .onStart(() => { startScale.value = scale.value; })
    .onUpdate(e => { scale.value = Math.min(4, Math.max(1, startScale.value * e.scale)); });
  const pan = Gesture.Pan()
    .enabled(interactive)
    .onStart(() => { startTx.value = tx.value; startTy.value = ty.value; })
    .onUpdate(e => {
      if (scale.value <= 1) return;
      const mo = ((scale.value - 1) * containerW) / 2;
      tx.value = Math.max(-mo, Math.min(mo, startTx.value + e.translationX));
      ty.value = Math.max(-mo, Math.min(mo, startTy.value + e.translationY));
    });
  const dbltap = Gesture.Tap().numberOfTaps(2).maxDuration(280)
    .enabled(interactive)
    .onEnd(() => {
    runOnJS(Haptics.selectionAsync)();
    scale.value = withTiming(1, { duration: 260 });
    tx.value = withTiming(0, { duration: 260 });
    ty.value = withTiming(0, { duration: 260 });
  });
  const composed = Gesture.Simultaneous(pinch, pan, dbltap);
  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  const roomsById = useMemo(() => new Map(rooms.map(r => [r.id, r])), [rooms]);
  const sorted = useMemo(() =>
    [...placements].sort((a, b) => (a.gy + a.gx) - (b.gy + b.gx))
  , [placements]);

  const isAiry = variant === 'airy';
  const isMini = variant === 'mini';

  return (
    <GestureHandlerRootView>
      <View
        testID={testID}
        onLayout={(e: LayoutChangeEvent) => setContainerW(e.nativeEvent.layout.width)}
        style={[
          styles.plate,
          isAiry && styles.plateAiry,
          isMini && styles.plateMini,
          {
            backgroundColor: isAiry
              ? 'transparent'
              : (isMini ? (colors.surfaceSecondary + '55') : colors.surfaceSecondary),
            borderColor: isMini ? colors.border : 'transparent',
            height: CANVAS_H,
          },
        ]}
      >
        {!isAiry && !isMini && (
          <View pointerEvents="none" style={[styles.glow, { backgroundColor: colors.brandPrimary + '10' }]} />
        )}
        {isAiry && (
          <>
            {/* Airy variant: subtle radial-ish glows to lift the twin from the page. */}
            <View pointerEvents="none" style={[styles.airyGlowTop, { backgroundColor: colors.brandPrimary + '10' }]} />
            <View pointerEvents="none" style={[styles.airyGlowBottom, { backgroundColor: '#FFE7B0' + '22' }]} />
          </>
        )}
        <GestureDetector gesture={composed}>
          <Animated.View style={[StyleSheet.absoluteFill, containerStyle]}>
            {sorted.map(p => {
              const r = roomsById.get(p.room_id);
              if (!r) return null;
              const key = canonicalRoom(r.key || r.name);
              const rect = renderRectForCell(p.gx, p.gy, key, fit.tileW);
              const st: RoomStatus = statusById?.[p.room_id] ?? 'good';
              return (
                <View key={p.room_id} style={{
                  position: 'absolute',
                  left: fit.ox + rect.x, top: fit.oy + rect.y,
                  width: rect.width, height: rect.height,
                  zIndex: Math.round(rect.z * 100),
                }}>
                  <RNImage source={isoAsset(key)} style={{ width: '100%', height: '100%' }} resizeMode="stretch" />
                  <Pressable
                    onPress={() => { Haptics.selectionAsync(); onPressRoom?.(p.room_id); }}
                    style={{ position: 'absolute', left: '25%', top: '55%', right: '25%', bottom: '10%' }}
                  />
                  <View pointerEvents="none" style={[styles.dot, {
                    backgroundColor: STATUS_COLOR[st], borderColor: colors.surface,
                    right: '30%', top: '60%',
                  }]} />
                </View>
              );
            })}
          </Animated.View>
        </GestureDetector>
      </View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  plate: {
    borderRadius: 32,
    borderWidth: 0,
    overflow: 'hidden',
    shadowColor: '#14281A', shadowOpacity: 0.04, shadowRadius: 28, shadowOffset: { width: 0, height: 12 },
    elevation: 2, position: 'relative',
  },
  plateAiry: {
    borderRadius: 0,
    shadowOpacity: 0,
    elevation: 0,
    overflow: 'visible',
  },
  plateMini: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.03,
    shadowRadius: 12,
    elevation: 1,
  },
  glow: { position: 'absolute', top: -30, left: '10%', right: '10%', height: 260, borderRadius: 260, opacity: 0.9 },
  airyGlowTop: { position: 'absolute', top: -60, left: '15%', right: '15%', height: 220, borderRadius: 220 },
  airyGlowBottom: { position: 'absolute', bottom: -40, left: '5%', right: '5%', height: 180, borderRadius: 180 },
  dot: { position: 'absolute', width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
});
