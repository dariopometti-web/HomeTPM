/**
 * Device Anchor Registry — Digital Twin V2 (iter 50)
 *
 * Coordinate LOCALI (m, Y=0 pavimento) di anchor points per DEVICE MARKER.
 */

/**
 * Standard architectural height (m). Used by RoomShell to enforce uniform
 * floor-to-ceiling height across ALL presets in a multi-room composition.
 * Individual GLB bbox.max.y does NOT modify this — RoomShell is source of truth.
 */
export const STANDARD_ROOM_HEIGHT = 2.70;

export type DeviceType =
  // Kitchen
  | 'fridge' | 'oven' | 'cooktop' | 'dishwasher' | 'sink'
  | 'microwave' | 'coffee_machine' | 'hood'
  // Living / Bedroom / Dining
  | 'tv' | 'ac' | 'sofa' | 'bed' | 'wardrobe' | 'dresser'
  | 'dining_table' | 'chandelier' | 'radiator'
  // Laundry
  | 'washer' | 'dryer'
  // Bathroom
  | 'shower' | 'toilet' | 'boiler';

export interface DeviceAnchor {
  deviceType: DeviceType;
  lx: number;
  ly: number;
  lz: number;
  confidence: 'high' | 'medium' | 'low';
  label: string;
}

export interface PresetAnchors {
  presetId: string;
  bbox: { min: [number, number, number]; max: [number, number, number] };
  anchors: DeviceAnchor[];
}

// ═══ kitchen_01 (L-shape complesso) ═══
const KITCHEN_01: PresetAnchors = {
  presetId: 'kitchen_01',
  bbox: { min: [-2.03, 0, -1.71], max: [2.03, 2.40, 1.71] },
  anchors: [
    { deviceType: 'cooktop',    lx: 0.34,  ly: 1.05, lz: 1.21,  confidence: 'medium', label: 'Piano cottura' },
    { deviceType: 'sink',       lx: -1.77, ly: 1.05, lz: -0.89, confidence: 'medium', label: 'Lavello' },
    { deviceType: 'oven',       lx: 0.15,  ly: 0.90, lz: 1.31,  confidence: 'medium', label: 'Forno' },
    { deviceType: 'hood',       lx: 0.34,  ly: 1.80, lz: 1.21,  confidence: 'low', label: 'Cappa' },
    { deviceType: 'microwave',  lx: 0.34,  ly: 1.60, lz: 1.21,  confidence: 'low', label: 'Microonde' },
    { deviceType: 'coffee_machine', lx: -1.20, ly: 1.10, lz: -1.00, confidence: 'low', label: 'Caffè' },
  ],
};

// ═══ kitchen_02 (lineare + isola) ═══
const KITCHEN_02: PresetAnchors = {
  presetId: 'kitchen_02',
  bbox: { min: [-1.82, 0, -1.05], max: [1.82, 2.40, 1.05] },
  anchors: [
    { deviceType: 'cooktop',    lx: -0.50, ly: 1.10, lz: -0.79, confidence: 'high',   label: 'Piano cottura' },
    { deviceType: 'fridge',     lx: 1.75,  ly: 1.90, lz: -0.69, confidence: 'medium', label: 'Frigo' },
    { deviceType: 'sink',       lx: 0.34,  ly: 1.05, lz: 0.42,  confidence: 'medium', label: 'Lavello' },
    { deviceType: 'dishwasher', lx: 0.74,  ly: 1.00, lz: -0.26, confidence: 'low',    label: 'Lavastoviglie' },
    { deviceType: 'hood',       lx: -0.50, ly: 1.75, lz: -0.79, confidence: 'medium', label: 'Cappa' },
    { deviceType: 'microwave',  lx: -0.50, ly: 1.55, lz: -0.79, confidence: 'low',    label: 'Microonde' },
    { deviceType: 'coffee_machine', lx: 1.10, ly: 1.05, lz: -0.65, confidence: 'low',  label: 'Caffè' },
  ],
};

// ═══ kitchen_03 (peninsula design) ═══
const KITCHEN_03: PresetAnchors = {
  presetId: 'kitchen_03',
  bbox: { min: [-1.84, 0, -0.88], max: [1.84, 2.20, 0.87] },
  anchors: [
    { deviceType: 'cooktop',    lx: -0.03, ly: 1.05, lz: 0.34,  confidence: 'high',   label: 'Piano cottura' },
    { deviceType: 'sink',       lx: -0.36, ly: 1.05, lz: -0.53, confidence: 'high',   label: 'Lavello' },
    { deviceType: 'oven',       lx: -0.48, ly: 0.95, lz: 0.76,  confidence: 'high',   label: 'Forno' },
    { deviceType: 'fridge',     lx: 1.69,  ly: 1.85, lz: 0.00,  confidence: 'medium', label: 'Frigo' },
    { deviceType: 'hood',       lx: -0.03, ly: 1.75, lz: 0.34,  confidence: 'medium', label: 'Cappa' },
    { deviceType: 'microwave',  lx: -0.03, ly: 1.55, lz: 0.34,  confidence: 'low',    label: 'Microonde' },
    { deviceType: 'coffee_machine', lx: 0.80, ly: 1.05, lz: -0.55, confidence: 'low',  label: 'Caffè' },
  ],
};

// ═══ kitchen_04 (L-shape con breakfast bar) ═══
const KITCHEN_04: PresetAnchors = {
  presetId: 'kitchen_04',
  bbox: { min: [-1.89, 0, -1.37], max: [1.88, 2.20, 1.36] },
  anchors: [
    { deviceType: 'fridge',     lx: -0.94, ly: 1.95, lz: -1.31, confidence: 'high',   label: 'Frigo' },
    { deviceType: 'cooktop',    lx: 0.57,  ly: 1.25, lz: -1.24, confidence: 'high',   label: 'Piano cottura' },
    { deviceType: 'sink',       lx: 1.38,  ly: 1.10, lz: -1.03, confidence: 'high',   label: 'Lavello' },
    { deviceType: 'oven',       lx: 0.57,  ly: 0.60, lz: -1.24, confidence: 'medium', label: 'Forno' },
    { deviceType: 'hood',       lx: 0.57,  ly: 1.85, lz: -1.24, confidence: 'medium', label: 'Cappa' },
    { deviceType: 'microwave',  lx: -0.10, ly: 1.55, lz: -1.24, confidence: 'low',    label: 'Microonde' },
    { deviceType: 'coffee_machine', lx: 1.15, ly: 1.15, lz: -1.10, confidence: 'low',  label: 'Caffè' },
    { deviceType: 'dishwasher', lx: 1.05,  ly: 0.55, lz: -1.10, confidence: 'low',    label: 'Lavastoviglie' },
  ],
};

// ═══ bedroom_01 (large 7×6m) ═══
// Layout: king bed centrale, comodini laterali con lampade a muro, panca ai piedi
const BEDROOM_01: PresetAnchors = {
  presetId: 'bedroom_01',
  bbox: { min: [-3.47, 0, -3.07], max: [3.46, 2.50, 3.07] },
  anchors: [
    { deviceType: 'bed',       lx: 0.0,  ly: 0.85, lz: -0.80, confidence: 'high',   label: 'Letto' },
    { deviceType: 'tv',        lx: 0.0,  ly: 1.35, lz: 2.60,  confidence: 'medium', label: 'TV' },
    { deviceType: 'ac',        lx: 3.20, ly: 2.20, lz: 0.0,   confidence: 'low',    label: 'Condizionatore' },
    { deviceType: 'radiator',  lx: -3.20, ly: 0.45, lz: 0.0,  confidence: 'low',    label: 'Radiatore' },
    { deviceType: 'wardrobe',  lx: 3.10, ly: 1.10, lz: -2.60, confidence: 'low',    label: 'Armadio' },
  ],
};

// ═══ bedroom_02 (compact 5×4m) ═══
// Layout: matrimoniale + comodini + dresser destra + panca ai piedi
const BEDROOM_02: PresetAnchors = {
  presetId: 'bedroom_02',
  bbox: { min: [-2.42, 0, -2.06], max: [2.42, 2.20, 2.04] },
  anchors: [
    { deviceType: 'bed',       lx: 0.0,  ly: 0.80, lz: -0.20, confidence: 'high',   label: 'Letto' },
    { deviceType: 'tv',        lx: 0.0,  ly: 1.30, lz: 1.90,  confidence: 'medium', label: 'TV' },
    { deviceType: 'dresser',   lx: 2.20, ly: 0.90, lz: 0.0,   confidence: 'medium', label: 'Cassettiera' },
    { deviceType: 'ac',        lx: -2.20, ly: 1.95, lz: 0.0,  confidence: 'low',    label: 'Condizionatore' },
    { deviceType: 'radiator',  lx: 2.20, ly: 0.45, lz: -1.60, confidence: 'low',    label: 'Radiatore' },
  ],
};

// ═══ dining_01 (square 4×4m) ═══
// Layout: tavolo centrale + 6 sedie + 4 credenze angolari
const DINING_01: PresetAnchors = {
  presetId: 'dining_01',
  bbox: { min: [-2.03, 0, -2.03], max: [2.03, 2.50, 2.03] },
  anchors: [
    { deviceType: 'dining_table', lx: 0.0,  ly: 0.75, lz: 0.0,   confidence: 'high',   label: 'Tavolo' },
    { deviceType: 'chandelier',   lx: 0.0,  ly: 2.15, lz: 0.0,   confidence: 'medium', label: 'Lampadario' },
    { deviceType: 'ac',           lx: 1.85, ly: 2.20, lz: 0.0,   confidence: 'low',    label: 'Condizionatore' },
    { deviceType: 'radiator',     lx: -1.85, ly: 0.45, lz: 0.0,  confidence: 'low',    label: 'Radiatore' },
  ],
};

// ═══ living_01 (7×7m) ═══
// Layout: divano + sezionale + tavolino + poltrona
const LIVING_01: PresetAnchors = {
  presetId: 'living_01',
  bbox: { min: [-3.36, 0, -3.33], max: [3.36, 2.50, 3.32] },
  anchors: [
    { deviceType: 'sofa',      lx: -2.20, ly: 0.55, lz: -2.20, confidence: 'medium', label: 'Divano' },
    { deviceType: 'tv',        lx: 2.60,  ly: 1.30, lz: 0.0,   confidence: 'medium', label: 'TV' },
    { deviceType: 'ac',        lx: 0.0,   ly: 2.20, lz: -3.20, confidence: 'low',    label: 'Condizionatore' },
    { deviceType: 'radiator',  lx: -3.20, ly: 0.45, lz: 0.0,   confidence: 'low',    label: 'Radiatore' },
  ],
};

// ═══ living_02 (6×6m cozy) ═══
// Layout: 2 divani face-to-face + tavolino centrale + pouf + TV console
const LIVING_02: PresetAnchors = {
  presetId: 'living_02',
  bbox: { min: [-3.19, 0, -3.19], max: [3.19, 2.50, 3.18] },
  anchors: [
    { deviceType: 'sofa',      lx: -2.30, ly: 0.55, lz: 0.0,   confidence: 'high',   label: 'Divano sx' },
    { deviceType: 'tv',        lx: 0.0,   ly: 1.30, lz: -2.90, confidence: 'high',   label: 'TV' },
    { deviceType: 'ac',        lx: 2.90,  ly: 2.20, lz: 0.0,   confidence: 'low',    label: 'Condizionatore' },
    { deviceType: 'radiator',  lx: 0.0,   ly: 0.45, lz: 2.90,  confidence: 'low',    label: 'Radiatore' },
  ],
};

// ═══ kids_bedroom_01 (boy, con cavallo a dondolo — 3.6×3.7m) ═══
const KIDS_BEDROOM_01: PresetAnchors = {
  presetId: 'kids_bedroom_01',
  bbox: { min: [-1.80, 0, -1.84], max: [1.80, 2.20, 1.84] },
  anchors: [
    { deviceType: 'bed',      lx: 1.20,  ly: 0.75, lz: -1.20, confidence: 'high',   label: 'Letto' },
    { deviceType: 'radiator', lx: -1.75, ly: 0.45, lz: 0.0,   confidence: 'low',    label: 'Radiatore' },
    { deviceType: 'ac',       lx: 1.75,  ly: 2.00, lz: -1.60, confidence: 'low',    label: 'Condizionatore' },
  ],
};

// ═══ kids_bedroom_02 (girl, letto rosa + pouf — 4.4×3.7m) ═══
const KIDS_BEDROOM_02: PresetAnchors = {
  presetId: 'kids_bedroom_02',
  bbox: { min: [-2.22, 0, -1.84], max: [2.22, 2.00, 1.84] },
  anchors: [
    { deviceType: 'bed',      lx: 0.0,   ly: 0.75, lz: 0.10,  confidence: 'high',   label: 'Letto' },
    { deviceType: 'wardrobe', lx: -1.95, ly: 1.00, lz: 0.0,   confidence: 'medium', label: 'Armadio' },
    { deviceType: 'dresser',  lx: 1.90,  ly: 0.90, lz: 1.20,  confidence: 'medium', label: 'Cassettiera' },
    { deviceType: 'radiator', lx: 0.0,   ly: 0.45, lz: -1.70, confidence: 'low',    label: 'Radiatore' },
  ],
};

// ═══ kids_bedroom_03 (boy, teddy bear + scrivania — 4.4×4.4m) ═══
const KIDS_BEDROOM_03: PresetAnchors = {
  presetId: 'kids_bedroom_03',
  bbox: { min: [-2.20, 0, -2.20], max: [2.20, 2.00, 2.20] },
  anchors: [
    { deviceType: 'bed',      lx: 0.0,   ly: 0.75, lz: -1.20, confidence: 'high',   label: 'Letto' },
    { deviceType: 'dresser',  lx: 1.90,  ly: 0.85, lz: 0.20,  confidence: 'medium', label: 'Scrivania' },
    { deviceType: 'radiator', lx: -2.05, ly: 0.45, lz: 0.0,   confidence: 'low',    label: 'Radiatore' },
    { deviceType: 'ac',       lx: 2.05,  ly: 1.95, lz: 1.80,  confidence: 'low',    label: 'Condizionatore' },
  ],
};

// ═══ kitchen_05 (galley con dinette — 4.4×2.7m) ═══
const KITCHEN_05: PresetAnchors = {
  presetId: 'kitchen_05',
  bbox: { min: [-2.18, 0, -1.35], max: [2.18, 2.00, 1.35] },
  anchors: [
    { deviceType: 'cooktop',        lx: -0.30, ly: 1.05, lz: -1.05, confidence: 'medium', label: 'Piano cottura' },
    { deviceType: 'sink',           lx: 0.30,  ly: 1.05, lz: -1.05, confidence: 'medium', label: 'Lavello' },
    { deviceType: 'fridge',         lx: 1.85,  ly: 1.60, lz: -0.95, confidence: 'medium', label: 'Frigo' },
    { deviceType: 'dining_table',   lx: -1.30, ly: 0.75, lz: 0.50,  confidence: 'medium', label: 'Tavolo' },
    { deviceType: 'hood',           lx: -0.30, ly: 1.80, lz: -1.20, confidence: 'low',    label: 'Cappa' },
  ],
};

// ═══ bedroom_03 (luxury master — 4.2×4.3m) ═══
const BEDROOM_03: PresetAnchors = {
  presetId: 'bedroom_03',
  bbox: { min: [-2.12, 0, -2.15], max: [2.12, 2.50, 2.15] },
  anchors: [
    { deviceType: 'bed',      lx: 0.0,   ly: 0.80, lz: -0.30, confidence: 'high',   label: 'Letto' },
    { deviceType: 'dresser',  lx: -1.90, ly: 0.95, lz: 0.0,   confidence: 'medium', label: 'Cassettiera' },
    { deviceType: 'ac',       lx: 1.95,  ly: 2.30, lz: -1.60, confidence: 'low',    label: 'Condizionatore' },
    { deviceType: 'radiator', lx: 0.0,   ly: 0.45, lz: 2.00,  confidence: 'low',    label: 'Radiatore' },
    { deviceType: 'tv',       lx: 0.0,   ly: 1.30, lz: 2.00,  confidence: 'low',    label: 'TV' },
  ],
};

export const DEVICE_ANCHORS: Readonly<Record<string, PresetAnchors>> = {
  kitchen_01: KITCHEN_01,
  kitchen_02: KITCHEN_02,
  kitchen_03: KITCHEN_03,
  kitchen_04: KITCHEN_04,
  kitchen_05: KITCHEN_05,
  bedroom_01: BEDROOM_01,
  bedroom_02: BEDROOM_02,
  bedroom_03: BEDROOM_03,
  kids_bedroom_01: KIDS_BEDROOM_01,
  kids_bedroom_02: KIDS_BEDROOM_02,
  kids_bedroom_03: KIDS_BEDROOM_03,
  dining_01:  DINING_01,
  living_01:  LIVING_01,
  living_02:  LIVING_02,
};

export function getPresetAnchors(presetId: string): DeviceAnchor[] {
  return DEVICE_ANCHORS[presetId]?.anchors ?? [];
}

export function getPresetBbox(presetId: string): PresetAnchors['bbox'] | undefined {
  return DEVICE_ANCHORS[presetId]?.bbox;
}
