/**
 * Device Anchor Registry — Digital Twin V2 (iter 48)
 *
 * Coordinate LOCALI (m, Y=0 pavimento) di anchor points per DEVICE MARKER.
 * A differenza degli hotspot volumetrici, l'anchor è solo un punto XYZ dove
 * ancorare il marker 3D floating (billboard che segue la camera).
 *
 * ▸ Per-preset: elenco di anchor per DEVICE TYPE possibili nel modello 3D.
 * ▸ Il preset NON decide cosa possiede l'utente — l'anchor esiste solo per
 *   dire "SE l'utente ha registrato questo device nella stanza, ecco DOVE
 *   metterlo nel modello".
 * ▸ Runtime: interseca `preset.anchors` × `user.registeredDevices` → marker.
 *
 * Anchor semantics:
 *   • lx, ly, lz = punto locale sopra/vicino al device
 *   • yOffset (opzionale) = quanto sollevare il marker sopra il device
 *   • leaderDown (opzionale) = disegna leader line verso il device
 */

export type DeviceType =
  | 'fridge'
  | 'oven'
  | 'cooktop'
  | 'dishwasher'
  | 'sink'
  | 'microwave'
  | 'coffee_machine'
  | 'hood'
  | 'washer'
  | 'dryer'
  | 'tv'
  | 'ac';

export interface DeviceAnchor {
  /** Device type — deve matchare il registered device dell'utente */
  deviceType: DeviceType;
  /** Anchor point in local coordinates (m). Punto vicino/sopra il device */
  lx: number;
  ly: number;
  lz: number;
  /** Confidence dell'anchor (per warning UI/QA) */
  confidence: 'high' | 'medium' | 'low';
  /** Label italiana per il marker */
  label: string;
}

export interface PresetAnchors {
  presetId: string;
  /** Bounding box del preset (utilizzato dal QA harness per ortho projection) */
  bbox: { min: [number, number, number]; max: [number, number, number] };
  anchors: DeviceAnchor[];
}

// ═══ kitchen_01 (L-shape complesso · POC) ═══
const KITCHEN_01: PresetAnchors = {
  presetId: 'kitchen_01',
  bbox: { min: [-2.03, 0, -1.71], max: [2.03, 2.40, 1.71] },
  anchors: [
    { deviceType: 'cooktop',    lx: 0.34,  ly: 1.05, lz: 1.21,  confidence: 'medium', label: 'Piano cottura' },
    { deviceType: 'sink',       lx: -1.77, ly: 1.05, lz: -0.89, confidence: 'medium', label: 'Lavello' },
    { deviceType: 'oven',       lx: 0.15,  ly: 0.90, lz: 1.31,  confidence: 'medium', label: 'Forno' },
    // Hood assumed above cooktop (typical range hood position)
    { deviceType: 'hood',       lx: 0.34,  ly: 1.80, lz: 1.21,  confidence: 'low', label: 'Cappa' },
    // Microwave anchor: over-the-range typical position
    { deviceType: 'microwave',  lx: 0.34,  ly: 1.60, lz: 1.21,  confidence: 'low', label: 'Microonde' },
    // Coffee machine: counter area near sink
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
    // Hood above cooktop
    { deviceType: 'hood',       lx: -0.50, ly: 1.75, lz: -0.79, confidence: 'medium', label: 'Cappa' },
    // Microwave over-the-range typical
    { deviceType: 'microwave',  lx: -0.50, ly: 1.55, lz: -0.79, confidence: 'low',    label: 'Microonde' },
    { deviceType: 'coffee_machine', lx: 1.10, ly: 1.05, lz: -0.65, confidence: 'low',  label: 'Caffè' },
  ],
};

// ═══ kitchen_03 (peninsula design · BEST RESULT) ═══
const KITCHEN_03: PresetAnchors = {
  presetId: 'kitchen_03',
  bbox: { min: [-1.84, 0, -0.88], max: [1.84, 2.20, 0.87] },
  anchors: [
    { deviceType: 'cooktop',    lx: -0.03, ly: 1.05, lz: 0.34,  confidence: 'high',   label: 'Piano cottura' },
    { deviceType: 'sink',       lx: -0.36, ly: 1.05, lz: -0.53, confidence: 'high',   label: 'Lavello' },
    { deviceType: 'oven',       lx: -0.48, ly: 0.95, lz: 0.76,  confidence: 'high',   label: 'Forno' },
    { deviceType: 'fridge',     lx: 1.69,  ly: 1.85, lz: 0.00,  confidence: 'medium', label: 'Frigo' },
    // Hood above cooktop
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
    // Hood above cooktop
    { deviceType: 'hood',       lx: 0.57,  ly: 1.85, lz: -1.24, confidence: 'medium', label: 'Cappa' },
    { deviceType: 'microwave',  lx: -0.10, ly: 1.55, lz: -1.24, confidence: 'low',    label: 'Microonde' },
    { deviceType: 'coffee_machine', lx: 1.15, ly: 1.15, lz: -1.10, confidence: 'low',  label: 'Caffè' },
    { deviceType: 'dishwasher', lx: 1.05,  ly: 0.55, lz: -1.10, confidence: 'low',    label: 'Lavastoviglie' },
  ],
};

export const DEVICE_ANCHORS: Readonly<Record<string, PresetAnchors>> = {
  kitchen_01: KITCHEN_01,
  kitchen_02: KITCHEN_02,
  kitchen_03: KITCHEN_03,
  kitchen_04: KITCHEN_04,
};

export function getPresetAnchors(presetId: string): DeviceAnchor[] {
  return DEVICE_ANCHORS[presetId]?.anchors ?? [];
}

export function getPresetBbox(presetId: string): PresetAnchors['bbox'] | undefined {
  return DEVICE_ANCHORS[presetId]?.bbox;
}
