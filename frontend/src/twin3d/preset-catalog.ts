/**
 * Groups the 33 registry presets by user-friendly category for pickers.
 * The category is derived from `roomType` — no hardcoded preset lists so
 * new presets added to the registry appear automatically.
 */
import { ROOM_PRESETS, type RoomPresetDef } from './editor/room-preset-registry';
import type { RoomType } from './types';

export interface PresetCategory {
  key: string;
  label: string;            // Italian, user-facing
  icon: string;             // Ionicons name
  roomTypes: RoomType[];    // which registry roomType(s) map here
}

export const CATEGORIES: PresetCategory[] = [
  { key: 'kitchen',   label: 'Cucina',              icon: 'restaurant-outline',    roomTypes: ['kitchen'] },
  { key: 'living',    label: 'Soggiorno',           icon: 'tv-outline',            roomTypes: ['living_room'] },
  { key: 'dining',    label: 'Sala Pranzo',         icon: 'wine-outline',          roomTypes: ['dining_room'] },
  { key: 'bedroom',   label: 'Camera Matrimoniale', icon: 'bed-outline',           roomTypes: ['bedroom'] },
  { key: 'kids',      label: 'Camera Bambini',      icon: 'happy-outline',         roomTypes: ['kids_room_boy', 'kids_room_girl', 'kids_room'] as RoomType[] },
  { key: 'bathroom',  label: 'Bagno',               icon: 'water-outline',         roomTypes: ['bathroom'] },
  { key: 'office',    label: 'Studio',              icon: 'briefcase-outline',     roomTypes: ['office', 'study'] },
  { key: 'laundry',   label: 'Lavanderia',          icon: 'shirt-outline',         roomTypes: ['laundry'] },
  { key: 'foyer',     label: 'Ingresso',            icon: 'enter-outline',         roomTypes: ['entry'] },
  { key: 'storage',   label: 'Ripostiglio',         icon: 'archive-outline',       roomTypes: ['storage'] },
  { key: 'garage',    label: 'Garage',              icon: 'car-outline',           roomTypes: ['garage'] },
  { key: 'balcony',   label: 'Balcone',             icon: 'partly-sunny-outline',  roomTypes: ['balcony'] },
  { key: 'terrace',   label: 'Terrazzo',            icon: 'sunny-outline',         roomTypes: ['terrace'] },
  { key: 'garden',    label: 'Giardino',            icon: 'leaf-outline',          roomTypes: ['garden', 'pool_area'] },
];

export function presetsForCategory(cat: PresetCategory): RoomPresetDef[] {
  return Object.values(ROOM_PRESETS).filter((p) => cat.roomTypes.includes(p.roomType));
}

export function findCategoryByPresetId(presetId: string): PresetCategory | undefined {
  const preset = ROOM_PRESETS[presetId];
  if (!preset) return undefined;
  return CATEGORIES.find((c) => c.roomTypes.includes(preset.roomType));
}
