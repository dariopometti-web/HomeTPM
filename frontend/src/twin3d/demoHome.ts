/**
 * Demo house — HomeConfiguration statica per POC Digital Twin V2.
 *
 * Layout (world-space, vista dall'alto):
 *
 *   Z↑
 *   │
 *   │   ┌──────────────┬─────────┐
 *   │   │  BEDROOM     │ BATH    │
 *   │   │  3.6×3.0     │ 2.2×2.6 │
 *   │   │              │         │
 *   │   ├──────────────┼─────────┤
 *   │   │              │         │
 *   │   │  KITCHEN     │ LIVING  │
 *   │   │  4.4×3.2     │ 3.6×3.8 │
 *   │   └──────────────┴─────────┘
 *   │                                          → X
 *
 * Le stanze sono adiacenti. Il footprint casa: ~6.0 × 6.5m.
 */
import { kitchenTemplate, livingRoomTemplate, bedroomTemplate, bathroomTemplate } from './templates';
import type { HomeConfiguration, InstancePlacement } from './types';

const KITCHEN = { roomId: 'kitchen_1', w: 4.4, l: 3.2, x: -1.1, z: 1.6, h: 2.6 };
const LIVING = { roomId: 'living_1', w: 3.6, l: 3.2, x: 2.9, z: 1.6, h: 2.6 };
const BEDROOM = { roomId: 'bedroom_1', w: 4.4, l: 3.0, x: -1.1, z: -1.5, h: 2.6 };
const BATH = { roomId: 'bath_1', w: 3.6, l: 3.0, x: 2.9, z: -1.5, h: 2.6 };

function all(): InstancePlacement[] {
  return [
    ...kitchenTemplate(KITCHEN.roomId, KITCHEN.w, KITCHEN.l),
    ...livingRoomTemplate(LIVING.roomId, LIVING.w, LIVING.l),
    ...bedroomTemplate(BEDROOM.roomId, BEDROOM.w, BEDROOM.l),
    ...bathroomTemplate(BATH.roomId, BATH.w, BATH.l),
  ];
}

export const DEMO_HOME: HomeConfiguration = {
  homeId: 'demo_home_v2',
  version: 1,
  label: 'Casa Demo',
  floors: [{ floorId: 'gf', level: 0, label: 'Piano Terra', baseY: 0 }],
  rooms: [
    { roomId: KITCHEN.roomId, type: 'kitchen', floorId: 'gf', x: KITCHEN.x, z: KITCHEN.z, rotationY: 0, width: KITCHEN.w, length: KITCHEN.l, height: KITCHEN.h, label: 'Cucina', color: '#2E4739' },
    { roomId: LIVING.roomId, type: 'living_room', floorId: 'gf', x: LIVING.x, z: LIVING.z, rotationY: 0, width: LIVING.w, length: LIVING.l, height: LIVING.h, label: 'Soggiorno', color: '#4E6E68' },
    { roomId: BEDROOM.roomId, type: 'bedroom', floorId: 'gf', x: BEDROOM.x, z: BEDROOM.z, rotationY: 0, width: BEDROOM.w, length: BEDROOM.l, height: BEDROOM.h, label: 'Camera Matrimoniale', color: '#6E5C8A' },
    { roomId: BATH.roomId, type: 'bathroom', floorId: 'gf', x: BATH.x, z: BATH.z, rotationY: 0, width: BATH.w, length: BATH.l, height: BATH.h, label: 'Bagno', color: '#4A7B99' },
  ],
  structural: [],
  instances: all(),
};

// Home footprint helper (per framing camera overview)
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
