// Digital Home V3 · Single-room wall helper.
//
// Renders the external NORTH and WEST wall segments for ONE room.
// Called from `CanvasView` in the back-to-front iso z-order pass so
// walls of back rooms are drawn before the content of front rooms.

import React from "react";
import { View, StyleSheet } from "react-native";
import Svg, { Polygon, G } from "react-native-svg";
import { gridToScreen } from "../domain/isoMath";
import { PAL } from "../assets/procAssets";
import type { HybridRoom, ScreenPos, VariantCatalogEntry } from "../domain/types";

const WALL_HEIGHT_M = 0.35;   // low parapet — enough to hint at
                              // architecture without occluding neighbours.
const H_M = 128;

type EdgeKey = { x1: number; y1: number; x2: number; y2: number; side: "east" | "west" | "north" | "south"; };

/** Compute the external (unshared) NORTH + WEST edges of a single
 *  room given the full room list to check adjacency against. */
export function externalBackEdgesFor(
  room: HybridRoom,
  variant: VariantCatalogEntry,
  all: Array<{ room: HybridRoom; variant: VariantCatalogEntry }>,
): EdgeKey[] {
  const x0 = room.gridX, y0 = room.gridY;
  const w = variant.cellsW, l = variant.cellsL;
  const candidates: EdgeKey[] = [
    { x1: x0,     y1: y0 + l, x2: x0 + w, y2: y0 + l, side: "north" },
    { x1: x0,     y1: y0,     x2: x0,     y2: y0 + l, side: "west"  },
  ];
  const external: EdgeKey[] = [];
  for (const e of candidates) {
    let shared = false;
    for (const o of all) {
      if (o.room.id === room.id) continue;
      const ox0 = o.room.gridX, oy0 = o.room.gridY;
      const ow = o.variant.cellsW, ol = o.variant.cellsL;
      if (e.side === "north") {
        if (oy0 === e.y1) {  // other room's south edge is at same y
          const overlap = Math.min(e.x2, ox0 + ow) - Math.max(e.x1, ox0);
          if (overlap > 0) { shared = true; break; }
        }
      } else {
        if (ox0 + ow === e.x1) {  // other's east edge equals our west
          const overlap = Math.min(e.y2, oy0 + ol) - Math.max(e.y1, oy0);
          if (overlap > 0) { shared = true; break; }
        }
      }
    }
    if (!shared) external.push(e);
  }
  return external;
}

export function BackWallsForRoom({
  room, variant, others, origin, zoom, screenSize,
}: {
  room: HybridRoom;
  variant: VariantCatalogEntry;
  others: Array<{ room: HybridRoom; variant: VariantCatalogEntry }>;
  origin: ScreenPos; zoom: number;
  screenSize: { width: number; height: number };
}) {
  if (variant.kind === "outdoor") return null;
  // Walls temporarily disabled — the SVG procedural asset already
  // renders a floor perimeter accent and micro-shadows that make the
  // architectural boundary readable. Re-enable when a per-room clip-
  // path is available to prevent walls occluding adjacent rooms.
  return null;
  // eslint-disable-next-line no-unreachable
  const edges = externalBackEdgesFor(room, variant, others);
  if (edges.length === 0) return null;
  const wallH = WALL_HEIGHT_M * H_M * zoom;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width={screenSize.width} height={screenSize.height}>
        <G>
          {edges.map((e, i) => {
            const p1 = gridToScreen(e.x1, e.y1, zoom, origin);
            const p2 = gridToScreen(e.x2, e.y2, zoom, origin);
            const p1Top = { sx: p1.sx, sy: p1.sy - wallH };
            const p2Top = { sx: p2.sx, sy: p2.sy - wallH };
            const fill = e.side === "north" ? PAL.wall.warmWhite : PAL.wall.warmShade;
            const points = `${p1.sx},${p1.sy} ${p2.sx},${p2.sy} ${p2Top.sx},${p2Top.sy} ${p1Top.sx},${p1Top.sy}`;
            return (
              <G key={i}>
                <Polygon points={points} fill={fill} stroke={PAL.wall.trim} strokeWidth={0.6} />
                {/* Top cap line for extra depth */}
                <Polygon
                  points={`${p1Top.sx},${p1Top.sy - 3} ${p2Top.sx},${p2Top.sy - 3} ${p2Top.sx},${p2Top.sy} ${p1Top.sx},${p1Top.sy}`}
                  fill={PAL.wall.trim}
                />
              </G>
            );
          })}
        </G>
      </Svg>
    </View>
  );
}
