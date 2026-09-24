/**
 * Home Layout utilities — Digital Twin V2 (iter 52).
 *
 * Nessuna dipendenza React. Pura logica geometrica sui `RoomPlacement`
 * di `types.ts`. Coordinate su piano XZ (Y = up), tutte le dimensioni in metri.
 */
import type { RoomPlacement } from '../types';
import { getRoomFootprint } from '../types';

export const GRID_STEP = 0.5;   // snap grid (m)
export const EPSILON = 0.02;    // adjacency / overlap tolerance (m)

// AABB in world XZ (rooms are axis-aligned rectangles; rotationY is applied
// to the shell+preset for orientation, but shell footprint stays axis-aligned
// on the grid to keep collision detection deterministic — the assumption is
// that rooms always snap to a grid orthogonal to the world axes).
export interface AABB {
  minX: number; maxX: number; minZ: number; maxZ: number;
}

/**
 * Return the world-space axis-aligned bounding box for a room, taking
 * rotation into account. When rotationY is a multiple of PI/2 the AABB is
 * an exact bounding rectangle (no over-approximation).
 *
 * BLOCK 2 · Uses `getRoomFootprint(r)` so `Room.footprint` (v2 authoritative)
 * takes precedence over legacy `room.width/length` fields. Callers that mutate
 * only `footprint` will see the AABB update correctly.
 */
export function roomAABB(r: RoomPlacement): AABB {
  const fp = getRoomFootprint(r);
  const half = quarterTurns(r.rotationY);
  // Even quarter turns (0, ±180°) → footprint = width×length.
  // Odd quarter turns (±90°) → footprint swapped.
  const rotated = half % 2 === 1;
  const w = rotated ? fp.length : fp.width;
  const l = rotated ? fp.width : fp.length;
  return {
    minX: r.x - w / 2,
    maxX: r.x + w / 2,
    minZ: r.z - l / 2,
    maxZ: r.z + l / 2,
  };
}

function quarterTurns(rot: number): number {
  const q = Math.round(rot / (Math.PI / 2));
  return ((q % 4) + 4) % 4;
}

/** Snap value to grid step. */
export function snap(v: number, step = GRID_STEP): number {
  return Math.round(v / step) * step;
}

/** Snap a whole room's x/z to the grid; leaves dimensions/rotation untouched. */
export function snapRoom(r: RoomPlacement, step = GRID_STEP): RoomPlacement {
  return { ...r, x: snap(r.x, step), z: snap(r.z, step) };
}

/** True if two AABBs overlap by more than `eps` on both axes. */
export function aabbOverlaps(a: AABB, b: AABB, eps = EPSILON): boolean {
  const overlapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const overlapZ = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
  return overlapX > eps && overlapZ > eps;
}

export interface OverlapReport {
  roomId: string;
  otherId: string;
  areaM2: number;
}

/** Report each room pair (i<j) whose footprints overlap. */
export function findOverlaps(rooms: RoomPlacement[]): OverlapReport[] {
  const boxes = rooms.map((r) => ({ id: r.roomId, box: roomAABB(r) }));
  const out: OverlapReport[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].box, b = boxes[j].box;
      const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
      const oz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
      if (ox > EPSILON && oz > EPSILON) {
        out.push({ roomId: boxes[i].id, otherId: boxes[j].id, areaM2: +(ox * oz).toFixed(3) });
      }
    }
  }
  return out;
}

/** Return TRUE iff moving `candidate` to (x,z) would not create a hard overlap. */
export function isValidPlacement(
  candidate: RoomPlacement,
  others: RoomPlacement[]
): boolean {
  const box = roomAABB(candidate);
  for (const o of others) {
    if (o.roomId === candidate.roomId) continue;
    if (aabbOverlaps(box, roomAABB(o))) return false;
  }
  return true;
}

// ─── Shared wall detection ─────────────────────────────────────────────
// Each room has 4 world-space walls (N=-Z, S=+Z, W=-X, E=+X after AABB
// projection). Two rooms A and B share a wall when:
//   • Their AABBs touch along ONE axis (overlap on that axis ≤ eps),
//   • Their footprints overlap on the OTHER axis (segment length > eps).
// This is what allows a deterministic "skip drawing wall" strategy without
// z-fighting: only the LOWER-id room in the pair keeps the wall.

export type WallSide = 'N' | 'S' | 'W' | 'E';

export interface SharedWall {
  aRoomId: string;
  aSide: WallSide;
  bRoomId: string;
  bSide: WallSide;
  /** Length of shared segment (m). */
  segmentLen: number;
}

/** Deterministic shared-wall list; used by the renderer to skip duplicate walls. */
export function findSharedWalls(rooms: RoomPlacement[]): SharedWall[] {
  const boxes = rooms.map((r) => ({ id: r.roomId, box: roomAABB(r) }));
  const out: SharedWall[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const A = boxes[i].box, B = boxes[j].box;
      // X-adjacent: A.maxX ~= B.minX  →  A's east wall == B's west wall
      if (Math.abs(A.maxX - B.minX) <= EPSILON) {
        const segLen = Math.min(A.maxZ, B.maxZ) - Math.max(A.minZ, B.minZ);
        if (segLen > EPSILON) {
          out.push({ aRoomId: boxes[i].id, aSide: 'E', bRoomId: boxes[j].id, bSide: 'W', segmentLen: +segLen.toFixed(3) });
        }
      }
      // X-adjacent (other direction): A.minX ~= B.maxX
      if (Math.abs(A.minX - B.maxX) <= EPSILON) {
        const segLen = Math.min(A.maxZ, B.maxZ) - Math.max(A.minZ, B.minZ);
        if (segLen > EPSILON) {
          out.push({ aRoomId: boxes[i].id, aSide: 'W', bRoomId: boxes[j].id, bSide: 'E', segmentLen: +segLen.toFixed(3) });
        }
      }
      // Z-adjacent: A.maxZ ~= B.minZ  →  A's south wall == B's north wall
      if (Math.abs(A.maxZ - B.minZ) <= EPSILON) {
        const segLen = Math.min(A.maxX, B.maxX) - Math.max(A.minX, B.minX);
        if (segLen > EPSILON) {
          out.push({ aRoomId: boxes[i].id, aSide: 'S', bRoomId: boxes[j].id, bSide: 'N', segmentLen: +segLen.toFixed(3) });
        }
      }
      // Z-adjacent (other direction): A.minZ ~= B.maxZ
      if (Math.abs(A.minZ - B.maxZ) <= EPSILON) {
        const segLen = Math.min(A.maxX, B.maxX) - Math.max(A.minX, B.minX);
        if (segLen > EPSILON) {
          out.push({ aRoomId: boxes[i].id, aSide: 'N', bRoomId: boxes[j].id, bSide: 'S', segmentLen: +segLen.toFixed(3) });
        }
      }
    }
  }
  return out;
}

/**
 * For each room, return the SET of walls to skip (deterministic).
 * Rule: on any shared wall pair, the room with the LEXICOGRAPHICALLY LARGER
 * roomId skips its wall. The other keeps it. This produces exactly ONE wall
 * per shared boundary → no z-fighting, no double geometry.
 */
export function skipWalls(rooms: RoomPlacement[]): Map<string, Set<WallSide>> {
  const shared = findSharedWalls(rooms);
  const out = new Map<string, Set<WallSide>>();
  for (const r of rooms) out.set(r.roomId, new Set());
  for (const sw of shared) {
    const skipId = sw.aRoomId < sw.bRoomId ? sw.bRoomId : sw.aRoomId;
    const skipSide = skipId === sw.aRoomId ? sw.aSide : sw.bSide;
    out.get(skipId)!.add(skipSide);
  }
  return out;
}

// ─── Onboarding auto-layout ────────────────────────────────────────────
// Semplice ma sensato: preferiamo layout compatto (row/L-shape).
//   1..2 rooms → row lungo X
//   3        → row lungo X (o L se una molto piccola)
//   4..5     → griglia 2×⌈N/2⌉
//   6+       → griglia ceil(sqrt) × ceil(sqrt)
// Nessun tentativo di allineare gli assi rispetto a un ingresso o simili.

export interface PresetInput {
  presetId: string;
  roomType: RoomPlacement['type'];
  shellWidth: number;
  shellLength: number;
  label?: string;
  color?: string;
}

const ROOM_COLORS: Partial<Record<RoomPlacement['type'], string>> = {
  kitchen: '#2E4739',
  living_room: '#4E6E68',
  bedroom: '#6E5C8A',
  bedroom_single: '#7A6B96',
  kids_room_boy: '#4C7CA0',
  kids_room_girl: '#B57F82',
  kids_room: '#7A8798',
  bathroom: '#4A7B99',
  dining_room: '#8F7A5A',
  office: '#8F7A5A',
  study: '#8F7A5A',
  laundry: '#7A8FA0',
  entry: '#7A8798',
  storage: '#8A8878',
  garage: '#6E6C6A',
};

/**
 * Generate a compact, adjacent layout for a set of presets.
 * Returns a RoomPlacement[] with x,z centered around the origin.
 * All rooms are at rotationY = 0.
 */
export function generateOnboardingLayout(presets: PresetInput[]): RoomPlacement[] {
  if (presets.length === 0) return [];

  // Decide grid columns based on room count.
  const n = presets.length;
  let cols: number;
  if (n <= 2) cols = n;
  else if (n === 3) cols = 3;
  else if (n <= 5) cols = Math.ceil(n / 2);
  else cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);

  // Column X widths: max width of any preset assigned to that column.
  // Row Z lengths: max length among presets in that row.
  const colWidths: number[] = new Array(cols).fill(0);
  const rowLengths: number[] = new Array(rows).fill(0);
  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const p = presets[i];
    if (p.shellWidth > colWidths[c]) colWidths[c] = p.shellWidth;
    if (p.shellLength > rowLengths[r]) rowLengths[r] = p.shellLength;
  }

  // Cumulative offsets so each cell is placed at its cell center.
  const cumColX: number[] = [0];
  for (let c = 0; c < cols; c++) cumColX[c + 1] = cumColX[c] + colWidths[c];
  const cumRowZ: number[] = [0];
  for (let r = 0; r < rows; r++) cumRowZ[r + 1] = cumRowZ[r] + rowLengths[r];

  const totalW = cumColX[cols];
  const totalL = cumRowZ[rows];

  // Center home around origin.
  const originX = -totalW / 2;
  const originZ = -totalL / 2;

  const out: RoomPlacement[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const p = presets[i];
    const cellCenterX = originX + cumColX[c] + colWidths[c] / 2;
    const cellCenterZ = originZ + cumRowZ[r] + rowLengths[r] / 2;
    out.push({
      roomId: `room_${p.presetId}_${i}`,
      type: p.roomType,
      floorId: 'gf',
      x: snap(cellCenterX),
      z: snap(cellCenterZ),
      rotationY: 0,
      // BLOCK 2 · new rooms are seeded from the *suggested* footprint;
      // `footprint` becomes the authoritative field going forward.
      width: p.shellWidth,
      length: p.shellLength,
      height: 2.70,
      footprint: { kind: 'rect' as const, width: p.shellWidth, length: p.shellLength },
      label: p.label ?? p.presetId,
      color: p.color ?? ROOM_COLORS[p.roomType] ?? '#7A8798',
    });
  }
  // Snap-adjust so rooms are touching (compact) — shift each column start
  // relative to its neighbour. Because cells are sized on max width per
  // column, adjacent rooms already share x boundaries.
  return out;
}
