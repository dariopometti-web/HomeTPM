import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, ActivityIndicator,
  ScrollView, Alert, LayoutChangeEvent,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue, useAnimatedStyle, withSpring, withTiming,
  runOnJS,
} from 'react-native-reanimated';
import {
  Gesture, GestureDetector, GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Svg, { Path } from 'react-native-svg';
import { useTranslation } from 'react-i18next';

import { spacing, typography, shadows, motion } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Room, HouseLayoutPlacement, translateRoomName } from '@/src/api';
import { roomAsset } from '@/src/assets/roomAssets';
import { footprintForRoom, layoutBBox, collides, autoLayout } from '@/src/houseLayout';

// -----------------------------------------------------------------------
// Twin Editor v1 — drag & drop composer for the Digital Twin.
//
// Rules (as agreed with user, 2026-06):
//   1A. Sage diamond grid visible ONLY during an active drag.
//   2B. Footprints vary per room type (small 1×1 / medium 2×2 / large 3×3).
//        All footprints are square so raster assets are never deformed.
//   3C. Editor is optional final step of onboarding + reachable from Home.
//
// Editor uses a fixed cell size so drag math stays predictable. The canvas
// is horizontally & vertically scrollable inside its viewport so any-size
// homes fit. Placed rooms can be re-dragged inside the canvas or dropped
// back onto the palette to remove.
// -----------------------------------------------------------------------

const CELL_PX_DEFAULT = 72;      // pixel size of one grid cell in the editor (default)
const CELL_PX_MIN = 44;           // minimum before we start allowing scroll
const GRID_SLOTS = 10;            // grid drawn during drag (± slots around origin)
const PALETTE_TILE = 78;

type Params = { from?: 'onboarding' | string };

export default function TwinEditor() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<Params>();
  const fromOnboarding = params.from === 'onboarding';

  const [rooms, setRooms] = useState<Room[]>([]);
  const [placements, setPlacements] = useState<HouseLayoutPlacement[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  // Absolute page rect of the canvas (used to translate finger coords).
  const canvasRectRef = useRef({ x: 0, y: 0, width: 0, height: 0 });

  const load = useCallback(async () => {
    try {
      const [r, layoutResp] = await Promise.all([
        HomeTPM.rooms(),
        HomeTPM.houseLayout().catch(() => ({ placements: [] as HouseLayoutPlacement[] })),
      ]);
      setRooms(r);
      // If nothing saved, seed with an auto-layout so the user starts from
      // something instead of a blank canvas.
      const stored = (layoutResp?.placements ?? []) as HouseLayoutPlacement[];
      const initial = stored.length > 0 ? stored.filter(p => r.some(rr => rr.id === p.room_id)) : autoLayout(r);
      setPlacements(initial);
    } catch (e) {
      console.log('twin-editor load error', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const roomById = useMemo(() => new Map(rooms.map(r => [r.id, r])), [rooms]);
  const placedIds = useMemo(() => new Set(placements.map(p => p.room_id)), [placements]);
  const unplaced = useMemo(() => rooms.filter(r => !placedIds.has(r.id)), [rooms, placedIds]);

  const bbox = useMemo(() => layoutBBox(placements), [placements]);

  // Dynamic cell size — shrink so the entire house fits in the viewport
  // horizontally, but never below CELL_PX_MIN. Vertically the canvas can
  // grow because we're inside a fixed-height container anyway.
  const cellPx = useMemo(() => {
    if (canvasSize.width === 0) return CELL_PX_DEFAULT;
    const cols = Math.max(bbox.cols + 1, 4);
    const fit = (canvasSize.width - 2 * spacing.xl) / cols;
    return Math.max(CELL_PX_MIN, Math.min(CELL_PX_DEFAULT, fit));
  }, [canvasSize.width, bbox.cols]);

  // Canvas origin — where cell (0, 0) is drawn relative to the canvas view.
  // We centre the bbox in the visible viewport.
  const canvasOrigin = useMemo(() => {
    if (canvasSize.width === 0) return { ox: 0, oy: 0 };
    const houseW = Math.max(1, bbox.cols) * cellPx;
    const houseH = Math.max(1, bbox.rows) * cellPx;
    const ox = Math.max(spacing.md, (canvasSize.width - houseW) / 2) - bbox.min_x * cellPx;
    const oy = Math.max(spacing.md, (canvasSize.height - houseH) / 2) - bbox.min_y * cellPx;
    return { ox, oy };
  }, [canvasSize, bbox, cellPx]);

  const onCanvasLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setCanvasSize({ width, height });
  };

  // Called by a child tile when its drag ends. `pageX`/`pageY` are the
  // absolute finger position at release; we translate that to a snapped
  // (gx, gy) and either commit, revert, or remove.
  const commitDrop = (
    roomId: string,
    fp: { w: number; h: number },
    pageX: number,
    pageY: number,
    from: 'palette' | 'canvas',
  ) => {
    setShowGrid(false);
    const rect = canvasRectRef.current;
    const insideCanvas =
      pageX >= rect.x && pageX <= rect.x + rect.width &&
      pageY >= rect.y && pageY <= rect.y + rect.height;

    if (!insideCanvas) {
      // Dropped outside → if the room was placed, remove it. Else no-op.
      if (from === 'canvas') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setPlacements(prev => prev.filter(p => p.room_id !== roomId));
      }
      return;
    }

    // Translate finger → cell. We want the FOOTPRINT centre to land where
    // the finger is, so subtract half the footprint.
    const localX = pageX - rect.x - canvasOrigin.ox;
    const localY = pageY - rect.y - canvasOrigin.oy;
    const gx = Math.round(localX / cellPx - fp.w / 2);
    const gy = Math.round(localY / cellPx - fp.h / 2);

    const candidate: HouseLayoutPlacement = { room_id: roomId, gx, gy, w: fp.w, h: fp.h, rotation: 0 };

    setPlacements(prev => {
      const others = prev.filter(p => p.room_id !== roomId);
      // Try the primary cell; if colliding, spiral out to the nearest free spot.
      const target = findFreeSpot(candidate, others);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      return [...others, target];
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      await HomeTPM.updateHouseLayout(placements);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (fromOnboarding) router.replace('/(tabs)/home');
      else router.back();
    } catch (e) {
      Alert.alert(t('common.error', { defaultValue: 'Error' }), String(e));
    } finally {
      setSaving(false);
    }
  };

  const resetAuto = () => {
    Alert.alert(
      t('twin.reset_title', { defaultValue: 'Reset layout?' }),
      t('twin.reset_body', { defaultValue: 'This replaces the current composition with our auto-arrangement.' }),
      [
        { text: t('common.cancel', { defaultValue: 'Cancel' }), style: 'cancel' },
        {
          text: t('twin.reset_confirm', { defaultValue: 'Reset' }),
          style: 'destructive',
          onPress: () => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            setPlacements(autoLayout(rooms));
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.surface }]}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.surface }}>
      <SafeAreaView edges={['top']}>
        {/* Header */}
        <View style={styles.header}>
          <Pressable
            testID="twin-editor-back"
            onPress={() => { Haptics.selectionAsync(); router.back(); }}
            hitSlop={12}
            style={[styles.headerBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
          >
            <Ionicons name={fromOnboarding ? 'close' : 'chevron-back'} size={20} color={colors.onSurface} />
          </Pressable>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
              {t('twin.editor_eyebrow', { defaultValue: 'Twin Editor' })}
            </Text>
            <Text style={[typography.heading, { color: colors.onSurface, marginTop: 2 }]} numberOfLines={1}>
              {t('twin.editor_title', { defaultValue: 'Compose your home' })}
            </Text>
          </View>
          <Pressable
            testID="twin-editor-reset"
            onPress={resetAuto}
            hitSlop={12}
            style={[styles.headerBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
          >
            <Ionicons name="refresh-outline" size={18} color={colors.onSurface} />
          </Pressable>
        </View>
      </SafeAreaView>

      {/* Canvas */}
      <View
        style={[styles.canvasWrap, {
          backgroundColor: colors.surfaceSecondary,
          borderColor: colors.border,
        }]}
        onLayout={(e) => {
          onCanvasLayout(e);
        }}
        collapsable={false}
        ref={(node) => {
          if (node) {
            // Measure absolute page rect for drop hit-testing.
            // We re-measure on every ref binding + after any relevant state
            // change so the drop math stays accurate on rotate / resize.
            const measure = () => {
              // @ts-ignore RN's View exposes measureInWindow at runtime.
              node.measureInWindow?.((x: number, y: number, width: number, height: number) => {
                canvasRectRef.current = { x, y, width, height };
              });
            };
            measure();
            // Small delay to catch any layout settle.
            setTimeout(measure, 350);
          }
        }}
      >
        {/* Sage diamond grid — visible only during drag */}
        {showGrid && (
          <GridOverlay
            width={canvasSize.width}
            height={canvasSize.height}
            originX={canvasOrigin.ox}
            originY={canvasOrigin.oy}
            cellPx={cellPx}
            color={colors.brandPrimary}
          />
        )}

        <ScrollView
          horizontal={false}
          contentContainerStyle={{ width: canvasSize.width, height: canvasSize.height }}
          scrollEnabled={false}
          pointerEvents="box-none"
        >
          {/* Empty-state hint */}
          {placements.length === 0 && (
            <View pointerEvents="none" style={[styles.emptyHint, { top: canvasSize.height / 2 - 40 }]}>
              <Ionicons name="hand-left-outline" size={26} color={colors.onSurfaceTertiary} />
              <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary, textAlign: 'center', marginTop: spacing.sm }]}>
                {t('twin.empty_canvas', { defaultValue: 'Drag a room from below onto this canvas to start.' })}
              </Text>
            </View>
          )}

          {placements.map(p => {
            const r = roomById.get(p.room_id);
            if (!r) return null;
            return (
              <DraggableTile
                key={`placed-${p.room_id}`}
                room={r}
                startX={canvasOrigin.ox + p.gx * cellPx}
                startY={canvasOrigin.oy + p.gy * cellPx}
                w={p.w * cellPx}
                h={p.h * cellPx}
                colors={colors}
                onDragStart={() => setShowGrid(true)}
                onDragEnd={(pageX, pageY) => commitDrop(p.room_id, { w: p.w, h: p.h }, pageX, pageY, 'canvas')}
              />
            );
          })}
        </ScrollView>
      </View>

      {/* Palette */}
      <View style={[styles.palette, {
        backgroundColor: colors.surface,
        borderColor: colors.border,
        paddingBottom: insets.bottom + spacing.md,
      }]}>
        <View style={styles.paletteHeader}>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
            {t('twin.palette_eyebrow', { defaultValue: 'Rooms to place' })}
          </Text>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>
            {t('twin.palette_hint', { defaultValue: 'Long-press & drag' })}
          </Text>
        </View>

        {unplaced.length === 0 ? (
          <View style={{ paddingHorizontal: spacing.xl, paddingVertical: spacing.md }}>
            <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary }]}>
              {t('twin.palette_all_placed', { defaultValue: 'All rooms are on the canvas.' })}
            </Text>
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: spacing.xl, gap: spacing.md, paddingVertical: spacing.sm }}
          >
            {unplaced.map(r => (
              <PaletteItem
                key={`pal-${r.id}`}
                room={r}
                colors={colors}
                onDragStart={() => setShowGrid(true)}
                onDragEnd={(pageX, pageY) => {
                  const fp = footprintForRoom(r);
                  commitDrop(r.id, fp, pageX, pageY, 'palette');
                }}
              />
            ))}
          </ScrollView>
        )}

        {/* Save bar */}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.md }}>
          <Pressable
            testID="twin-editor-save"
            onPress={save}
            disabled={saving}
            style={({ pressed }) => [
              styles.saveBtn,
              {
                backgroundColor: colors.brandPrimary,
                opacity: pressed || saving ? 0.85 : 1,
              },
              shadows.floating,
            ]}
          >
            {saving ? (
              <ActivityIndicator color={colors.onBrandPrimary} />
            ) : (
              <>
                <Ionicons name="checkmark-circle" size={22} color={colors.onBrandPrimary} />
                <Text style={[typography.emphasized, { color: colors.onBrandPrimary, marginLeft: spacing.sm }]}>
                  {fromOnboarding
                    ? t('twin.save_and_finish', { defaultValue: 'Save & Finish' })
                    : t('twin.save', { defaultValue: 'Save layout' })}
                </Text>
              </>
            )}
          </Pressable>
          {fromOnboarding && (
            <Pressable
              testID="twin-editor-skip"
              onPress={() => router.replace('/(tabs)/home')}
              hitSlop={12}
              style={{ paddingVertical: spacing.md, alignItems: 'center' }}
            >
              <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>
                {t('twin.skip_for_now', { defaultValue: 'Skip for now' })}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </GestureHandlerRootView>
  );
}

// -----------------------------------------------------------------------
// Sage diamond grid — drawn only while a drag is active (rule 1A).
// -----------------------------------------------------------------------
function GridOverlay({
  width, height, originX, originY, cellPx, color,
}: { width: number; height: number; originX: number; originY: number; cellPx: number; color: string }) {
  const paths: string[] = [];
  // Draw a grid of squares that covers the canvas. We start GRID_SLOTS
  // cells before origin so the grid is visible even if origin is off-screen.
  const startX = originX - GRID_SLOTS * cellPx;
  const endX = originX + GRID_SLOTS * cellPx;
  const startY = originY - GRID_SLOTS * cellPx;
  const endY = originY + GRID_SLOTS * cellPx;
  for (let x = startX; x <= endX; x += cellPx) {
    paths.push(`M ${x} ${startY} L ${x} ${endY}`);
  }
  for (let y = startY; y <= endY; y += cellPx) {
    paths.push(`M ${startX} ${y} L ${endX} ${y}`);
  }
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Path d={paths.join(' ')} stroke={color} strokeOpacity={0.18} strokeWidth={1} />
      {/* Origin diamond marker */}
      <Path
        d={`M ${originX} ${originY - cellPx / 2} L ${originX + cellPx / 2} ${originY} L ${originX} ${originY + cellPx / 2} L ${originX - cellPx / 2} ${originY} Z`}
        fill={color}
        fillOpacity={0.08}
      />
    </Svg>
  );
}

// -----------------------------------------------------------------------
// Draggable tile on the canvas — can be picked up and moved.
// -----------------------------------------------------------------------
function DraggableTile({
  room, startX, startY, w, h, colors,
  onDragStart, onDragEnd,
}: {
  room: Room;
  startX: number; startY: number; w: number; h: number;
  colors: any;
  onDragStart: () => void;
  onDragEnd: (pageX: number, pageY: number) => void;
}) {
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  const pan = Gesture.Pan()
    .activateAfterLongPress(180)
    .onStart(() => {
      runOnJS(Haptics.selectionAsync)();
      runOnJS(onDragStart)();
      scale.value = withSpring(1.06, motion.springSnappy);
      opacity.value = withTiming(0.88, { duration: 140 });
    })
    .onUpdate(e => {
      tx.value = e.translationX;
      ty.value = e.translationY;
    })
    .onEnd(e => {
      runOnJS(onDragEnd)(e.absoluteX, e.absoluteY);
      tx.value = withSpring(0, motion.springSoft);
      ty.value = withSpring(0, motion.springSoft);
      scale.value = withSpring(1, motion.springSoft);
      opacity.value = withTiming(1, { duration: 180 });
    });

  const style = useAnimatedStyle(() => ({
    position: 'absolute',
    left: startX,
    top: startY,
    width: w,
    height: h,
    opacity: opacity.value,
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={style}>
        <Image
          source={roomAsset(room.key, 'micro')}
          style={{ width: '100%', height: '100%' }}
          contentFit="contain"
          transition={180}
        />
      </Animated.View>
    </GestureDetector>
  );
}

// -----------------------------------------------------------------------
// Palette item — long-press to lift then drag onto canvas.
// -----------------------------------------------------------------------
function PaletteItem({
  room, colors, onDragStart, onDragEnd,
}: {
  room: Room;
  colors: any;
  onDragStart: () => void;
  onDragEnd: (pageX: number, pageY: number) => void;
}) {
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const scale = useSharedValue(1);
  const active = useSharedValue(0);

  const pan = Gesture.Pan()
    .activateAfterLongPress(180)
    .onStart(() => {
      runOnJS(Haptics.selectionAsync)();
      runOnJS(onDragStart)();
      scale.value = withSpring(1.15, motion.springSnappy);
      active.value = withTiming(1, { duration: 140 });
    })
    .onUpdate(e => {
      tx.value = e.translationX;
      ty.value = e.translationY;
    })
    .onEnd(e => {
      runOnJS(onDragEnd)(e.absoluteX, e.absoluteY);
      tx.value = withSpring(0, motion.springSoft);
      ty.value = withSpring(0, motion.springSoft);
      scale.value = withSpring(1, motion.springSoft);
      active.value = withTiming(0, { duration: 180 });
    });

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
    zIndex: active.value > 0.5 ? 10 : 1,
    // Lift the ghost above the palette while dragging.
    elevation: active.value > 0.5 ? 20 : 3,
  }));

  const fp = footprintForRoom(room);
  const sizeLabel = fp.w >= 3 ? 'L' : fp.w >= 2 ? 'M' : 'S';

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.paletteTileWrap, style]}>
        <View style={[styles.paletteTile, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <Image
            source={roomAsset(room.key, 'micro')}
            style={{ width: PALETTE_TILE - 8, height: PALETTE_TILE - 8 }}
            contentFit="contain"
            transition={180}
          />
          {/* Size badge */}
          <View style={[styles.sizeBadge, { backgroundColor: colors.brandPrimary }]}>
            <Text style={{ color: colors.onBrandPrimary, fontSize: 9, fontWeight: '800', letterSpacing: 0.4 }}>
              {sizeLabel}
            </Text>
          </View>
        </View>
        <Text
          numberOfLines={1}
          style={[typography.caption, { color: colors.onSurface, marginTop: 4, maxWidth: PALETTE_TILE + 8, textAlign: 'center' }]}
        >
          {translateRoomName(room)}
        </Text>
      </Animated.View>
    </GestureDetector>
  );
}

// -----------------------------------------------------------------------
// findFreeSpot — search outward from the candidate cell for the nearest
// non-colliding position. Ensures rooms don't overlap after a drop.
// -----------------------------------------------------------------------
function findFreeSpot(
  candidate: HouseLayoutPlacement,
  others: HouseLayoutPlacement[],
): HouseLayoutPlacement {
  if (!collides(candidate, others)) return candidate;
  // Simple spiral search.
  for (let radius = 1; radius <= 12; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
        const c: HouseLayoutPlacement = { ...candidate, gx: candidate.gx + dx, gy: candidate.gy + dy };
        if (!collides(c, others)) return c;
      }
    }
  }
  return candidate;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.xl, paddingVertical: spacing.md,
  },
  headerBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  canvasWrap: {
    flex: 1,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  emptyHint: {
    alignSelf: 'center',
    width: 240,
    alignItems: 'center',
  },
  palette: {
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  paletteHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.xl, marginBottom: spacing.sm,
  },
  paletteTileWrap: {
    alignItems: 'center',
  },
  paletteTile: {
    width: PALETTE_TILE,
    height: PALETTE_TILE,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center', justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  sizeBadge: {
    position: 'absolute',
    top: 4, right: 4,
    minWidth: 18, height: 18, borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center', justifyContent: 'center',
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center',
    height: 56,
    borderRadius: 28,
    paddingHorizontal: spacing.xl,
  },
});
