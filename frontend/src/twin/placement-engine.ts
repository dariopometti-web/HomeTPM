/**
 * Pure placement engine for the Digital Twin composition.
 *
 * Zero dependencies → unit-testable directly with `node --experimental-strip-types`
 * (see /app/frontend/__tests__/houseLayout.reconcile.test.mjs).
 *
 * Contract: every placement returned satisfies
 *   0 <= gx <= 100
 *   0 <= gy <= 100
 *   w === 1, h === 1
 *   no two placements share the same (gx, gy)
 * — which mirrors the backend Pydantic HouseLayoutPlacement model.
 */

export interface Placement {
  room_id: string;
  gx: number;
  gy: number;
  w: number;
  h: number;
  rotation: number;
}

export const MAX_COORD = 100;

const NEIGHBOURS: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

const inBounds = (x: number, y: number): boolean =>
  x >= 0 && y >= 0 && x <= MAX_COORD && y <= MAX_COORD;

/** Spiral-scan from an anchor cell — returns the first free in-bounds cell. */
export function spiralFreeCell(
  anchorX: number,
  anchorY: number,
  occupied: Set<string>,
): { gx: number; gy: number } {
  const cx = Math.max(0, Math.min(MAX_COORD, Math.round(anchorX)));
  const cy = Math.max(0, Math.min(MAX_COORD, Math.round(anchorY)));
  if (inBounds(cx, cy) && !occupied.has(`${cx},${cy}`)) return { gx: cx, gy: cy };
  for (let r = 1; r <= MAX_COORD; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (const dy of [-r, r]) {
        const x = cx + dx, y = cy + dy;
        if (inBounds(x, y) && !occupied.has(`${x},${y}`)) return { gx: x, gy: y };
      }
    }
    for (let dy = -r + 1; dy <= r - 1; dy++) {
      for (const dx of [-r, r]) {
        const x = cx + dx, y = cy + dy;
        if (inBounds(x, y) && !occupied.has(`${x},${y}`)) return { gx: x, gy: y };
      }
    }
  }
  return { gx: 0, gy: 0 };
}

/**
 * Place `missing` rooms adjacent to the existing silhouette (BFS frontier),
 * falling back to a spiral scan when no valid frontier cell exists.
 *
 * Every returned placement is in-bounds and non-overlapping with `kept`
 * OR with any previously placed missing room.
 */
export function placeMissingRooms(
  kept: Placement[],
  missing: { id: string }[],
): Placement[] {
  const occupied = new Set(kept.map(p => `${p.gx},${p.gy}`));
  const out = [...kept];

  // Centroid of the current silhouette — anchor for the spiral fallback.
  const centroid = kept.length > 0
    ? {
        x: kept.reduce((s, p) => s + p.gx, 0) / kept.length,
        y: kept.reduce((s, p) => s + p.gy, 0) / kept.length,
      }
    : { x: 0, y: 0 };

  for (const r of missing) {
    const frontier: { gx: number; gy: number; score: number }[] = [];
    for (const key of occupied) {
      const [ox, oy] = key.split(',').map(Number);
      for (const [dx, dy] of NEIGHBOURS) {
        const cx = ox + dx;
        const cy = oy + dy;
        if (!inBounds(cx, cy)) continue;
        const ck = `${cx},${cy}`;
        if (occupied.has(ck)) continue;
        let filled = 0;
        for (const [ndx, ndy] of NEIGHBOURS) {
          if (occupied.has(`${cx + ndx},${cy + ndy}`)) filled += 1;
        }
        frontier.push({ gx: cx, gy: cy, score: filled });
      }
    }
    frontier.sort((a, b) => (b.score - a.score) || ((a.gx + a.gy) - (b.gx + b.gy)));
    const target = frontier[0] ?? spiralFreeCell(centroid.x, centroid.y, occupied);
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

/** Runtime guard: assert a placement array is valid. Returns list of errors. */
export function validatePlacements(list: Placement[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const p of list) {
    if (!Number.isInteger(p.gx) || !Number.isInteger(p.gy)) {
      errors.push(`non-integer coord ${p.room_id}@${p.gx},${p.gy}`);
    }
    if (p.gx < 0 || p.gy < 0) errors.push(`negative coord ${p.room_id}@${p.gx},${p.gy}`);
    if (p.gx > MAX_COORD || p.gy > MAX_COORD) errors.push(`out-of-range ${p.room_id}@${p.gx},${p.gy}`);
    if (p.w !== 1 || p.h !== 1) errors.push(`non-unit footprint ${p.room_id} w=${p.w} h=${p.h}`);
    const k = `${p.gx},${p.gy}`;
    if (seen.has(k)) errors.push(`overlap at ${k}`);
    seen.add(k);
  }
  return errors;
}

/** Sanitise a placement so it always satisfies the backend contract. */
export function sanitisePlacement(p: Placement): Placement {
  return {
    room_id: p.room_id,
    gx: Math.max(0, Math.min(MAX_COORD, Math.round(p.gx))),
    gy: Math.max(0, Math.min(MAX_COORD, Math.round(p.gy))),
    w: 1, h: 1,
    rotation: [0, 90, 180, 270].includes(p.rotation) ? p.rotation : 0,
  };
}
