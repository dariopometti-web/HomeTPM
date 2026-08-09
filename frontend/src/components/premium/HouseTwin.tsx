import React, { useMemo, useRef, useState } from 'react';
import { View, StyleSheet, LayoutChangeEvent } from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue, useAnimatedStyle, withSpring, withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';

import { Room } from '@/src/api';
import { roomAsset } from '@/src/assets/roomAssets';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// HouseTwin v2 — one continuous house diorama (Phase 3 correction pass).
//
// Strategy: each room asset was regenerated as a "floorplan tile" — a
// diamond of floor extending edge-to-edge of the frame, transparent
// outside. When these tiles are placed on an isometric grid with the
// correct spacing they touch bord-to-bord and read as ONE HOUSE.
//
// Interaction:
//   • Auto-fit on first render so the whole house is visible.
//   • Pinch-to-zoom + pan via react-native-gesture-handler.
//   • Double-tap resets to the auto-fit view.
//   • Zoom clamped to [1, 4] so users cannot lose the house off screen.
//   • Room hit-detection via absolute grid coordinates (Pressable per tile).
// -----------------------------------------------------------------------

export type RoomStatus = 'good' | 'upcoming' | 'overdue' | 'muted';

type Props = {
  rooms: Room[];
  statusById?: Record<string, RoomStatus>;
  onPressRoom?: (roomId: string) => void;
  testID?: string;
};

const STATUS_COLOR: Record<RoomStatus, string> = {
  good:     '#248A59',
  upcoming: '#D97A16',
  overdue:  '#C53030',
  muted:    '#9CA3AF',
};

// Isometric grid math — each tile is a diamond with a fixed logical width.
// We overlap them slightly on the X axis so the ivory floors merge.
const TILE_LOGICAL = 220;                     // logical px per tile side
const OVERLAP = 0.0;                          // no gap between tiles
const COL_STEP = TILE_LOGICAL * (1 - OVERLAP);
const ROW_STEP = TILE_LOGICAL * (1 - OVERLAP);

export default function HouseTwin({ rooms, statusById, onPressRoom, testID }: Props) {
  const { colors } = useTheme();
  const [containerW, setContainerW] = useState(0);
  const [containerH, setContainerH] = useState(320);

  // Auto-arrange rooms on a compact grid. We try to keep it near-square so
  // the house looks like a house rather than a long corridor.
  const grid = useMemo(() => arrangeGrid(rooms.length), [rooms.length]);

  const scale = useSharedValue(1);
  const startScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const startTx = useSharedValue(0);
  const startTy = useSharedValue(0);

  // Once container size is known, compute the fit factor.
  const fit = useMemo(() => {
    if (!containerW || !grid) return { scale: 1, ox: 0, oy: 0 };
    const houseW = grid.cols * COL_STEP + TILE_LOGICAL * 0.15;
    const houseH = grid.rows * ROW_STEP + TILE_LOGICAL * 0.15;
    const s = Math.min(containerW / houseW, containerH / houseH) * 0.9;
    const ox = (containerW - houseW * s) / 2;
    const oy = (containerH - houseH * s) / 2;
    return { scale: s, ox, oy };
  }, [containerW, containerH, grid]);

  const containerStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  const resetView = () => {
    scale.value = withSpring(1, { damping: 18, stiffness: 180 });
    tx.value = withSpring(0);
    ty.value = withSpring(0);
  };

  const pinch = Gesture.Pinch()
    .onStart(() => { startScale.value = scale.value; })
    .onUpdate(e => {
      const next = Math.min(4, Math.max(1, startScale.value * e.scale));
      scale.value = next;
    });

  const pan = Gesture.Pan()
    .minPointers(1)
    .onStart(() => { startTx.value = tx.value; startTy.value = ty.value; })
    .onUpdate(e => {
      if (scale.value <= 1) return;    // no pan when fully fit
      const maxOffset = ((scale.value - 1) * containerW) / 2;
      tx.value = Math.max(-maxOffset, Math.min(maxOffset, startTx.value + e.translationX));
      ty.value = Math.max(-maxOffset, Math.min(maxOffset, startTy.value + e.translationY));
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(280)
    .onEnd(() => {
      runOnJS(Haptics.selectionAsync)();
      scale.value = withTiming(1, { duration: 260 });
      tx.value = withTiming(0, { duration: 260 });
      ty.value = withTiming(0, { duration: 260 });
    });

  const composed = Gesture.Simultaneous(pinch, pan, doubleTap);

  const onLayout = (e: LayoutChangeEvent) => {
    setContainerW(e.nativeEvent.layout.width);
  };

  return (
    <GestureHandlerRootView>
      <View
        testID={testID}
        onLayout={onLayout}
        style={[styles.plate, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border, height: containerH }]}
      >
        {/* Sage radial glow under the house */}
        <View pointerEvents="none" style={[styles.glow, { backgroundColor: colors.brandPrimary + '10' }]} />

        <GestureDetector gesture={composed}>
          <Animated.View style={[StyleSheet.absoluteFill, containerStyle]}>
            {rooms.map((r, i) => {
              const pos = positionForIndex(i, grid);
              const px = fit.ox + pos.col * COL_STEP * fit.scale;
              const py = fit.oy + pos.row * ROW_STEP * fit.scale;
              const size = TILE_LOGICAL * fit.scale;
              return (
                <RoomTile
                  key={r.id}
                  room={r}
                  status={statusById?.[r.id] ?? 'good'}
                  x={px}
                  y={py}
                  size={size}
                  onPress={() => { Haptics.selectionAsync(); onPressRoom?.(r.id); }}
                  colors={colors}
                />
              );
            })}
          </Animated.View>
        </GestureDetector>
      </View>
    </GestureHandlerRootView>
  );
}

// ─── Room tile — raster + hit area + StatusDot ──────────────────────────

function RoomTile({
  room, status, x, y, size, onPress, colors,
}: {
  room: Room;
  status: RoomStatus;
  x: number; y: number; size: number;
  onPress: () => void;
  colors: any;
}) {
  const dot = STATUS_COLOR[status];
  return (
    <View
      style={{
        position: 'absolute',
        left: x, top: y,
        width: size, height: size,
      }}
    >
      <Image
        source={roomAsset(room.key, 'micro')}
        style={{ width: '100%', height: '100%' }}
        contentFit="contain"
        transition={220}
        pointerEvents="none"
      />
      {/* Hitbox — small rectangle over the tile center. Simultaneous with
          pinch/pan gestures on the parent thanks to Gesture.Simultaneous. */}
      <View
        style={{ position: 'absolute', left: size * 0.2, top: size * 0.25, right: size * 0.2, bottom: size * 0.25 }}
        onTouchEnd={onPress}
      />
      {/* Subtle status dot at top-right of the tile */}
      <View pointerEvents="none" style={[styles.dot, { backgroundColor: dot, borderColor: colors.surface, right: size * 0.22, top: size * 0.28 }]} />
    </View>
  );
}

// ─── Layout math ────────────────────────────────────────────────────────

/** Choose the grid shape that gives the most house-like silhouette. */
function arrangeGrid(count: number): { cols: number; rows: number } {
  if (count <= 0) return { cols: 0, rows: 0 };
  if (count === 1) return { cols: 1, rows: 1 };
  if (count === 2) return { cols: 2, rows: 1 };
  if (count === 3) return { cols: 2, rows: 2 };   // 2+1
  if (count === 4) return { cols: 2, rows: 2 };
  if (count === 5) return { cols: 3, rows: 2 };   // 3+2
  if (count === 6) return { cols: 3, rows: 2 };
  if (count === 7) return { cols: 3, rows: 3 };
  if (count === 8) return { cols: 3, rows: 3 };
  return { cols: 3, rows: Math.ceil(count / 3) };
}

/** Row-major position for the ith tile inside the arrangeGrid layout. */
function positionForIndex(i: number, grid: { cols: number; rows: number }): { col: number; row: number } {
  const col = i % grid.cols;
  const row = Math.floor(i / grid.cols);
  return { col, row };
}

const styles = StyleSheet.create({
  plate: {
    borderRadius: 32,
    paddingVertical: 0,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#14281A',
    shadowOpacity: 0.06,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
    position: 'relative',
  },
  glow: {
    position: 'absolute',
    top: -30, left: '10%', right: '10%',
    height: 260,
    borderRadius: 260,
    opacity: 0.9,
  },
  dot: {
    position: 'absolute',
    width: 10, height: 10, borderRadius: 5,
    borderWidth: 2,
  },
});
