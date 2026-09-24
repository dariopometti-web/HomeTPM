import { ImageSourcePropType } from 'react-native';

// -----------------------------------------------------------------------
// House type Hero images — 2026 pivot from Digital Twin.
//
// Each entry maps a `HouseType` slug to a STATIC image that is bundled
// with the app and displayed on the "La tua casa" tab. The image is
// PURELY DECORATIVE / emotional: it does NOT represent the user's real
// floor plan. Real house data (rooms, appliances, tasks, consumables,
// maintenance) is stored separately and drives all business logic.
//
// The bundled files under /assets/heroes/ are currently PLACEHOLDERS —
// they will be replaced with editorial illustrations provided by the
// product team. Placeholder size ≈ 15 KB each, total < 150 KB.
// -----------------------------------------------------------------------

export type HouseType =
  | 'monolocale'
  | 'bilocale'
  | 'trilocale'
  | 'quadrilocale'
  | 'casa'
  | 'villa'
  | 'villa_giardino'
  | 'villa_piscina';

export const HOUSE_TYPES: HouseType[] = [
  'monolocale',
  'bilocale',
  'trilocale',
  'quadrilocale',
  'casa',
  'villa',
  'villa_giardino',
  'villa_piscina',
];

// Static requires so Metro bundles them at build time.
const HOUSE_HERO: Record<HouseType, ImageSourcePropType> = {
  monolocale:      require('@/assets/heroes/monolocale.webp'),
  bilocale:        require('@/assets/heroes/bilocale.webp'),
  trilocale:       require('@/assets/heroes/trilocale.webp'),
  quadrilocale:    require('@/assets/heroes/quadrilocale.webp'),
  casa:            require('@/assets/heroes/casa.webp'),
  villa:           require('@/assets/heroes/villa.webp'),
  villa_giardino:  require('@/assets/heroes/villa_giardino.webp'),
  villa_piscina:   require('@/assets/heroes/villa_piscina.webp'),
};

/**
 * Localised label for a house type. Kept minimal — the app's i18n system
 * (react-i18next) can override these via keys `house_type.<slug>`.
 */
export const HOUSE_TYPE_LABEL_IT: Record<HouseType, string> = {
  monolocale:     'Monolocale',
  bilocale:       'Bilocale',
  trilocale:      'Trilocale',
  quadrilocale:   'Quadrilocale',
  casa:           'Casa indipendente',
  villa:          'Villa',
  villa_giardino: 'Villa con giardino',
  villa_piscina:  'Villa con piscina',
};

export const HOUSE_TYPE_LABEL_EN: Record<HouseType, string> = {
  monolocale:     'Studio',
  bilocale:       '1-Bedroom Apartment',
  trilocale:      '2-Bedroom Apartment',
  quadrilocale:   '3-Bedroom Apartment',
  casa:           'Detached House',
  villa:          'Villa',
  villa_giardino: 'Villa with Garden',
  villa_piscina:  'Villa with Pool',
};

/** Normalise unknown/legacy values to a supported HouseType. */
export function normaliseHouseType(input?: string | null): HouseType | null {
  if (!input) return null;
  const s = String(input).toLowerCase().trim();
  if ((HOUSE_TYPES as string[]).includes(s)) return s as HouseType;
  return null;
}

/** Return the Hero image for a given house type, or null when unset. */
export function houseHero(type: HouseType | null | undefined): ImageSourcePropType | null {
  if (!type) return null;
  return HOUSE_HERO[type] ?? null;
}
