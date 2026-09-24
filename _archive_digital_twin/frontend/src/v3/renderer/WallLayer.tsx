// Digital Home V3 · Wall/boundary layer.
//
// Renders external walls ONLY on the outer boundary edges of a room —
// i.e. those grid edges that do NOT have an adjacent room on the
// other side. Interior boundaries between two adjacent rooms are left
// open so the composition reads as a single architectural plan.
//
// Wall height is 2.6 m (Contract §2), projected as 128 px per metre
// on the screen Y axis at zoom=1. Both visible faces (top surface +
// outward-facing side) are drawn with the shared PAL palette so
// walls always feel like part of the same asset system.

import React from "react";
import { View, StyleSheet } from "react-native";
import Svg, { Polygon, G } from "react-native-svg";
import { gridToScreen } from "../domain/isoMath";
import { PAL } from "../assets/procAssets";
import type { HybridRoom, ScreenPos, VariantCatalogEntry } from "../domain/types";

const WALL_HEIGHT_M = 2.6;
const H_M = 128; // 1 metre → 128 px screen y at zoom=1

interface Props {
  rooms: Array<{ room: HybridRoom; variant: VariantCatalogEntry }>;
  origin: ScreenPos;
  zoom: number;
  screenSize: { width: number; height: number };
}

interface EdgeKey {
  x1: number; y1: number; x2: number; y2: number;   // grid coords
  side: "east" | "west" | "north" | "south";
  ownerIndex: number;
}

/** Enumerate all 4 grid edges of every room, then filter out any that
 *  are shared between two rooms (both directions). What remains are
 *  the external boundary edges → they get walls. */
function collectExternalEdges(rooms: Props["rooms"]): EdgeKey[] {
  const all: EdgeKey[] = [];
  rooms.forEach(({ room, variant }, i) => {
    const x0 = room.gridX;
    const y0 = room.gridY;
    const w = variant.cellsW;
    const l = variant.cellsL;
    // South edge (front): from (x0, y0) to (x0+w, y0)  → grid y = y0
    all.push({ x1: x0, y1: y0, x2: x0 + w, y2: y0, side: "south", ownerIndex: i });
    // North edge (back): from (x0, y0+l) to (x0+w, y0+l)
    all.push({ x1: x0, y1: y0 + l, x2: x0 + w, y2: y0 + l, side: "north", ownerIndex: i });
    // West edge: from (x0, y0) to (x0, y0+l)
    all.push({ x1: x0, y1: y0, x2: x0, y2: y0 + l, side: "west", ownerIndex: i });
    // East edge: from (x0+w, y0) to (x0+w, y0+l)
    all.push({ x1: x0 + w, y1: y0, x2: x0 + w, y2: y0 + l, side: "east", ownerIndex: i });
  });
  // An edge is EXTERNAL if there is no other edge that spans the same
  // grid segment (any subsegment overlap counts as shared).
  // We do a simple pairwise test — O(n²) but n ≤ ~30 in practice.
  const external: EdgeKey[] = [];
  for (const e of all) {
    let shared = false;
    for (const other of all) {
      if (e === other) continue;
      if (e.ownerIndex === other.ownerIndex) continue;
      // Horizontal edge shares iff y equal AND x-overlap > 0
      if (e.y1 === e.y2 && other.y1 === other.y2 && e.y1 === other.y1) {
        const overlap = Math.min(e.x2, other.x2) - Math.max(e.x1, other.x1);
        if (overlap > 0) { shared = true; break; }
      }
      // Vertical edge shares iff x equal AND y-overlap > 0
      if (e.x1 === e.x2 && other.x1 === other.x2 && e.x1 === other.x1) {
        const overlap = Math.min(e.y2, other.y2) - Math.max(e.y1, other.y1);
        if (overlap > 0) { shared = true; break; }
      }
    }
    if (!shared) external.push(e);
  }
  return external;
}

export function WallLayer({ rooms, origin, zoom, screenSize }: Props) {
  const external = React.useMemo(() => collectExternalEdges(rooms), [rooms]);
  // In iso camera azimuth 45° from front-right, only the NORTH (back)
  // and WEST (left) external walls of INDOOR rooms are visible — south
  // and east walls face the camera and would occlude the interior.
  const indoorBackExternal = external.filter(e =>
    rooms[e.ownerIndex].variant.kind !== "outdoor" &&
    (e.side === "north" || e.side === "west")
  );

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width={screenSize.width} height={screenSize.height}>
        <G>
          {indoorBackExternal.map((e, i) => {
            const p1 = gridToScreen(e.x1, e.y1, zoom, origin);
            const p2 = gridToScreen(e.x2, e.y2, zoom, origin);
            const wallH = WALL_HEIGHT_M * H_M * zoom;
            const p1Top = { sx: p1.sx, sy: p1.sy - wallH };
            const p2Top = { sx: p2.sx, sy: p2.sy - wallH };
            // Front-facing colour (side facing camera) vs top edge.
            // Camera at front-right → south + east walls are the "back"
            // (further from camera, shaded slightly), north + west are
            // the front-facing ones (lit).
            const isFront = e.side === "north" || e.side === "west";
            const fill = isFront ? PAL.wall.warmWhite : PAL.wall.warmShade;
            const topStroke = PAL.wall.trim;
            const points = `${p1.sx},${p1.sy} ${p2.sx},${p2.sy} ${p2Top.sx},${p2Top.sy} ${p1Top.sx},${p1Top.sy}`;
            return (
              <G key={i}>
                <Polygon points={points} fill={fill} stroke={topStroke} strokeWidth={0.6} />
                {/* Very thin top cap for extra depth */}
                <Polygon
                  points={`${p1Top.sx},${p1Top.sy} ${p2Top.sx},${p2Top.sy} ${p2Top.sx},${p2Top.sy - 3} ${p1Top.sx},${p1Top.sy - 3}`}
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
