/**
 * Demo house — HomeConfiguration statica.
 *
 * Layout compatto 2×3 con 4 stanze principali + 3 placeholder per validare
 * il sistema di pareti tra stanze in Home Overview:
 *
 *   Z↑
 *   │  ┌──────┬─────────┐
 *   │  │ CAMB │ STUDIO  │      ← placeholder (per test walls)
 *   │  ├──────┴─────────┤
 *   │  │ CUCINA │ LIV   │
 *   │  ├────────┼───────┤
 *   │  │ CAMERA │ BAGNO │
 *   │  ├────────┴───────┤
 *   │  │  ENTRY (place) │
 *   │  └────────────────┘
 *                      → X
 */
import { kitchenTemplate, livingRoomTemplate, bedroomTemplate, bathroomTemplate } from './templates';
import type { HomeConfiguration, InstancePlacement, RoomPlacement } from './types';

const KITCHEN = { roomId: 'kitchen_1', w: 4.4, l: 3.2, x: -1.1, z: 1.6, h: 2.7 };
const LIVING = { roomId: 'living_1', w: 3.6, l: 3.2, x: 2.9, z: 1.6, h: 2.7 };
const BEDROOM = { roomId: 'bedroom_1', w: 4.4, l: 3.0, x: -1.1, z: -1.5, h: 2.7 };
const BATH = { roomId: 'bath_1', w: 3.6, l: 3.0, x: 2.9, z: -1.5, h: 2.7 };
// Placeholder rooms (vuote — servono per validare walls tra stanze in overview)
const KIDS_PL = { roomId: 'kids_pl', w: 3.4, l: 2.6, x: -1.6, z: 4.5, h: 2.7, type: 'kids_room_boy' as const, label: 'Cameretta' };
const STUDIO_PL = { roomId: 'studio_pl', w: 3.6, l: 2.6, x: 2.9, z: 4.5, h: 2.7, type: 'office' as const, label: 'Studio' };
const ENTRY_PL = { roomId: 'entry_pl', w: 8.0, l: 1.8, x: 0.9, z: -3.9, h: 2.7, type: 'entry' as const, label: 'Ingresso' };

function all(): InstancePlacement[] {
  return [
    ...kitchenTemplate(KITCHEN.roomId, KITCHEN.w, KITCHEN.l),
    ...livingRoomTemplate(LIVING.roomId, LIVING.w, LIVING.l),
    ...bedroomTemplate(BEDROOM.roomId, BEDROOM.w, BEDROOM.l),
    ...bathroomTemplate(BATH.roomId, BATH.w, BATH.l),
  ];
}

const rooms: RoomPlacement[] = [
  { roomId: KITCHEN.roomId, type: 'kitchen', floorId: 'gf', x: KITCHEN.x, z: KITCHEN.z, rotationY: 0, width: KITCHEN.w, length: KITCHEN.l, height: KITCHEN.h, label: 'Cucina', color: '#2E4739' },
  { roomId: LIVING.roomId, type: 'living_room', floorId: 'gf', x: LIVING.x, z: LIVING.z, rotationY: 0, width: LIVING.w, length: LIVING.l, height: LIVING.h, label: 'Soggiorno', color: '#4E6E68' },
  { roomId: BEDROOM.roomId, type: 'bedroom', floorId: 'gf', x: BEDROOM.x, z: BEDROOM.z, rotationY: 0, width: BEDROOM.w, length: BEDROOM.l, height: BEDROOM.h, label: 'Camera Matrimoniale', color: '#6E5C8A' },
  { roomId: BATH.roomId, type: 'bathroom', floorId: 'gf', x: BATH.x, z: BATH.z, rotationY: 0, width: BATH.w, length: BATH.l, height: BATH.h, label: 'Bagno', color: '#4A7B99' },
  { roomId: KIDS_PL.roomId, type: KIDS_PL.type, floorId: 'gf', x: KIDS_PL.x, z: KIDS_PL.z, rotationY: 0, width: KIDS_PL.w, length: KIDS_PL.l, height: KIDS_PL.h, label: KIDS_PL.label, color: '#B57F82' },
  { roomId: STUDIO_PL.roomId, type: STUDIO_PL.type, floorId: 'gf', x: STUDIO_PL.x, z: STUDIO_PL.z, rotationY: 0, width: STUDIO_PL.w, length: STUDIO_PL.l, height: STUDIO_PL.h, label: STUDIO_PL.label, color: '#8F7A5A' },
  { roomId: ENTRY_PL.roomId, type: ENTRY_PL.type, floorId: 'gf', x: ENTRY_PL.x, z: ENTRY_PL.z, rotationY: 0, width: ENTRY_PL.w, length: ENTRY_PL.l, height: ENTRY_PL.h, label: ENTRY_PL.label, color: '#7A8798' },
];

export const DEMO_HOME: HomeConfiguration = {
  homeId: 'demo_home_v3',
  version: 3,
  label: 'Casa Demo',
  floors: [{ floorId: 'gf', level: 0, label: 'Piano Terra', baseY: 0 }],
  rooms,
  structural: [],
  instances: all(),
};

export function homeBounds(cfg: HomeConfiguration) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const r of cfg.rooms) {
    const w2 = r.width / 2, l2 = r.length / 2;
    minX = Math.min(minX, r.x - w2);
    maxX = Math.max(maxX, r.x + w2);
    minZ = Math.min(minZ, r.z - l2);
    maxZ = Math.max(maxZ, r.z + l2);
  }
  return { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, w: maxX - minX, l: maxZ - minZ };
}
