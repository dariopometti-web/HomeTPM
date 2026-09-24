// Iso math: world grid ↔ screen space, adjacency, overlap.
// Convention: `back` (further from camera) is UP on screen. Aligned with
// DIGITAL_HOME_V3_CONTRACT §4 where `backLeft = frontLeft + (−dx, −dy)`.
//
// Given the world grid with gridX growing towards front-right and gridY
// growing towards back-left, the isometric projection is:
//
//     screen.x = (gx − gy) · cellSize · cos30
//     screen.y = −(gx + gy) · cellSize · sin30    (y grows DOWN on screen)
//
// This means for a room placed at (gridX, gridY) with footprint (cellsW,
// cellsL) the four floor corners are:
//
//     frontLeft  = (gridX,           gridY)             ← bottom-left on screen
//     frontRight = (gridX + cellsW,  gridY)             ← bottom-right
//     backLeft   = (gridX,           gridY + cellsL)    ← top-left
//     backRight  = (gridX + cellsW,  gridY + cellsL)    ← top-right
//
// Two adjacent rooms sharing an edge on the grid will have their floor
// corner pixels coincide exactly (within IEEE-754 rounding). This is
// the mathematical guarantee behind "no visible seam" in overview.

import type { GridCoord, HybridRoom, Rect, ScreenPos, VariantCatalogEntry } from "./types";

export const CELL_PX_AT_ZOOM_1 = 128;
export const ISO_COS30 = Math.cos(Math.PI / 6);
export const ISO_SIN30 = Math.sin(Math.PI / 6);

export function gridToScreen(gx: number, gy: number, zoom: number, origin: ScreenPos): ScreenPos {
  const cell = CELL_PX_AT_ZOOM_1 * zoom;
  return {
    sx: origin.sx + (gx - gy) * cell * ISO_COS30,
    sy: origin.sy - (gx + gy) * cell * ISO_SIN30,
  };
}

export function screenToGrid(sx: number, sy: number, zoom: number, origin: ScreenPos): { gx: number; gy: number } {
  const cell = CELL_PX_AT_ZOOM_1 * zoom;
  const dx = (sx - origin.sx) / (cell * ISO_COS30);
  const dy = -(sy - origin.sy) / (cell * ISO_SIN30);
  return { gx: (dx + dy) / 2, gy: (dy - dx) / 2 };
}

export function snapToGrid(sx: number, sy: number, zoom: number, origin: ScreenPos): GridCoord {
  const raw = screenToGrid(sx, sy, zoom, origin);
  return { gx: Math.round(raw.gx), gy: Math.round(raw.gy) };
}

// Logical footprint rectangle (grid units) for a placed room.
export function footprintRect(room: HybridRoom, variant: VariantCatalogEntry): Rect {
  return {
    minX: room.gridX,
    minY: room.gridY,
    maxX: room.gridX + variant.cellsW,
    maxY: room.gridY + variant.cellsL,
  };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

/** Two rects "share a full edge" (not merely touch at a corner). */
export function rectsAdjacent(a: Rect, b: Rect): boolean {
  const yOverlap = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  const xOverlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const verticallyAdj = (a.maxX === b.minX || b.maxX === a.minX) && yOverlap > 0;
  const horizontallyAdj = (a.maxY === b.minY || b.maxY === a.minY) && xOverlap > 0;
  return verticallyAdj || horizontallyAdj;
}

export type AdjSide = "north" | "south" | "east" | "west";
export interface Adjacency {
  side: AdjSide;
  otherId: string;
  edgeLenCells: number;
}

/**
 * Deterministic adjacency computation between one room and the rest of the
 * home. In our grid convention "north" = back = larger gy, "south" = front
 * = smaller gy, "east" = larger gx, "west" = smaller gx.
 */
export function adjacenciesFor(
  self: HybridRoom,
  selfVariant: VariantCatalogEntry,
  others: Array<{ room: HybridRoom; variant: VariantCatalogEntry }>
): Adjacency[] {
  const a = footprintRect(self, selfVariant);
  const out: Adjacency[] = [];
  for (const o of others) {
    if (o.room.id === self.id) continue;
    const b = footprintRect(o.room, o.variant);
    // East (a.maxX === b.minX): share vertical edge, y-overlap > 0
    if (a.maxX === b.minX) {
      const overlap = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
      if (overlap > 0) out.push({ side: "east", otherId: o.room.id, edgeLenCells: overlap });
    }
    if (b.maxX === a.minX) {
      const overlap = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
      if (overlap > 0) out.push({ side: "west", otherId: o.room.id, edgeLenCells: overlap });
    }
    if (a.maxY === b.minY) {
      const overlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
      if (overlap > 0) out.push({ side: "north", otherId: o.room.id, edgeLenCells: overlap });
    }
    if (b.maxY === a.minY) {
      const overlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
      if (overlap > 0) out.push({ side: "south", otherId: o.room.id, edgeLenCells: overlap });
    }
  }
  return out;
}

/**
 * Z-order key: back-to-front sorted ascending. Back rooms (larger gy)
 * have LOWER zKey → drawn first. East rooms (larger gx) have HIGHER
 * zKey than west rooms at the same gy → drawn later (on top).
 *
 * Formula: `−(gridY + cellsL) · 1000 + (gridX + cellsW)`. The negative
 * gy dominates; positive gx tie-breaks so east > west in draw order.
 */
export function zKeyForRoom(room: HybridRoom, variant: VariantCatalogEntry): number {
  return -(room.gridY + variant.cellsL) * 1000 + (room.gridX + variant.cellsW);
}

/**
 * Compute affine (scale, tx, ty) that maps the master image so its
 * `floorCornersPx` coincide with the target screen corners of the room.
 * Iso 30° assets → scale+translate only, no rotation.
 */
export function computeTileTransform(
  variant: VariantCatalogEntry,
  targets: { frontLeft: ScreenPos; frontRight: ScreenPos }
): { scale: number; tx: number; ty: number } {
  const fl = variant.meta.floorCornersPx.find(c => c.role === "frontLeft")!;
  const fr = variant.meta.floorCornersPx.find(c => c.role === "frontRight")!;
  const imgDx = fr.x - fl.x;
  const scrDx = targets.frontRight.sx - targets.frontLeft.sx;
  // Contract §4: the image-space vector from frontLeft to frontRight is
  // exactly (+cellsW · 221.7, −cellsW · 128). Screen vector under our
  // projection is (+cellsW · cell · cos30, −cellsW · cell · sin30). Scalar
  // ratio on the X-axis is a robust proxy for the isotropic scale.
  const scale = scrDx / imgDx;
  const tx = targets.frontLeft.sx - fl.x * scale;
  const ty = targets.frontLeft.sy - fl.y * scale;
  return { scale, tx, ty };
}
