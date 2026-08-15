/**
 * Room Templates v2 — generatori iniziali della composizione stanza.
 *
 * ⚠ Dopo la generazione, HomeConfiguration è l'unica fonte di verità.
 * Il renderer NON dipende dai template.
 *
 * Ogni template restituisce SOLO `instances[]` — la shell strutturale
 * (pavimento, pareti, battiscopa, soffitto) è responsabilità di RoomShell.
 *
 * Coordinate LOCALI alla stanza (origin = centro pavimento).
 * Nessun scale forzato: i GLB v2 sono già in scala reale (metri).
 * Materiali PBR embedded: tint è opzionale e usato solo per accenti brand.
 */
import type { InstancePlacement } from './types';

let seq = 0;
const uid = (p: string) => `${p}_${Date.now().toString(36)}_${(seq++).toString(36)}`;

// ── Palette accent (usata SOLO per pochi elementi brand, no override globale) ──
export const ACCENT = {
  island_green: '#2E4739',       // isola cucina (brand)
};

// ── Helper factory ──
type Opts = Partial<Pick<InstancePlacement, 'ly' | 'rotationY' | 'scale' | 'tint' | 'meta'>>;
function mk(assetId: string, roomId: string, lx: number, lz: number, o: Opts = {}): InstancePlacement {
  return {
    instanceId: uid('i'),
    assetId,
    roomId,
    lx, lz,
    ly: o.ly ?? 0,
    rotationY: o.rotationY ?? 0,
    scale: o.scale,
    tint: o.tint,
    meta: o.meta,
  };
}

// ═════════════════════════════════════════════════════════════════════
// KITCHEN — 4.4 × 3.2m
// ═════════════════════════════════════════════════════════════════════
export function kitchenTemplate(roomId: string, w: number, l: number): InstancePlacement[] {
  const back = -l / 2 + 0.35;  // Z posteriore (mobili contro parete)
  const left = -w / 2;         // parete sinistra
  const right = w / 2;         // parete destra
  const wallY = 0;              // stanze parete altezza 2.7m nel v2

  const inst: InstancePlacement[] = [
    // ── Blocco cottura sul back wall (parete Z-) ─────────────
    // Base cabinets (4 × 60cm = 2.4m)
    mk('base_cabinet_60', roomId, -1.05, back),
    mk('base_cabinet_60', roomId, -0.35, back),
    mk('base_cabinet_60', roomId,  0.35, back),
    mk('base_cabinet_60', roomId,  1.05, back),
    // Countertop 2×120cm sopra i cabinet (altezza 0.84m)
    mk('countertop_120', roomId, -0.6, back, { ly: 0.84 }),
    mk('countertop_120', roomId,  0.6, back, { ly: 0.84 }),
    // Lavello + rubinetto (a sinistra)
    mk('sink_single_bowl', roomId, -0.9, back, { ly: 0.86 }),
    mk('faucet_gooseneck', roomId, -0.9, back - 0.15, { ly: 0.89 }),
    // Piano cottura + forno + cappa (a destra)
    mk('cooktop_4zone', roomId, 0.5, back, { ly: 0.86 }),
    mk('oven_builtin', roomId, 0.5, back, { ly: 0.15 }),
    mk('range_hood', roomId, 0.5, back - 0.1, { ly: 1.7 }),
    // Wall cabinets sopra il piano (60cm ciascuno, altezza appesa 1.55m)
    mk('wall_cabinet_60', roomId, -0.35, back - 0.15, { ly: 1.55 }),
    mk('wall_cabinet_60', roomId,  1.05, back - 0.15, { ly: 1.55 }),
    // Colonna pantry (altezza piena 2.10m) a destra
    mk('tall_pantry_60', roomId, 1.75, back + 0.1),
    // Frigo in angolo sinistro
    mk('refrigerator_double_door', roomId, -1.75, back + 0.3),
    // Elettrodomestici piano
    mk('microwave', roomId, -1.35, back, { ly: 0.86 }),
    mk('coffee_machine', roomId, -0.35, back, { ly: 0.86 }),
    mk('toaster', roomId, 1.35, back + 0.1, { ly: 0.86 }),
    mk('dishwasher', roomId, 1.35, back),

    // ── Isola centrale ────────────────────────────────────────
    mk('kitchen_island', roomId, 0, 0, { tint: ACCENT.island_green }),
    mk('kettle', roomId, 0.4, 0.15, { ly: 0.91 }),
    // Sgabelli sul lato pranzo dell'isola
    mk('bar_stool', roomId, -0.4, 0.7),
    mk('bar_stool', roomId,  0.4, 0.7),

    // ── Zona pranzo (fronte stanza) ──────────────────────────
    mk('dining_table_140', roomId, 0, l / 2 - 0.9, { ly: 0 }),
    mk('dining_chair', roomId, -0.7, l / 2 - 0.9, { rotationY: -Math.PI / 2 }),
    mk('dining_chair', roomId,  0.7, l / 2 - 0.9, { rotationY:  Math.PI / 2 }),
    mk('dining_chair', roomId,  0, l / 2 - 1.5),
    mk('dining_chair', roomId,  0, l / 2 - 0.3, { rotationY: Math.PI }),
    mk('kitchen_rug', roomId, 0, l / 2 - 0.9, { ly: 0.005 }),

    // ── Decorazione + illuminazione ──────────────────────────
    mk('ceiling_pendant_modern', roomId, -0.5, 0, { ly: 2.2 }),
    mk('ceiling_pendant_modern', roomId,  0.5, 0, { ly: 2.2 }),
    // Finestra sopra il lavello (parete Z-)
    mk('window_120x100', roomId, -0.9, back - 0.4, { ly: 1.35 }),
    mk('curtain_pair_120', roomId, -0.9, back - 0.42, { ly: 0.35 }),
    // Quadro sulla parete di destra
    mk('wall_picture_landscape', roomId, right - 0.06, l / 2 - 2.0, { ly: 1.3, rotationY: -Math.PI / 2 }),
  ];
  return inst;
}

// ═════════════════════════════════════════════════════════════════════
// LIVING ROOM — 3.6 × 3.2m
// ═════════════════════════════════════════════════════════════════════
export function livingRoomTemplate(roomId: string, w: number, l: number): InstancePlacement[] {
  const back = -l / 2 + 0.25;
  const front = l / 2 - 0.4;
  const inst: InstancePlacement[] = [
    // ── TV wall (Z-) ─────────────────────────────────────────
    mk('tv_unit', roomId, 0, back),
    mk('tv_55', roomId, 0, back - 0.08, { ly: 1.05 }),
    mk('bookshelf', roomId, -w / 2 + 0.2, back + 0.1, { rotationY: Math.PI / 2 }),

    // ── Seduta (fronte TV) ───────────────────────────────────
    mk('rug_living_large', roomId, 0, 0.25, { ly: 0.005 }),
    mk('sofa_3seat', roomId, 0, front, { rotationY: Math.PI }),
    mk('armchair', roomId, w / 2 - 0.55, -0.05, { rotationY: -Math.PI / 2 }),
    mk('coffee_table_rect', roomId, 0, 0.25),
    mk('side_table', roomId, w / 2 - 0.45, 0.7),
    mk('plant_large', roomId, w / 2 - 0.55, 1.1),
    mk('floor_lamp', roomId, -w / 2 + 0.4, front - 0.2),

    // ── Decor + luce ─────────────────────────────────────────
    mk('ceiling_pendant_modern', roomId, 0, 0.25, { ly: 2.2 }),
    mk('wall_picture_landscape', roomId, 0, back + 0.15, { ly: 1.6 }),
    // Finestra + tende sulla parete X+ (destra)
    mk('window_180x120', roomId, w / 2 - 0.05, 0.4, { ly: 1.15, rotationY: -Math.PI / 2 }),
    mk('curtain_pair_180', roomId, w / 2 - 0.08, 0.4, { ly: 0.35, rotationY: -Math.PI / 2 }),
  ];
  return inst;
}

// ═════════════════════════════════════════════════════════════════════
// BEDROOM — 4.4 × 3.0m
// ═════════════════════════════════════════════════════════════════════
export function bedroomTemplate(roomId: string, w: number, l: number): InstancePlacement[] {
  // Letto matrimoniale 1.85×2.05 → protagonista, contro parete Z-
  const back = -l / 2 + 1.15; // centro del letto (headboard sulla parete)
  const inst: InstancePlacement[] = [
    // ── Letto + comodini + lampade ───────────────────────────
    mk('bed_double', roomId, 0, back),
    mk('nightstand', roomId, -1.15, back - 0.85),
    mk('nightstand', roomId,  1.15, back - 0.85),
    mk('bedside_lamp', roomId, -1.15, back - 0.85, { ly: 0.52 }),
    mk('bedside_lamp', roomId,  1.15, back - 0.85, { ly: 0.52 }),

    // ── Armadio + specchio (parete X+) ───────────────────────
    mk('wardrobe_3door', roomId, w / 2 - 0.35, 0.4, { rotationY: -Math.PI / 2 }),

    // ── Cassettiera + specchio verticale (parete X-) ─────────
    mk('dresser', roomId, -w / 2 + 0.28, 0.2, { rotationY: Math.PI / 2 }),
    mk('mirror_tall', roomId, -w / 2 + 0.08, 0.2, { ly: 0.83, rotationY: Math.PI / 2 }),

    // ── Panca a piede letto ──────────────────────────────────
    mk('bedroom_bench', roomId, 0, back + 1.35),

    // ── Tappeto sotto e a piede letto ────────────────────────
    mk('rug_bedroom', roomId, 0, back + 0.3, { ly: 0.005 }),

    // ── Decorazione + luce ───────────────────────────────────
    mk('ceiling_pendant_modern', roomId, 0, 0.2, { ly: 2.2 }),
    // Quadro sopra il letto
    mk('bedroom_wall_art', roomId, 0, back - 1.15, { ly: 1.85 }),
    // Finestra + tende sulla parete Z+ (fronte)
    mk('window_120x100', roomId, 0, l / 2 - 0.05, { ly: 1.35, rotationY: Math.PI }),
    mk('curtain_pair_120', roomId, 0, l / 2 - 0.08, { ly: 0.35, rotationY: Math.PI }),
  ];
  return inst;
}

// ═════════════════════════════════════════════════════════════════════
// BATHROOM — 3.6 × 3.0m
// ═════════════════════════════════════════════════════════════════════
export function bathroomTemplate(roomId: string, w: number, l: number): InstancePlacement[] {
  const back = -l / 2 + 0.35;
  const inst: InstancePlacement[] = [
    // ── Vanity + specchio + accessori (parete Z- sinistra) ───
    mk('vanity_sink', roomId, -w / 2 + 0.6, back, { ly: 0 }),
    mk('mirror_round', roomId, -w / 2 + 0.6, back - 0.15, { ly: 1.5 }),
    mk('soap_dispenser', roomId, -w / 2 + 0.6, back, { ly: 0.96 }),
    mk('bathroom_shelf', roomId, -w / 2 + 0.6, back - 0.15, { ly: 1.9 }),

    // ── WC + Bidet (parete Z- destra) ────────────────────────
    mk('toilet', roomId, 0.2, back, { ly: 0 }),
    mk('bidet', roomId, 0.85, back, { ly: 0 }),

    // ── Doccia con vetro in angolo ────────────────────────────
    mk('shower_glass', roomId, w / 2 - 0.5, back + 0.55),

    // ── Vasca sulla parete Z+ (fronte-sinistra, non occlude camera) ──
    mk('bathtub', roomId, -w / 2 + 0.9, l / 2 - 0.5, { rotationY: 0 }),

    // ── Mobile bagno alto (parete X-, non centrale) ──────────
    mk('bathroom_cabinet', roomId, -w / 2 + 0.15, 0.2, { rotationY: Math.PI / 2 }),

    // ── Accessori tessili + rack ─────────────────────────────
    mk('towel_rack', roomId, w / 2 - 0.05, 0.3, { rotationY: -Math.PI / 2 }),
    mk('bath_mat', roomId, -w / 2 + 0.6, back + 0.7, { ly: 0.005 }),

    // ── Luce ──────────────────────────────────────────────────
    mk('ceiling_pendant_modern', roomId, 0, 0, { ly: 2.2 }),
    // Finestra sulla parete X+ (destra)
    mk('window_120x100', roomId, w / 2 - 0.05, 0, { ly: 1.5, rotationY: -Math.PI / 2 }),
    mk('curtain_pair_120', roomId, w / 2 - 0.08, 0, { ly: 0.5, rotationY: -Math.PI / 2 }),
  ];
  return inst;
}

export const TEMPLATES = {
  kitchen: kitchenTemplate,
  living_room: livingRoomTemplate,
  bedroom: bedroomTemplate,
  bathroom: bathroomTemplate,
} as const;

// ── Suggested per-room floor material ──
export type FloorMaterial = 'parquet_oak' | 'parquet_dark' | 'tile_light' | 'tile_dark' | 'marble';
export function suggestedFloor(roomType: string): FloorMaterial {
  switch (roomType) {
    case 'kitchen': return 'parquet_oak';
    case 'living_room': return 'parquet_dark';
    case 'bedroom': return 'parquet_oak';
    case 'bathroom': return 'tile_light';
    case 'dining_room': return 'parquet_dark';
    case 'entry': return 'tile_dark';
    case 'garage': return 'tile_dark';
    default: return 'parquet_oak';
  }
}
