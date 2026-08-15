/**
 * Room Templates — generano SOLO la configurazione iniziale di istanze.
 *
 * ⚠ Dopo la generazione, HomeConfiguration è l'unica fonte di verità.
 * Il renderer NON deve dipendere dai template. Modifiche future avverranno
 * mutando `instances[]` tramite l'editor.
 *
 * Ogni template: (w, l, h, opts?) → InstancePlacement[]
 * Coordinate = LOCALI alla stanza (origin = centro pavimento, Y-up).
 */
import type { InstancePlacement, StructuralPlacement } from './types';

let seq = 0;
const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${(seq++).toString(36)}`;

// ── Palette shared (materiali override PBR) ─────────────────────────
export const MAT = {
  cabinet: '#E9E4DA',
  countertop: '#B6B4A8',
  metal: '#B5B7BA',
  wood: '#8B6A4B',
  wood_dark: '#5A4433',
  chair: '#4A5450',
  black: '#1F2723',
  brass: '#C79A5A',
  ceramic: '#F0E9DD',
  fabric_beige: '#D8CFBB',
  fabric_gray: '#8E8F86',
  fabric_green: '#5B7A65',
  fabric_blue: '#7A8FA8',
  glass_soft: '#B8D7D0',
  tile_light: '#EFEAE0',
  plant: '#7BA47C',
};

// ── KITCHEN (usa il kitchen pack esistente + placement realistico) ──
export function kitchenTemplate(roomId: string, w: number, l: number): InstancePlacement[] {
  const inst: InstancePlacement[] = [];
  const mk = (assetId: string, lx: number, lz: number, opts: Partial<InstancePlacement> = {}) => {
    inst.push({ instanceId: uid('i'), assetId, roomId, lx, lz, ly: opts.ly ?? 0, rotationY: opts.rotationY ?? 0, scale: opts.scale, tint: opts.tint, meta: opts.meta });
  };
  const back = -l / 2 + 0.35; // back wall Z
  // Base cabinets contro parete di fondo (4×60cm)
  [-1.05, -0.35, 0.35, 1.05].forEach((x) => mk('base_cabinet_60', x, back, { tint: MAT.cabinet }));
  mk('countertop_120', -0.6, back, { tint: MAT.countertop });
  mk('countertop_120', 0.6, back, { tint: MAT.countertop });
  mk('sink_single_bowl', -0.9, back, { ly: 0.92, tint: MAT.metal });
  mk('faucet_gooseneck', -0.9, back - 0.1, { ly: 0.95, tint: MAT.metal });
  mk('cooktop_4zone', 0.5, back, { ly: 0.92, tint: MAT.black });
  mk('oven_builtin', 0.5, back, { ly: 0.1, tint: MAT.metal });
  mk('range_hood', 0.5, back - 0.1, { ly: 1.9, tint: MAT.metal });
  // Wall cabinets
  [-1.05, -0.35, 1.05].forEach((x) => mk('wall_cabinet_60', x, back - 0.08, { ly: 1.55, tint: MAT.cabinet }));
  // Backsplash
  [-1.4, -0.7, 0, 0.7, 1.4].forEach((x) => mk('backsplash_tile_30x60', x, back - 0.13, { ly: 1.1, tint: MAT.tile_light }));
  mk('dishwasher', 1.35, back, { tint: MAT.cabinet });
  mk('tall_pantry_60', 1.85, back + 0.1, { tint: MAT.cabinet });
  mk('refrigerator_double_door', -1.85, back + 0.25, { tint: MAT.metal });
  mk('microwave', -1.35, back, { ly: 0.94, tint: MAT.black });
  mk('coffee_machine', -0.35, back, { ly: 0.94, tint: MAT.metal });
  mk('toaster', 1.35, back + 0.1, { ly: 0.94, tint: MAT.metal });
  // Island
  mk('kitchen_island', 0, 0, { tint: '#2E4739' });
  mk('pendant_lamp', -0.5, 0, { ly: 2.2, tint: MAT.brass });
  mk('pendant_lamp', 0.5, 0, { ly: 2.2, tint: MAT.brass });
  mk('kettle', 0.35, 0.15, { ly: 0.95, tint: MAT.metal });
  mk('plant_pot', -0.4, -0.1, { ly: 0.95, tint: MAT.plant });
  // Dining zone (front of room)
  const front = l / 2 - 0.9;
  mk('dining_table_140', 0, front, { tint: MAT.wood });
  mk('dining_chair', -0.75, front, { rotationY: -Math.PI / 2, tint: MAT.chair });
  mk('dining_chair', 0.75, front, { rotationY: Math.PI / 2, tint: MAT.chair });
  mk('dining_chair', 0, front - 0.6, { tint: MAT.chair });
  mk('dining_chair', 0, front + 0.6, { rotationY: Math.PI, tint: MAT.chair });
  mk('kitchen_mat', 0.1, front, { ly: 0.005, tint: '#8A6E45' });
  return inst;
}

// ── LIVING ROOM ─────────────────────────────────────────────────────
export function livingRoomTemplate(roomId: string, w: number, l: number): InstancePlacement[] {
  const inst: InstancePlacement[] = [];
  const mk = (assetId: string, lx: number, lz: number, o: Partial<InstancePlacement> = {}) => {
    inst.push({ instanceId: uid('i'), assetId, roomId, lx, lz, ly: o.ly ?? 0, rotationY: o.rotationY ?? 0, scale: o.scale, tint: o.tint });
  };
  // TV wall (Z = -l/2)
  const back = -l / 2 + 0.25;
  mk('tv_unit', 0, back, { tint: MAT.wood_dark });
  mk('tv_55', 0, back - 0.05, { ly: 0.7, tint: MAT.black });
  mk('bookshelf', -w / 2 + 0.35, back + 0.1, { rotationY: Math.PI / 2, tint: MAT.wood_dark });
  mk('plant_large', -w / 2 + 0.5, back + 1.2, { tint: MAT.plant });
  // Sofa area (facing TV, Z = +)
  mk('rug_large', 0, 0.3, { ly: 0.005, tint: MAT.fabric_beige });
  mk('sofa_3seat', 0, l / 2 - 0.6, { rotationY: Math.PI, tint: MAT.fabric_gray });
  mk('sofa_2seat', -w / 2 + 0.9, 0.5, { rotationY: Math.PI / 2, tint: MAT.fabric_green });
  mk('armchair', w / 2 - 0.7, 0.6, { rotationY: -Math.PI / 2, tint: MAT.fabric_blue });
  mk('coffee_table', 0, 0.3, { tint: MAT.wood });
  mk('floor_lamp', w / 2 - 0.55, l / 2 - 0.55, { tint: MAT.brass });
  return inst;
}

// ── BEDROOM (matrimoniale) ──────────────────────────────────────────
export function bedroomTemplate(roomId: string, w: number, l: number): InstancePlacement[] {
  const inst: InstancePlacement[] = [];
  const mk = (assetId: string, lx: number, lz: number, o: Partial<InstancePlacement> = {}) => {
    inst.push({ instanceId: uid('i'), assetId, roomId, lx, lz, ly: o.ly ?? 0, rotationY: o.rotationY ?? 0, scale: o.scale, tint: o.tint });
  };
  const back = -l / 2 + 0.5;
  // Letto matrimoniale contro parete di fondo
  mk('bed_double', 0, back, { tint: MAT.fabric_beige });
  mk('nightstand', -1.2, back - 0.1, { tint: MAT.wood_dark });
  mk('nightstand', 1.2, back - 0.1, { tint: MAT.wood_dark });
  mk('bedside_lamp', -1.2, back - 0.15, { ly: 0.55, tint: MAT.brass });
  mk('bedside_lamp', 1.2, back - 0.15, { ly: 0.55, tint: MAT.brass });
  // Guardaroba parete destra
  mk('wardrobe_3door', w / 2 - 0.35, 0.2, { rotationY: -Math.PI / 2, tint: MAT.wood_dark });
  // Cassettiera parete sinistra
  mk('dresser', -w / 2 + 0.35, 0, { rotationY: Math.PI / 2, tint: MAT.wood });
  // Angolo lettura
  mk('desk_small', -w / 2 + 0.4, l / 2 - 0.5, { rotationY: Math.PI / 2, tint: MAT.wood });
  mk('chair_bedroom', -w / 2 + 0.9, l / 2 - 0.5, { rotationY: -Math.PI / 2, tint: MAT.fabric_gray });
  // Rug
  mk('rug_bedroom', 0, 0.4, { ly: 0.005, tint: MAT.fabric_beige });
  return inst;
}

// ── BATHROOM ────────────────────────────────────────────────────────
export function bathroomTemplate(roomId: string, w: number, l: number): InstancePlacement[] {
  const inst: InstancePlacement[] = [];
  const mk = (assetId: string, lx: number, lz: number, o: Partial<InstancePlacement> = {}) => {
    inst.push({ instanceId: uid('i'), assetId, roomId, lx, lz, ly: o.ly ?? 0, rotationY: o.rotationY ?? 0, scale: o.scale, tint: o.tint });
  };
  const back = -l / 2 + 0.35;
  // Vanity + specchio parete di fondo sinistra
  mk('vanity_sink', -w / 2 + 0.5, back, { rotationY: 0, tint: MAT.ceramic });
  mk('mirror_round', -w / 2 + 0.5, back - 0.08, { ly: 1.5, tint: MAT.metal });
  mk('bathroom_cabinet', -w / 2 + 0.5, back + 0.05, { ly: 1.9, tint: MAT.wood });
  // Toilet a destra della vanity
  mk('toilet', 0.15, back, { tint: MAT.ceramic });
  mk('bidet', 0.7, back, { tint: MAT.ceramic });
  // Doccia angolo destro-fondo (o vasca) — usiamo vasca per privacy visual
  mk('bathtub', w / 2 - 0.55, 0, { rotationY: -Math.PI / 2, tint: MAT.ceramic });
  // Tappeto bagno + towel rack
  mk('bath_mat', 0, l / 2 - 0.6, { ly: 0.008, tint: MAT.fabric_beige });
  mk('towel_rack', -w / 2 + 0.05, l / 2 - 0.7, { rotationY: Math.PI / 2, tint: MAT.metal });
  mk('bath_shelf', w / 2 - 0.08, back + 0.5, { rotationY: -Math.PI / 2, tint: MAT.wood });
  return inst;
}

// ── Structural per-room defaults (opzionali) ──
export function defaultStructural(_roomId: string): StructuralPlacement[] {
  return []; // per la demo lasciamo vuoto (i muri sono renderizzati come "shell" della stanza)
}

export const TEMPLATES = {
  kitchen: kitchenTemplate,
  living_room: livingRoomTemplate,
  bedroom: bedroomTemplate,
  bathroom: bathroomTemplate,
} as const;
