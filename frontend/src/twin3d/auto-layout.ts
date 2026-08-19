/**
 * Auto-layout: pack UserRoom[] into a valid grid disposition floor by floor.
 * Simple row-packing algorithm (no complex bin-packing needed for MVP).
 * Uses each preset's shellWidth/shellLength so rooms don't overlap.
 */
import type { UserRoom } from './home-config-storage';
import { ROOM_PRESETS } from './editor/room-preset-registry';
import type { RoomPlacement } from './types';

const FLOOR_STRIDE_Z = 20; // meters of Z offset per floor (visual separation)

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
    const list = byFloor.get(f)!;
    let cursorX = 0, rowZ = 0, rowMaxDepth = 0;
    const ROW_WIDTH_MAX = 20;
    for (const ur of list) {
      const p = ROOM_PRESETS[ur.presetId];
      if (!p) continue;
      const w = p.shellWidth;
      const d = p.shellLength;
      if (cursorX + w > ROW_WIDTH_MAX && cursorX > 0) {
        // wrap to next row
        rowZ += rowMaxDepth + 0.5;
        cursorX = 0;
        rowMaxDepth = 0;
      }
      out.push({
        roomId: ur.roomId,
        label: ur.displayName,
        type: p.roomType as any,
        x: cursorX + w / 2,
        z: (f * FLOOR_STRIDE_Z) + rowZ + d / 2,
        rotationY: 0,
        width: w,
        length: d,
        height: 2.70,
      } as RoomPlacement);
      cursorX += w + 0.5;
      if (d > rowMaxDepth) rowMaxDepth = d;
    }
  }
  return out;
}
