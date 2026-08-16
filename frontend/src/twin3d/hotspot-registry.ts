/**
 * Hotspot Registry — Digital Twin V2 (iter 46 · auto+validated)
 *
 * Coordinate locali (metri, Y=0 pavimento) degli appliance interattivi per
 * ogni Room Preset fused-mesh.
 *
 * Pipeline: /scripts/analyze-hotspots.js estrae candidati programmaticamente
 * da geometria + baseColor texture del GLB. Ogni candidato è poi validato
 * visivamente dall'agente via /dev/twin-3d-hotspot-qa (overlay marker + top
 * ortho). Falsi positivi identificati vengono esclusi.
 *
 * Ogni hotspot riporta confidence:
 *   • high    = detection cluster grande + visual verification OK
 *   • medium  = detection ok, visual match plausibile
 *   • low     = visual match ambiguo — richiede QA aggiuntiva
 *
 * Preset con appliance non identificabili con certezza: NON inventiamo
 * posizioni. `skipped[]` documenta ogni dispositivo omesso.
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

export type HotspotConfidence = 'high' | 'medium' | 'low';

export interface Hotspot {
  id: string;
  deviceType: DeviceType;
  lx: number;
  ly: number;
  lz: number;
  radius: number;
  label: string;
  confidence: HotspotConfidence;
}

export interface SkippedDevice {
  deviceType: DeviceType;
  reason: string;
}

export interface PresetHotspots {
  presetId: string;
  bbox: { min: [number, number, number]; max: [number, number, number] };
  hotspots: Hotspot[];
  skipped: SkippedDevice[];
}

// ── kitchen_01 (4.06 × 2.4 × 3.43) ────────────────────────────────────────
// L-shape con isola + peninsula. Front-view mostra sink centrale + fridge dx.
// Auto-detector ha piazzato cooktop/oven su rettangolo scuro dell'isola/
// peninsula che potrebbe essere il SINK (ambiguo da top-down). Mantengo le
// detezioni ma marco LOW confidence in attesa di ulteriore analisi.
const KITCHEN_01: PresetHotspots = {
  presetId: 'kitchen_01',
  bbox: { min: [-2.03, 0, -1.71], max: [2.03, 2.40, 1.71] },
  hotspots: [
    { id: 'k01_cooktop_or_sink', deviceType: 'cooktop', lx: 0.32, ly: 0.81, lz: 1.21, radius: 0.28, label: 'Piano cottura/Lavello (isola)', confidence: 'low' },
    { id: 'k01_sink_wall',       deviceType: 'sink',    lx: -1.77, ly: 0.90, lz: -0.89, radius: 0.28, label: 'Lavello (parete)', confidence: 'low' },
  ],
  skipped: [
    { deviceType: 'fridge',     reason: 'nessuna colonna verticale ≥1.6m con base a terra — front view mostra fridge con water dispenser ma auto-detector non riesce a isolarlo dal contesto L-shape (richiede QA manuale)' },
    { deviceType: 'oven',       reason: 'candidato coincide con posizione cooktop — potrebbe essere falso positivo da rettangolo scuro isola' },
    { deviceType: 'dishwasher', reason: 'solo 14 candidati metallici — probabilmente paneled o non presente' },
  ],
};

// ── kitchen_02 (3.63 × 2.4 × 2.11) ────────────────────────────────────────
// Cucina lineare su parete di fondo + isola con solo sgabelli e ciotola
// decorativa. Auto-detector ha erroneamente identificato la bowl decorativa
// come sink; il vero sink è sulla parete a sinistra ma la geometria fused
// non permetteva di distinguerlo dal signal della ciotola. Escluso.
const KITCHEN_02: PresetHotspots = {
  presetId: 'kitchen_02',
  bbox: { min: [-1.82, 0, -1.05], max: [1.82, 2.40, 1.05] },
  hotspots: [
    { id: 'k02_cooktop', deviceType: 'cooktop', lx: -0.53, ly: 0.84, lz: -0.78, radius: 0.28, label: 'Piano cottura', confidence: 'high' },
    { id: 'k02_fridge',  deviceType: 'fridge',  lx:  1.73, ly: 1.00, lz: -0.78, radius: 0.40, label: 'Frigo', confidence: 'medium' },
  ],
  skipped: [
    { deviceType: 'sink',       reason: 'auto-detector ha identificato la BOWL DECORATIVA sull\'isola (0.26, 0.47) come sink — falso positivo. Il vero sink è sulla parete di fondo a sinistra ma il cluster è piccolo. Richiede QA manuale.' },
    { deviceType: 'oven',       reason: '0 candidati dark @ built-in height — presumibilmente NON PRESENTE nel modello (solo cooktop visibile sulla parete)' },
    { deviceType: 'dishwasher', reason: 'candidato metallico piazzato in spazio vuoto tra parete e isola — falso positivo. Escluso.' },
  ],
};

// ── kitchen_03 (3.68 × 2.20 × 1.75) ───────────────────────────────────────
// Peninsula design con isola centrale scura contenente cooktop 4-fuochi.
// Peninsula wooden a destra con appliance colonna. Auto-detector ha
// individuato tutti e 4 gli appliance principali coerentemente.
const KITCHEN_03: PresetHotspots = {
  presetId: 'kitchen_03',
  bbox: { min: [-1.84, 0, -0.88], max: [1.84, 2.20, 0.87] },
  hotspots: [
    { id: 'k03_cooktop', deviceType: 'cooktop', lx: -0.03, ly: 0.82, lz:  0.33, radius: 0.28, label: 'Piano cottura', confidence: 'high' },
    { id: 'k03_sink',    deviceType: 'sink',    lx: -0.35, ly: 0.90, lz: -0.57, radius: 0.28, label: 'Lavello', confidence: 'medium' },
    { id: 'k03_oven',    deviceType: 'oven',    lx: -0.51, ly: 0.45, lz:  0.76, radius: 0.28, label: 'Forno', confidence: 'medium' },
    { id: 'k03_fridge',  deviceType: 'fridge',  lx:  1.70, ly: 1.00, lz:  0.16, radius: 0.40, label: 'Frigo', confidence: 'medium' },
  ],
  skipped: [
    { deviceType: 'dishwasher', reason: '0 candidati metallici — presumibilmente paneled (fronte cabinet integrato) o assente' },
  ],
};

// ── kitchen_04 (3.77 × 2.20 × 2.72) ───────────────────────────────────────
// L-shape con isola/breakfast bar bassa. Appliance principali sulla parete
// di fondo. Auto-detector ha piazzato "oven" sul bar dell'isola (falso
// positivo dovuto a rettangolo scuro decorativo).
const KITCHEN_04: PresetHotspots = {
  presetId: 'kitchen_04',
  bbox: { min: [-1.89, 0, -1.37], max: [1.88, 2.20, 1.36] },
  hotspots: [
    { id: 'k04_fridge',  deviceType: 'fridge',  lx: -0.91, ly: 1.00, lz: -1.36, radius: 0.40, label: 'Frigo', confidence: 'high' },
    { id: 'k04_cooktop', deviceType: 'cooktop', lx:  0.67, ly: 0.80, lz: -1.24, radius: 0.28, label: 'Piano cottura', confidence: 'high' },
    { id: 'k04_sink',    deviceType: 'sink',    lx:  1.52, ly: 0.90, lz: -0.97, radius: 0.28, label: 'Lavello', confidence: 'medium' },
  ],
  skipped: [
    { deviceType: 'oven',       reason: 'auto-detector ha piazzato oven @ (-0.12, 1.14) sul bar centrale dell\'isola — falso positivo. L\'oven vero è probabilmente built-in sotto il cooktop ma non individuabile con certezza.' },
    { deviceType: 'dishwasher', reason: 'solo 1 candidato metallico — likely paneled o assente' },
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

export function getSkippedDevices(presetId: string): SkippedDevice[] {
  return HOTSPOT_REGISTRY[presetId]?.skipped ?? [];
}
