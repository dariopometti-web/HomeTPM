// Digital Home V3 · Canonical floor polygon.
//
// The floor polygon is the SOURCE OF TRUTH for the geometry of a room.
// It is derived exclusively from grid coordinates and the logical
// footprint (cellsW × cellsL) — NEVER from the master image pixel size.
//
// Under our iso convention:
//   frontLeft  = grid(gridX,          gridY         )   ← bottom (south)
//   frontRight = grid(gridX + cellsW, gridY         )
//   backLeft   = grid(gridX,          gridY + cellsL)   ← top (north)
//   backRight  = grid(gridX + cellsW, gridY + cellsL)
//
// Two rooms sharing a grid edge will have their floor polygon corners
// coincide pixel-exact under any (origin, zoom).

import React, { memo } from "react";
import Svg, { Polygon, Circle, Line, Text as SvgText } from "react-native-svg";
import { View } from "react-native";
import { gridToScreen } from "../domain/isoMath";
import type { HybridRoom, ScreenPos, VariantCatalogEntry } from "../domain/types";

interface Props {
  room: HybridRoom;
  variant: VariantCatalogEntry;
  origin: ScreenPos;
  zoom: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  debug?: boolean;
  debugColor?: string;
  screenSize: { width: number; height: number };
}

export const FloorPolygon = memo(function FloorPolygon({
  room, variant, origin, zoom,
  fill = "transparent", stroke = "transparent", strokeWidth = 0, opacity = 1,
  debug = false, debugColor = "#DC3C3C", screenSize,
}: Props) {
  const fl = gridToScreen(room.gridX,                room.gridY,                zoom, origin);
  const fr = gridToScreen(room.gridX + variant.cellsW, room.gridY,              zoom, origin);
  const br = gridToScreen(room.gridX + variant.cellsW, room.gridY + variant.cellsL, zoom, origin);
  const bl = gridToScreen(room.gridX,                room.gridY + variant.cellsL, zoom, origin);
  const points = `${fl.sx},${fl.sy} ${fr.sx},${fr.sy} ${br.sx},${br.sy} ${bl.sx},${bl.sy}`;

  return (
    <View style={{ position: "absolute", left: 0, top: 0, width: screenSize.width, height: screenSize.height }} pointerEvents="none">
      <Svg width={screenSize.width} height={screenSize.height}>
        <Polygon points={points} fill={fill} stroke={stroke} strokeWidth={strokeWidth} opacity={opacity} />
        {debug && (
          <>
            <Polygon points={points} fill={debugColor + "33"} stroke={debugColor} strokeWidth={1.5} />
            {/* Corner dots + labels */}
            {[["FL", fl], ["FR", fr], ["BR", br], ["BL", bl]].map(([label, p]: any, i) => (
              <React.Fragment key={i}>
                <Circle cx={p.sx} cy={p.sy} r={4} fill={debugColor} stroke="#111" strokeWidth={1} />
                <SvgText x={p.sx + 6} y={p.sy - 6} fill="#111" fontSize={9} fontWeight="700">{label}</SvgText>
              </React.Fragment>
            ))}
            {/* Anchor label (grid coords + size) */}
            <SvgText x={(fl.sx + fr.sx + br.sx + bl.sx) / 4} y={(fl.sy + fr.sy + br.sy + bl.sy) / 4 - 4} fill="#111" fontSize={10} fontWeight="800" textAnchor="middle">
              {`(${room.gridX},${room.gridY})`}
            </SvgText>
            <SvgText x={(fl.sx + fr.sx + br.sx + bl.sx) / 4} y={(fl.sy + fr.sy + br.sy + bl.sy) / 4 + 10} fill="#111" fontSize={9} textAnchor="middle">
              {`${variant.cellsW}×${variant.cellsL}`}
            </SvgText>
          </>
        )}
      </Svg>
    </View>
  );
});

/**
 * Debug overlay for the ADJACENCY GRAPH — draws a thick orange line
 * along each shared edge between adjacent rooms in the layout.
 */
export function AdjacencyOverlay({
  rooms, origin, zoom, screenSize,
}: {
  rooms: Array<{ room: HybridRoom; variant: VariantCatalogEntry }>;
  origin: ScreenPos; zoom: number;
  screenSize: { width: number; height: number };
}) {
  const edges: Array<[ScreenPos, ScreenPos]> = [];
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i], b = rooms[j];
      const aR = { minX: a.room.gridX, minY: a.room.gridY, maxX: a.room.gridX + a.variant.cellsW, maxY: a.room.gridY + a.variant.cellsL };
      const bR = { minX: b.room.gridX, minY: b.room.gridY, maxX: b.room.gridX + b.variant.cellsW, maxY: b.room.gridY + b.variant.cellsL };
      // East ↔ West
      if (aR.maxX === bR.minX || bR.maxX === aR.minX) {
        const x = aR.maxX === bR.minX ? aR.maxX : bR.maxX;
        const y1 = Math.max(aR.minY, bR.minY);
        const y2 = Math.min(aR.maxY, bR.maxY);
        if (y2 > y1) edges.push([gridToScreen(x, y1, zoom, origin), gridToScreen(x, y2, zoom, origin)]);
      }
      // North ↔ South
      if (aR.maxY === bR.minY || bR.maxY === aR.minY) {
        const y = aR.maxY === bR.minY ? aR.maxY : bR.maxY;
        const x1 = Math.max(aR.minX, bR.minX);
        const x2 = Math.min(aR.maxX, bR.maxX);
        if (x2 > x1) edges.push([gridToScreen(x1, y, zoom, origin), gridToScreen(x2, y, zoom, origin)]);
      }
    }
  }
  return (
    <View style={{ position: "absolute", left: 0, top: 0, width: screenSize.width, height: screenSize.height }} pointerEvents="none">
      <Svg width={screenSize.width} height={screenSize.height}>
        {edges.map((e, i) => (
          <Line key={i} x1={e[0].sx} y1={e[0].sy} x2={e[1].sx} y2={e[1].sy} stroke="#FF7A00" strokeWidth={4} opacity={0.85} />
        ))}
      </Svg>
    </View>
  );
}
