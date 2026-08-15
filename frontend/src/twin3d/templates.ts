/**
 * Room Templates v3 — orientation-aware.
 *
 * Convenzioni di orientamento:
 *   rotationY = 0 → oggetto guarda +Z (avanti/nord)
 *   rotationY = π → guarda -Z (indietro/sud)
 *   rotationY = π/2 → guarda +X (est)
 *   rotationY = -π/2 → guarda -X (ovest)
 *
 * Chairs around table → rotationY punta verso il tavolo.
 * Wall-mounted → posizionati sulla parete (min distance from wall).
 * Nessuno scale forzato: 1u = 1m.
 */
import type { InstancePlacement } from './types';

let seq = 0;
const uid = (p: string) => `${p}_${Date.now().toString(36)}_${(seq++).toString(36)}`;

type Opts = Partial<Pick<InstancePlacement, 'ly' | 'rotationY' | 'scale' | 'tint' | 'meta'>>;
function mk(assetId: string, roomId: string, lx: number, lz: number, o: Opts = {}): InstancePlacement {
  return { instanceId: uid('i'), assetId, roomId, lx, lz, ly: o.ly ?? 0, rotationY: o.rotationY ?? 0, scale: o.scale, tint: o.tint, meta: o.meta };
}

// ═════════════════════════════════════════════════════════════════════
// KITCHEN 4.4 × 3.2m
// ═════════════════════════════════════════════════════════════════════
export function kitchenTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  const b = -l / 2 + 0.31; // back wall Z (contro parete Z-)
  return [
    // Base cabinets contro parete Z-, forward +Z (verso stanza)
    mk('base_cabinet_60', rid, -1.05, b), mk('base_cabinet_60', rid, -0.35, b),
    mk('base_cabinet_60', rid, 0.35, b), mk('base_cabinet_60', rid, 1.05, b),
    mk('countertop_120', rid, -0.6, b, { ly: 0.84 }), mk('countertop_120', rid, 0.6, b, { ly: 0.84 }),
    mk('sink_single_bowl', rid, -0.9, b, { ly: 0.86 }),
    mk('faucet_gooseneck', rid, -0.9, b - 0.15, { ly: 0.89 }),
    mk('cooktop_4zone', rid, 0.5, b, { ly: 0.86 }),
    mk('oven_builtin', rid, 0.5, b, { ly: 0.15 }),
    mk('range_hood', rid, 0.5, b - 0.1, { ly: 1.7 }),
    mk('wall_cabinet_60', rid, -0.35, b - 0.14, { ly: 1.55 }),
    mk('wall_cabinet_60', rid, 1.05, b - 0.14, { ly: 1.55 }),
    mk('tall_pantry_60', rid, 1.75, b + 0.1),
    mk('refrigerator_double_door', rid, -1.75, b + 0.3),
    mk('microwave', rid, -1.35, b, { ly: 0.86 }),
    mk('coffee_machine', rid, -0.35, b, { ly: 0.86 }),
    mk('dishwasher', rid, 1.35, b),
    // Island central, no rotation
    mk('kitchen_island', rid, 0, 0, { tint: '#2E4739' }),
    mk('kettle', rid, 0.4, 0.15, { ly: 0.91 }),
    // Bar stools facing island (guardano verso Z-)
    mk('bar_stool', rid, -0.4, 0.7, { rotationY: Math.PI }),
    mk('bar_stool', rid,  0.4, 0.7, { rotationY: Math.PI }),
    // Dining zone in front — table centrata; sedie orientate verso il tavolo
    mk('dining_table_140', rid, 0, l / 2 - 0.9),
    mk('dining_chair', rid, -0.7, l / 2 - 0.9, { rotationY: Math.PI / 2 }),   // west chair → faces +X
    mk('dining_chair', rid,  0.7, l / 2 - 0.9, { rotationY: -Math.PI / 2 }),  // east chair → faces -X
    mk('dining_chair', rid,  0, l / 2 - 1.5, { rotationY: 0 }),               // south → faces +Z (toward table)
    mk('dining_chair', rid,  0, l / 2 - 0.3, { rotationY: Math.PI }),         // north → faces -Z
    mk('kitchen_rug', rid, 0, l / 2 - 0.9, { ly: 0.005 }),
    // Decor
    mk('ceiling_pendant_modern', rid, -0.5, 0, { ly: 2.2 }),
    mk('ceiling_pendant_modern', rid,  0.5, 0, { ly: 2.2 }),
    mk('window_120x100', rid, -0.9, b - 0.4, { ly: 1.35 }),
    mk('curtain_pair_120', rid, -0.9, b - 0.42, { ly: 0.35 }),
    mk('wall_picture_landscape', rid, w / 2 - 0.06, l / 2 - 2.0, { ly: 1.3, rotationY: -Math.PI / 2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// LIVING ROOM 3.6 × 3.2m
// ═════════════════════════════════════════════════════════════════════
export function livingRoomTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  const back = -l / 2 + 0.22;
  const front = l / 2 - 0.55;
  return [
    // TV wall (Z-): unit contro parete, TV su unit
    mk('tv_unit', rid, 0, back),
    mk('tv_55', rid, 0, back - 0.06, { ly: 1.05 }),
    mk('bookshelf', rid, -w / 2 + 0.2, back + 0.5, { rotationY: Math.PI / 2 }),
    // Seduta: sofa 3seat contro parete Z+, guarda -Z (verso TV)
    mk('sofa_3seat', rid, 0, front, { rotationY: Math.PI }),
    mk('rug_living_large', rid, 0, 0.3, { ly: 0.005 }),
    mk('coffee_table_rect', rid, 0, 0.35),
    // Poltrona sul lato X+, guarda -X (verso soggiorno)
    mk('armchair', rid, w / 2 - 0.55, 0, { rotationY: -Math.PI / 2 }),
    mk('side_table', rid, w / 2 - 0.4, 0.9),
    mk('plant_large', rid, w / 2 - 0.55, 1.15),
    mk('floor_lamp', rid, -w / 2 + 0.45, front - 0.2),
    // Decor
    mk('ceiling_pendant_modern', rid, 0, 0.35, { ly: 2.2 }),
    mk('wall_picture_landscape', rid, 0, back + 0.05, { ly: 1.6 }),
    mk('window_180x120', rid, w / 2 - 0.05, 0.6, { ly: 1.2, rotationY: -Math.PI / 2 }),
    mk('curtain_pair_180', rid, w / 2 - 0.08, 0.6, { ly: 0.35, rotationY: -Math.PI / 2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// BEDROOM (matrimoniale) 4.4 × 3.0m
// ═════════════════════════════════════════════════════════════════════
export function bedroomTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  const b = -l / 2 + 1.15; // centro letto — testata contro parete Z-
  return [
    mk('bed_double', rid, 0, b),
    mk('nightstand', rid, -1.2, b - 0.9),
    mk('nightstand', rid,  1.2, b - 0.9),
    mk('bedside_lamp', rid, -1.2, b - 0.9, { ly: 0.52 }),
    mk('bedside_lamp', rid,  1.2, b - 0.9, { ly: 0.52 }),
    // Armadio contro parete X+, guarda -X (verso stanza)
    mk('wardrobe_3door', rid, w / 2 - 0.35, 0.4, { rotationY: -Math.PI / 2 }),
    // Cassettiera contro parete X-, guarda +X
    mk('dresser', rid, -w / 2 + 0.28, 0.2, { rotationY: Math.PI / 2 }),
    mk('mirror_tall', rid, -w / 2 + 0.05, 0.2, { ly: 0.83, rotationY: Math.PI / 2 }),
    mk('bedroom_bench', rid, 0, b + 1.35, { rotationY: 0 }),
    mk('rug_bedroom', rid, 0, b + 0.4, { ly: 0.005 }),
    mk('ceiling_pendant_modern', rid, 0, 0.2, { ly: 2.2 }),
    mk('bedroom_wall_art', rid, 0, b - 1.15, { ly: 1.9 }),
    mk('window_120x100', rid, 0, l / 2 - 0.05, { ly: 1.35, rotationY: Math.PI }),
    mk('curtain_pair_120', rid, 0, l / 2 - 0.08, { ly: 0.35, rotationY: Math.PI }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// BATHROOM 3.6 × 3.0m
// ═════════════════════════════════════════════════════════════════════
export function bathroomTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  const b = -l / 2 + 0.31;
  return [
    mk('vanity_sink', rid, -w / 2 + 0.55, b, { ly: 0 }),
    mk('mirror_round', rid, -w / 2 + 0.55, b - 0.08, { ly: 1.5 }),
    mk('soap_dispenser', rid, -w / 2 + 0.55, b, { ly: 0.96 }),
    mk('bathroom_shelf', rid, -w / 2 + 0.55, b - 0.08, { ly: 1.9 }),
    mk('toilet', rid, 0.2, b, { ly: 0 }),
    mk('bidet', rid, 0.85, b, { ly: 0 }),
    mk('shower_glass', rid, w / 2 - 0.5, b + 0.6),
    mk('bathtub', rid, -w / 2 + 0.85, l / 2 - 0.45, { rotationY: 0 }),
    mk('bathroom_cabinet', rid, -w / 2 + 0.15, 0, { rotationY: Math.PI / 2 }),
    mk('towel_rack', rid, w / 2 - 0.05, 0.3, { rotationY: -Math.PI / 2 }),
    mk('bath_mat', rid, -w / 2 + 0.55, b + 0.7, { ly: 0.005 }),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.2 }),
    mk('window_120x100', rid, w / 2 - 0.05, 0, { ly: 1.5, rotationY: -Math.PI / 2 }),
    mk('curtain_pair_120', rid, w / 2 - 0.08, 0, { ly: 0.5, rotationY: -Math.PI / 2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// DINING ROOM 4.4 × 3.6m
// ═════════════════════════════════════════════════════════════════════
export function diningRoomTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('dining_rug', rid, 0, 0, { ly: 0.005 }),
    mk('dining_table_180', rid, 0, 0),
    // 6 chairs
    mk('dining_chair_upholstered', rid, -0.7, -0.85, { rotationY: 0 }),
    mk('dining_chair_upholstered', rid,  0.7, -0.85, { rotationY: 0 }),
    mk('dining_chair_upholstered', rid, -0.7,  0.85, { rotationY: Math.PI }),
    mk('dining_chair_upholstered', rid,  0.7,  0.85, { rotationY: Math.PI }),
    mk('dining_chair_upholstered', rid, -1.1,  0, { rotationY: Math.PI / 2 }),
    mk('dining_chair_upholstered', rid,  1.1,  0, { rotationY: -Math.PI / 2 }),
    mk('centerpiece', rid, 0, 0, { ly: 0.8 }),
    // Sideboard contro parete Z-
    mk('sideboard', rid, 0, -l / 2 + 0.24, { rotationY: 0 }),
    mk('wine_rack', rid, -w / 2 + 0.18, l / 2 - 0.6, { rotationY: Math.PI / 2 }),
    mk('bar_cart', rid, w / 2 - 0.5, l / 2 - 0.5, { rotationY: 0 }),
    mk('pendant_linear', rid, 0, 0, { ly: 2.1 }),
    mk('window_180x120', rid, 0, l / 2 - 0.05, { ly: 1.2, rotationY: Math.PI }),
    mk('curtain_pair_180', rid, 0, l / 2 - 0.08, { ly: 0.35, rotationY: Math.PI }),
    mk('wall_picture_abstract', rid, w / 2 - 0.06, 0, { ly: 1.5, rotationY: -Math.PI / 2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// BEDROOM SINGLE 3.4 × 3.0m
// ═════════════════════════════════════════════════════════════════════
export function bedroomSingleTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  const b = -l / 2 + 1.05;
  return [
    mk('bed_single', rid, -w / 2 + 0.5, b, { rotationY: 0 }),
    mk('nightstand', rid, -w / 2 + 1.15, b - 0.8),
    mk('bedside_lamp', rid, -w / 2 + 1.15, b - 0.8, { ly: 0.52 }),
    mk('wardrobe_2door', rid, w / 2 - 0.32, 0.2, { rotationY: -Math.PI / 2 }),
    mk('desk_140', rid, 0, l / 2 - 0.4, { rotationY: Math.PI }),
    mk('office_chair', rid, 0, l / 2 - 1.0, { rotationY: Math.PI }),
    mk('bookcase_tall', rid, w / 2 - 0.2, l / 2 - 0.5, { rotationY: -Math.PI / 2 }),
    mk('rug_bedroom', rid, -0.3, 0, { ly: 0.005, scale: 0.85 }),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.2 }),
    mk('window_120x100', rid, -w / 2 + 0.05, 0, { ly: 1.35, rotationY: Math.PI / 2 }),
    mk('curtain_pair_120', rid, -w / 2 + 0.08, 0, { ly: 0.35, rotationY: Math.PI / 2 }),
    mk('wall_picture_landscape', rid, -w / 2 + 0.5, -l / 2 + 0.05, { ly: 1.7 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// KIDS ROOM (bambino) 3.6 × 3.2m
// ═════════════════════════════════════════════════════════════════════
export function kidsRoomBoyTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  const b = -l / 2 + 1.0;
  return [
    mk('kids_bed', rid, -w / 2 + 0.55, b, { rotationY: 0 }),
    mk('nightstand', rid, -w / 2 + 1.25, b - 0.8),
    mk('bedside_lamp', rid, -w / 2 + 1.25, b - 0.8, { ly: 0.52 }),
    mk('kids_wardrobe', rid, w / 2 - 0.28, 0.4, { rotationY: -Math.PI / 2 }),
    mk('kids_desk', rid, 0.5, l / 2 - 0.32, { rotationY: Math.PI }),
    mk('kids_chair', rid, 0.5, l / 2 - 0.92, { rotationY: Math.PI }),
    mk('toy_box', rid, -w / 2 + 0.4, l / 2 - 0.5, { rotationY: Math.PI / 2 }),
    mk('teddy_bear', rid, -w / 2 + 0.9, b - 0.7, { ly: 0.5 }),
    mk('play_mat', rid, -0.3, 0.3, { ly: 0.005 }),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.2 }),
    mk('window_120x100', rid, 0, l / 2 - 0.05, { ly: 1.35, rotationY: Math.PI }),
    mk('curtain_pair_120', rid, 0, l / 2 - 0.08, { ly: 0.35, rotationY: Math.PI }),
    mk('wall_picture_kids', rid, -w / 2 + 0.55, -l / 2 + 0.05, { ly: 1.5 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// KIDS ROOM (bambina) 3.6 × 3.2m — variazione neonato/bimba con crib
// ═════════════════════════════════════════════════════════════════════
export function kidsRoomGirlTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  const b = -l / 2 + 0.5;
  return [
    mk('crib', rid, -w / 2 + 0.75, b, { rotationY: Math.PI / 2 }),
    mk('changing_table', rid, w / 2 - 0.3, b + 0.5, { rotationY: -Math.PI / 2 }),
    mk('kids_wardrobe', rid, w / 2 - 0.28, l / 2 - 0.7, { rotationY: -Math.PI / 2 }),
    mk('kids_desk', rid, -w / 2 + 0.32, l / 2 - 0.55, { rotationY: Math.PI / 2 }),
    mk('kids_chair', rid, -w / 2 + 0.9, l / 2 - 0.55, { rotationY: -Math.PI / 2 }),
    mk('toy_box', rid, 0.2, l / 2 - 0.5),
    mk('teddy_bear', rid, 0.5, b + 0.2, { ly: 0 }),
    mk('play_mat', rid, -0.1, 0.3, { ly: 0.005 }),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.2 }),
    mk('window_120x100', rid, 0, l / 2 - 0.05, { ly: 1.35, rotationY: Math.PI }),
    mk('curtain_pair_120', rid, 0, l / 2 - 0.08, { ly: 0.35, rotationY: Math.PI }),
    mk('wall_picture_kids', rid, w / 2 - 0.06, 0, { ly: 1.4, rotationY: -Math.PI / 2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// OFFICE / STUDY 3.6 × 3.0m
// ═════════════════════════════════════════════════════════════════════
export function officeTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('desk_140', rid, 0, -l / 2 + 0.4, { rotationY: 0 }),
    mk('office_chair', rid, 0, -l / 2 + 1.1, { rotationY: 0 }),
    mk('monitor_27', rid, -0.35, -l / 2 + 0.4, { ly: 0.79 }),
    mk('monitor_27', rid,  0.35, -l / 2 + 0.4, { ly: 0.79 }),
    mk('keyboard', rid, 0, -l / 2 + 0.65, { ly: 0.79 }),
    mk('laptop_open', rid, -0.8, -l / 2 + 0.4, { ly: 0.79 }),
    mk('desk_lamp', rid, 0.6, -l / 2 + 0.4, { ly: 0.79 }),
    mk('bookcase_tall', rid, -w / 2 + 0.2, l / 2 - 0.5, { rotationY: Math.PI / 2 }),
    mk('filing_cabinet', rid, w / 2 - 0.25, -l / 2 + 0.4, { rotationY: -Math.PI / 2 }),
    mk('printer', rid, w / 2 - 0.25, l / 2 - 0.5, { rotationY: -Math.PI / 2, ly: 0.85 }),
    mk('whiteboard', rid, 0, -l / 2 - 0.02, { ly: 1.5 }),
    mk('office_rug', rid, 0, 0.2, { ly: 0.005 }),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.2 }),
    mk('window_180x120', rid, w / 2 - 0.05, 0.5, { ly: 1.2, rotationY: -Math.PI / 2 }),
    mk('curtain_pair_180', rid, w / 2 - 0.08, 0.5, { ly: 0.35, rotationY: -Math.PI / 2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// LAUNDRY 2.6 × 2.4m
// ═════════════════════════════════════════════════════════════════════
export function laundryTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  const b = -l / 2 + 0.34;
  return [
    mk('washing_machine', rid, -w / 2 + 0.4, b),
    mk('dryer', rid, -w / 2 + 1.05, b),
    mk('utility_sink', rid, w / 2 - 0.35, b),
    mk('laundry_cabinet', rid, 0, l / 2 - 0.3, { rotationY: Math.PI }),
    mk('folding_table', rid, 0, 0),
    mk('ironing_board', rid, w / 2 - 0.2, l / 2 - 0.7, { rotationY: 0 }),
    mk('laundry_basket', rid, -w / 2 + 0.28, l / 2 - 0.5),
    mk('detergent_bottle', rid, w / 2 - 0.7, b, { ly: 1.04 }),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.2 }),
    mk('window_120x100', rid, w / 2 - 0.05, 0, { ly: 1.5, rotationY: -Math.PI / 2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// ENTRY 2.8 × 2.0m
// ═════════════════════════════════════════════════════════════════════
export function entryTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('doormat', rid, 0, l / 2 - 0.35, { ly: 0.005 }),
    mk('console_entry', rid, 0, -l / 2 + 0.2),
    mk('wall_mirror', rid, 0, -l / 2 - 0.02, { ly: 1.4 }),
    mk('shoe_cabinet', rid, -w / 2 + 0.25, 0, { rotationY: Math.PI / 2 }),
    mk('entry_bench', rid, w / 2 - 0.55, 0, { rotationY: -Math.PI / 2 }),
    mk('coat_rack', rid, w / 2 - 0.4, l / 2 - 0.4),
    mk('umbrella_stand', rid, -w / 2 + 0.25, l / 2 - 0.4),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.2 }),
    mk('wall_picture_landscape', rid, -0.6, -l / 2 - 0.02, { ly: 1.7 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// STORAGE (ripostiglio) 2.0 × 2.0m
// ═════════════════════════════════════════════════════════════════════
export function storageTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('garage_shelf', rid, -w / 2 + 0.28, 0, { rotationY: Math.PI / 2 }),
    mk('garage_shelf', rid,  w / 2 - 0.28, 0, { rotationY: -Math.PI / 2 }),
    mk('storage_box_large', rid, 0, -l / 2 + 0.35),
    mk('storage_box_large', rid, 0, -l / 2 + 0.9, { ly: 0.56 }),
    mk('laundry_basket', rid, 0, l / 2 - 0.5),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// GARAGE 6.0 × 5.5m (spazio per auto)
// ═════════════════════════════════════════════════════════════════════
export function garageTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('car_generic', rid, 0.3, 0.2, { rotationY: 0 }),
    mk('workbench', rid, -w / 2 + 0.35, l / 2 - 0.6, { rotationY: Math.PI / 2 }),
    mk('tool_cabinet', rid, -w / 2 + 0.25, -l / 2 + 0.7, { rotationY: Math.PI / 2 }),
    mk('garage_shelf', rid, w / 2 - 0.28, -l / 2 + 0.8, { rotationY: -Math.PI / 2 }),
    mk('garage_shelf', rid, w / 2 - 0.28, l / 2 - 0.8, { rotationY: -Math.PI / 2 }),
    mk('storage_box_large', rid, w / 2 - 0.6, 0.4, { rotationY: 0 }),
    mk('garage_bin', rid, -w / 2 + 0.3, 0.4),
    mk('wall_toolboard', rid, -w / 2 + 0.03, l / 2 - 1.5, { ly: 1.5, rotationY: Math.PI / 2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// BASEMENT / TAVERNA 5.0 × 4.0m
// ═════════════════════════════════════════════════════════════════════
export function basementTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('sofa_3seat', rid, 0, l / 2 - 0.6, { rotationY: Math.PI }),
    mk('coffee_table_round', rid, 0, 0.3),
    mk('bar_cart', rid, w / 2 - 0.6, -l / 2 + 0.5),
    mk('wine_rack', rid, -w / 2 + 0.2, -l / 2 + 0.6, { rotationY: Math.PI / 2 }),
    mk('tv_unit', rid, 0, -l / 2 + 0.24),
    mk('tv_55', rid, 0, -l / 2 + 0.18, { ly: 1.05 }),
    mk('bookshelf', rid, -w / 2 + 0.2, l / 2 - 0.6, { rotationY: Math.PI / 2 }),
    mk('rug_living_large', rid, 0, 0.3, { ly: 0.005 }),
    mk('floor_lamp', rid, w / 2 - 0.6, l / 2 - 0.4),
    mk('ceiling_pendant_modern', rid, -1, 0, { ly: 2.2 }),
    mk('ceiling_pendant_modern', rid,  1, 0, { ly: 2.2 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// CELLAR (cantina) 3.0 × 2.5m
// ═════════════════════════════════════════════════════════════════════
export function cellarTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('wine_rack', rid, -w / 2 + 0.2, -l / 2 + 0.6, { rotationY: Math.PI / 2 }),
    mk('wine_rack', rid, -w / 2 + 0.2, l / 2 - 0.6, { rotationY: Math.PI / 2 }),
    mk('wine_rack', rid, w / 2 - 0.2, -l / 2 + 0.6, { rotationY: -Math.PI / 2 }),
    mk('wine_rack', rid, w / 2 - 0.2, l / 2 - 0.6, { rotationY: -Math.PI / 2 }),
    mk('storage_box_large', rid, 0, 0),
    mk('storage_box_large', rid, 0, 0, { ly: 0.56 }),
    mk('bar_cart', rid, w / 2 - 0.6, 0),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.0 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// ATTIC (mansarda) 4.0 × 3.5m (soffitto inclinato — gestito da RoomShell)
// ═════════════════════════════════════════════════════════════════════
export function atticTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    // Bed pushed toward wall higher side (X-)
    mk('bed_single', rid, -w / 2 + 0.6, 0, { rotationY: Math.PI / 2 }),
    mk('nightstand', rid, -w / 2 + 0.6, -0.9),
    mk('bedside_lamp', rid, -w / 2 + 0.6, -0.9, { ly: 0.52 }),
    mk('bookcase_tall', rid, -w / 2 + 0.2, l / 2 - 0.5, { rotationY: Math.PI / 2 }),
    mk('desk_140', rid, 0.5, l / 2 - 0.4, { rotationY: Math.PI }),
    mk('office_chair', rid, 0.5, l / 2 - 1.0, { rotationY: Math.PI }),
    mk('rug_bedroom', rid, -0.2, 0, { ly: 0.005, scale: 0.8 }),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 1.8 }),
    mk('window_120x100', rid, 0, l / 2 - 0.05, { ly: 0.9, rotationY: Math.PI }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// LOFT (solaio) 4.0 × 3.5m — altezza ridotta, quasi vuoto
// ═════════════════════════════════════════════════════════════════════
export function loftTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('storage_box_large', rid, -w / 2 + 0.6, -l / 2 + 0.5),
    mk('storage_box_large', rid, -w / 2 + 0.6, -l / 2 + 1.1),
    mk('storage_box_large', rid, w / 2 - 0.6, -l / 2 + 0.5),
    mk('garage_shelf', rid, w / 2 - 0.28, l / 2 - 1.0, { rotationY: -Math.PI / 2 }),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 1.5 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// OUTDOOR — BALCONY 3.0 × 1.6m (semi-outdoor, parapetto)
// ═════════════════════════════════════════════════════════════════════
export function balconyTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('garden_chair', rid, -0.7, 0, { rotationY: Math.PI }),
    mk('garden_chair', rid,  0.7, 0, { rotationY: Math.PI }),
    mk('garden_table', rid, 0, 0, { scale: 0.6 }),
    mk('planter_box', rid, -w / 2 + 0.25, l / 2 - 0.25, { rotationY: 0 }),
    mk('planter_box', rid,  w / 2 - 0.25, l / 2 - 0.25, { rotationY: 0 }),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// TERRACE 5.0 × 3.5m
// ═════════════════════════════════════════════════════════════════════
export function terraceTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('outdoor_sofa', rid, -1.0, l / 2 - 0.55, { rotationY: Math.PI }),
    mk('sun_lounger', rid, 1.5, 0, { rotationY: -Math.PI / 2 }),
    mk('garden_table', rid, -1.0, 0, { scale: 0.7 }),
    mk('garden_chair', rid, -1.6, 0, { rotationY: Math.PI / 2 }),
    mk('parasol', rid, 0.5, -l / 2 + 0.6, { ly: 0 }),
    mk('planter_box', rid, -w / 2 + 0.25, -l / 2 + 0.25),
    mk('planter_box', rid,  w / 2 - 0.25, -l / 2 + 0.25),
    mk('tree_small', rid, w / 2 - 0.7, l / 2 - 0.8),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// GARDEN 8.0 × 6.0m
// ═════════════════════════════════════════════════════════════════════
export function gardenTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('grass_patch_5x5', rid, 0, 0, { ly: 0.005 }),
    mk('tree_small', rid, -w / 2 + 1.0, -l / 2 + 1.0),
    mk('tree_small', rid, w / 2 - 1.0, l / 2 - 1.0),
    mk('hedge_1m', rid, -w / 2 + 0.5, 1.5),
    mk('hedge_1m', rid, -w / 2 + 1.5, 1.5),
    mk('hedge_1m', rid, w / 2 - 0.5, -1.5),
    mk('garden_path_1m', rid, 0, -0.5, { ly: 0.005 }),
    mk('garden_path_1m', rid, 0, 0.5, { ly: 0.005 }),
    mk('garden_table', rid, 1.5, 1.0),
    mk('garden_chair', rid, 1.5, 0.4, { rotationY: 0 }),
    mk('garden_chair', rid, 1.5, 1.6, { rotationY: Math.PI }),
    mk('planter_box', rid, -1.5, l / 2 - 0.4),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// PATIO 4.5 × 4.0m
// ═════════════════════════════════════════════════════════════════════
export function patioTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('patio_4x4', rid, 0, 0, { ly: 0.005 }),
    mk('outdoor_sofa', rid, -0.8, l / 2 - 0.6, { rotationY: Math.PI }),
    mk('garden_chair', rid, 1.2, 0.4, { rotationY: Math.PI / 2 }),
    mk('garden_table', rid, 0.5, 0.4),
    mk('parasol', rid, 1.0, -l / 2 + 0.6),
    mk('fire_pit', rid, -1.4, -l / 2 + 0.8),
    mk('planter_box', rid, w / 2 - 0.35, l / 2 - 0.3),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// POOL AREA 9.0 × 6.0m
// ═════════════════════════════════════════════════════════════════════
export function poolAreaTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('pool_8x4', rid, 0, -0.4, { ly: -0.15 }),
    mk('sun_lounger', rid, -w / 2 + 1.5, l / 2 - 1.0, { rotationY: 0 }),
    mk('sun_lounger', rid,  w / 2 - 1.5, l / 2 - 1.0, { rotationY: 0 }),
    mk('parasol', rid, w / 2 - 1.5, l / 2 - 0.5),
    mk('garden_table', rid, w / 2 - 2.5, l / 2 - 0.8, { scale: 0.6 }),
    mk('tree_small', rid, -w / 2 + 0.8, -l / 2 + 0.8),
    mk('tree_small', rid, w / 2 - 0.8, -l / 2 + 0.8),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// BBQ AREA 4.0 × 3.5m
// ═════════════════════════════════════════════════════════════════════
export function bbqAreaTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('patio_4x4', rid, 0, 0, { ly: 0.005, scale: 0.9 }),
    mk('bbq_grill', rid, 0, -l / 2 + 0.4),
    mk('outdoor_sofa', rid, 0, l / 2 - 0.6, { rotationY: Math.PI }),
    mk('garden_table', rid, 0, 0.4, { scale: 0.7 }),
    mk('garden_chair', rid, -1.0, 0.4, { rotationY: Math.PI / 2 }),
    mk('garden_chair', rid,  1.0, 0.4, { rotationY: -Math.PI / 2 }),
    mk('fire_pit', rid, -w / 2 + 0.7, -l / 2 + 0.8),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// VERANDA 4.0 × 3.0m (semi-outdoor, tetto pieno)
// ═════════════════════════════════════════════════════════════════════
export function verandaTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('outdoor_sofa', rid, 0, l / 2 - 0.55, { rotationY: Math.PI }),
    mk('garden_table', rid, 0, 0.4, { scale: 0.7 }),
    mk('garden_chair', rid, -1.0, 0.4, { rotationY: Math.PI / 2 }),
    mk('garden_chair', rid,  1.0, 0.4, { rotationY: -Math.PI / 2 }),
    mk('planter_box', rid, -w / 2 + 0.3, -l / 2 + 0.3),
    mk('planter_box', rid,  w / 2 - 0.3, -l / 2 + 0.3),
    mk('ceiling_pendant_modern', rid, 0, 0, { ly: 2.0 }),
    mk('floor_lamp', rid, w / 2 - 0.5, l / 2 - 0.5),
  ];
}

// ═════════════════════════════════════════════════════════════════════
// DRIVEWAY 6.0 × 3.0m (vialetto)
// ═════════════════════════════════════════════════════════════════════
export function drivewayTemplate(rid: string, w: number, l: number): InstancePlacement[] {
  return [
    mk('car_generic', rid, -1.0, 0),
    mk('hedge_1m', rid, -w / 2 + 0.5, l / 2 - 0.5),
    mk('hedge_1m', rid, -w / 2 + 1.5, l / 2 - 0.5),
    mk('hedge_1m', rid,  w / 2 - 0.5, l / 2 - 0.5),
    mk('hedge_1m', rid,  w / 2 - 1.5, l / 2 - 0.5),
    mk('tree_small', rid, -w / 2 + 0.7, -l / 2 + 0.7),
    mk('planter_box', rid, w / 2 - 0.35, -l / 2 + 0.35),
  ];
}

// ─────────────────────────────────────────────────────────────────────
// Registry
// ─────────────────────────────────────────────────────────────────────
export const TEMPLATES = {
  kitchen: kitchenTemplate,
  living_room: livingRoomTemplate,
  bedroom: bedroomTemplate,
  bedroom_single: bedroomSingleTemplate,
  kids_room_boy: kidsRoomBoyTemplate,
  kids_room_girl: kidsRoomGirlTemplate,
  kids_room: kidsRoomBoyTemplate,
  bathroom: bathroomTemplate,
  dining_room: diningRoomTemplate,
  office: officeTemplate,
  study: officeTemplate,
  laundry: laundryTemplate,
  entry: entryTemplate,
  storage: storageTemplate,
  garage: garageTemplate,
  basement: basementTemplate,
  cellar: cellarTemplate,
  attic: atticTemplate,
  loft: loftTemplate,
  balcony: balconyTemplate,
  terrace: terraceTemplate,
  garden: gardenTemplate,
  patio: patioTemplate,
  pool_area: poolAreaTemplate,
  bbq_area: bbqAreaTemplate,
  veranda: verandaTemplate,
  driveway: drivewayTemplate,
} as const;

// ─────────────────────────────────────────────────────────────────────
// Room defaults
// ─────────────────────────────────────────────────────────────────────
import type { RoomKind, RoofMode, FloorMaterial, RoomType } from './types';

export function defaultKind(t: RoomType): RoomKind {
  if (['balcony', 'terrace', 'veranda'].includes(t)) return 'semiOutdoor';
  if (['garden', 'patio', 'pool_area', 'bbq_area', 'driveway'].includes(t)) return 'outdoor';
  return 'indoor';
}
export function defaultRoof(t: RoomType): RoofMode {
  if (['garden', 'patio', 'pool_area', 'bbq_area', 'driveway', 'terrace'].includes(t)) return 'none';
  if (t === 'balcony') return 'parapet';
  if (t === 'attic') return 'sloped_gable';
  if (t === 'loft') return 'sloped_mono';
  return 'flat';
}
export function defaultFloor(t: RoomType): FloorMaterial {
  switch (t) {
    case 'kitchen': return 'parquet_oak';
    case 'living_room': return 'parquet_dark';
    case 'bedroom': case 'bedroom_single': case 'kids_room': case 'kids_room_boy': case 'kids_room_girl': case 'attic': return 'parquet_oak';
    case 'bathroom': case 'laundry': return 'tile_light';
    case 'dining_room': return 'parquet_dark';
    case 'entry': return 'marble';
    case 'office': case 'study': return 'parquet_oak';
    case 'storage': return 'tile_dark';
    case 'garage': case 'cellar': case 'basement': case 'loft': return 'concrete';
    case 'balcony': case 'veranda': return 'wood_deck';
    case 'terrace': case 'patio': case 'bbq_area': return 'stone_patio';
    case 'garden': return 'grass';
    case 'pool_area': return 'stone_patio';
    case 'driveway': return 'gravel';
  }
  return 'parquet_oak';
}

// Suggested default room dimensions
export function defaultDims(t: RoomType): { w: number; l: number; h: number } {
  switch (t) {
    case 'kitchen': return { w: 4.4, l: 3.2, h: 2.7 };
    case 'living_room': return { w: 3.6, l: 3.2, h: 2.7 };
    case 'bedroom': return { w: 4.4, l: 3.0, h: 2.7 };
    case 'bedroom_single': return { w: 3.4, l: 3.0, h: 2.7 };
    case 'kids_room_boy': case 'kids_room_girl': case 'kids_room': return { w: 3.6, l: 3.2, h: 2.7 };
    case 'bathroom': return { w: 3.6, l: 3.0, h: 2.7 };
    case 'dining_room': return { w: 4.4, l: 3.6, h: 2.7 };
    case 'office': case 'study': return { w: 3.6, l: 3.0, h: 2.7 };
    case 'laundry': return { w: 2.6, l: 2.4, h: 2.7 };
    case 'entry': return { w: 2.8, l: 2.0, h: 2.7 };
    case 'storage': return { w: 2.0, l: 2.0, h: 2.7 };
    case 'garage': return { w: 6.0, l: 5.5, h: 2.8 };
    case 'basement': return { w: 5.0, l: 4.0, h: 2.5 };
    case 'cellar': return { w: 3.0, l: 2.5, h: 2.4 };
    case 'attic': return { w: 4.0, l: 3.5, h: 2.6 };
    case 'loft': return { w: 4.0, l: 3.5, h: 1.6 };
    case 'balcony': return { w: 3.0, l: 1.6, h: 1.2 };
    case 'terrace': return { w: 5.0, l: 3.5, h: 1.2 };
    case 'garden': return { w: 8.0, l: 6.0, h: 0 };
    case 'patio': return { w: 4.5, l: 4.0, h: 0 };
    case 'pool_area': return { w: 9.0, l: 6.0, h: 0 };
    case 'bbq_area': return { w: 4.0, l: 3.5, h: 0 };
    case 'veranda': return { w: 4.0, l: 3.0, h: 2.5 };
    case 'driveway': return { w: 6.0, l: 3.0, h: 0 };
  }
  return { w: 3.5, l: 3.0, h: 2.7 };
}
