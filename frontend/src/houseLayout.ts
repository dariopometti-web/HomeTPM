// -----------------------------------------------------------------------
// House layout engine — shared between the Twin Editor and HouseTwin.
//
// The rooms collection is the single source of truth for what rooms
// exist. This module handles ONLY the composition: which room is
// placed where (grid coordinates), and how big is its footprint.
//
// Coordinates are integer "cells". A cell equals one grid unit on the
// isometric plane. Sizes vary per canonical room type so the resulting
// silhouette reads like a real floorplan (kitchen/living/garage big,
// bath/laundry small).
// -----------------------------------------------------------------------

import { CanonicalRoom, canonicalRoom } from '@/src/assets/roomAssets';
import { Room, HouseLayoutPlacement } from '@/src/api';

export type Footprint = { w: number; h: number };

// Footprint per canonical room type.
//
// INTENTIONALLY UNIFORM: every room is a 2×2 module in the grid, so
// the layout engine treats each room as one "architectural unit". Visual
// scale is ALSO uniform (see roomIsoAssets.WORLD_SCALE = 1.0 for all).
// The only differentiator between rooms is the CONTENT of the asset,
// never a size modifier. This matches ConnectLife's modular approach.
//
// The footprint is still used by the layout engine for collision +
// snap logic — it just happens to be the same value for every room.
export const FOOTPRINTS: Record<CanonicalRoom, Footprint> = {
  living_room: { w: 2, h: 2 },
  kitchen:     { w: 2, h: 2 },
  garage:      { w: 2, h: 2 },
  bedroom:     { w: 2, h: 2 },
  office:      { w: 2, h: 2 },
  garden:      { w: 2, h: 2 },
  balcony:     { w: 2, h: 2 },
  bathroom:    { w: 2, h: 2 },
  laundry:     { w: 2, h: 2 },
};

export const DEFAULT_FOOTPRINT: Footprint = { w: 2, h: 2 };

export function footprintForRoom(room: Pick<Room, 'key' | 'name'> | undefined | null): Footprint {
  if (!room) return DEFAULT_FOOTPRINT;
  const key = canonicalRoom(room.key || room.name);
  return FOOTPRINTS[key] ?? DEFAULT_FOOTPRINT;
}

// -----------------------------------------------------------------------
// Auto-layout — used as the initial suggestion when the user hasn't
// composed anything yet, and as a fallback when a fresh room has no
// placement stored.
//
// Strategy: row-packing. Iterate through rooms sorted by "prominence"
// (large first) and place them next to each other in reading order,
// wrapping to a new row once the row bbox gets close to square.
// -----------------------------------------------------------------------
export function autoLayout(rooms: Room[]): HouseLayoutPlacement[] {
  if (!rooms || rooms.length === 0) return [];

  const items = rooms.map(r => ({
    room: r,
    fp: footprintForRoom(r),
  }));
  // Prominence: larger footprints first, then anchor rooms (kitchen/living) first.
  const anchorOrder: CanonicalRoom[] = ['living_room', 'kitchen', 'bedroom', 'bathroom',
    'office', 'laundry', 'garage', 'garden', 'balcony'];
  items.sort((a, b) => {
    const areaDiff = (b.fp.w * b.fp.h) - (a.fp.w * a.fp.h);
    if (areaDiff !== 0) return areaDiff;
    const ai = anchorOrder.indexOf(canonicalRoom(a.room.key || a.room.name));
    const bi = anchorOrder.indexOf(canonicalRoom(b.room.key || b.room.name));
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });

  // Target roughly square silhouette.
  const totalArea = items.reduce((s, it) => s + it.fp.w * it.fp.h, 0);
  const targetSide = Math.ceil(Math.sqrt(totalArea));

  const placements: HouseLayoutPlacement[] = [];
  let cursorX = 0;
  let cursorY = 0;
  let rowHeight = 0;

  for (const it of items) {
    if (cursorX > 0 && cursorX + it.fp.w > targetSide) {
      cursorX = 0;
      cursorY += rowHeight;
      rowHeight = 0;
    }
    placements.push({
      room_id: it.room.id,
      gx: cursorX,
      gy: cursorY,
      w: it.fp.w,
      h: it.fp.h,
      rotation: 0,
    });
    cursorX += it.fp.w;
    rowHeight = Math.max(rowHeight, it.fp.h);
  }
  return placements;
}

// Merge stored placements with the current room list, adding any newly
// created room next to the existing silhouette. This is what the Home
// screen and the Editor both call so a fresh room always shows up even
// if the user never re-opened the editor.
//
// All footprints are normalized to the current uniform 2×2 module so
// layouts saved before Twin Editor v1.2 (which used variable footprints)
// still render correctly with the current uniform-scale renderer.
export function reconcileLayout(
  rooms: Room[],
  saved: HouseLayoutPlacement[] | undefined | null,
): HouseLayoutPlacement[] {
  const byId = new Map(rooms.map(r => [r.id, r] as const));
  const kept = (saved ?? [])
    .filter(p => byId.has(p.room_id))
    // Force uniform footprint so legacy layouts render at the new module scale.
    .map(p => ({ ...p, w: DEFAULT_FOOTPRINT.w, h: DEFAULT_FOOTPRINT.h }));
  const placed = new Set(kept.map(p => p.room_id));
  const missing = rooms.filter(r => !placed.has(r.id));
  if (missing.length === 0) return kept;

  // Compute current bbox to know where to append new rooms.
  const bbox = layoutBBox(kept);
  // Append to the right at row = min_y.
  let cursorX = bbox.max_x;
  const cursorY = bbox.min_y;
  const out = [...kept];
  for (const r of missing) {
    const fp = footprintForRoom(r);
    out.push({
      room_id: r.id,
      gx: cursorX, gy: cursorY,
      w: fp.w, h: fp.h,
      rotation: 0,
    });
    cursorX += fp.w;
  }
  return out;
}

export function layoutBBox(placements: HouseLayoutPlacement[]): {
  min_x: number; min_y: number; max_x: number; max_y: number;
  cols: number; rows: number;
} {
  if (!placements || placements.length === 0) {
    return { min_x: 0, min_y: 0, max_x: 0, max_y: 0, cols: 0, rows: 0 };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of placements) {
    minX = Math.min(minX, p.gx);
    minY = Math.min(minY, p.gy);
    maxX = Math.max(maxX, p.gx + p.w);
    maxY = Math.max(maxY, p.gy + p.h);
  }
  return {
    min_x: minX, min_y: minY, max_x: maxX, max_y: maxY,
    cols: maxX - minX,
    rows: maxY - minY,
  };
}

// Test if two rects overlap (using [gx, gy, w, h]).
export function rectsOverlap(a: HouseLayoutPlacement, b: HouseLayoutPlacement): boolean {
  return !(a.gx + a.w <= b.gx || b.gx + b.w <= a.gx || a.gy + a.h <= b.gy || b.gy + b.h <= a.gy);
}

// Check if a proposed placement collides with the others (excluding self).
export function collides(candidate: HouseLayoutPlacement, others: HouseLayoutPlacement[]): boolean {
  for (const o of others) {
    if (o.room_id === candidate.room_id) continue;
    if (rectsOverlap(candidate, o)) return true;
  }
  return false;
}
