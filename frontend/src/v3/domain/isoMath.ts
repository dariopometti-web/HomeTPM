// Iso math: world grid ↔ screen space, adjacency, overlap.
// Frozen by RENDERER_CONTRACT_SPEC.md §2, §3, §7, §8.

import type { GridCoord, HybridRoom, Rect, ScreenPos, VariantCatalogEntry } from "./types";

export const CELL_PX_AT_ZOOM_1 = 128;        // canonical cell size on screen at zoom=1
export const ISO_COS30 = Math.cos(Math.PI / 6);
export const ISO_SIN30 = Math.sin(Math.PI / 6);

export function gridToScreen(gx: number, gy: number, zoom: number, origin: ScreenPos): ScreenPos {
  const cell = CELL_PX_AT_ZOOM_1 * zoom;
  return {
    sx: origin.sx + (gx - gy) * cell * ISO_COS30,
    sy: origin.sy + (gx + gy) * cell * ISO_SIN30,
  };
}

export function screenToGrid(sx: number, sy: number, zoom: number, origin: ScreenPos): { gx: number; gy: number } {
  const cell = CELL_PX_AT_ZOOM_1 * zoom;
  const dx = (sx - origin.sx) / (cell * ISO_COS30);
  const dy = (sy - origin.sy) / (cell * ISO_SIN30);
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

// Adjacency (share a full edge, not just a corner).
export function rectsAdjacent(a: Rect, b: Rect): boolean {
  const yOverlap = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  const xOverlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const verticallyAdj = (a.maxX === b.minX || b.maxX === a.minX) && yOverlap > 0;
  const horizontallyAdj = (a.maxY === b.minY || b.maxY === a.minY) && xOverlap > 0;
  return verticallyAdj || horizontallyAdj;
}

// Z-order for iso back-to-front. Larger key = further from camera = drawn first.
export function zKeyForRoom(room: HybridRoom, variant: VariantCatalogEntry): number {
  // Use the back-right corner: gx + cellsW + gy + cellsL descending
  return -((room.gridX + variant.cellsW) + (room.gridY + variant.cellsL));
}

// Given a variant's floorCornersPx and target screen positions for its 4 corners,
// derive the (scale, tx, ty) that positions the master image so its pixels align.
// Since all masters are iso 30° natively, no rotation is needed — scale+translate only.
export function computeTileTransform(
  variant: VariantCatalogEntry,
  targets: { frontLeft: ScreenPos; frontRight: ScreenPos }
): { scale: number; tx: number; ty: number } {
  const fl = variant.meta.floorCornersPx.find(c => c.role === "frontLeft")!;
  const fr = variant.meta.floorCornersPx.find(c => c.role === "frontRight")!;
  const imgDx = fr.x - fl.x;
  const imgDy = fr.y - fl.y;
  const scrDx = targets.frontRight.sx - targets.frontLeft.sx;
  const scrDy = targets.frontRight.sy - targets.frontLeft.sy;
  const imgLen = Math.sqrt(imgDx * imgDx + imgDy * imgDy);
  const scrLen = Math.sqrt(scrDx * scrDx + scrDy * scrDy);
  const scale = scrLen / imgLen;
  const tx = targets.frontLeft.sx - fl.x * scale;
  const ty = targets.frontLeft.sy - fl.y * scale;
  return { scale, tx, ty };
}
