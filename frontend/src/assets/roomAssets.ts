import { ImageSourcePropType } from 'react-native';

// -----------------------------------------------------------------------
// House Object System — asset resolver.
//
// All 9 rooms + hero ambient are shipped as WebP assets produced by
// nano banana with a locked style prompt. This module is the ONLY place
// in the app that knows about the file names — every screen must go
// through here.
//
// Normalises whatever the backend calls the room (r.key or r.name in
// various languages) into one of the canonical keys we have art for.
// -----------------------------------------------------------------------

export type CanonicalRoom =
  | 'kitchen' | 'living_room' | 'bedroom' | 'bathroom'
  | 'laundry' | 'garage' | 'garden' | 'balcony' | 'office';

export type RoomAssetScale = 'micro' | 'large';

// Static requires so Metro can bundle them.
// NOTE: The `_large.webp` originals shipped by nano banana embed a
// checkerboard/gray rasterized background because the source model
// couldn't produce true alpha. The `_iso.webp` variants are the
// alpha-extracted versions (RGBA, tightly cropped to opaque bounds)
// used everywhere in the app — including the room-detail hero — so
// the room floats on the app surface with no bounding-box residue.
// The room CONTENT is identical: only the transparent margin was
// promoted from baked gray to a real alpha channel.
const MICRO: Record<CanonicalRoom, ImageSourcePropType> = {
  kitchen:     require('@/assets/rooms_iso/kitchen_iso.webp'),
  living_room: require('@/assets/rooms_iso/living_room_iso.webp'),
  bedroom:     require('@/assets/rooms_iso/bedroom_iso.webp'),
  bathroom:    require('@/assets/rooms_iso/bathroom_iso.webp'),
  laundry:     require('@/assets/rooms_iso/laundry_iso.webp'),
  garage:      require('@/assets/rooms_iso/garage_iso.webp'),
  garden:      require('@/assets/rooms_iso/garden_iso.webp'),
  balcony:     require('@/assets/rooms_iso/balcony_iso.webp'),
  office:      require('@/assets/rooms_iso/office_iso.webp'),
};
const LARGE: Record<CanonicalRoom, ImageSourcePropType> = {
  kitchen:     require('@/assets/rooms_iso/kitchen_iso.webp'),
  living_room: require('@/assets/rooms_iso/living_room_iso.webp'),
  bedroom:     require('@/assets/rooms_iso/bedroom_iso.webp'),
  bathroom:    require('@/assets/rooms_iso/bathroom_iso.webp'),
  laundry:     require('@/assets/rooms_iso/laundry_iso.webp'),
  garage:      require('@/assets/rooms_iso/garage_iso.webp'),
  garden:      require('@/assets/rooms_iso/garden_iso.webp'),
  balcony:     require('@/assets/rooms_iso/balcony_iso.webp'),
  office:      require('@/assets/rooms_iso/office_iso.webp'),
};

export const HERO_AMBIENT: ImageSourcePropType =
  require('@/assets/rooms/_hero_ambient_large.webp');

// Ordered list — used by HouseTwin when arranging tiles.
export const CANONICAL_ROOMS: CanonicalRoom[] = [
  'kitchen', 'living_room', 'bedroom', 'bathroom',
  'laundry', 'office', 'garage', 'garden', 'balcony',
];

/**
 * Normalise any backend room descriptor (key or localised name) to one of
 * the 9 canonical keys. Falls back to 'living_room' — the most generic
 * indoor scene we have art for.
 */
export function canonicalRoom(input?: string | null): CanonicalRoom {
  const s = String(input || '').toLowerCase();
  if (!s) return 'living_room';
  if (s.includes('kitchen') || s.includes('cucina') || s.includes('cuisine') || s.includes('küche') || s.includes('cocina')) return 'kitchen';
  if (s.includes('dining') || s.includes('sala da pranzo') || s.includes('comedor') || s.includes('salle à manger') || s.includes('esszimmer')) return 'kitchen';
  if (s.includes('living') || s.includes('soggiorno') || s.includes('salón') || s.includes('salon') || s.includes('lounge') || s.includes('wohnzimmer')) return 'living_room';
  if (s.includes('entryway') || s.includes('entrata') || s.includes('ingresso') || s.includes('vestíbulo') || s.includes('entrée') || s.includes('flur')) return 'living_room';
  if (s.includes('bedroom') || s.includes('camera') || s.includes('dormitorio') || s.includes('chambre') || s.includes('schlaf')) return 'bedroom';
  if (s.includes('bath') || s.includes('bagno') || s.includes('baño') || s.includes('bad') || s.includes('salle de bain')) return 'bathroom';
  if (s.includes('laundry') || s.includes('lavan') || s.includes('wäsch')) return 'laundry';
  if (s.includes('garage') || s.includes('garaje')) return 'garage';
  if (s.includes('cellar') || s.includes('cantina') || s.includes('bodega') || s.includes('cave') || s.includes('keller')) return 'garage';
  if (s.includes('attic') || s.includes('soffitta') || s.includes('desván') || s.includes('grenier') || s.includes('dachboden')) return 'garage';
  if (s.includes('storage') || s.includes('ripostiglio') || s.includes('trastero') || s.includes('rangement') || s.includes('abstellraum')) return 'garage';
  if (s.includes('garden') || s.includes('giardino') || s.includes('jardin') || s.includes('jardín') || s.includes('garten')) return 'garden';
  if (s.includes('terrace') || s.includes('terrazz') || s.includes('terraza') || s.includes('terrasse')) return 'balcony';
  if (s.includes('balcony') || s.includes('balcone') || s.includes('balcón') || s.includes('balkon') || s.includes('varanda')) return 'balcony';
  if (s.includes('office') || s.includes('ufficio') || s.includes('studio') || s.includes('bureau') || s.includes('büro') || s.includes('escritorio')) return 'office';
  return 'living_room';
}

/**
 * Get the appropriate raster image for a given room key at the requested
 * detail scale. Never throws — always returns a usable asset.
 */
export function roomAsset(input: string | null | undefined, scale: RoomAssetScale): ImageSourcePropType {
  const key = canonicalRoom(input);
  return scale === 'micro' ? MICRO[key] : LARGE[key];
}
