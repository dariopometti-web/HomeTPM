/**
 * Auto-layout: pack UserRoom[] into a valid grid disposition floor by floor.
 *
 * S4 update: each floor is laid out around its OWN origin (0,0). The
 * `floor` field on RoomPlacement carries the vertical index; the editor
 * shows one floor at a time so no Z-stride offset is required.
 */
import type { UserRoom } from './home-config-storage';
import { ROOM_PRESETS } from './editor/room-preset-registry';
import type { RoomPlacement } from './types';

function layoutOneFloor(list: UserRoom[], floorIdx: number): RoomPlacement[] {
  // Row packing around origin (0, 0)
  const items = list
    .map((ur) => ({ ur, preset: ROOM_PRESETS[ur.presetId] }))
    .filter((x) => x.preset);
  if (items.length === 0) return [];

  const ROW_WIDTH_MAX = 20;
  // First pass: build rows so we can then center them.
  const rows: { items: { ur: UserRoom; preset: any }[]; width: number; depth: number }[] = [];
  let cur = { items: [] as any[], width: 0, depth: 0 };
  for (const it of items) {
    const w = it.preset.suggestedFootprintWidth;
    if (cur.width + w > ROW_WIDTH_MAX && cur.width > 0) {
      rows.push(cur);
      cur = { items: [], width: 0, depth: 0 };
    }
    cur.items.push(it);
    cur.width += w + 0.5;
    if (it.preset.suggestedFootprintLength > cur.depth) cur.depth = it.preset.suggestedFootprintLength;
  }
  if (cur.items.length > 0) rows.push(cur);

  // Compute total footprint to center around origin.
  const totalDepth = rows.reduce((a, r) => a + r.depth + 0.5, -0.5);
  let rowZ = -totalDepth / 2;
  const out: RoomPlacement[] = [];
  for (const row of rows) {
    let cursorX = -row.width / 2;
    for (const { ur, preset } of row.items) {
      const w = preset.suggestedFootprintWidth;
      const d = preset.suggestedFootprintLength;
      out.push({
        roomId: ur.roomId,
        label: ur.displayName,
        type: preset.roomType,
        floor: floorIdx,
        x: cursorX + w / 2,
        z: rowZ + d / 2,
        rotationY: 0,
        // BLOCK 2 · onboarding auto-layout seeds width/length from the
        // *suggested* footprint. After creation, `footprint` is authoritative.
        width: w,
        length: d,
        height: 2.70,
        footprint: { kind: 'rect' as const, width: w, length: d },
      });
      cursorX += w + 0.5;
    }
    rowZ += row.depth + 0.5;
  }
  return out;
}

export function autoLayout(rooms: UserRoom[]): RoomPlacement[] {
  const byFloor = new Map<number, UserRoom[]>();
  for (const r of rooms) {
    const list = byFloor.get(r.floor) ?? [];
    list.push(r);
    byFloor.set(r.floor, list);
  }
  const out: RoomPlacement[] = [];
  const floors = [...byFloor.keys()].sort((a, b) => a - b);
  for (const f of floors) {
    out.push(...layoutOneFloor(byFloor.get(f)!, f));
  }
  return out;
}
