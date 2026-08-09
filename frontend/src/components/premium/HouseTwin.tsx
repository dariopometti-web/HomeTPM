import React, { useMemo, useState } from 'react';
import { View, StyleSheet, LayoutChangeEvent, Image as RNImage, Pressable } from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';

import { Room, HouseLayoutPlacement } from '@/src/api';
import { canonicalRoom } from '@/src/assets/roomAssets';
import {
  isoAsset, isoGeometry, isoRenderRect, isoProject,
} from '@/src/assets/roomIsoAssets';
import { useTheme } from '@/src/theme-context';
import { autoLayout, layoutBBox, reconcileLayout } from '@/src/houseLayout';

// -----------------------------------------------------------------------
// HouseTwin v4 — isometric compositor (Twin Editor v1.2, June 2026).
//
// Replaces the previous grid-square renderer with a proper isometric
// projection where floor diamonds tile edge-to-edge, producing a single
// continuous house diorama when rooms are placed adjacent.
//
// Rendering contract (shared with /twin-editor):
//   • Each placement is a rectangle in world grid cells (gx, gy, w, h).
//   • isoProject converts (gx, gy) → screen coords (30° iso).
//   • isoRenderRect returns the on-screen rect for the asset so its
//     floor diamond matches the target world footprint × worldScale.
//   • Rooms are sorted back-to-front (gy + gx ascending) so occlusion
//     looks correct.
//   • All ISO assets are background-stripped so no visible rectangles.
// -----------------------------------------------------------------------

export type RoomStatus = 'good' | 'upcoming' | 'overdue' | 'muted';

type Props = {
  rooms: Room[];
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

const CANVAS_H = 340;

export default function HouseTwin({ rooms, layout, statusById, onPressRoom, testID }: Props) {
  const { colors } = useTheme();
  const [containerW, setContainerW] = useState(0);

  const placements = useMemo(() => {
    if (layout && layout.length > 0) return reconcileLayout(rooms, layout);
    return autoLayout(rooms);
  }, [rooms, layout]);

  const bbox = useMemo(() => layoutBBox(placements), [placements]);

  // Auto-fit the isometric silhouette in the viewport. Compute the screen
  // bounding box of the world bbox and pick a cellW that fits.
  const fit = useMemo(() => {
    if (!containerW || bbox.cols === 0) return { cellW: 100, ox: 0, oy: 0 };
    // For an initial cellW, compute the iso bbox extents:
    //   width  = (cols + rows) * cellW / 2
    //   height = (cols + rows) * cellW / 4
    // Add margin for wall overhang (walls extend ~40% above floor midline).
    const wallMarginFactor = 1.6;
    const isoBBoxSideCells = bbox.cols + bbox.rows;
    // Target: house occupies ~85% of the container.
    const targetW = containerW * 0.9;
    const targetH = CANVAS_H * 0.9;
    const cellW_from_w = (targetW * 2) / isoBBoxSideCells;
    const cellW_from_h = (targetH * 4) / (isoBBoxSideCells * wallMarginFactor);
    const cellW = Math.max(40, Math.min(150, Math.min(cellW_from_w, cellW_from_h)));

    // World origin (0,0) projected screen position of the bbox top-corner.
    // The topmost world point is (bbox.min_x, bbox.min_y).
    const topTip = isoProject(bbox.min_x, bbox.min_y, cellW);
    const leftTip = isoProject(bbox.min_x, bbox.max_y, cellW);
    const rightTip = isoProject(bbox.max_x, bbox.min_y, cellW);
    const bottomTip = isoProject(bbox.max_x, bbox.max_y, cellW);
    const isoMinX = Math.min(topTip.x, leftTip.x, rightTip.x, bottomTip.x);
    const isoMinY = Math.min(topTip.y, leftTip.y, rightTip.y, bottomTip.y);
    const isoMaxX = Math.max(topTip.x, leftTip.x, rightTip.x, bottomTip.x);
    const isoMaxY = Math.max(topTip.y, leftTip.y, rightTip.y, bottomTip.y);
    const houseW = isoMaxX - isoMinX;
    const houseH = isoMaxY - isoMinY;
    // Origin offset to CENTER the world in the canvas.
    // Add a small upward bias so walls (which render above the floor) sit
    // comfortably in the viewport.
    const wallBiasPx = cellW * 0.35;
    const ox = (containerW - houseW) / 2 - isoMinX;
    const oy = (CANVAS_H - houseH) / 2 - isoMinY - wallBiasPx * 0.5;
    return { cellW, ox, oy };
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
  const sortedPlacements = useMemo(() =>
    [...placements].sort((a, b) => (a.gy + a.gx) - (b.gy + b.gx))
  , [placements]);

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
        <View pointerEvents="none" style={[styles.glow, { backgroundColor: colors.brandPrimary + '10' }]} />

        <GestureDetector gesture={composed}>
          <Animated.View style={[StyleSheet.absoluteFill, containerStyle]}>
            {sortedPlacements.map(p => {
              const r = roomsById.get(p.room_id);
              if (!r) return null;
              const key = canonicalRoom(r.key || r.name);
              const geom = isoGeometry(key);
              const rect = isoRenderRect(p, geom, fit.cellW);
              const status: RoomStatus = statusById?.[p.room_id] ?? 'good';
              return (
                <View
                  key={p.room_id}
                  style={{
                    position: 'absolute',
                    left: fit.ox + rect.x,
                    top: fit.oy + rect.y,
                    width: rect.width,
                    height: rect.height,
                    zIndex: Math.round(rect.z),
                  }}
                >
                  <RNImage
                    source={isoAsset(key)}
                    style={{ width: '100%', height: '100%' }}
                    resizeMode="stretch"
                  />
                  {/* Hitbox — small rectangle over the floor centre. */}
                  <Pressable
                    style={{
                      position: 'absolute',
                      left: rect.width * 0.3,
                      top: rect.height * 0.55,
                      right: rect.width * 0.3,
                      bottom: rect.height * 0.1,
                    }}
                    onPress={() => { Haptics.selectionAsync(); onPressRoom?.(p.room_id); }}
                  />
                  <View
                    pointerEvents="none"
                    style={[styles.dot, {
                      backgroundColor: STATUS_COLOR[status],
                      borderColor: colors.surface,
                      right: rect.width * 0.34,
                      top: rect.height * 0.60,
                    }]}
                  />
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
