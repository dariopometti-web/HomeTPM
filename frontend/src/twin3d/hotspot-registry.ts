/**
 * Hotspot Registry — Digital Twin V2 (iter 47 · interaction volumes)
 *
 * Evoluzione da hotspot puntiformi/sferici a INTERACTION VOLUMES che coprono
 * la sagoma fisica del device. Le dimensioni sono derivate dal cluster AABB
 * + typical appliance dims come safeguard. Nessun forcing: se il cluster non
 * è affidabile, il device viene skippato.
 *
 * Pipeline: /scripts/analyze-hotspots.js → autogen.json → validation → questo file.
 *
 * shape='box' → BoxCollider invisibile, pick su qualsiasi tap dentro il volume.
 * shape='sphere' → fallback per casi in cui il volume non è sicuro.
 */

export type DeviceType =
  | 'fridge' | 'oven' | 'cooktop' | 'dishwasher' | 'sink'
  | 'microwave' | 'washer' | 'dryer' | 'tv' | 'ac';

export type HotspotConfidence = 'high' | 'medium' | 'low';

/** Box interaction volume — coordinate LOCALI (m), Y=0 pavimento. */
export interface BoxHotspot {
  id: string;
  deviceType: DeviceType;
  shape: 'box';
  /** Center [x, y, z] */
  center: [number, number, number];
  /** Size [width, height, depth] */
  size: [number, number, number];
  /** Rotation (Y-axis, radians) — 0 = axis-aligned */
  rotation: number;
  radius?: never;
  lx?: never;
  ly?: never;
  lz?: never;
  label: string;
  confidence: HotspotConfidence;
  /** Source of dimensions: cluster AABB, typical dims, or blend */
  source?: 'cluster' | 'typical' | 'mixed';
}

/** Legacy sphere hotspot (fallback for uncertain volumes). */
export interface SphereHotspot {
  id: string;
  deviceType: DeviceType;
  shape: 'sphere';
  lx: number;
  ly: number;
  lz: number;
  radius: number;
  center?: never;
  size?: never;
  rotation?: never;
  label: string;
  confidence: HotspotConfidence;
}

export type Hotspot = BoxHotspot | SphereHotspot;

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

// ═══ kitchen_01 (L-shape complesso · POC) ═══
// Fridge non identificabile dal detector (columns non isolate dal contesto L).
// Cooktop, sink, oven identificati come box; volumi validati visivamente.
const KITCHEN_01: PresetHotspots = {
  presetId: 'kitchen_01',
  bbox: { min: [-2.03, 0, -1.71], max: [2.03, 2.40, 1.71] },
  hotspots: [
    { id: 'k01_cooktop', deviceType: 'cooktop', shape: 'box', center: [0.34, 0.81, 1.21], size: [0.47, 0.10, 0.41], rotation: 0, label: 'Piano cottura', confidence: 'medium', source: 'mixed' },
    { id: 'k01_sink',    deviceType: 'sink',    shape: 'box', center: [-1.77, 0.83, -0.89], size: [0.40, 0.20, 0.71], rotation: 0, label: 'Lavello', confidence: 'medium', source: 'mixed' },
    { id: 'k01_oven',    deviceType: 'oven',    shape: 'box', center: [0.15, 0.55, 1.31], size: [0.80, 0.60, 0.60], rotation: 0, label: 'Forno', confidence: 'medium', source: 'mixed' },
  ],
  skipped: [
    { deviceType: 'fridge',     reason: 'nessuna colonna verticale isolabile dal contesto L-shape — richiede QA manuale' },
    { deviceType: 'dishwasher', reason: 'solo 14 candidati metallici — probabilmente non presente o paneled' },
  ],
};

// ═══ kitchen_02 (lineare + isola) ═══
// Cooktop + fridge sulla parete di fondo (HIGH conf). Sink sull'isola
// (auto-detector ora conferma cavity signal significativo = 88 tris con
// extent 0.69m — potrebbe essere un sink integrato nell'isola, comune nei
// moderni layout). Dishwasher LOW conf (posizione stimata vicino a sink).
const KITCHEN_02: PresetHotspots = {
  presetId: 'kitchen_02',
  bbox: { min: [-1.82, 0, -1.05], max: [1.82, 2.40, 1.05] },
  hotspots: [
    { id: 'k02_cooktop',    deviceType: 'cooktop',    shape: 'box', center: [-0.50, 0.84, -0.79], size: [0.47, 0.10, 0.33], rotation: 0, label: 'Piano cottura', confidence: 'high', source: 'mixed' },
    { id: 'k02_fridge',     deviceType: 'fridge',     shape: 'box', center: [1.75, 1.05, -0.69], size: [0.51, 2.10, 0.65], rotation: 0, label: 'Frigo', confidence: 'medium', source: 'mixed' },
    { id: 'k02_sink',       deviceType: 'sink',       shape: 'box', center: [0.34, 0.83, 0.42], size: [0.69, 0.20, 0.73], rotation: 0, label: 'Lavello (isola)', confidence: 'medium', source: 'mixed' },
    { id: 'k02_dishwasher', deviceType: 'dishwasher', shape: 'box', center: [0.74, 0.45, -0.26], size: [0.72, 0.82, 0.60], rotation: 0, label: 'Lavastoviglie', confidence: 'low', source: 'mixed' },
  ],
  skipped: [
    { deviceType: 'oven', reason: '0 candidati dark @ built-in height — non presente nel modello (solo cooktop)' },
  ],
};

// ═══ kitchen_03 (peninsula design · BEST RESULT) ═══
// Tutti gli appliance principali identificati con box volumes; nessun falso positivo.
const KITCHEN_03: PresetHotspots = {
  presetId: 'kitchen_03',
  bbox: { min: [-1.84, 0, -0.88], max: [1.84, 2.20, 0.87] },
  hotspots: [
    { id: 'k03_cooktop', deviceType: 'cooktop', shape: 'box', center: [-0.03, 0.82, 0.34], size: [0.79, 0.10, 0.40], rotation: 0, label: 'Piano cottura', confidence: 'high', source: 'mixed' },
    { id: 'k03_sink',    deviceType: 'sink',    shape: 'box', center: [-0.36, 0.83, -0.53], size: [0.47, 0.20, 0.68], rotation: 0, label: 'Lavello', confidence: 'high', source: 'mixed' },
    { id: 'k03_oven',    deviceType: 'oven',    shape: 'box', center: [-0.48, 0.55, 0.76], size: [0.78, 0.60, 0.60], rotation: 0, label: 'Forno', confidence: 'high', source: 'mixed' },
    { id: 'k03_fridge',  deviceType: 'fridge',  shape: 'box', center: [1.69, 0.99, 0.00], size: [0.51, 1.99, 0.65], rotation: 0, label: 'Frigo', confidence: 'medium', source: 'mixed' },
  ],
  skipped: [
    { deviceType: 'dishwasher', reason: '0 candidati metallici — probabilmente paneled o assente' },
  ],
};

// ═══ kitchen_04 (L-shape con breakfast bar) ═══
// Fridge, cooktop, sink sulla parete di fondo (HIGH conf). Oven identificato
// ancora sull'isola — possibile falso positivo ma il volume 0.46×0.60×0.60
// è tipico oven-size. Registro con conf=medium in attesa di visual QA.
const KITCHEN_04: PresetHotspots = {
  presetId: 'kitchen_04',
  bbox: { min: [-1.89, 0, -1.37], max: [1.88, 2.20, 1.36] },
  hotspots: [
    { id: 'k04_fridge',  deviceType: 'fridge',  shape: 'box', center: [-0.94, 1.05, -1.31], size: [0.97, 2.10, 0.65], rotation: 0, label: 'Frigo', confidence: 'high', source: 'mixed' },
    { id: 'k04_cooktop', deviceType: 'cooktop', shape: 'box', center: [0.57, 0.80, -1.24], size: [0.72, 0.10, 0.28], rotation: 0, label: 'Piano cottura', confidence: 'high', source: 'mixed' },
    { id: 'k04_sink',    deviceType: 'sink',    shape: 'box', center: [1.38, 0.83, -1.03], size: [1.01, 0.20, 0.69], rotation: 0, label: 'Lavello', confidence: 'high', source: 'mixed' },
    { id: 'k04_oven',    deviceType: 'oven',    shape: 'box', center: [-0.12, 0.55, 1.13], size: [0.46, 0.60, 0.60], rotation: 0, label: 'Forno', confidence: 'medium', source: 'mixed' },
  ],
  skipped: [
    { deviceType: 'dishwasher', reason: 'solo 1 candidato metallico — paneled o assente' },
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

/** Utility: get the pick position for a hotspot (works for both shapes). */
export function getHotspotPosition(h: Hotspot): [number, number, number] {
  return h.shape === 'box' ? h.center : [h.lx, h.ly, h.lz];
}
