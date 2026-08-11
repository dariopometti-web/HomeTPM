// -----------------------------------------------------------------------
// House layout engine — shared between the Twin Editor and HouseTwin.
//
// The rooms collection is the single source of truth for what rooms
// exist. This module handles ONLY the composition: which room is
// placed where (grid coordinates).
//
// Paradigm (locked): 1 ROOM = 1 GRID CELL. All footprints are uniform
// 1×1 units; visual scale is uniform (see roomIsoAssets). The renderer
// consumes only `gx, gy` — `w, h` are kept in the type for backward
// compatibility with older stored layouts.
// -----------------------------------------------------------------------

import { CanonicalRoom, canonicalRoom } from '@/src/assets/roomAssets';
import { Room, HouseLayoutPlacement } from '@/src/api';

export type Footprint = { w: number; h: number };

// Uniform 1×1 footprint for every room — matches the renderer that
// projects one room per grid cell.
export const FOOTPRINTS: Record<CanonicalRoom, Footprint> = {
  living_room: { w: 1, h: 1 },
  kitchen:     { w: 1, h: 1 },
  garage:      { w: 1, h: 1 },
  bedroom:     { w: 1, h: 1 },
  office:      { w: 1, h: 1 },
  garden:      { w: 1, h: 1 },
  balcony:     { w: 1, h: 1 },
  bathroom:    { w: 1, h: 1 },
  laundry:     { w: 1, h: 1 },
};

export const DEFAULT_FOOTPRINT: Footprint = { w: 1, h: 1 };

export function footprintForRoom(room: Pick<Room, 'key' | 'name'> | undefined | null): Footprint {
  if (!room) return DEFAULT_FOOTPRINT;
  const key = canonicalRoom(room.key || room.name);
  return FOOTPRINTS[key] ?? DEFAULT_FOOTPRINT;
}

// -----------------------------------------------------------------------
// Auto-layout — used ONLY when the user hasn't composed anything yet.
//
// Goal: a compact silhouette. All rooms sit on adjacent cells starting
// from (0,0), packed into a near-square rectangle. For N rooms we build
// a `cols × rows` grid with cols = ceil(sqrt(N)) and rows filled row by
// row from top-left. Extra rooms in the last row form an "L" naturally.
//
// Examples:
//   4 rooms → 2×2 square
//   5 rooms → 3+2 rows (L-shape)
//   6 rooms → 3×2 rectangle
//   7 rooms → 3+3+1 (T/staircase)
//   9 rooms → 3×3 square
//
// Anchor rooms (kitchen/living/bedroom) go first so they land at the
// most visible top-left cell. This is a suggestion — the user may
// completely rearrange in Twin Editor.
// -----------------------------------------------------------------------
export function autoLayout(rooms: Room[]): HouseLayoutPlacement[] {
  if (!rooms || rooms.length === 0) return [];

  const anchorOrder: CanonicalRoom[] = [
    'living_room', 'kitchen', 'bedroom', 'bathroom',
    'office', 'laundry', 'garage', 'garden', 'balcony',
  ];
  const sorted = [...rooms].sort((a, b) => {
    const ai = anchorOrder.indexOf(canonicalRoom(a.key || a.name));
    const bi = anchorOrder.indexOf(canonicalRoom(b.key || b.name));
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });

  const n = sorted.length;
  // Slightly wider than tall — a 3×2 rectangle for 6 rooms reads better
  // in isometric than a tall 2×3. Bias to wider by using ceil(sqrt).
  const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
  const placements: HouseLayoutPlacement[] = [];
  for (let i = 0; i < n; i++) {
    placements.push({
      room_id: sorted[i].id,
      gx: i % cols,
      gy: Math.floor(i / cols),
      w: 1, h: 1,
      rotation: 0,
    });
  }
  return placements;
}

// -----------------------------------------------------------------------
// reconcileLayout — merge stored placements with the current room list.
//
// Contract:
//   • Rooms already placed by the user are NEVER moved. Their gx/gy is
//     the source of truth after the first manual save.
//   • Missing rooms (freshly created) are appended to the FIRST free
//     cell ADJACENT (4-neighbor) to the existing silhouette, discovered
//     via BFS around the existing placements. This preserves the
//     compact feel without re-packing anything the user set.
//   • Legacy w/h values are normalized to 1×1 to match the renderer.
// -----------------------------------------------------------------------
export function reconcileLayout(
  rooms: Room[],
  saved: HouseLayoutPlacement[] | undefined | null,
): HouseLayoutPlacement[] {
  const byId = new Map(rooms.map(r => [r.id, r] as const));
  // Sanitize: drop any orphan (room deleted) AND any placement with
  // negative coordinates. Historically the backend model tolerated
  // `gx<0/gy<0` and a few legacy DB rows have such rows. We now treat
  // those rooms as "missing" so BFS below re-slots them into the
  // visible grid quadrant. Non-numeric / NaN coords are also rejected.
  let kept = (saved ?? []).filter(p => {
    if (!byId.has(p.room_id)) return false;
    if (!Number.isFinite(p.gx) || !Number.isFinite(p.gy)) return false;
    if (p.gx < 0 || p.gy < 0) return false;
    return true;
  });

  // ── Legacy migration ─────────────────────────────────────────────
  // Layouts saved before the 1-cell-per-room paradigm stored w=2, h=2
  // and spaced coordinates on a stride-of-2 grid (0, 2, 4…). Detect
  // that shape and normalize coordinates down to a compact 1-cell
  // packing so the silhouette becomes adjacent again — no user data
  // is lost because the relative order/adjacency is preserved.
  const isLegacy = kept.some(p => (p.w ?? 1) > 1 || (p.h ?? 1) > 1);
  if (isLegacy) {
    const stride = 2;
    kept = kept.map(p => ({
      ...p,
      gx: Math.round(p.gx / stride),
      gy: Math.round(p.gy / stride),
      w: 1, h: 1,
    }));
    // Resolve any collisions introduced by rounding: if two rooms
    // collapse to the same cell, nudge the later one to the first
    // free adjacent slot.
    const seen = new Map<string, string>();
    for (let i = 0; i < kept.length; i++) {
      const key = `${kept[i].gx},${kept[i].gy}`;
      if (seen.has(key)) {
        const occupied = new Set(kept.slice(0, i).map(k => `${k.gx},${k.gy}`));
        const q: Array<[number, number]> = [[kept[i].gx, kept[i].gy]];
        const visited = new Set<string>();
        while (q.length) {
          const [x, y] = q.shift()!;
          const k2 = `${x},${y}`;
          if (visited.has(k2)) continue;
          visited.add(k2);
          if (!occupied.has(k2) && k2 !== key) {
            kept[i] = { ...kept[i], gx: x, gy: y };
            break;
          }
          q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
        }
      }
      seen.set(`${kept[i].gx},${kept[i].gy}`, kept[i].room_id);
    }
  } else {
    kept = kept.map(p => ({ ...p, w: 1, h: 1 }));
  }

  const placedIds = new Set(kept.map(p => p.room_id));
  const missing = rooms.filter(r => !placedIds.has(r.id));
  if (missing.length === 0) return kept;

  // If nothing is placed yet, fall back to a full auto-compact layout
  // for the missing rooms (which is all rooms).
  if (kept.length === 0) return autoLayout(rooms);

  // BFS frontier: cells adjacent to existing silhouette.
  const occupied = new Set(kept.map(p => `${p.gx},${p.gy}`));
  const out = [...kept];
  const neighbours: Array<[number, number]> = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
  ];

  for (const r of missing) {
    const frontier: Array<{ gx: number; gy: number; score: number }> = [];
    for (const key of occupied) {
      const [ox, oy] = key.split(',').map(Number);
      for (const [dx, dy] of neighbours) {
        const cx = ox + dx;
        const cy = oy + dy;
        const ck = `${cx},${cy}`;
        if (occupied.has(ck)) continue;
        let filled = 0;
        for (const [ndx, ndy] of neighbours) {
          if (occupied.has(`${cx + ndx},${cy + ndy}`)) filled += 1;
        }
        frontier.push({ gx: cx, gy: cy, score: filled });
      }
    }
    frontier.sort((a, b) => (b.score - a.score) || ((a.gx + a.gy) - (b.gx + b.gy)));
    const target = frontier[0] ?? { gx: 0, gy: 0 };
    out.push({
      room_id: r.id,
      gx: target.gx, gy: target.gy,
      w: 1, h: 1,
      rotation: 0,
    });
    occupied.add(`${target.gx},${target.gy}`);
  }

  return out;
}

// -----------------------------------------------------------------------
// Bounding box helpers.
// -----------------------------------------------------------------------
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
    // With 1×1 uniform footprints the exclusive edge is gx+1 / gy+1.
    maxX = Math.max(maxX, p.gx + 1);
    maxY = Math.max(maxY, p.gy + 1);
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
