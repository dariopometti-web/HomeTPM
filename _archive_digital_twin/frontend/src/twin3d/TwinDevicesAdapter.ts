/**
 * TwinDevicesAdapter — real HomeTPM appliances → Twin V2 device markers.
 *
 * Bridges the production appliances API (`HomeTPM.appliances({ room_id })`)
 * to the shape expected by `DeviceMarker3D`, mapping HomeTPM `category_key`
 * strings to `DeviceType` values understood by `device-anchors.ts`.
 *
 * Also handles the "multiple devices in the same room" case: the anchor
 * registry provides one anchor per (preset, deviceType); when more than
 * one appliance of the same type exists, we lay them out along the anchor's
 * forward axis (small offsets) so their pills don't overlap.
 */
import type { Appliance } from '@/src/api';
import { HomeTPM } from '@/src/api';
import type { DeviceType, DeviceAnchor } from './device-anchors';
import type { UserDevice } from './user-devices';

// ── HomeTPM category_key → Twin DeviceType ─────────────────────────────
const CATEGORY_TO_DEVICE_TYPE: Record<string, DeviceType> = {
  fridge: 'fridge',
  refrigerator: 'fridge',
  oven: 'oven',
  cooktop: 'cooktop',
  stove: 'cooktop',
  dishwasher: 'dishwasher',
  sink: 'sink',
  microwave: 'microwave',
  coffee: 'coffee_machine',
  coffee_machine: 'coffee_machine',
  hood: 'hood',
  washer: 'washer',
  dryer: 'dryer',
  tv: 'tv',
  ac: 'ac',
  air_conditioner: 'ac',
  sofa: 'sofa',
  bed: 'bed',
  wardrobe: 'wardrobe',
  dresser: 'dresser',
  dining_table: 'dining_table',
  chandelier: 'chandelier',
  radiator: 'radiator',
  shower: 'shower',
  toilet: 'toilet',
  boiler: 'boiler',
};

export function mapCategoryToDeviceType(categoryKey?: string | null): DeviceType | null {
  if (!categoryKey) return null;
  return CATEGORY_TO_DEVICE_TYPE[categoryKey.toLowerCase()] ?? null;
}

/**
 * Fetch appliances registered by the user for a given HomeTPM room ID,
 * mapped to the Twin V2 `UserDevice` shape.
 *
 * Returns [] on network / auth error so the Room View degrades gracefully
 * (an empty markers layer is preferable to a crash).
 */
export async function fetchAppliancesForRoom(homeTpmRoomId: string): Promise<UserDevice[]> {
  try {
    const list: Appliance[] = await HomeTPM.appliances(homeTpmRoomId);
    const out: UserDevice[] = [];
    for (const a of list) {
      const deviceType = mapCategoryToDeviceType(a.category_key);
      if (!deviceType) continue;
      out.push({
        id: a.id,
        deviceType,
        roomId: a.room_id ?? homeTpmRoomId,
        brand: a.brand ?? undefined,
        model: a.model ?? undefined,
        installDate: a.purchase_date ?? undefined,
        // The production Appliance schema doesn't yet expose maintenance/consumable
        // arrays in the same shape as the DEV mock. The marker doesn't NEED them —
        // we synthesize a benign "no urgency" record and rely on the Room View
        // details sheet (opened on tap) to fetch full data via /api/tasks etc.
        upcomingMaintenances: [],
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Given a list of anchors and a list of user devices, resolves the marker
 * positions in a way that avoids overlaps for the multi-device case.
 *
 * Rules:
 *   • For each anchor with matching deviceType, we take up to `maxPerAnchor`
 *     user devices (default 3) and offset them along the anchor's -Z axis
 *     with a 0.15m spacing so the pills sit next to each other, not on top.
 *   • Any user device without a matching anchor is dropped (no marker) —
 *     Room Detail sheet still lists it via the appliances API.
 *   • If duplicated deviceType exceeds capacity, remaining ones fall through
 *     to Room Detail without a 3D marker (safe fallback).
 */
export interface ResolvedMarker {
  device: UserDevice;
  anchor: DeviceAnchor;
}

export function resolveMarkers(
  anchors: DeviceAnchor[],
  devices: UserDevice[],
  maxPerAnchor = 3,
): ResolvedMarker[] {
  const out: ResolvedMarker[] = [];
  const remainingByType = new Map<DeviceType, UserDevice[]>();
  for (const d of devices) {
    const arr = remainingByType.get(d.deviceType) ?? [];
    arr.push(d);
    remainingByType.set(d.deviceType, arr);
  }
  for (const anchor of anchors) {
    const list = remainingByType.get(anchor.deviceType) ?? [];
    const take = Math.min(list.length, maxPerAnchor);
    for (let i = 0; i < take; i++) {
      const device = list[i];
      // Offset along -Z (world local) so pills stack next to each other.
      const offset = i * 0.18;
      out.push({
        device,
        anchor: {
          ...anchor,
          lz: anchor.lz + offset,
        },
      });
    }
    // Remove consumed devices so they don't get double-rendered by another
    // anchor of the same type (shouldn't happen in current registry, defensive).
    remainingByType.set(anchor.deviceType, list.slice(take));
  }
  return out;
}
