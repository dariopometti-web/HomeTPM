import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, ActivityIndicator,
  ScrollView, Alert, LayoutChangeEvent, Image as RNImage,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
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
import { canonicalRoom } from '@/src/assets/roomAssets';
import {
  isoAsset, isoGeometry, isoRenderRect, isoProject,
} from '@/src/assets/roomIsoAssets';
import { footprintForRoom, layoutBBox, collides, autoLayout } from '@/src/houseLayout';

// -----------------------------------------------------------------------
// Twin Editor v2 — isometric drag & drop composer.
//
// Rendering: shared with HouseTwin via isoRenderRect. Rooms render as
// transparent-cutout dioramas that tile edge-to-edge when adjacent.
//
// Grid UX (per user request):
//   • No full grid overlay ever visible.
//   • During an active drag we render a discrete GHOST PREVIEW at the
//     snap-target cells (a sage rhombus footprint outline) so the user
//     can see where the room will land.
// -----------------------------------------------------------------------

const PALETTE_TILE = 84;
const CANVAS_MIN_CELL = 44;
const CANVAS_MAX_CELL = 96;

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
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const canvasRectRef = useRef({ x: 0, y: 0, width: 0, height: 0 });

  // Ghost preview state — updated LIVE during a drag so the user sees
  // where the room will snap to. `null` = no active drag.
  const [ghost, setGhost] = useState<null | {
    room_id: string; gx: number; gy: number; w: number; h: number;
  }>(null);

  const load = useCallback(async () => {
    try {
      const [r, layoutResp] = await Promise.all([
        HomeTPM.rooms(),
        HomeTPM.houseLayout().catch(() => ({ placements: [] as HouseLayoutPlacement[] })),
      ]);
      setRooms(r);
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

  // Adaptive cell size so the house always fits the canvas.
  const cellW = useMemo(() => {
    if (canvasSize.width === 0) return 72;
    const isoBBoxSideCells = Math.max(bbox.cols + bbox.rows, 4);
    const target = canvasSize.width * 0.92;
    // iso width = (cols+rows) * cellW/2 → cellW = 2 * target / (cols+rows)
    const c = (2 * target) / isoBBoxSideCells;
    return Math.max(CANVAS_MIN_CELL, Math.min(CANVAS_MAX_CELL, c));
  }, [canvasSize.width, bbox]);

  // Canvas origin — centres the ISO bounding box.
  const canvasOrigin = useMemo(() => {
    if (canvasSize.width === 0 || bbox.cols === 0) return { ox: canvasSize.width / 2, oy: canvasSize.height / 2 };
    const topTip = isoProject(bbox.min_x, bbox.min_y, cellW);
    const leftTip = isoProject(bbox.min_x, bbox.max_y, cellW);
    const rightTip = isoProject(bbox.max_x, bbox.min_y, cellW);
    const bottomTip = isoProject(bbox.max_x, bbox.max_y, cellW);
    const isoMinX = Math.min(topTip.x, leftTip.x, rightTip.x, bottomTip.x);
    const isoMinY = Math.min(topTip.y, leftTip.y, rightTip.y, bottomTip.y);
    const isoMaxX = Math.max(topTip.x, leftTip.x, rightTip.x, bottomTip.x);
    const isoMaxY = Math.max(topTip.y, leftTip.y, rightTip.y, bottomTip.y);
    return {
      ox: (canvasSize.width - (isoMaxX - isoMinX)) / 2 - isoMinX,
      oy: (canvasSize.height - (isoMaxY - isoMinY)) / 2 - isoMinY,
    };
  }, [canvasSize, bbox, cellW]);

  const onCanvasLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setCanvasSize({ width, height });
  };

  /** Translate absolute finger coords → snapped (gx, gy) inside canvas. */
  const fingerToCell = (pageX: number, pageY: number, fp: { w: number; h: number }) => {
    const rect = canvasRectRef.current;
    const localX = pageX - rect.x - canvasOrigin.ox;
    const localY = pageY - rect.y - canvasOrigin.oy;
    // Invert isoProject:
    //   localX = (gx - gy) * cellW/2 → gx - gy = 2*localX/cellW
    //   localY = (gx + gy) * cellW/4 → gx + gy = 4*localY/cellW
    const sum = (4 * localY) / cellW;
    const diff = (2 * localX) / cellW;
    const fgx = (sum + diff) / 2;
    const fgy = (sum - diff) / 2;
    // Snap to nearest cell (centre of footprint at finger position).
    const gx = Math.round(fgx - fp.w / 2);
    const gy = Math.round(fgy - fp.h / 2);
    return { gx, gy };
  };

  const isInsideCanvas = (pageX: number, pageY: number) => {
    const rect = canvasRectRef.current;
    return pageX >= rect.x && pageX <= rect.x + rect.width &&
           pageY >= rect.y && pageY <= rect.y + rect.height;
  };

  const onDragMove = (roomId: string, fp: { w: number; h: number }, pageX: number, pageY: number) => {
    if (!isInsideCanvas(pageX, pageY)) {
      setGhost(null);
      return;
    }
    const { gx, gy } = fingerToCell(pageX, pageY, fp);
    setGhost(g => (g && g.room_id === roomId && g.gx === gx && g.gy === gy) ? g : { room_id: roomId, gx, gy, w: fp.w, h: fp.h });
  };

  const commitDrop = (
    roomId: string,
    fp: { w: number; h: number },
    pageX: number,
    pageY: number,
    from: 'palette' | 'canvas',
  ) => {
    setGhost(null);
    if (!isInsideCanvas(pageX, pageY)) {
      if (from === 'canvas') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setPlacements(prev => prev.filter(p => p.room_id !== roomId));
      }
      return;
    }
    const { gx, gy } = fingerToCell(pageX, pageY, fp);
    const candidate: HouseLayoutPlacement = { room_id: roomId, gx, gy, w: fp.w, h: fp.h, rotation: 0 };
    setPlacements(prev => {
      const others = prev.filter(p => p.room_id !== roomId);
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

  const sortedPlacements = [...placements].sort((a, b) => (a.gy + a.gx) - (b.gy + b.gx));

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.surface }}>
      <SafeAreaView edges={['top']}>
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
        onLayout={onCanvasLayout}
        collapsable={false}
        ref={(node) => {
          if (node) {
            const measure = () => {
              // @ts-ignore measureInWindow exists at runtime
              node.measureInWindow?.((x: number, y: number, width: number, height: number) => {
                canvasRectRef.current = { x, y, width, height };
              });
            };
            measure();
            setTimeout(measure, 350);
          }
        }}
      >
        {/* Ghost preview — subtle sage diamond at the snap target during drag */}
        {ghost && canvasSize.width > 0 && (
          <GhostPreview
            gx={ghost.gx} gy={ghost.gy} w={ghost.w} h={ghost.h}
            cellW={cellW} ox={canvasOrigin.ox} oy={canvasOrigin.oy}
            width={canvasSize.width} height={canvasSize.height}
            color={colors.brandPrimary}
          />
        )}

        {placements.length === 0 && (
          <View pointerEvents="none" style={[styles.emptyHint, { top: canvasSize.height / 2 - 40 }]}>
            <Ionicons name="hand-left-outline" size={26} color={colors.onSurfaceTertiary} />
            <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary, textAlign: 'center', marginTop: spacing.sm }]}>
              {t('twin.empty_canvas', { defaultValue: 'Drag a room from below onto this canvas to start.' })}
            </Text>
          </View>
        )}

        {sortedPlacements.map(p => {
          const r = roomById.get(p.room_id);
          if (!r) return null;
          const key = canonicalRoom(r.key || r.name);
          const geom = isoGeometry(key);
          const rect = isoRenderRect(p, geom, cellW);
          return (
            <IsoDraggable
              key={p.room_id}
              room={r}
              placement={p}
              screenRect={{ ...rect, x: canvasOrigin.ox + rect.x, y: canvasOrigin.oy + rect.y }}
              onDragMove={(pageX, pageY) => onDragMove(p.room_id, { w: p.w, h: p.h }, pageX, pageY)}
              onDragEnd={(pageX, pageY) => commitDrop(p.room_id, { w: p.w, h: p.h }, pageX, pageY, 'canvas')}
              onDragCancel={() => setGhost(null)}
            />
          );
        })}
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
                onDragMove={(pageX, pageY) => {
                  const fp = footprintForRoom(r);
                  onDragMove(r.id, fp, pageX, pageY);
                }}
                onDragEnd={(pageX, pageY) => {
                  const fp = footprintForRoom(r);
                  commitDrop(r.id, fp, pageX, pageY, 'palette');
                }}
                onDragCancel={() => setGhost(null)}
              />
            ))}
          </ScrollView>
        )}

        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.md }}>
          <Pressable
            testID="twin-editor-save"
            onPress={save}
            disabled={saving}
            style={({ pressed }) => [
              styles.saveBtn,
              { backgroundColor: colors.brandPrimary, opacity: pressed || saving ? 0.85 : 1 },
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
// Ghost preview — a subtle sage rhombus drawn at the snap target cells.
// Rendered ONLY during an active drag. No full grid, no distracting lines.
// -----------------------------------------------------------------------
function GhostPreview({
  gx, gy, w, h, cellW, ox, oy, width, height, color,
}: {
  gx: number; gy: number; w: number; h: number; cellW: number;
  ox: number; oy: number; width: number; height: number; color: string;
}) {
  const top    = isoProject(gx,     gy,     cellW);
  const right  = isoProject(gx + w, gy,     cellW);
  const bottom = isoProject(gx + w, gy + h, cellW);
  const left   = isoProject(gx,     gy + h, cellW);
  const d = `M ${ox + top.x} ${oy + top.y}
             L ${ox + right.x} ${oy + right.y}
             L ${ox + bottom.x} ${oy + bottom.y}
             L ${ox + left.x} ${oy + left.y} Z`;
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Path
        d={d}
        stroke={color}
        strokeOpacity={0.65}
        strokeWidth={2}
        strokeDasharray="8 6"
        fill={color}
        fillOpacity={0.10}
      />
    </Svg>
  );
}

// -----------------------------------------------------------------------
// Placed room, draggable within the canvas.
// -----------------------------------------------------------------------
function IsoDraggable({
  room, placement, screenRect, onDragMove, onDragEnd, onDragCancel,
}: {
  room: Room;
  placement: HouseLayoutPlacement;
  screenRect: { x: number; y: number; width: number; height: number; z: number };
  onDragMove: (pageX: number, pageY: number) => void;
  onDragEnd: (pageX: number, pageY: number) => void;
  onDragCancel: () => void;
}) {
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  const pan = Gesture.Pan()
    .activateAfterLongPress(180)
    .onStart(() => {
      runOnJS(Haptics.selectionAsync)();
      scale.value = withSpring(1.05, motion.springSnappy);
      opacity.value = withTiming(0.9, { duration: 140 });
    })
    .onUpdate(e => {
      tx.value = e.translationX;
      ty.value = e.translationY;
      runOnJS(onDragMove)(e.absoluteX, e.absoluteY);
    })
    .onEnd(e => {
      runOnJS(onDragEnd)(e.absoluteX, e.absoluteY);
      tx.value = withSpring(0, motion.springSoft);
      ty.value = withSpring(0, motion.springSoft);
      scale.value = withSpring(1, motion.springSoft);
      opacity.value = withTiming(1, { duration: 180 });
    })
    .onFinalize((_, success) => {
      if (!success) runOnJS(onDragCancel)();
    });

  const key = canonicalRoom(room.key || room.name);
  const style = useAnimatedStyle(() => ({
    position: 'absolute',
    left: screenRect.x,
    top: screenRect.y,
    width: screenRect.width,
    height: screenRect.height,
    opacity: opacity.value,
    zIndex: Math.round(screenRect.z),
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={style}>
        <RNImage source={isoAsset(key)} style={{ width: '100%', height: '100%' }} resizeMode="stretch" />
      </Animated.View>
    </GestureDetector>
  );
}

// -----------------------------------------------------------------------
// Palette item — long-press to lift then drag onto canvas.
// -----------------------------------------------------------------------
function PaletteItem({
  room, colors, onDragMove, onDragEnd, onDragCancel,
}: {
  room: Room;
  colors: any;
  onDragMove: (pageX: number, pageY: number) => void;
  onDragEnd: (pageX: number, pageY: number) => void;
  onDragCancel: () => void;
}) {
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const scale = useSharedValue(1);
  const active = useSharedValue(0);

  const pan = Gesture.Pan()
    .activateAfterLongPress(180)
    .onStart(() => {
      runOnJS(Haptics.selectionAsync)();
      scale.value = withSpring(1.15, motion.springSnappy);
      active.value = withTiming(1, { duration: 140 });
    })
    .onUpdate(e => {
      tx.value = e.translationX;
      ty.value = e.translationY;
      runOnJS(onDragMove)(e.absoluteX, e.absoluteY);
    })
    .onEnd(e => {
      runOnJS(onDragEnd)(e.absoluteX, e.absoluteY);
      tx.value = withSpring(0, motion.springSoft);
      ty.value = withSpring(0, motion.springSoft);
      scale.value = withSpring(1, motion.springSoft);
      active.value = withTiming(0, { duration: 180 });
    })
    .onFinalize((_, success) => {
      if (!success) runOnJS(onDragCancel)();
    });

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
    zIndex: active.value > 0.5 ? 10 : 1,
    elevation: active.value > 0.5 ? 20 : 3,
  }));

  const key = canonicalRoom(room.key || room.name);
  const fp = footprintForRoom(room);
  const sizeLabel = fp.w >= 3 ? 'L' : fp.w >= 2 ? 'M' : 'S';

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.paletteTileWrap, style]}>
        <View style={[styles.paletteTile, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <RNImage
            source={isoAsset(key)}
            style={{ width: PALETTE_TILE - 12, height: PALETTE_TILE - 12 }}
            resizeMode="contain"
          />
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

// Search outward from a candidate cell for the nearest non-colliding position.
function findFreeSpot(candidate: HouseLayoutPlacement, others: HouseLayoutPlacement[]): HouseLayoutPlacement {
  if (!collides(candidate, others)) return candidate;
  for (let r = 1; r <= 12; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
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
    position: 'absolute',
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
