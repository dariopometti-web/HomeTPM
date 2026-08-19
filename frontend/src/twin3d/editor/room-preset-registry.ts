/**
 * Room Preset Registry — Digital Twin V2 (iter 52)
 *
 * Contratto STRUTTURALE:
 *   Home → Floor → RoomPlacement → RoomShell → RoomPreset
 *
 *   RoomPlacement (world):  x, z, rotationY, width, length          → in demoHome / editor
 *   RoomShell (arch.):      shell.width, shell.length, height=2.70m → parametric geometry
 *   RoomPreset (local):     glb + defaultYawInShell + offsetXZ      → THIS file
 *
 * Il preset (mobili all'interno) NON deve mai ruotare autonomamente quando
 * l'utente ruota la stanza nell'Home Editor: shell + preset ruotano insieme
 * come un blocco, ma la loro trasformazione RELATIVA è quella definita qui.
 */
import type { RoomType } from '../types';

export interface RoomPresetDef {
  presetId: string;
  roomType: RoomType;
  label: string;

  // GLB references (assetIds — number returned by require).
  glbLod0: number;
  glbLod1: number;
  glbLod2: number;

  // Real bounding box of the GLB (measured, not stored heuristically).
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];

  // Shell size (typically bbox + margin, floored to standard grid).
  shellWidth: number;   // world X extent of the RoomShell (m)
  shellLength: number;  // world Z extent (m)

  // Local transform of the GLB *inside* the shell (shell-local frame,
  // origin at floor center, Y up, +Z toward front wall).
  // defaultYawInShell: yaw radiants applied to the preset so its natural
  // "back-of-room" faces the RoomShell back wall (−Z).
  defaultYawInShell: number;
  // offset from shell center; typically {x:0, z:0} but non-square GLBs
  // may need a small offset to be flush to the back wall.
  offsetX: number;
  offsetZ: number;
}

// Batch 1 + Batch 2 registry (12 preset). Data from
// scripts/batch2_inspection.json + previously validated Batch 1 anchors.
export const ROOM_PRESETS: Record<string, RoomPresetDef> = {
  // ── Batch 1 ────────────────────────────────────────────────────
  bedroom_01: {
    presetId: 'bedroom_01', roomType: 'bedroom', label: 'Master Bedroom',
    glbLod0: require('@/assets/3d/presets/bedroom_01.glb'),
    glbLod1: require('@/assets/3d/presets/bedroom_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/bedroom_01_lod2.glb'),
    bboxMin: [-3.47, 0, -3.07], bboxMax: [3.46, 2.50, 3.07],
    shellWidth: 7.2, shellLength: 6.4,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  bedroom_02: {
    presetId: 'bedroom_02', roomType: 'bedroom', label: 'Camera Compatta',
    glbLod0: require('@/assets/3d/presets/bedroom_02.glb'),
    glbLod1: require('@/assets/3d/presets/bedroom_02_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/bedroom_02_lod2.glb'),
    bboxMin: [-2.42, 0, -2.06], bboxMax: [2.42, 2.20, 2.04],
    shellWidth: 5.2, shellLength: 4.4,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  dining_01: {
    presetId: 'dining_01', roomType: 'dining_room', label: 'Sala da Pranzo',
    glbLod0: require('@/assets/3d/presets/dining_01.glb'),
    glbLod1: require('@/assets/3d/presets/dining_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/dining_01_lod2.glb'),
    bboxMin: [-2.03, 0, -2.03], bboxMax: [2.03, 2.50, 2.03],
    shellWidth: 4.4, shellLength: 4.4,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  living_01: {
    presetId: 'living_01', roomType: 'living_room', label: 'Soggiorno Grande',
    glbLod0: require('@/assets/3d/presets/living_01.glb'),
    glbLod1: require('@/assets/3d/presets/living_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/living_01_lod2.glb'),
    bboxMin: [-3.36, 0, -3.33], bboxMax: [3.36, 2.50, 3.32],
    shellWidth: 7.0, shellLength: 6.8,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  living_02: {
    presetId: 'living_02', roomType: 'living_room', label: 'Soggiorno Cozy',
    glbLod0: require('@/assets/3d/presets/living_02.glb'),
    glbLod1: require('@/assets/3d/presets/living_02_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/living_02_lod2.glb'),
    bboxMin: [-3.19, 0, -3.19], bboxMax: [3.19, 2.50, 3.18],
    shellWidth: 6.6, shellLength: 6.6,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  kitchen_01: {
    presetId: 'kitchen_01', roomType: 'kitchen', label: 'Cucina L-shape',
    glbLod0: require('@/assets/3d/presets/kitchen_01.glb'),
    glbLod1: require('@/assets/3d/presets/kitchen_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/kitchen_01_lod2.glb'),
    bboxMin: [-2.03, 0, -1.71], bboxMax: [2.03, 2.40, 1.71],
    shellWidth: 4.4, shellLength: 3.8,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  kitchen_02: {
    presetId: 'kitchen_02', roomType: 'kitchen', label: 'Cucina Lineare',
    glbLod0: require('@/assets/3d/presets/kitchen_02.glb'),
    glbLod1: require('@/assets/3d/presets/kitchen_02_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/kitchen_02_lod2.glb'),
    bboxMin: [-1.82, 0, -1.05], bboxMax: [1.82, 2.40, 1.05],
    shellWidth: 4.0, shellLength: 2.6,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  kitchen_03: {
    presetId: 'kitchen_03', roomType: 'kitchen', label: 'Cucina Penisola',
    glbLod0: require('@/assets/3d/presets/kitchen_03.glb'),
    glbLod1: require('@/assets/3d/presets/kitchen_03_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/kitchen_03_lod2.glb'),
    bboxMin: [-1.84, 0, -0.88], bboxMax: [1.84, 2.20, 0.87],
    shellWidth: 4.0, shellLength: 2.4,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  kitchen_04: {
    presetId: 'kitchen_04', roomType: 'kitchen', label: 'Cucina Breakfast Bar',
    glbLod0: require('@/assets/3d/presets/kitchen_04.glb'),
    glbLod1: require('@/assets/3d/presets/kitchen_04_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/kitchen_04_lod2.glb'),
    bboxMin: [-1.89, 0, -1.37], bboxMax: [1.88, 2.20, 1.36],
    shellWidth: 4.2, shellLength: 3.2,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },

  // ── Batch 2 (F..J) ─────────────────────────────────────────────
  kids_bedroom_01: {
    presetId: 'kids_bedroom_01', roomType: 'kids_room_boy', label: 'Cameretta (cavallo)',
    glbLod0: require('@/assets/3d/presets/kids_bedroom_01.glb'),
    glbLod1: require('@/assets/3d/presets/kids_bedroom_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/kids_bedroom_01_lod2.glb'),
    bboxMin: [-1.80, 0, -1.84], bboxMax: [1.80, 2.20, 1.84],
    shellWidth: 4.0, shellLength: 4.0,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  kids_bedroom_02: {
    presetId: 'kids_bedroom_02', roomType: 'kids_room_girl', label: 'Cameretta (rosa)',
    glbLod0: require('@/assets/3d/presets/kids_bedroom_02.glb'),
    glbLod1: require('@/assets/3d/presets/kids_bedroom_02_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/kids_bedroom_02_lod2.glb'),
    bboxMin: [-2.22, 0, -1.84], bboxMax: [2.22, 2.00, 1.84],
    shellWidth: 4.8, shellLength: 4.0,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  kids_bedroom_03: {
    presetId: 'kids_bedroom_03', roomType: 'kids_room_boy', label: 'Cameretta (studio)',
    glbLod0: require('@/assets/3d/presets/kids_bedroom_03.glb'),
    glbLod1: require('@/assets/3d/presets/kids_bedroom_03_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/kids_bedroom_03_lod2.glb'),
    bboxMin: [-2.20, 0, -2.20], bboxMax: [2.20, 2.00, 2.20],
    shellWidth: 4.8, shellLength: 4.8,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  kitchen_05: {
    presetId: 'kitchen_05', roomType: 'kitchen', label: 'Cucina Dinette',
    glbLod0: require('@/assets/3d/presets/kitchen_05.glb'),
    glbLod1: require('@/assets/3d/presets/kitchen_05_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/kitchen_05_lod2.glb'),
    bboxMin: [-2.18, 0, -1.35], bboxMax: [2.18, 2.00, 1.35],
    shellWidth: 4.8, shellLength: 3.0,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  bedroom_03: {
    presetId: 'bedroom_03', roomType: 'bedroom', label: 'Master Luxury',
    glbLod0: require('@/assets/3d/presets/bedroom_03.glb'),
    glbLod1: require('@/assets/3d/presets/bedroom_03_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/bedroom_03_lod2.glb'),
    bboxMin: [-2.12, 0, -2.15], bboxMax: [2.12, 2.50, 2.15],
    shellWidth: 4.6, shellLength: 4.6,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },

  // ── Batch 3 (K..O) — Studio + Dining + Living additions ────────
  studio_01: {
    presetId: 'studio_01', roomType: 'office', label: 'Studio Executive',
    glbLod0: require('@/assets/3d/presets/studio_01.glb'),
    glbLod1: require('@/assets/3d/presets/studio_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/studio_01_lod2.glb'),
    bboxMin: [-2.34, 0, -1.90], bboxMax: [2.33, 2.20, 1.90],
    shellWidth: 5.0, shellLength: 4.2,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  studio_02: {
    presetId: 'studio_02', roomType: 'office', label: 'Studio Creative',
    glbLod0: require('@/assets/3d/presets/studio_02.glb'),
    glbLod1: require('@/assets/3d/presets/studio_02_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/studio_02_lod2.glb'),
    bboxMin: [-1.97, 0, -1.25], bboxMax: [1.97, 2.20, 1.25],
    shellWidth: 4.2, shellLength: 2.8,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  dining_02: {
    presetId: 'dining_02', roomType: 'dining_room', label: 'Sala Pranzo Luxury',
    glbLod0: require('@/assets/3d/presets/dining_02.glb'),
    glbLod1: require('@/assets/3d/presets/dining_02_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/dining_02_lod2.glb'),
    bboxMin: [-1.85, 0, -1.98], bboxMax: [1.84, 2.20, 1.99],
    shellWidth: 4.0, shellLength: 4.2,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  dining_03: {
    presetId: 'dining_03', roomType: 'dining_room', label: 'Sala Pranzo Bistrò',
    glbLod0: require('@/assets/3d/presets/dining_03.glb'),
    glbLod1: require('@/assets/3d/presets/dining_03_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/dining_03_lod2.glb'),
    bboxMin: [-1.40, 0, -1.50], bboxMax: [1.40, 2.20, 1.49],
    shellWidth: 3.2, shellLength: 3.2,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  living_03: {
    // Batch 3 XL — real footprint 6.47m preserved (no downscale). Shell parametric
    // supports arbitrary width/length; no renderer refactor required.
    presetId: 'living_03', roomType: 'living_room', label: 'Soggiorno Open-Space',
    glbLod0: require('@/assets/3d/presets/living_03.glb'),
    glbLod1: require('@/assets/3d/presets/living_03_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/living_03_lod2.glb'),
    bboxMin: [-3.24, 0, -3.24], bboxMax: [3.24, 2.50, 3.24],
    shellWidth: 6.8, shellLength: 6.8,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },

  // ── Batch 4 (P..R) — Bathroom + Dining Family additions ────────
  bathroom_01: {
    presetId: 'bathroom_01', roomType: 'bathroom', label: 'Bagno Small',
    glbLod0: require('@/assets/3d/presets/bathroom_01.glb'),
    glbLod1: require('@/assets/3d/presets/bathroom_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/bathroom_01_lod2.glb'),
    bboxMin: [-1.79, 0, -0.80], bboxMax: [1.79, 2.40, 0.80],
    shellWidth: 3.8, shellLength: 2.0,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  bathroom_02: {
    presetId: 'bathroom_02', roomType: 'bathroom', label: 'Bagno Luxury',
    glbLod0: require('@/assets/3d/presets/bathroom_02.glb'),
    glbLod1: require('@/assets/3d/presets/bathroom_02_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/bathroom_02_lod2.glb'),
    bboxMin: [-2.09, 0, -1.71], bboxMax: [2.08, 2.00, 1.71],
    shellWidth: 4.4, shellLength: 3.8,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  dining_04: {
    presetId: 'dining_04', roomType: 'dining_room', label: 'Sala Pranzo Family XL',
    glbLod0: require('@/assets/3d/presets/dining_04.glb'),
    glbLod1: require('@/assets/3d/presets/dining_04_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/dining_04_lod2.glb'),
    bboxMin: [-2.90, 0, -2.85], bboxMax: [2.90, 2.20, 2.85],
    shellWidth: 6.2, shellLength: 6.0,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },

  // ── Batch 5 (S..Z) — Storage/Foyer/Outdoor/Utility ─────────────
  storage_01: {
    presetId: 'storage_01', roomType: 'storage', label: 'Ripostiglio Organizzato',
    glbLod0: require('@/assets/3d/presets/storage_01.glb'),
    glbLod1: require('@/assets/3d/presets/storage_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/storage_01_lod2.glb'),
    bboxMin: [-1.40, 0, -0.90], bboxMax: [1.39, 2.00, 0.91],
    shellWidth: 3.0, shellLength: 2.2,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  foyer_01: {
    presetId: 'foyer_01', roomType: 'entry', label: 'Ingresso Elegante',
    glbLod0: require('@/assets/3d/presets/foyer_01.glb'),
    glbLod1: require('@/assets/3d/presets/foyer_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/foyer_01_lod2.glb'),
    bboxMin: [-1.42, 0, -1.00], bboxMax: [1.42, 2.50, 1.00],
    shellWidth: 3.2, shellLength: 2.4,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  balcony_01: {
    presetId: 'balcony_01', roomType: 'balcony', label: 'Balcone Urbano',
    glbLod0: require('@/assets/3d/presets/balcony_01.glb'),
    glbLod1: require('@/assets/3d/presets/balcony_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/balcony_01_lod2.glb'),
    bboxMin: [-2.19, 0, -2.19], bboxMax: [2.19, 2.50, 2.19],
    shellWidth: 4.6, shellLength: 4.6,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  terrace_01: {
    // Batch 5 — rinamed from terrace_02_luxury (Mediterranean archs = real terrace)
    presetId: 'terrace_01', roomType: 'terrace', label: 'Terrazza Luxury Archi',
    glbLod0: require('@/assets/3d/presets/terrace_01.glb'),
    glbLod1: require('@/assets/3d/presets/terrace_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/terrace_01_lod2.glb'),
    bboxMin: [-2.29, 0, -1.99], bboxMax: [2.30, 2.70, 1.99],
    shellWidth: 4.8, shellLength: 4.2,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  terrace_02_luxury: {
    // Deprecated alias — kept temporarily to avoid breaking any external references.
    // TODO(cleanup): remove once no consumer uses this id.
    presetId: 'terrace_02_luxury', roomType: 'terrace', label: 'Terrazza Luxury Archi',
    glbLod0: require('@/assets/3d/presets/terrace_01.glb'),
    glbLod1: require('@/assets/3d/presets/terrace_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/terrace_01_lod2.glb'),
    bboxMin: [-2.29, 0, -1.99], bboxMax: [2.30, 2.70, 1.99],
    shellWidth: 4.8, shellLength: 4.2,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  garden_01: {
    // Batch 5 — renamed from terrace_01 (pergola + BBQ = real garden)
    presetId: 'garden_01', roomType: 'garden', label: 'Giardino Pergola BBQ',
    glbLod0: require('@/assets/3d/presets/garden_01.glb'),
    glbLod1: require('@/assets/3d/presets/garden_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/garden_01_lod2.glb'),
    bboxMin: [-3.03, 0, -3.03], bboxMax: [3.04, 2.50, 3.03],
    shellWidth: 6.4, shellLength: 6.4,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  garden_02_pool: {
    presetId: 'garden_02_pool', roomType: 'pool_area', label: 'Giardino con Piscina',
    glbLod0: require('@/assets/3d/presets/garden_02_pool.glb'),
    glbLod1: require('@/assets/3d/presets/garden_02_pool_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/garden_02_pool_lod2.glb'),
    bboxMin: [-3.72, 0, -3.68], bboxMax: [3.72, 2.50, 3.68],
    shellWidth: 7.6, shellLength: 7.6,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  garage_01: {
    // NB: preset includes its own inner ceiling & walls → use hideCeiling in shell.
    presetId: 'garage_01', roomType: 'garage', label: 'Garage / Officina',
    glbLod0: require('@/assets/3d/presets/garage_01.glb'),
    glbLod1: require('@/assets/3d/presets/garage_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/garage_01_lod2.glb'),
    bboxMin: [-2.79, 0, -2.29], bboxMax: [2.79, 2.50, 2.29],
    shellWidth: 5.8, shellLength: 4.8,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  bathroom_03: {
    presetId: 'bathroom_03', roomType: 'bathroom', label: 'Bagno Family con Vasca',
    glbLod0: require('@/assets/3d/presets/bathroom_03.glb'),
    glbLod1: require('@/assets/3d/presets/bathroom_03_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/bathroom_03_lod2.glb'),
    bboxMin: [-2.59, 0, -2.06], bboxMax: [2.58, 2.40, 2.05],
    shellWidth: 5.4, shellLength: 4.4,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  laundry_01: {
    presetId: 'laundry_01', roomType: 'laundry', label: 'Lavanderia Compact',
    glbLod0: require('@/assets/3d/presets/laundry_01.glb'),
    glbLod1: require('@/assets/3d/presets/laundry_01_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/laundry_01_lod2.glb'),
    bboxMin: [-1.69, 0, -0.79], bboxMax: [1.69, 2.10, 0.78],
    shellWidth: 3.6, shellLength: 2.0,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },

  // ── Batch 6 — Living replacements (2 new after Batch 5 REJECT) ─
  living_04: {
    presetId: 'living_04', roomType: 'living_room', label: 'Soggiorno L-Shape Family',
    glbLod0: require('@/assets/3d/presets/living_04.glb'),
    glbLod1: require('@/assets/3d/presets/living_04_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/living_04_lod2.glb'),
    bboxMin: [-2.34, 0, -2.40], bboxMax: [2.34, 2.20, 2.40],
    shellWidth: 5.0, shellLength: 5.2,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
  living_05: {
    presetId: 'living_05', roomType: 'living_room', label: 'Soggiorno Minimal Modern',
    glbLod0: require('@/assets/3d/presets/living_05.glb'),
    glbLod1: require('@/assets/3d/presets/living_05_lod1.glb'),
    glbLod2: require('@/assets/3d/presets/living_05_lod2.glb'),
    bboxMin: [-2.31, 0, -2.25], bboxMax: [2.31, 2.20, 2.25],
    shellWidth: 5.0, shellLength: 4.8,
    defaultYawInShell: 0, offsetX: 0, offsetZ: 0,
  },
};

export function getPreset(presetId: string): RoomPresetDef | undefined {
  return ROOM_PRESETS[presetId];
}

export function listPresetsByType(roomType: RoomType): RoomPresetDef[] {
  return Object.values(ROOM_PRESETS).filter((p) => p.roomType === roomType);
}
