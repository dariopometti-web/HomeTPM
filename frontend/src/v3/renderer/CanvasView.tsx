// Digital Home V3 · Canvas view: grid + tiles + ghost + gestures.
// Contract §4, §6, §9, §10.
import React, { useCallback, useMemo, useRef, useState } from "react";
import { StyleSheet, View, LayoutChangeEvent } from "react-native";
import { GestureDetector, Gesture } from "react-native-gesture-handler";
import { runOnJS } from "react-native-reanimated";

import { GridLayer } from "./GridLayer";
import { RoomTile } from "./RoomTile";
import { GhostTile } from "./GhostTile";
import { FloorPolygon, AdjacencyOverlay } from "./FloorPolygon";
import { BackWallsForRoom } from "./RoomWalls";
import { useHomeStore } from "../domain/store";
import { VARIANT_CATALOG } from "../domain/catalog";
import { zKeyForRoom, screenToGrid, gridToScreen } from "../domain/isoMath";
import type { GhostState, ScreenPos } from "../domain/types";
import type { DhTheme } from "../theme/tokens";

interface Props {
  theme: DhTheme;
  ghost?: GhostState | null;
  onGhostChange?: (g: GhostState | null) => void;
  onGhostCommit?: () => void;
  onCanvasTap?: () => void;
  /** Overlay canonical floor polygons + corner labels + adjacency edges. */
  debug?: boolean;
}

export function CanvasView({ theme, ghost, onGhostChange, onGhostCommit, onCanvasTap, debug }: Props) {
  const home = useHomeStore(s => s.home);
  const mode = useHomeStore(s => s.mode);
  const selectedId = useHomeStore(s => s.selectedRoomId);
  const select = useHomeStore(s => s.select);
  const moveRoom = useHomeStore(s => s.moveRoom);
  const setCamera = useHomeStore(s => s.setCamera);
  const isPlacementValid = useHomeStore(s => s.isPlacementValid);

  const [size, setSize] = useState({ width: 0, height: 0 });
  const [draggingRoom, setDraggingRoom] = useState<{ roomId: string; gx: number; gy: number; valid: boolean } | null>(null);

  const origin: ScreenPos = useMemo(() => ({
    sx: size.width / 2 + home.camera.x,
    sy: size.height / 2 + home.camera.y,
  }), [size.width, size.height, home.camera.x, home.camera.y]);

  const zoom = home.camera.zoom;

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ width, height });
  }, []);

  // ── Gestures ────────────────────────────────────────────────────
  const camStartX = useRef(0);
  const camStartY = useRef(0);
  const zoomStart = useRef(1);

  const panGesture = Gesture.Pan()
    .minDistance(6)
    .onStart(() => {
      camStartX.current = home.camera.x;
      camStartY.current = home.camera.y;
    })
    .onUpdate((e) => {
      runOnJS(setCamera)({ x: camStartX.current + e.translationX, y: camStartY.current + e.translationY });
    });

  const pinchGesture = Gesture.Pinch()
    .onStart(() => {
      zoomStart.current = home.camera.zoom;
    })
    .onUpdate((e) => {
      const next = Math.max(0.5, Math.min(2.4, zoomStart.current * e.scale));
      runOnJS(setCamera)({ zoom: next });
    });

  const tapGesture = Gesture.Tap()
    .onEnd((e) => {
      const pointer = { sx: e.x, sy: e.y };
      const grid = screenToGrid(pointer.sx, pointer.sy, zoom, origin);
      const rounded = { gx: Math.floor(grid.gx), gy: Math.floor(grid.gy) };
      // Hit test: find topmost tile containing (rounded.gx, rounded.gy)
      const hit = [...home.rooms].reverse().find(r => {
        const v = VARIANT_CATALOG[r.variantId];
        if (!v) return false;
        return rounded.gx >= r.gridX && rounded.gx < r.gridX + v.cellsW &&
               rounded.gy >= r.gridY && rounded.gy < r.gridY + v.cellsL;
      });
      if (hit) {
        runOnJS(select)(hit.id);
      } else {
        runOnJS(select)(null);
        if (onCanvasTap) runOnJS(onCanvasTap)();
      }
    });

  // Drag a selected room in edit mode
  const roomDragStart = useRef<{ id: string; gx: number; gy: number } | null>(null);
  const roomDragGesture = Gesture.Pan()
    .minDistance(4)
    .enabled(mode === "edit" && !!selectedId)
    .onStart((e) => {
      if (!selectedId) return;
      const r = home.rooms.find(x => x.id === selectedId);
      if (!r) return;
      roomDragStart.current = { id: r.id, gx: r.gridX, gy: r.gridY };
    })
    .onUpdate((e) => {
      if (!roomDragStart.current) return;
      // Convert screen delta to grid delta (approx by dividing by cell projection)
      const startS = gridToScreen(roomDragStart.current.gx, roomDragStart.current.gy, zoom, origin);
      const targetS = { sx: startS.sx + e.translationX, sy: startS.sy + e.translationY };
      const targetG = screenToGrid(targetS.sx, targetS.sy, zoom, origin);
      const snapped = { gx: Math.round(targetG.gx), gy: Math.round(targetG.gy) };
      const r = home.rooms.find(x => x.id === roomDragStart.current!.id);
      if (!r) return;
      const chk = isPlacementValid(r.variantId, snapped.gx, snapped.gy, r.id);
      runOnJS(setDraggingRoom)({ roomId: r.id, gx: snapped.gx, gy: snapped.gy, valid: chk.ok });
    })
    .onEnd(() => {
      const d = draggingRoom;
      if (d && d.valid) {
        runOnJS(moveRoom)(d.roomId, d.gx, d.gy);
      }
      runOnJS(setDraggingRoom)(null);
      roomDragStart.current = null;
    });

  const composed = Gesture.Simultaneous(
    Gesture.Race(roomDragGesture, panGesture),
    pinchGesture,
    tapGesture
  );

  const roomsSorted = useMemo(() => {
    return [...home.rooms].sort((a, b) => {
      const va = VARIANT_CATALOG[a.variantId];
      const vb = VARIANT_CATALOG[b.variantId];
      if (!va || !vb) return 0;
      return zKeyForRoom(a, va) - zKeyForRoom(b, vb);
    });
  }, [home.rooms]);

  return (
    <GestureDetector gesture={composed}>
      <View style={[styles.canvas, { backgroundColor: theme.canvasBg }]} onLayout={onLayout}>
        {size.width > 0 && (
          <>
            <GridLayer
              width={size.width}
              height={size.height}
              camX={home.camera.x}
              camY={home.camera.y}
              zoom={zoom}
              theme={theme}
              mode={mode}
            />
            {/* Back walls + tiles interleaved back-to-front. For each
                room in draw order we first paint its external NORTH+
                WEST walls (behind it) then its floor + procedural
                content. Front rooms will therefore correctly cover the
                back walls of rooms that stand further away. */}
            <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
              {roomsSorted.map(r => {
                const v = VARIANT_CATALOG[r.variantId];
                if (!v) return null;
                const currentPos = draggingRoom?.roomId === r.id
                  ? { ...r, gridX: draggingRoom.gx, gridY: draggingRoom.gy }
                  : r;
                const others = home.rooms
                  .filter(rr => rr.id !== r.id)
                  .map(rr => ({ room: rr, variant: VARIANT_CATALOG[rr.variantId] }))
                  .filter(x => !!x.variant);
                return (
                  <React.Fragment key={r.id}>
                    <BackWallsForRoom
                      room={currentPos}
                      variant={v}
                      others={others}
                      origin={origin}
                      zoom={zoom}
                      screenSize={size}
                    />
                    <RoomTile
                      room={currentPos}
                      variant={v}
                      origin={origin}
                      zoom={zoom}
                      selected={r.id === selectedId}
                      mode={mode}
                      dragging={draggingRoom?.roomId === r.id}
                      theme={theme}
                      screenSize={size}
                      debug={debug}
                      onTap={() => select(r.id)}
                    />
                  </React.Fragment>
                );
              })}
            </View>
            {debug && (
              <>
                <AdjacencyOverlay
                  rooms={home.rooms.map(r => ({ room: r, variant: VARIANT_CATALOG[r.variantId] })).filter(x => !!x.variant)}
                  origin={origin}
                  zoom={zoom}
                  screenSize={size}
                />
                {home.rooms.map(r => {
                  const v = VARIANT_CATALOG[r.variantId];
                  if (!v) return null;
                  return <FloorPolygon key={`dbg-${r.id}`} room={r} variant={v} origin={origin} zoom={zoom} debug screenSize={size} />;
                })}
              </>
            )}
            {ghost && (
              <GhostTile
                variant={VARIANT_CATALOG[ghost.variantId]}
                gridX={ghost.gridX}
                gridY={ghost.gridY}
                zoom={zoom}
                origin={origin}
                valid={ghost.valid}
                theme={theme}
                screenSize={size}
              />
            )}
          </>
        )}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  canvas: {
    flex: 1,
    overflow: "hidden",
  },
});
