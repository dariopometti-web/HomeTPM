import React, { useMemo, useState } from 'react';
import { View, StyleSheet, LayoutChangeEvent } from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';

import { Room, HouseLayoutPlacement } from '@/src/api';
import { roomAsset } from '@/src/assets/roomAssets';
import { useTheme } from '@/src/theme-context';
import { autoLayout, layoutBBox, reconcileLayout } from '@/src/houseLayout';

// -----------------------------------------------------------------------
// HouseTwin v3 — one continuous house diorama (Twin Editor v1).
//
// Now reads from the same HouseLayoutPlacement schema as the Twin Editor
// so the composition on Home and the composition in the Editor are
// pixel-identical.
//
// Rendering rules (Compositing Contract):
//   • Each placement occupies (w × h) cells of a uniform base size.
//   • Assets scale uniformly (no aspect deformation) to fill their rect.
//   • Rects touch bord-to-bord — the diamond floors merge into one house.
//   • No borders / cards / bounding boxes ever visible.
//   • Sage diamond grid is NOT rendered here (Editor-only).
// -----------------------------------------------------------------------

export type RoomStatus = 'good' | 'upcoming' | 'overdue' | 'muted';

type Props = {
  rooms: Room[];
  /** Optional saved layout. When undefined we auto-arrange. */
  layout?: HouseLayoutPlacement[] | null;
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

// Logical pixel size of one grid cell before fit-scaling. Tuned so a
// 3×3 large room renders around 3× the size of a 1×1 small room while
// still leaving room for 4–6 rooms in the viewport.
const CELL_LOGICAL = 92;
const CANVAS_H = 340;

export default function HouseTwin({ rooms, layout, statusById, onPressRoom, testID }: Props) {
  const { colors } = useTheme();
  const [containerW, setContainerW] = useState(0);

  // Compute the effective composition: user layout > auto layout.
  const placements = useMemo(() => {
    if (layout && layout.length > 0) return reconcileLayout(rooms, layout);
    return autoLayout(rooms);
  }, [rooms, layout]);

  const bbox = useMemo(() => layoutBBox(placements), [placements]);

  // Auto-fit factor — the whole house is visible on first render.
  const fit = useMemo(() => {
    if (!containerW || bbox.cols === 0) return { scale: 1, ox: 0, oy: 0 };
    const houseW = bbox.cols * CELL_LOGICAL;
    const houseH = bbox.rows * CELL_LOGICAL;
    const s = Math.min(containerW / houseW, CANVAS_H / houseH) * 0.9;
    const ox = (containerW - houseW * s) / 2;
    const oy = (CANVAS_H - houseH * s) / 2;
    return { scale: s, ox, oy };
  }, [containerW, bbox]);

  const scale = useSharedValue(1);
  const startScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const startTx = useSharedValue(0);
  const startTy = useSharedValue(0);

  const pinch = Gesture.Pinch()
    .onStart(() => { startScale.value = scale.value; })
    .onUpdate(e => {
      scale.value = Math.min(4, Math.max(1, startScale.value * e.scale));
    });

  const pan = Gesture.Pan()
    .minPointers(1)
    .onStart(() => { startTx.value = tx.value; startTy.value = ty.value; })
    .onUpdate(e => {
      if (scale.value <= 1) return;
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

  const containerStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  const roomsById = useMemo(() => new Map(rooms.map(r => [r.id, r])), [rooms]);

  const onLayout = (e: LayoutChangeEvent) => setContainerW(e.nativeEvent.layout.width);

  return (
    <GestureHandlerRootView>
      <View
        testID={testID}
        onLayout={onLayout}
        style={[styles.plate, {
          backgroundColor: colors.surfaceSecondary,
          borderColor: colors.border,
          height: CANVAS_H,
        }]}
      >
        {/* Sage radial glow under the house */}
        <View pointerEvents="none" style={[styles.glow, { backgroundColor: colors.brandPrimary + '10' }]} />

        <GestureDetector gesture={composed}>
          <Animated.View style={[StyleSheet.absoluteFill, containerStyle]}>
            {placements.map(p => {
              const room = roomsById.get(p.room_id);
              if (!room) return null;
              // Convert (gx, gy) → screen pixels using bbox origin so the
              // house is anchored at (0, 0) inside the fit-scaled space.
              const gx = p.gx - bbox.min_x;
              const gy = p.gy - bbox.min_y;
              const px = fit.ox + gx * CELL_LOGICAL * fit.scale;
              const py = fit.oy + gy * CELL_LOGICAL * fit.scale;
              const w = p.w * CELL_LOGICAL * fit.scale;
              const h = p.h * CELL_LOGICAL * fit.scale;
              return (
                <RoomTile
                  key={p.room_id}
                  room={room}
                  status={statusById?.[p.room_id] ?? 'good'}
                  x={px}
                  y={py}
                  w={w}
                  h={h}
                  onPress={() => { Haptics.selectionAsync(); onPressRoom?.(p.room_id); }}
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
  room, status, x, y, w, h, onPress, colors,
}: {
  room: Room;
  status: RoomStatus;
  x: number; y: number; w: number; h: number;
  onPress: () => void;
  colors: any;
}) {
  const dot = STATUS_COLOR[status];
  return (
    <View
      style={{
        position: 'absolute',
        left: x, top: y,
        width: w, height: h,
      }}
    >
      <Image
        source={roomAsset(room.key, 'micro')}
        style={{ width: '100%', height: '100%' }}
        contentFit="contain"
        transition={220}
        pointerEvents="none"
      />
      {/* Hitbox — small rectangle over the tile center. */}
      <View
        style={{ position: 'absolute', left: w * 0.2, top: h * 0.25, right: w * 0.2, bottom: h * 0.25 }}
        onTouchEnd={onPress}
      />
      {/* Status dot */}
      <View
        pointerEvents="none"
        style={[styles.dot, {
          backgroundColor: dot,
          borderColor: colors.surface,
          right: w * 0.22, top: h * 0.28,
        }]}
      />
    </View>
  );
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
