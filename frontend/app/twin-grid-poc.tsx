import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Image as RNImage } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue, useAnimatedStyle, withSpring, withTiming, runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Svg, { Path } from 'react-native-svg';

import { spacing, typography, motion } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { isoAsset } from '@/src/assets/roomIsoAssets';
import { CanonicalRoom } from '@/src/assets/roomAssets';

// =======================================================================
// TWIN GRID POC — ConnectLife-style paradigm rebuild (v3).
//
// Hierarchy: ISO GRID → GRID CELL → ROOM FLOOR ANCHOR → ROOM ASSET.
//
// Rules of engagement (per user brief):
//   • The GRID is the primary system, always visible in edit mode.
//   • 1 room = 1 grid module. All rooms have IDENTICAL geometric size.
//   • Snap is exclusively cell-to-cell.
//   • Adjacency = shared edge (deterministic, mathematical).
//   • Room asset scaling references ONLY the floor diamond, never the
//     image bounding box.
// =======================================================================

// -------- Grid constants (one place to change, applies everywhere) -----
const TILE_W = 128;                       // diamond width in screen px
const TILE_H = TILE_W / 2;                // 2:1 iso projection
const GRID_COLS = 4;
const GRID_ROWS = 4;

// Uniform floor anchor for every asset (calibrated against the reference
// bedroom render). Every asset is drawn so this normalized point lands
// exactly at the cell centre, and the asset is scaled so its floor half-
// width equals TILE_W / 2. The image bbox is intentionally ignored.
const ROOM_FLOOR = {
  center_u: 0.5,        // horizontal centre of the diamond in asset coords
  center_v: 0.67,       // vertical position of the diamond midline
  half_w:   0.5,        // normalized half-width of the diamond
} as const;

// Reference room asset native sizes (measured after alpha-strip + crop).
const REF_SIZE: Record<CanonicalRoom, [number, number]> = {
  bedroom:     [873, 792],
  living_room: [913, 889],   // regenerated 2026-06 — dense furnishing to match bedroom weight
  kitchen:     [871, 740],
  bathroom:    [814, 724],
  laundry:     [751, 715],
  garage:      [874, 730],
  garden:      [818, 776],
  balcony:     [842, 706],
  office:      [1408, 768],
};

// Automatic content normalization — auto-measured from each asset's
// visual weight (wall_extent × opaque_mass), clamped to [0.95, 1.10].
// Bedroom = 1.0 anchor. Reference impl: scripts/measure_content_scale.py.
const CONTENT_SCALE: Record<CanonicalRoom, number> = {
  bedroom:     1.000,
  living_room: 1.006,        // regenerated asset — now closely matches bedroom
  kitchen:     0.993,
  bathroom:    1.007,
  laundry:     1.030,
  garage:      1.100,
  garden:      1.073,
  balcony:     1.020,
  office:      1.100,
};

// -------- Iso projection helpers -------------------------------------
type Point = { x: number; y: number };

/** World grid coord (gx, gy) → screen offset for the cell CENTRE. */
function cellCenter(gx: number, gy: number): Point {
  return {
    x: (gx - gy) * (TILE_W / 2),
    y: (gx + gy) * (TILE_H / 2),
  };
}

/** Diamond vertices for cell (gx, gy). */
function cellDiamond(gx: number, gy: number) {
  const c = cellCenter(gx, gy);
  return {
    top:    { x: c.x,              y: c.y - TILE_H / 2 },
    right:  { x: c.x + TILE_W / 2, y: c.y },
    bottom: { x: c.x,              y: c.y + TILE_H / 2 },
    left:   { x: c.x - TILE_W / 2, y: c.y },
  };
}

/** Inverse: screen offset → nearest grid cell coord. */
function screenToCell(sx: number, sy: number): { gx: number; gy: number } {
  const gx = (sx / (TILE_W / 2) + sy / (TILE_H / 2)) / 2;
  const gy = (sy / (TILE_H / 2) - sx / (TILE_W / 2)) / 2;
  return { gx: Math.round(gx), gy: Math.round(gy) };
}

/** Given a cell, return the pixel rect for rendering a room asset so its
 * floor diamond exactly overlays the cell's diamond. */
function renderRectForCell(gx: number, gy: number, roomKey: CanonicalRoom) {
  const c = cellCenter(gx, gy);
  const [aw, ah] = REF_SIZE[roomKey];
  const cs = CONTENT_SCALE[roomKey];
  // Base scale so floor half-width == cell half-width. Then apply the
  // asset-specific contentScale to normalise visual weight.
  const baseScale = (TILE_W / 2) / (ROOM_FLOOR.half_w * aw);
  const scale = baseScale * cs;
  const w = aw * scale;
  const h = ah * scale;
  const localX = ROOM_FLOOR.center_u * w;
  const localY = ROOM_FLOOR.center_v * h;
  return { x: c.x - localX, y: c.y - localY, width: w, height: h, z: gx + gy };
}

// =======================================================================
// SCREEN
// =======================================================================

type Placement = { id: string; roomKey: CanonicalRoom; gx: number; gy: number };

const INITIAL: Placement[] = [
  // Diagonal layout so ALL FOUR rooms are visible for side-by-side
  // scale comparison (no z-order occlusion).
  { id: 'living',  roomKey: 'living_room', gx: 0, gy: 0 },
  { id: 'kitchen', roomKey: 'kitchen',     gx: 1, gy: 1 },
  { id: 'bed',     roomKey: 'bedroom',     gx: 2, gy: 2 },
  { id: 'bath',    roomKey: 'bathroom',    gx: 3, gy: 3 },
];

// Canvas margins to centre the 4×4 grid.
const CANVAS_W = 390;
const CANVAS_H = 500;

export default function TwinGridPoc() {
  const { colors } = useTheme();
  const router = useRouter();

  const [placements, setPlacements] = useState<Placement[]>(INITIAL);
  const [hover, setHover] = useState<{ gx: number; gy: number } | null>(null);

  // Compute the ISO bounding box of the 4×4 grid to centre it.
  const originX = useMemo(() => {
    const leftX = cellCenter(0, GRID_ROWS - 1).x - TILE_W / 2;
    const rightX = cellCenter(GRID_COLS - 1, 0).x + TILE_W / 2;
    return (CANVAS_W - (rightX - leftX)) / 2 - leftX;
  }, []);
  const originY = useMemo(() => {
    const topY = cellCenter(0, 0).y - TILE_H / 2;
    const bottomY = cellCenter(GRID_COLS - 1, GRID_ROWS - 1).y + TILE_H / 2;
    // Bias upward so walls have breathing room above the grid.
    return (CANVAS_H - (bottomY - topY)) / 2 - topY - TILE_H;
  }, []);

  // Sort back-to-front for correct occlusion.
  const sortedPlacements = useMemo(() =>
    [...placements].sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy))
  , [placements]);

  const setCell = (id: string, gx: number, gy: number) => {
    // Reject if out of bounds or another room is already at (gx, gy).
    if (gx < 0 || gy < 0 || gx >= GRID_COLS || gy >= GRID_ROWS) return;
    setPlacements(prev => {
      const conflict = prev.some(p => p.id !== id && p.gx === gx && p.gy === gy);
      if (conflict) return prev;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      return prev.map(p => (p.id === id ? { ...p, gx, gy } : p));
    });
  };

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.surface }}>
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
          >
            <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
          </Pressable>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>Twin Grid POC</Text>
            <Text style={[typography.heading, { color: colors.onSurface }]}>4 × 4 modular grid</Text>
          </View>
          <View style={{ width: 40 }} />
        </View>
      </SafeAreaView>

      <View style={[styles.canvas, {
        width: CANVAS_W,
        height: CANVAS_H,
        backgroundColor: colors.surfaceSecondary,
        borderColor: colors.border,
      }]}>
        <IsoGrid
          cols={GRID_COLS}
          rows={GRID_ROWS}
          originX={originX}
          originY={originY}
          highlight={hover}
          strokeColor={colors.brandPrimary}
          fillColor={colors.brandPrimary}
        />

        {sortedPlacements.map(p => {
          const rect = renderRectForCell(p.gx, p.gy, p.roomKey);
          return (
            <DraggableRoom
              key={p.id}
              placement={p}
              screenX={originX + rect.x}
              screenY={originY + rect.y}
              width={rect.width}
              height={rect.height}
              zIndex={rect.z * 100}
              originX={originX}
              originY={originY}
              onHover={setHover}
              onDrop={(gx, gy) => { setHover(null); setCell(p.id, gx, gy); }}
              onCancel={() => setHover(null)}
            />
          );
        })}
      </View>

      <View style={{ padding: spacing.lg }}>
        <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary, textAlign: 'center' }]}>
          Long-press a room, drag onto a free diamond cell. Rooms are all one identical module.
        </Text>
      </View>
    </GestureHandlerRootView>
  );
}

// =======================================================================
// ISO GRID — always-visible 4×4 diamond board.
// =======================================================================
function IsoGrid({
  cols, rows, originX, originY, highlight, strokeColor, fillColor,
}: {
  cols: number; rows: number; originX: number; originY: number;
  highlight: { gx: number; gy: number } | null;
  strokeColor: string; fillColor: string;
}) {
  const cells: JSX.Element[] = [];
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const d = cellDiamond(gx, gy);
      const isHi = highlight && highlight.gx === gx && highlight.gy === gy;
      const dPath = `M ${originX + d.top.x} ${originY + d.top.y}
                     L ${originX + d.right.x} ${originY + d.right.y}
                     L ${originX + d.bottom.x} ${originY + d.bottom.y}
                     L ${originX + d.left.x} ${originY + d.left.y} Z`;
      cells.push(
        <Path
          key={`c-${gx}-${gy}`}
          d={dPath}
          stroke={strokeColor}
          strokeOpacity={isHi ? 0.9 : 0.3}
          strokeWidth={isHi ? 2 : 1}
          fill={fillColor}
          fillOpacity={isHi ? 0.22 : 0.06}
        />
      );
    }
  }
  return (
    <Svg width={CANVAS_W} height={CANVAS_H} style={StyleSheet.absoluteFill} pointerEvents="none">
      {cells}
    </Svg>
  );
}

// =======================================================================
// DRAGGABLE ROOM — snap exclusively to grid cells.
// =======================================================================
function DraggableRoom({
  placement, screenX, screenY, width, height, zIndex,
  originX, originY, onHover, onDrop, onCancel,
}: {
  placement: Placement;
  screenX: number; screenY: number; width: number; height: number; zIndex: number;
  originX: number; originY: number;
  onHover: (cell: { gx: number; gy: number } | null) => void;
  onDrop: (gx: number, gy: number) => void;
  onCancel: () => void;
}) {
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  // The finger's position (relative to canvas) minus the room's screen
  // position (top-left) gives us the local drag delta. We need to know
  // where the CELL CENTRE currently under the finger is. Use canvas-
  // relative coords.

  const gesture = Gesture.Pan()
    .activateAfterLongPress(200)
    .onStart(() => {
      runOnJS(Haptics.selectionAsync)();
      scale.value = withSpring(1.05, motion.springSnappy);
      opacity.value = withTiming(0.92, { duration: 140 });
    })
    .onUpdate(e => {
      tx.value = e.translationX;
      ty.value = e.translationY;
      // Cell centre of the ORIGINAL placement + finger delta.
      const orig = cellCenter(placement.gx, placement.gy);
      const sx = orig.x + e.translationX;
      const sy = orig.y + e.translationY;
      const cell = screenToCell(sx, sy);
      if (cell.gx >= 0 && cell.gy >= 0 && cell.gx < GRID_COLS && cell.gy < GRID_ROWS) {
        runOnJS(onHover)(cell);
      } else {
        runOnJS(onHover)(null);
      }
    })
    .onEnd(e => {
      const orig = cellCenter(placement.gx, placement.gy);
      const sx = orig.x + e.translationX;
      const sy = orig.y + e.translationY;
      const cell = screenToCell(sx, sy);
      runOnJS(onDrop)(cell.gx, cell.gy);
      tx.value = withSpring(0, motion.springSoft);
      ty.value = withSpring(0, motion.springSoft);
      scale.value = withSpring(1, motion.springSoft);
      opacity.value = withTiming(1, { duration: 180 });
    })
    .onFinalize((_, success) => {
      if (!success) runOnJS(onCancel)();
    });

  const style = useAnimatedStyle(() => ({
    position: 'absolute',
    left: screenX,
    top: screenY,
    width,
    height,
    zIndex,
    opacity: opacity.value,
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={style}>
        <RNImage
          source={isoAsset(placement.roomKey)}
          style={{ width: '100%', height: '100%' }}
          resizeMode="stretch"
        />
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
  },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  canvas: {
    alignSelf: 'center',
    marginTop: spacing.md,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
});
