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

// Per-asset floor geometry — derived from the SuperMat outputs whose canvas
// is larger than the visible bbox. Values match FLOOR_CENTER / FLOOR_HALF_W
// in @/src/assets/roomIsoAssets.ts and are measured by
// scripts/compute_iso_geometry.py. Keep the two lookups in sync when assets
// change; ideally this file should just call `isoGeometry()` from
// roomIsoAssets, but the renderer needs a slightly different anchor semantics
// (center_v based on the visible bbox row where the floor midline sits) so
// we keep a local mirror for now.
const REF_SIZE: Record<CanonicalRoom, [number, number]> = {
  bedroom: [1024, 1024], living_room: [1024, 1024], kitchen: [1408, 768],
  bathroom: [1408, 768], laundry: [1408, 768], office: [1024, 1024],
  garage: [1024, 1024], garden: [1024, 1024], balcony: [1408, 768],
};
const ROOM_FLOOR_CENTER: Record<CanonicalRoom, [number, number]> = {
  bedroom:     [0.4951, 0.6113],
  living_room: [0.5015, 0.6387],
  kitchen:     [0.5011, 0.6541],
  bathroom:    [0.5053, 0.6546],
  laundry:     [0.5000, 0.6560],
  office:      [0.5005, 0.6384],
  garage:      [0.4995, 0.6378],
  garden:      [0.5000, 0.6293],
  balcony:     [0.5021, 0.6530],
};
const ROOM_FLOOR_HALF_W: Record<CanonicalRoom, number> = {
  bedroom:     0.4287,
  living_room: 0.4507,
  kitchen:     0.3129,
  bathroom:    0.3008,
  laundry:     0.2685,
  office:      0.4165,
  garage:      0.4429,
  garden:      0.4033,
  balcony:     0.3033,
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
  const halfW = ROOM_FLOOR_HALF_W[key];
  const [cu, cv] = ROOM_FLOOR_CENTER[key];
  // Scale so the floor half-width in the asset (halfW * aw px) maps to
  // (tileW / 2) on screen — one cell half — then apply the per-room
  // content-scale fine-tune.
  const scale = ((tileW / 2) / (halfW * aw)) * cs;
  const w = aw * scale;
  const h = ah * scale;
  return {
    x: c.x - cu * w,
    y: c.y - cv * h,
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

// Estimated vertical overhangs of a room asset relative to its cell
// center, expressed as fractions of tileW. Derived from the shared
// ROOM_FLOOR anchor (center_v = 0.67) and the typical ah/aw aspect
// ratio of the WebP room assets (~0.90). A small safety margin is
// added on the top edge so tall assets (living room, office) never
// clip when the container is snug.
// Estimated vertical overhangs of a room asset relative to its cell
// center, expressed as fractions of tileW. Derived from the ROOM_FLOOR
// anchor (center_v = 0.67) and the WebP room aspect ratio (~0.90),
// then multiplied by the max CONTENT_SCALE (1.10) so tall assets like
// Living Room and Office never clip against the container top edge.
const ROOM_TOP_OVERHANG = 0.74;
const ROOM_BOTTOM_OVERHANG = 0.38;

// Top / bottom padding around the silhouette inside the airy container.
// Increased top pad shifts the whole group visually downward while the
// container itself stays snug — no dead space below the last floor row.
const AIRY_TOP_PAD = 22;
const AIRY_BOTTOM_PAD = 8;

function computeAdaptiveHeight(cols: number, rows: number, tileW: number): number {
  if (cols === 0 || rows === 0) return 200;
  // Vertical distance between the top-most cell center (gy=0, gx=0)
  // and the bottom-most cell center (gy=rows-1, gx=cols-1) in the
  // isometric projection. NOT `(cols+rows) * tileW/4` — cells at the
  // extremes are (cols-1 + rows-1) steps apart along +y.
  const floorSpan = Math.max(0, (cols + rows - 2)) * (tileW / 4);
  const overhang = (ROOM_TOP_OVERHANG + ROOM_BOTTOM_OVERHANG) * tileW;
  return Math.round(floorSpan + overhang + AIRY_TOP_PAD + AIRY_BOTTOM_PAD);
}

export default function HouseTwin({
  rooms, layout, statusById, onPressRoom,
  variant = 'card', interactive = true, height, testID,
}: Props) {
  const { colors } = useTheme();
  const [containerW, setContainerW] = useState(0);

  const placements = useMemo(() => {
    if (layout && layout.length > 0) return reconcileLayout(rooms, layout);
    return autoLayout(rooms);
  }, [rooms, layout]);

  const bbox = useMemo(() => layoutBBox(placements), [placements]);

  // For airy variant, the canvas height adapts to the silhouette so the
  // whole house feels like a mini floorplan (no big empty band below).
  // Card/mini keep fixed heights for visual rhythm.
  const CANVAS_H = useMemo(() => {
    if (height) return height;
    if (variant === 'mini') return CANVAS_H_MINI;
    if (variant === 'airy') {
      const sideCells = Math.max(bbox.cols + bbox.rows, 3);
      const targetTileW = containerW > 0
        ? Math.min(TILE_W_BASE, (containerW * 0.92 * 2) / sideCells)
        : TILE_W_BASE;
      return computeAdaptiveHeight(bbox.cols, bbox.rows, targetTileW);
    }
    return CANVAS_H_DEFAULT;
  }, [bbox, containerW, variant, height]);

  // Auto-fit tileW so the whole house sits in the viewport.
  const fit = useMemo(() => {
    if (!containerW || bbox.cols === 0) return { tileW: TILE_W_BASE, ox: 0, oy: 0 };
    const sideCells = Math.max(bbox.cols + bbox.rows, 3);
    // Horizontal fit: leave ~14% margin so the corner-row rooms (which
    // extend up to contentScale·tileW/4 past the geometric floor edge)
    // never touch the container border. Prevents apparent side-clipping
    // on narrower iPhones (SE 4.7", mini 5.4").
    const cellFromW = (containerW * 0.86 * 2) / sideCells;
    // For airy variant we relax the height clamp because the container
    // itself grows to fit — no need to shrink tiles below the width
    // constraint. For card/mini variants keep the strict height clamp.
    const heightRatio = variant === 'airy' ? 0.98 : 0.75;
    const cellFromH = (CANVAS_H * heightRatio * 4) / sideCells;
    const tileW = Math.max(48, Math.min(TILE_W_BASE, Math.min(cellFromW, cellFromH)));
    const minX = (bbox.min_x - bbox.max_y) * tileW / 2;
    const maxX = (bbox.max_x - bbox.min_y) * tileW / 2;
    const ox = (containerW - (maxX - minX)) / 2 - minX;
    // Airy variant: TOP-ANCHOR the silhouette so top overhang fits and
    // the container sits snug at the bottom too. Card/mini: keep the
    // legacy centered offset for visual rhythm inside their fixed box.
    let oy: number;
    if (variant === 'airy') {
      // Anchor the top-most cell center at y = ROOM_TOP_OVERHANG·tileW + PAD
      // The top-most cell has y = (min_x + min_y) · tileW/4 in world coords
      // (cellCenterPx uses gx+gy, no bbox subtraction), so we compensate.
      oy = ROOM_TOP_OVERHANG * tileW + AIRY_TOP_PAD - (bbox.min_x + bbox.min_y) * (tileW / 4);
    } else {
      const minY = (bbox.min_x + bbox.min_y) * tileW / 4;
      const maxY = (bbox.max_x + bbox.max_y) * tileW / 4;
      oy = (CANVAS_H - (maxY - minY)) / 2 - minY - tileW * 0.18;
    }
    return { tileW, ox, oy };
  }, [containerW, bbox, CANVAS_H, variant]);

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
            {/* Airy variant: a single soft top glow so the twin lifts
                from the page without adding vertical dead space below. */}
            <View pointerEvents="none" style={[styles.airyGlowTop, { backgroundColor: colors.brandPrimary + '0D' }]} />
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
    // AIRY variant intentionally does NOT clip: rooms at the corners of
    // the isometric grid overshoot the container's bounding box by up
    // to ~contentScale·tileW/4 horizontally and ~overhang·tileW
    // vertically. `overflow: 'hidden'` clips them into ugly straight
    // edges. The section wrapper in Home already provides horizontal
    // padding + spacing.lg gap, so a tiny overshoot is invisible in
    // context.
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
  airyGlowTop: { position: 'absolute', top: -20, left: '20%', right: '20%', height: 140, borderRadius: 140, opacity: 0.75 },
  dot: { position: 'absolute', width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
});
