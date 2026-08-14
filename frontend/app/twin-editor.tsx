import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, ActivityIndicator,
  ScrollView, Alert, Image as RNImage, TextInput, Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import Animated, {
  useSharedValue, useAnimatedStyle, withSpring, withTiming, withRepeat, runOnJS, Easing,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Svg, { Path, Defs, RadialGradient, Stop, Ellipse } from 'react-native-svg';
import { useTranslation } from 'react-i18next';

import { spacing, typography, motion } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Room, HouseLayoutPlacement, translateRoomName } from '@/src/api';
import { canonicalRoom } from '@/src/assets/roomAssets';
import { isoAsset } from '@/src/assets/roomIsoAssets';
import { cellCenterPx, renderRectForCell } from '@/src/components/premium/HouseTwin';
import { autoLayout, reconcileLayout } from '@/src/houseLayout';
import { sanitisePlacement, validatePlacements } from '@/src/twin/placement-engine';
import PremiumSheet, { SheetActionRow } from '@/src/components/premium/PremiumSheet';
import { confirm } from '@/src/utils/confirm';

// ---------------------------------------------------------------------
// Twin Editor v4 — glass + bottom-sheet interactions.
//
// Interactions:
//   • Long-press + drag a placed room  → move on the grid.
//   • Long-press + drag from palette   → drop onto grid.
//   • Tap a placed room                → open "Room actions" sheet.
//   • Tap "+" in palette strip         → open "Add room" sheet.
//   • Pinch (two fingers)              → zoom canvas 0.5x–2.5x.
//   • Two-finger pan                   → move the canvas viewport.
//   • Double-tap on empty area         → reset zoom/pan to fit content.
//   • Save/Cancel                      → glass action bar at the bottom.
// ---------------------------------------------------------------------

const TILE_W = 100;
// Iter 36: expanded working area from a hard 5×5 grid to 10×10. The
// placement-engine (see /app/frontend/src/twin/placement-engine.ts) still
// tolerates up to gx=100/gy=100 (backend contract), but the rendered grid
// stays at 10×10 to keep the visual scale friendly. Combined with
// pinch-to-zoom this comfortably accommodates 20+ room compositions.
const GRID_COLS = 10;
const GRID_ROWS = 10;
const CANVAS_H = 460;
const PALETTE_TILE = 76;
// Zoom limits — mirrored in double-tap reset.
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;

const ROOM_TYPES: { key: string; icon: keyof typeof Ionicons.glyphMap; color: string }[] = [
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

function screenToCell(sx: number, sy: number): { gx: number; gy: number } {
  const gx = (sx / (TILE_W / 2) + sy / (TILE_W / 4)) / 2;
  const gy = (sy / (TILE_W / 4) - sx / (TILE_W / 2)) / 2;
  return { gx: Math.round(gx), gy: Math.round(gy) };
}

// Clamp a candidate cell to the grid bounds so a drop just past the
// canvas edge still snaps to the closest valid cell (magnetic snap).
function clampToGrid(cell: { gx: number; gy: number }): { gx: number; gy: number } {
  return {
    gx: Math.max(0, Math.min(GRID_COLS - 1, cell.gx)),
    gy: Math.max(0, Math.min(GRID_ROWS - 1, cell.gy)),
  };
}

export default function TwinEditor() {
  const { colors, dark } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ from?: string }>();
  const fromOnboarding = params.from === 'onboarding';

  const [rooms, setRooms] = useState<Room[]>([]);
  const [placements, setPlacements] = useState<HouseLayoutPlacement[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hover, setHover] = useState<{ gx: number; gy: number; conflict: boolean } | null>(null);
  const [draggingRoomId, setDraggingRoomId] = useState<string | null>(null);
  const [canvasW, setCanvasW] = useState(0);
  const canvasRectRef = useRef({ x: 0, y: 0, width: 0, height: 0 });

  // Selection & sheets state.
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [actionsSheet, setActionsSheet] = useState(false);
  const [addSheet, setAddSheet] = useState(false);
  const [renameSheet, setRenameSheet] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);

  // Add-room sheet state.
  const [addKey, setAddKey] = useState<string | null>(null);
  const [addName, setAddName] = useState('');
  const [addBusy, setAddBusy] = useState(false);

  // ── Canvas viewport (iter 36: pinch + pan) ─────────────────────────
  // Reanimated shared values drive a wrapping <Animated.View>. Pinch
  // scales the whole canvas; two-finger pan translates it. Room drag
  // continues to work in page coordinates because the on-screen bounds
  // measured via `measureInWindow` already reflect the transformed
  // position, so `(pageX - rect.x) / scale` converts back to the
  // untransformed canvas space we render into.
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  // Mirror of scale for JS-side coord math (drag). We update via
  // runOnJS from the pinch handler so React state stays consistent.
  const [scaleJS, setScaleJS] = useState(1);

  const load = useCallback(async () => {
    try {
      const [r, layoutResp] = await Promise.all([
        HomeTPM.rooms(),
        HomeTPM.houseLayout().catch(() => ({ placements: [] as HouseLayoutPlacement[] })),
      ]);
      setRooms(r);
      const stored = layoutResp?.placements ?? [];
      // Use the shared layout engine: it migrates legacy sparse layouts,
      // preserves user placements and BFS-fills missing rooms. When
      // nothing is stored, autoLayout produces the compact silhouette.
      const initial = stored.length > 0 ? reconcileLayout(r, stored) : autoLayout(r);
      setPlacements(initial);
      // Self-healing persistence: if reconcileLayout sanitized the stored
      // payload (e.g. dropped rows with gx<0/gy<0 that pre-dated the
      // clamped drag logic and were re-slotted by BFS), silently persist
      // the fixed layout so the DB heals itself and the next open loads
      // consistent data. Only fires when the two payloads differ.
      const needsSelfHeal =
        stored.length !== initial.length
        || stored.some(s => {
          const now = initial.find(p => p.room_id === s.room_id);
          return !now || now.gx !== s.gx || now.gy !== s.gy;
        });
      if (needsSelfHeal && initial.length > 0) {
        try { await HomeTPM.updateHouseLayout(initial); } catch { /* non-fatal */ }
      }

      // Iter 36 fit-to-content: centre the viewport on the composition so
      // even large silhouettes are fully visible at open. We compute the
      // placements' bounding box and derive:
      //   • target scale = min(1, hFit, vFit) — never zoom IN on tiny
      //     silhouettes; only zoom OUT when the composition overflows.
      //   • translation = (canvas-centre) − (bbox-centre × scale) so the
      //     centroid of the composition sits at the visual centre.
      if (initial.length > 0 && canvasW > 0) {
        let minGx = Infinity, minGy = Infinity, maxGx = -Infinity, maxGy = -Infinity;
        for (const p of initial) {
          if (p.gx < minGx) minGx = p.gx;
          if (p.gy < minGy) minGy = p.gy;
          if (p.gx > maxGx) maxGx = p.gx;
          if (p.gy > maxGy) maxGy = p.gy;
        }
        const bboxCols = maxGx - minGx + 1;
        const bboxRows = maxGy - minGy + 1;
        const paddedCols = bboxCols + 2;
        const paddedRows = bboxRows + 2;
        // The isometric renderer fits `paddedCols × paddedRows` diamonds
        // in a rect ~ (paddedCols + paddedRows) × TILE_W/2 wide and
        // (paddedCols + paddedRows) × TILE_W/4 tall. Pick the tighter axis.
        const totalW = (paddedCols + paddedRows) * (TILE_W / 2);
        const totalH = (paddedCols + paddedRows) * (TILE_W / 4);
        const hFit = canvasW / Math.max(1, totalW);
        const vFit = CANVAS_H / Math.max(1, totalH);
        const target = Math.min(1, Math.max(MIN_ZOOM, Math.min(hFit, vFit)));
        scale.value = withTiming(target, { duration: 320 });
        savedScale.value = target;
        setScaleJS(target);
      }
    } catch (e) { console.log('editor load err', e); }
    finally { setLoading(false); }
  }, [canvasW, scale, savedScale]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const roomById = useMemo(() => new Map(rooms.map(r => [r.id, r])), [rooms]);
  const placedIds = useMemo(() => new Set(placements.map(p => p.room_id)), [placements]);
  const unplaced = useMemo(() => rooms.filter(r => !placedIds.has(r.id)), [rooms, placedIds]);
  const selectedRoom = selectedRoomId ? roomById.get(selectedRoomId) : undefined;
  const selectedPlacement = selectedRoomId ? placements.find(p => p.room_id === selectedRoomId) : undefined;

  // Center the 5x5 grid.
  const originX = canvasW > 0 ? canvasW / 2 : 0;
  const originY = TILE_W * 0.85;

  const cellAt = (gx: number, gy: number) => placements.find(p => p.gx === gx && p.gy === gy);

  const commitDrop = (roomId: string, pageX: number, pageY: number, from: 'palette' | 'canvas') => {
    setHover(null);
    setDraggingRoomId(null);
    const rect = canvasRectRef.current;

    // Iter 36: convert page coords back to the untransformed canvas
    // space. `rect` from measureInWindow already reflects the current
    // on-screen (post-transform) position, so `(pageX - rect.x) / scale`
    // yields the canvas-local coord regardless of pinch level.
    const s = Math.max(0.01, scaleJS);

    // Magnetic snap: if the release is outside the canvas but close to
    // it, still snap to the nearest edge cell. Only cancel the drop
    // when the release is *far* outside (>60 px past any edge).
    const OUTSIDE_TOL = 60;
    const farOutside =
      pageX < rect.x - OUTSIDE_TOL || pageX > rect.x + rect.width + OUTSIDE_TOL ||
      pageY < rect.y - OUTSIDE_TOL || pageY > rect.y + rect.height + OUTSIDE_TOL;
    if (farOutside) {
      if (from === 'canvas') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setPlacements(prev => prev.filter(p => p.room_id !== roomId));
      }
      return;
    }

    const sx = (pageX - rect.x) / s - originX;
    const sy = (pageY - rect.y) / s - originY;
    const cell = clampToGrid(screenToCell(sx, sy));
    const conflict = placements.some(p => p.room_id !== roomId && p.gx === cell.gx && p.gy === cell.gy);
    if (conflict) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setPlacements(prev => {
      const others = prev.filter(p => p.room_id !== roomId);
      return [...others, { room_id: roomId, gx: cell.gx, gy: cell.gy, w: 1, h: 1, rotation: 0 }];
    });
  };

  const onDragMove = (roomId: string, pageX: number, pageY: number) => {
    setDraggingRoomId(roomId);
    const rect = canvasRectRef.current;
    const s = Math.max(0.01, scaleJS);
    // Compute candidate cell even when the finger is slightly outside
    // the canvas — the user gets clear feedback about where the room
    // WILL land if they release now.
    const sx = (pageX - rect.x) / s - originX;
    const sy = (pageY - rect.y) / s - originY;
    const cell = clampToGrid(screenToCell(sx, sy));
    const conflict = placements.some(p => p.room_id !== roomId && p.gx === cell.gx && p.gy === cell.gy);
    setHover(h => {
      if (h && h.gx === cell.gx && h.gy === cell.gy && h.conflict === conflict) return h;
      // Gentle haptic tick when snapping to a NEW cell.
      if (!conflict && (!h || h.gx !== cell.gx || h.gy !== cell.gy)) {
        Haptics.selectionAsync();
      }
      return { gx: cell.gx, gy: cell.gy, conflict };
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      // Iter 36: sanitise every placement before shipping to the backend.
      // The backend's Pydantic HouseLayoutPlacement rejects gx<0, gy<0 or
      // out-of-range coords with a 422, which used to break "Save" for
      // users whose layout somehow contained a corrupt legacy row (or
      // slipped through the previous reconcile bug). Sanitise clamps
      // coords to [0..MAX_COORD] and forces w=h=1, so the request is
      // ALWAYS schema-valid.
      const clean = placements.map(sanitisePlacement);
      const errs = validatePlacements(clean);
      if (errs.length > 0) {
        // Defensive: sanitise should never leave errors, but if it does,
        // surface a clear message instead of hitting the network.
        Alert.alert(
          t('twin.save_invalid_title', { defaultValue: 'Layout non valido' }),
          t('twin.save_invalid_body', { defaultValue: 'Alcune stanze hanno coordinate non valide. Riprova.' }),
        );
        console.warn('[twin] validation errors after sanitise:', errs);
        return;
      }
      await HomeTPM.updateHouseLayout(clean);
      // Keep local state in sync with the clean version so the ghost
      // preview never re-renders a corrupt cell after save.
      setPlacements(clean);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (fromOnboarding) router.replace('/(tabs)/home'); else router.back();
    } catch (e) { Alert.alert('Error', String(e)); }
    finally { setSaving(false); }
  };

  // ----- Room actions -------------------------------------------------
  const openRoomActions = (roomId: string) => {
    Haptics.selectionAsync();
    setSelectedRoomId(roomId);
    setActionsSheet(true);
  };
  const closeActions = () => { setActionsSheet(false); };

  const actionOpen = () => {
    const id = selectedRoomId;
    setActionsSheet(false);
    if (id) router.push(`/room/${id}`);
  };
  const actionRename = () => {
    if (!selectedRoom) return;
    setRenameValue(translateRoomName(selectedRoom));
    setActionsSheet(false);
    setTimeout(() => setRenameSheet(true), 220);
  };
  const actionMove = () => {
    setActionsSheet(false);
    // A short tooltip via haptics; drag flow is already the primary UX.
    Haptics.selectionAsync();
    Alert.alert(
      t('twin.move_hint_title', { defaultValue: 'Sposta la stanza' }),
      t('twin.move_hint_body', { defaultValue: 'Tieni premuto sulla stanza e trascinala sulla cella desiderata.' }),
    );
  };
  const actionRemoveFromLayout = async () => {
    const id = selectedRoomId;
    setActionsSheet(false);
    if (!id) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setPlacements(prev => prev.filter(p => p.room_id !== id));
    setSelectedRoomId(null);
  };
  const actionDeleteRoom = async () => {
    const id = selectedRoomId;
    if (!id) return;
    setActionsSheet(false);
    const ok = await confirm({
      title: t('my_home.delete_room_title', { defaultValue: 'Eliminare la stanza?' }),
      message: t('my_home.delete_room_body', { defaultValue: 'Tutte le attività associate saranno rimosse.' }),
      confirmText: t('common.delete', { defaultValue: 'Elimina' }),
      destructive: true,
    });
    if (!ok) return;
    try {
      await HomeTPM.deleteRoom(id);
      // Update local state SURGICALLY — remove ONLY the deleted room and its
      // placement. Never call load() here: reload triggers reconcileLayout()
      // which may run BFS / legacy migration, silently repositioning every
      // OTHER room the user manually placed. Backend delete_room now also
      // $pulls the placement from house_layout, so the two states stay in
      // sync without touching the remaining coordinates.
      const nextPlacements = placements.filter(p => p.room_id !== id);
      setPlacements(nextPlacements);
      setRooms(prev => prev.filter(r => r.id !== id));
      setSelectedRoomId(null);
      // Persist the layout WITHOUT the deleted room so the pending "Save"
      // banner state matches the authoritative backend view.
      try { await HomeTPM.updateHouseLayout(nextPlacements); } catch { /* non-fatal */ }
    } catch { Alert.alert(t('common.retry', { defaultValue: 'Riprova' })); }
  };
  const submitRename = async () => {
    if (!selectedRoomId) return;
    const n = renameValue.trim();
    if (!n) return;
    setRenameBusy(true);
    try {
      const updated = await HomeTPM.updateRoom(selectedRoomId, { name: n });
      setRenameSheet(false);
      // Surgically update just the renamed room in local state — never
      // reload, so any UNSAVED placement changes the user has made are
      // preserved.
      setRooms(prev => prev.map(r => (r.id === selectedRoomId ? { ...r, ...updated } : r)));
    } catch { Alert.alert(t('common.retry', { defaultValue: 'Riprova' })); }
    finally { setRenameBusy(false); }
  };

  // ----- Add room -----------------------------------------------------
  const openAddSheet = () => {
    Haptics.selectionAsync();
    setAddKey(null);
    setAddName('');
    setAddSheet(true);
  };
  const pickAddType = (k: string) => {
    Haptics.selectionAsync();
    setAddKey(k);
    if (k === 'custom') setAddName('');
    else setAddName(t(`rooms.${k}`, { defaultValue: '' }));
  };
  const submitAdd = async () => {
    const n = addName.trim();
    if (!n) return;
    setAddBusy(true);
    try {
      const opt = ROOM_TYPES.find(o => o.key === addKey);
      const key = addKey && addKey !== 'custom' ? addKey : undefined;
      const icon = opt ? String(opt.icon) : 'home-outline';
      const color = opt ? opt.color : '#248A59';
      await HomeTPM.createRoom({ name: n, icon, color, key });
      setAddSheet(false);
      await load();
    } catch { Alert.alert(t('common.retry', { defaultValue: 'Riprova' })); }
    finally { setAddBusy(false); }
  };

  // ── Canvas gesture: pinch + two-finger pan, composed simultaneously.
  // Defined BEFORE the loading early-return so React hook order is stable.
  // Two-finger threshold means room drag (single-finger long press) never
  // conflicts. Double-tap resets zoom/pan to identity.
  const pinchGesture = Gesture.Pinch()
    .onStart(() => { savedScale.value = scale.value; })
    .onUpdate((e) => {
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, savedScale.value * e.scale));
      scale.value = next;
      runOnJS(setScaleJS)(next);
    })
    .onEnd(() => { savedScale.value = scale.value; });

  const panGesture = Gesture.Pan()
    .minPointers(2)
    .maxPointers(2)
    .onStart(() => { savedTx.value = tx.value; savedTy.value = ty.value; })
    .onUpdate((e) => {
      tx.value = savedTx.value + e.translationX;
      ty.value = savedTy.value + e.translationY;
    })
    .onEnd(() => { savedTx.value = tx.value; savedTy.value = ty.value; });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      scale.value = withTiming(1, { duration: 220 });
      tx.value = withTiming(0, { duration: 220 });
      ty.value = withTiming(0, { duration: 220 });
      savedScale.value = 1; savedTx.value = 0; savedTy.value = 0;
      runOnJS(setScaleJS)(1);
    });

  const canvasGesture = Gesture.Simultaneous(pinchGesture, panGesture, doubleTap);

  const canvasAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  if (loading) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  const sortedPlacements = [...placements].sort((a, b) => (a.gy + a.gx) - (b.gy + b.gx));

  // Grid cells (diamonds).
  const cells: React.ReactNode[] = [];
  for (let gy = 0; gy < GRID_ROWS; gy++) {
    for (let gx = 0; gx < GRID_COLS; gx++) {
      const c = cellCenterPx(gx, gy, TILE_W);
      const hi = hover && hover.gx === gx && hover.gy === gy;
      const isConflict = !!(hi && hover?.conflict);
      const occupied = !!cellAt(gx, gy);
      const highlightColor = isConflict ? '#DC2626' : colors.brandPrimary;
      const d = `M ${originX + c.x} ${originY + c.y - TILE_W / 4}
                 L ${originX + c.x + TILE_W / 2} ${originY + c.y}
                 L ${originX + c.x} ${originY + c.y + TILE_W / 4}
                 L ${originX + c.x - TILE_W / 2} ${originY + c.y} Z`;
      cells.push(
        <Path key={`c-${gx}-${gy}`} d={d}
          stroke={highlightColor}
          strokeOpacity={hi ? 0.95 : (occupied ? 0 : 0.28)}
          strokeWidth={hi ? 2.5 : 1}
          fill={highlightColor}
          fillOpacity={hi ? (isConflict ? 0.22 : 0.30) : (occupied ? 0 : 0.05)}
        />
      );
    }
  }

  // Ghost preview: while dragging, render a translucent copy of the
  // room asset centered on the candidate cell. Gives instant visual
  // feedback about WHERE the room will land, so the user doesn't have
  // to be precise with their finger.
  let ghostNode: React.ReactNode = null;
  if (hover && draggingRoomId) {
    const dragRoom = roomById.get(draggingRoomId);
    if (dragRoom) {
      const key = canonicalRoom(dragRoom.key || dragRoom.name);
      const rect = renderRectForCell(hover.gx, hover.gy, key, TILE_W);
      ghostNode = (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: originX + rect.x,
            top: originY + rect.y,
            width: rect.width,
            height: rect.height,
            opacity: hover.conflict ? 0.25 : 0.55,
          }}
        >
          <RNImage source={isoAsset(key)} style={{ width: '100%', height: '100%' }} resizeMode="stretch" />
        </View>
      );
    }
  }

  // Selection glow: soft radial ellipse under the selected room.
  let glowNode: React.ReactNode = null;
  if (selectedPlacement) {
    const c = cellCenterPx(selectedPlacement.gx, selectedPlacement.gy, TILE_W);
    const cx = originX + c.x;
    const cy = originY + c.y + 4;
    glowNode = (
      <Svg width="100%" height={CANVAS_H} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <RadialGradient id="sel" cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0%" stopColor={colors.brandPrimary} stopOpacity={0.35} />
            <Stop offset="60%" stopColor={colors.brandPrimary} stopOpacity={0.12} />
            <Stop offset="100%" stopColor={colors.brandPrimary} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Ellipse cx={cx} cy={cy} rx={TILE_W * 0.9} ry={TILE_W * 0.45} fill="url(#sel)" />
      </Svg>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.surface }}>
      {/* Ambient gradient background */}
      <View pointerEvents="none" style={[styles.ambientTop, { backgroundColor: colors.brandPrimary + '0F' }]} />
      <View pointerEvents="none" style={[styles.ambientBottom, { backgroundColor: '#FFE7B0' + '18' }]} />

      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable onPress={() => { Haptics.selectionAsync(); router.back(); }} hitSlop={12}
            style={[styles.iconBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Ionicons name={fromOnboarding ? 'close' : 'chevron-back'} size={20} color={colors.onSurface} />
          </Pressable>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.4 }]}>
              {t('twin.editor_eyebrow', { defaultValue: 'EDITOR TWIN' })}
            </Text>
            <Text style={[typography.heading, { color: colors.onSurface, fontSize: 19, marginTop: 2 }]}>
              {t('twin.editor_title', { defaultValue: 'Componi la tua casa' })}
            </Text>
          </View>
          <Pressable onPress={() => { Haptics.selectionAsync(); load(); }} hitSlop={12}
            style={[styles.iconBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Ionicons name="refresh-outline" size={18} color={colors.onSurfaceTertiary} />
          </Pressable>
        </View>
      </SafeAreaView>

      {/* Canvas — pinch/pan wrapped so the user can zoom in on dense
          compositions or drag the viewport around a large silhouette.
          Room drag remains the primary interaction; the pinch/pan
          gestures require TWO fingers, so they never fight with the
          long-press-drag on a single room. */}
      <GestureDetector gesture={canvasGesture}>
        <Animated.View
          style={[styles.canvas, { height: CANVAS_H }, canvasAnimatedStyle]}
          onLayout={(e) => setCanvasW(e.nativeEvent.layout.width)}
        >
        {/* Background deselect layer — sits behind rooms so tapping empty
            cells clears the selection without swallowing room taps. */}
        <Pressable
          testID="twin-canvas-bg"
          onPress={() => setSelectedRoomId(null)}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
          collapsable={false}
          ref={(node) => {
            if (node) {
              const m = () => (node as any).measureInWindow?.((x: number, y: number, w: number, h: number) => {
                canvasRectRef.current = { x, y, width: w, height: h };
              });
              m(); setTimeout(m, 350);
            }
          }}
        />
        <Svg width="100%" height={CANVAS_H} style={StyleSheet.absoluteFill} pointerEvents="none">{cells}</Svg>
        {ghostNode}
        {glowNode}

        {sortedPlacements.map(p => {
          const r = roomById.get(p.room_id);
          if (!r) return null;
          const key = canonicalRoom(r.key || r.name);
          const rect = renderRectForCell(p.gx, p.gy, key, TILE_W);
          const isSelected = selectedRoomId === p.room_id;
          const isDragging = draggingRoomId === p.room_id;
          return (
            <IsoDraggable
              key={p.room_id}
              roomId={p.room_id}
              assetKey={key}
              selected={isSelected}
              screenX={originX + rect.x} screenY={originY + rect.y}
              width={rect.width} height={rect.height}
              zIndex={Math.round(rect.z * 100) + (isDragging ? 500 : 0)}
              onTap={() => openRoomActions(p.room_id)}
              onDragMove={(x: number, y: number) => onDragMove(p.room_id, x, y)}
              onDragEnd={(x: number, y: number) => commitDrop(p.room_id, x, y, 'canvas')}
              onCancel={() => { setHover(null); setDraggingRoomId(null); }}
            />
          );
        })}
        </Animated.View>
      </GestureDetector>

      {/* Glass palette + save bar */}
      <View style={[styles.paletteWrap, { paddingBottom: insets.bottom + spacing.md }]}>
        <BlurView
          intensity={Platform.OS === 'ios' ? 55 : 40}
          tint={dark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        <View style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: dark ? 'rgba(20,20,24,0.55)' : 'rgba(255,255,255,0.62)',
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: dark ? 'rgba(255,255,255,0.07)' : 'rgba(20,40,26,0.06)',
          },
        ]} />

        <View style={styles.paletteHeader}>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.4 }]}>
            {t('twin.palette_eyebrow', { defaultValue: 'DA POSIZIONARE' })}
          </Text>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>
            {t('twin.palette_hint', { defaultValue: 'Tieni premuto e trascina' })}
          </Text>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: spacing.xl, gap: spacing.md, paddingVertical: spacing.sm }}
        >
          {/* Add-room affordance */}
          <Pressable
            testID="twin-editor-add-room"
            onPress={openAddSheet}
            style={({ pressed }) => ({
              alignItems: 'center',
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <View style={[styles.addChip, {
              borderColor: colors.brandPrimary + '55',
              backgroundColor: colors.brandPrimary + '10',
            }]}>
              <Ionicons name="add" size={26} color={colors.brandPrimary} />
            </View>
            <Text numberOfLines={1} style={[typography.caption, {
              color: colors.brandPrimary, marginTop: 4, fontWeight: '700',
              maxWidth: PALETTE_TILE + 8, textAlign: 'center',
            }]}>
              {t('twin.add_room', { defaultValue: 'Aggiungi' })}
            </Text>
          </Pressable>

          {unplaced.length === 0 ? (
            <View style={{ paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary, fontSize: 12, maxWidth: 200 }]}>
                {t('twin.palette_all_placed', { defaultValue: 'Tutte le stanze sono sul canvas.' })}
              </Text>
            </View>
          ) : unplaced.map(r => (
            <PaletteItem key={r.id} room={r} colors={colors}
              onDragMove={(x: number, y: number) => onDragMove(r.id, x, y)}
              onDragEnd={(x: number, y: number) => commitDrop(r.id, x, y, 'palette')}
              onCancel={() => setHover(null)}
            />
          ))}
        </ScrollView>

        {/* Action bar */}
        <View style={styles.actionsRow}>
          <Pressable onPress={() => router.back()} hitSlop={12}
            style={({ pressed }) => ({
              flex: 1, height: 48, borderRadius: 24,
              backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(20,40,26,0.05)',
              borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
              alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1,
            })}>
            <Text style={{ color: colors.onSurface, fontWeight: '600', fontSize: 14 }}>
              {t('common.cancel', { defaultValue: 'Annulla' })}
            </Text>
          </Pressable>
          <Pressable testID="twin-editor-save" onPress={save} disabled={saving}
            style={({ pressed }) => ({
              flex: 1.7, height: 48, borderRadius: 24,
              backgroundColor: colors.brandPrimary,
              alignItems: 'center', justifyContent: 'center',
              flexDirection: 'row',
              opacity: pressed || saving ? 0.86 : 1,
              shadowColor: colors.brandPrimary,
              shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 6 },
              elevation: 8,
            })}>
            {saving ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
              <>
                <Ionicons name="checkmark" size={18} color={colors.onBrandPrimary} />
                <Text style={{ color: colors.onBrandPrimary, fontWeight: '700', fontSize: 14, marginLeft: 6 }}>
                  {fromOnboarding
                    ? t('twin.save_and_finish', { defaultValue: 'Salva e concludi' })
                    : t('twin.save', { defaultValue: 'Salva composizione' })}
                </Text>
              </>
            )}
          </Pressable>
        </View>
      </View>

      {/* Room actions sheet */}
      <PremiumSheet
        visible={actionsSheet}
        onClose={closeActions}
        eyebrow={t('twin.actions_eyebrow', { defaultValue: 'AZIONI STANZA' })}
        title={selectedRoom ? translateRoomName(selectedRoom) : ''}
        subtitle={t('twin.actions_subtitle', { defaultValue: 'Scegli cosa fare con questa stanza.' })}
        testID="twin-editor-actions-sheet"
      >
        <SheetActionRow
          testID="action-open"
          icon="open-outline"
          label={t('twin.action_open', { defaultValue: 'Apri' })}
          sublabel={t('twin.action_open_sub', { defaultValue: 'Vai al dettaglio della stanza' })}
          onPress={actionOpen}
        />
        <SheetActionRow
          testID="action-rename"
          icon="create-outline"
          label={t('twin.action_rename', { defaultValue: 'Rinomina' })}
          sublabel={t('twin.action_rename_sub', { defaultValue: 'Cambia il nome della stanza' })}
          onPress={actionRename}
        />
        <SheetActionRow
          testID="action-move"
          icon="move-outline"
          label={t('twin.action_move', { defaultValue: 'Sposta' })}
          sublabel={t('twin.action_move_sub', { defaultValue: 'Tieni premuto e trascina sulla cella' })}
          onPress={actionMove}
        />
        <SheetActionRow
          testID="action-remove"
          icon="remove-circle-outline"
          label={t('twin.action_remove', { defaultValue: 'Rimuovi dal layout' })}
          sublabel={t('twin.action_remove_sub', { defaultValue: 'La stanza torna disponibile nella palette' })}
          onPress={actionRemoveFromLayout}
        />
        <SheetActionRow
          testID="action-delete"
          icon="trash-outline"
          label={t('twin.action_delete', { defaultValue: 'Elimina stanza' })}
          sublabel={t('twin.action_delete_sub', { defaultValue: 'Rimuove definitivamente la stanza e le sue attività' })}
          destructive
          onPress={actionDeleteRoom}
        />
      </PremiumSheet>

      {/* Rename sheet */}
      <PremiumSheet
        visible={renameSheet}
        onClose={() => setRenameSheet(false)}
        eyebrow={t('twin.rename_eyebrow', { defaultValue: 'RINOMINA' })}
        title={t('twin.rename_title', { defaultValue: 'Come si chiama?' })}
        subtitle={t('twin.rename_subtitle', { defaultValue: 'Il nome è quello mostrato in tutta l\'app.' })}
      >
        <TextInput
          testID="rename-input"
          value={renameValue}
          onChangeText={setRenameValue}
          autoFocus
          placeholder={t('my_home.new_room_placeholder', { defaultValue: 'Nome stanza' }) as string}
          placeholderTextColor={colors.onSurfaceTertiary}
          style={[styles.input, { color: colors.onSurface, backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(20,40,26,0.05)' }]}
        />
        <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
          <Pressable onPress={() => setRenameSheet(false)}
            style={({ pressed }) => ({
              flex: 1, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
              backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(20,40,26,0.05)',
              opacity: pressed ? 0.8 : 1,
            })}>
            <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('common.cancel', { defaultValue: 'Annulla' })}</Text>
          </Pressable>
          <Pressable testID="rename-submit" onPress={submitRename} disabled={renameBusy || !renameValue.trim()}
            style={({ pressed }) => ({
              flex: 1.4, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
              backgroundColor: colors.brandPrimary,
              opacity: pressed || renameBusy || !renameValue.trim() ? 0.7 : 1,
            })}>
            {renameBusy ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
              <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>{t('common.save', { defaultValue: 'Salva' })}</Text>
            )}
          </Pressable>
        </View>
      </PremiumSheet>

      {/* Add-room sheet */}
      <PremiumSheet
        visible={addSheet}
        onClose={() => setAddSheet(false)}
        eyebrow={t('twin.add_eyebrow', { defaultValue: 'NUOVA STANZA' })}
        title={t('my_home.new_room_title', { defaultValue: 'Aggiungi una stanza' })}
        subtitle={t('my_home.pick_room_type', { defaultValue: 'Scegli il tipo, poi personalizza il nome.' })}
        testID="twin-editor-add-sheet"
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: spacing.sm, paddingVertical: spacing.sm }}
        >
          {ROOM_TYPES.map(opt => {
            const active = addKey === opt.key;
            return (
              <Pressable
                key={opt.key}
                testID={`add-room-type-${opt.key}`}
                onPress={() => pickAddType(opt.key)}
                style={[
                  styles.typeChip,
                  {
                    backgroundColor: active ? opt.color + '22' : (dark ? 'rgba(255,255,255,0.06)' : 'rgba(20,40,26,0.04)'),
                    borderColor: active ? opt.color : 'transparent',
                  },
                ]}
              >
                <Ionicons name={opt.icon} size={20} color={opt.color} />
                <Text style={{ color: colors.onSurface, fontSize: 11, fontWeight: '700', marginTop: 4, textAlign: 'center' }} numberOfLines={1}>
                  {opt.key === 'custom' ? t('my_home.type_custom', { defaultValue: 'Custom' }) : t(`rooms.${opt.key}`, { defaultValue: opt.key })}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <TextInput
          testID="add-room-name"
          value={addName}
          onChangeText={setAddName}
          placeholder={t('my_home.new_room_placeholder', { defaultValue: 'Nome stanza' }) as string}
          placeholderTextColor={colors.onSurfaceTertiary}
          style={[styles.input, { color: colors.onSurface, backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(20,40,26,0.05)' }]}
        />
        {addKey && addKey !== 'custom' && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
            <Ionicons name="sparkles-outline" size={14} color={colors.brandPrimary} />
            <Text style={{ color: colors.brandPrimary, fontSize: 12, fontWeight: '600' }}>
              {t('my_home.autogen_hint', { defaultValue: 'Attività predefinite saranno create automaticamente' })}
            </Text>
          </View>
        )}
        <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
          <Pressable onPress={() => setAddSheet(false)}
            style={({ pressed }) => ({
              flex: 1, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
              backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(20,40,26,0.05)',
              opacity: pressed ? 0.8 : 1,
            })}>
            <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('common.cancel', { defaultValue: 'Annulla' })}</Text>
          </Pressable>
          <Pressable testID="add-room-submit" onPress={submitAdd} disabled={addBusy || !addName.trim()}
            style={({ pressed }) => ({
              flex: 1.4, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
              backgroundColor: colors.brandPrimary,
              opacity: pressed || addBusy || !addName.trim() ? 0.7 : 1,
            })}>
            {addBusy ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
              <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>{t('common.confirm', { defaultValue: 'Aggiungi' })}</Text>
            )}
          </Pressable>
        </View>
      </PremiumSheet>
    </GestureHandlerRootView>
  );
}

// -----------------------------------------------------------------------
// Draggable placed room (with tap-to-open-actions + selection glow).
// -----------------------------------------------------------------------
function IsoDraggable({
  roomId, assetKey, selected, screenX, screenY, width, height, zIndex,
  onTap, onDragMove, onDragEnd, onCancel,
}: any) {
  const tx = useSharedValue(0); const ty = useSharedValue(0);
  const scale = useSharedValue(1); const opacity = useSharedValue(1);
  const selGlow = useSharedValue(0);

  React.useEffect(() => {
    if (selected) {
      selGlow.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.quad) }), -1, true);
    } else {
      selGlow.value = withTiming(0, { duration: 200 });
    }
  }, [selected, selGlow]);

  const tap = Gesture.Tap().maxDuration(220).onEnd((_, s) => { if (s) runOnJS(onTap)(); });
  const pan = Gesture.Pan().activateAfterLongPress(120)
    .onStart(() => { runOnJS(Haptics.selectionAsync)(); scale.value = withSpring(1.08, motion.springSnappy); opacity.value = withTiming(0.86, { duration: 120 }); })
    .onUpdate(e => { tx.value = e.translationX; ty.value = e.translationY; runOnJS(onDragMove)(e.absoluteX, e.absoluteY); })
    .onEnd(e => {
      runOnJS(onDragEnd)(e.absoluteX, e.absoluteY);
      // Springy return to origin — placement will land at the target
      // cell via state update, so this animation just resets the local
      // translation. Use snappy spring so the room "lands" quickly.
      tx.value = withSpring(0, motion.springSnappy);
      ty.value = withSpring(0, motion.springSnappy);
      scale.value = withSpring(1, motion.springSnappy);
      opacity.value = withTiming(1, { duration: 160 });
    })
    .onFinalize((_, s) => { if (!s) runOnJS(onCancel)(); });
  const gesture = Gesture.Exclusive(pan, tap);

  const style = useAnimatedStyle(() => ({
    position: 'absolute', left: screenX, top: screenY, width, height, zIndex, opacity: opacity.value,
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));
  const haloStyle = useAnimatedStyle(() => ({
    opacity: selected ? 0.55 + selGlow.value * 0.35 : 0,
    transform: [{ scale: 1 + selGlow.value * 0.06 }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={style}>
        {/* Halo behind the asset. */}
        <Animated.View pointerEvents="none" style={[styles.selHalo, haloStyle]} />
        <RNImage source={isoAsset(assetKey)} style={{ width: '100%', height: '100%' }} resizeMode="stretch" />
      </Animated.View>
    </GestureDetector>
  );
}

function PaletteItem({ room, colors, onDragMove, onDragEnd, onCancel }: any) {
  const tx = useSharedValue(0); const ty = useSharedValue(0);
  const scale = useSharedValue(1); const active = useSharedValue(0);
  const pan = Gesture.Pan().activateAfterLongPress(120)
    .onStart(() => { runOnJS(Haptics.selectionAsync)(); scale.value = withSpring(1.18, motion.springSnappy); active.value = withTiming(1, { duration: 120 }); })
    .onUpdate(e => { tx.value = e.translationX; ty.value = e.translationY; runOnJS(onDragMove)(e.absoluteX, e.absoluteY); })
    .onEnd(e => {
      runOnJS(onDragEnd)(e.absoluteX, e.absoluteY);
      tx.value = withSpring(0, motion.springSnappy);
      ty.value = withSpring(0, motion.springSnappy);
      scale.value = withSpring(1, motion.springSnappy);
      active.value = withTiming(0, { duration: 160 });
    })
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
          backgroundColor: colors.surfaceSecondary + 'CC',
          alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
        }}>
          <RNImage source={isoAsset(key)} style={{ width: PALETTE_TILE - 10, height: PALETTE_TILE - 10 }} resizeMode="contain" />
        </View>
        <Text numberOfLines={1} style={[typography.caption, {
          color: colors.onSurface, marginTop: 4,
          maxWidth: PALETTE_TILE + 8, textAlign: 'center',
        }]}>
          {translateRoomName(room)}
        </Text>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.xl, paddingVertical: spacing.md,
  },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  canvas: {
    marginHorizontal: spacing.lg, marginBottom: spacing.md,
    borderRadius: 28, overflow: 'hidden', position: 'relative',
  },
  ambientTop: {
    position: 'absolute', top: -80, left: '20%', right: '20%',
    height: 320, borderRadius: 320, opacity: 0.95,
  },
  ambientBottom: {
    position: 'absolute', bottom: 160, left: 0, right: 0,
    height: 260, borderRadius: 260, opacity: 0.9,
  },
  paletteWrap: {
    paddingTop: spacing.md, position: 'relative',
  },
  paletteHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.xl, marginBottom: spacing.xs,
  },
  actionsRow: {
    flexDirection: 'row', gap: spacing.md,
    paddingHorizontal: spacing.xl, marginTop: spacing.sm,
    alignItems: 'center',
  },
  addChip: {
    width: PALETTE_TILE, height: PALETTE_TILE, borderRadius: 20,
    borderWidth: 1.5, borderStyle: 'dashed',
    alignItems: 'center', justifyContent: 'center',
  },
  typeChip: {
    width: 78, minHeight: 72,
    alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 8, paddingVertical: 10,
    borderRadius: 16, borderWidth: 1.5,
  },
  input: {
    padding: spacing.md, borderRadius: 14, fontSize: 16,
    marginTop: spacing.md,
  },
  selHalo: {
    position: 'absolute',
    left: '18%', right: '18%', top: '60%', bottom: '2%',
    borderRadius: 999,
    backgroundColor: 'rgba(36,138,89,0.25)',
    shadowColor: '#248A59', shadowOpacity: 0.6, shadowRadius: 22, shadowOffset: { width: 0, height: 0 },
    elevation: 12,
  },
});
