/**
 * Hotspot Registry — Digital Twin V2 (Room Preset paradigm)
 *
 * Because Meshy Room Presets are fused into a single mesh, standard object
 * picking (ray → mesh.name) is impossible. Instead we define per-preset local
 * coordinates for each interactive appliance/fixture.
 *
 * Coordinates are LOCAL to the preset origin (Y=0 = floor level).
 * Positions were derived heuristically from bbox + typical kitchen layouts
 * (appliances against back wall) and refined via visual inspection in
 * /dev/twin-3d-preset-bench.
 *
 * TODO(user-refinement): after visual QA, tweak (lx, lz) if a hotspot
 * doesn't overlap its actual device in the fused mesh.
 */

export type DeviceType =
  | 'fridge'
  | 'oven'
  | 'cooktop'
  | 'dishwasher'
  | 'sink'
  | 'microwave'
  | 'washer'
  | 'dryer';

export interface Hotspot {
  id: string;
  deviceType: DeviceType;
  /** Local X (meters, right positive) */
  lx: number;
  /** Local Y (meters, up positive, Y=0 at floor) */
  ly: number;
  /** Local Z (meters, forward=camera, back wall = min Z) */
  lz: number;
  /** Pick sphere radius (meters) */
  radius: number;
  /** Localized label (IT) */
  label: string;
}

export interface PresetHotspots {
  presetId: string;
  /** Bbox reference (world meters) used to derive positions */
  bbox: { min: [number, number, number]; max: [number, number, number] };
  hotspots: Hotspot[];
}

/**
 * kitchen_01 — 4.06 × 2.4 × 3.43 (X×Y×Z)
 * Linear-back-wall layout POC (validated iter 44).
 */
const KITCHEN_01: PresetHotspots = {
  presetId: 'kitchen_01',
  bbox: { min: [-2.03, 0, -1.72], max: [2.03, 2.4, 1.72] },
  hotspots: [
    { id: 'k01_fridge',     deviceType: 'fridge',     lx: -1.60, ly: 1.00, lz: -1.30, radius: 0.45, label: 'Frigo' },
    { id: 'k01_oven',       deviceType: 'oven',       lx:  0.20, ly: 0.35, lz: -1.55, radius: 0.30, label: 'Forno' },
    { id: 'k01_cooktop',    deviceType: 'cooktop',    lx:  0.20, ly: 0.90, lz: -1.55, radius: 0.30, label: 'Piano cottura' },
    { id: 'k01_dishwasher', deviceType: 'dishwasher', lx:  1.20, ly: 0.45, lz: -1.55, radius: 0.30, label: 'Lavastoviglie' },
    { id: 'k01_sink',       deviceType: 'sink',       lx: -0.60, ly: 0.90, lz: -1.55, radius: 0.30, label: 'Lavello' },
  ],
};

/**
 * kitchen_02 — 3.63 × 2.40 × 2.11 (X×Y×Z)
 * Bbox: -1.82..1.82 × 0..2.4 × -1.05..1.05
 * Layout ipotizzato: linea appliance su parete di fondo (Z ≈ -0.75)
 */
const KITCHEN_02: PresetHotspots = {
  presetId: 'kitchen_02',
  bbox: { min: [-1.82, 0, -1.05], max: [1.82, 2.4, 1.05] },
  hotspots: [
    { id: 'k02_fridge',     deviceType: 'fridge',     lx: -1.35, ly: 1.00, lz: -0.65, radius: 0.40, label: 'Frigo' },
    { id: 'k02_oven',       deviceType: 'oven',       lx: -0.30, ly: 0.35, lz: -0.85, radius: 0.28, label: 'Forno' },
    { id: 'k02_cooktop',    deviceType: 'cooktop',    lx: -0.30, ly: 0.90, lz: -0.85, radius: 0.28, label: 'Piano cottura' },
    { id: 'k02_sink',       deviceType: 'sink',       lx:  0.55, ly: 0.90, lz: -0.85, radius: 0.28, label: 'Lavello' },
    { id: 'k02_dishwasher', deviceType: 'dishwasher', lx:  1.20, ly: 0.45, lz: -0.85, radius: 0.28, label: 'Lavastoviglie' },
  ],
};

/**
 * kitchen_03 — 3.68 × 2.20 × 1.75 (X×Y×Z)
 * Bbox: -1.84..1.84 × 0..2.2 × -0.88..0.87
 * Layout ipotizzato: cucina lineare stretta contro parete di fondo (Z ≈ -0.60)
 */
const KITCHEN_03: PresetHotspots = {
  presetId: 'kitchen_03',
  bbox: { min: [-1.84, 0, -0.88], max: [1.84, 2.2, 0.87] },
  hotspots: [
    { id: 'k03_fridge',     deviceType: 'fridge',     lx: -1.40, ly: 1.00, lz: -0.55, radius: 0.40, label: 'Frigo' },
    { id: 'k03_oven',       deviceType: 'oven',       lx: -0.40, ly: 0.35, lz: -0.70, radius: 0.28, label: 'Forno' },
    { id: 'k03_cooktop',    deviceType: 'cooktop',    lx: -0.40, ly: 0.90, lz: -0.70, radius: 0.28, label: 'Piano cottura' },
    { id: 'k03_sink',       deviceType: 'sink',       lx:  0.50, ly: 0.90, lz: -0.70, radius: 0.28, label: 'Lavello' },
    { id: 'k03_dishwasher', deviceType: 'dishwasher', lx:  1.25, ly: 0.45, lz: -0.70, radius: 0.28, label: 'Lavastoviglie' },
  ],
};

/**
 * kitchen_04 — 3.77 × 2.20 × 2.72 (X×Y×Z)
 * Bbox: -1.89..1.88 × 0..2.2 × -1.37..1.36
 * Layout ipotizzato: L-shape con isola centrale, appliance ripartite tra
 *   parete di fondo (Z ≈ -0.95) e parete laterale sinistra (X ≈ -1.40).
 */
const KITCHEN_04: PresetHotspots = {
  presetId: 'kitchen_04',
  bbox: { min: [-1.89, 0, -1.37], max: [1.88, 2.2, 1.36] },
  hotspots: [
    { id: 'k04_fridge',     deviceType: 'fridge',     lx: -1.40, ly: 1.00, lz: -0.30, radius: 0.42, label: 'Frigo' },
    { id: 'k04_oven',       deviceType: 'oven',       lx: -0.55, ly: 0.35, lz: -0.90, radius: 0.28, label: 'Forno' },
    { id: 'k04_cooktop',    deviceType: 'cooktop',    lx:  0.05, ly: 0.90, lz: -0.90, radius: 0.28, label: 'Piano cottura' },
    { id: 'k04_sink',       deviceType: 'sink',       lx:  0.85, ly: 0.90, lz: -0.90, radius: 0.28, label: 'Lavello' },
    { id: 'k04_dishwasher', deviceType: 'dishwasher', lx:  1.45, ly: 0.45, lz: -0.90, radius: 0.28, label: 'Lavastoviglie' },
  ],
};

export const HOTSPOT_REGISTRY: Readonly<Record<string, PresetHotspots>> = {
  kitchen_01: KITCHEN_01,
  kitchen_02: KITCHEN_02,
  kitchen_03: KITCHEN_03,
  kitchen_04: KITCHEN_04,
};

export function getHotspots(presetId: string): Hotspot[] {
  return HOTSPOT_REGISTRY[presetId]?.hotspots ?? [];
}

export function getPresetInfo(presetId: string): PresetHotspots | undefined {
  return HOTSPOT_REGISTRY[presetId];
}
