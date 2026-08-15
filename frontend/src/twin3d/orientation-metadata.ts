/**
 * Orientation metadata per assetId.
 *
 * Convenzione: forwardAxis = "direzione naturale in cui punta l'oggetto"
 *   • Sedie: forward è dove guarda la seduta (schienale opposto)
 *   • Divani: forward = fronte seduta
 *   • TV / monitor: forward = schermo
 *   • Sanitari: forward = direzione d'uso
 *   • Wall art / mirror / TV / window: wallMounted=true → devono toccare la parete
 *
 * Se un asset non è in questo registro → orientazione libera (nessuna validazione).
 */
import type { OrientationMeta } from './types';

export const ORIENTATION: Record<string, OrientationMeta> = {
  // ── Kitchen ─────────────────────────────────────────────────
  dining_chair:              { forwardAxis: '+Z', placementSurface: 'floor' },
  dining_chair_upholstered:  { forwardAxis: '+Z', placementSurface: 'floor' },
  bar_stool:                 { forwardAxis: '+Z', placementSurface: 'floor' },
  kitchen_island:            { forwardAxis: '+Z', placementSurface: 'floor' },
  base_cabinet_60:           { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  base_cabinet_90:           { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  wall_cabinet_60:           { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 1.4 },
  wall_cabinet_90:           { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 1.4 },
  tall_pantry_60:            { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  refrigerator_double_door:  { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  oven_builtin:              { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  cooktop_4zone:             { forwardAxis: '+Y', placementSurface: 'countertop' },
  range_hood:                { forwardAxis: '+Z', placementSurface: 'ceiling', wallMounted: true, minY: 1.6 },
  microwave:                 { forwardAxis: '+Z', placementSurface: 'countertop' },
  sink_single_bowl:          { forwardAxis: '+Y', placementSurface: 'countertop' },
  faucet_gooseneck:          { forwardAxis: '+Z', placementSurface: 'countertop' },
  dishwasher:                { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  countertop_120:            { placementSurface: 'floor', minY: 0.8 },

  // ── Living ──────────────────────────────────────────────────
  sofa_2seat:  { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  sofa_3seat:  { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  armchair:    { forwardAxis: '+Z', placementSurface: 'floor' },
  coffee_table_rect:  { placementSurface: 'floor' },
  coffee_table_round: { placementSurface: 'floor' },
  tv_55:       { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.5 },
  tv_unit:     { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  bookshelf:   { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  floor_lamp:  { placementSurface: 'floor' },
  side_table:  { placementSurface: 'floor' },
  console_table: { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  plant_large: { placementSurface: 'floor' },
  rug_living_large: { placementSurface: 'floor' },

  // ── Bedroom ─────────────────────────────────────────────────
  bed_double:  { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  bed_single:  { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  nightstand:  { placementSurface: 'floor', wallMounted: true, originAtBack: true },
  wardrobe_2door: { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  wardrobe_3door: { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  dresser:     { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  mirror_tall: { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.4 },
  bedroom_bench: { forwardAxis: '+Z', placementSurface: 'floor' },
  bedside_lamp: { placementSurface: 'countertop' },
  bedroom_wall_art: { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 1.2 },
  rug_bedroom: { placementSurface: 'floor' },

  // ── Bathroom ────────────────────────────────────────────────
  toilet:      { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  bidet:       { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  vanity_sink: { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  mirror_round: { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 1.2 },
  shower_glass: { placementSurface: 'floor' },
  bathtub:     { placementSurface: 'floor', wallMounted: true, originAtBack: true },
  bathroom_cabinet: { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  towel_rack:  { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.8 },
  bath_mat:    { placementSurface: 'floor' },
  bathroom_shelf: { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 1.4 },
  soap_dispenser: { placementSurface: 'countertop' },

  // ── Structural (wall-mounted decor) ─────────────────────────
  wall_picture_landscape: { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 1.0 },
  wall_picture_abstract:  { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 1.0 },
  wall_picture_kids:      { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.9 },
  curtain_pair_120:  { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.2 },
  curtain_pair_180:  { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.2 },
  window_120x100:    { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.6 },
  window_180x120:    { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.6 },
  interior_door:     { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true },
  sliding_glass_door: { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true },
  ceiling_pendant_modern: { placementSurface: 'ceiling', ceilingMounted: true, minY: 1.8 },
  pendant_linear:     { placementSurface: 'ceiling', ceilingMounted: true, minY: 1.8 },

  // ── Dining ──────────────────────────────────────────────────
  dining_table_180:  { placementSurface: 'floor' },
  sideboard:         { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  wine_rack:         { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  bar_cart:          { placementSurface: 'floor' },
  centerpiece:       { placementSurface: 'countertop' },
  dining_rug:        { placementSurface: 'floor' },

  // ── Kids ────────────────────────────────────────────────────
  crib:              { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  kids_bed:          { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  toy_box:           { placementSurface: 'floor' },
  kids_desk:         { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  kids_chair:        { forwardAxis: '+Z', placementSurface: 'floor' },
  play_mat:          { placementSurface: 'floor' },
  teddy_bear:        { placementSurface: 'floor' },
  kids_wardrobe:     { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  changing_table:    { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },

  // ── Office ──────────────────────────────────────────────────
  desk_140:          { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  office_chair:      { forwardAxis: '+Z', placementSurface: 'floor' },
  monitor_27:        { forwardAxis: '+Z', placementSurface: 'countertop' },
  laptop_open:       { placementSurface: 'countertop' },
  keyboard:          { placementSurface: 'countertop' },
  printer:           { placementSurface: 'countertop' },
  filing_cabinet:    { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  bookcase_tall:     { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  desk_lamp:         { placementSurface: 'countertop' },
  whiteboard:        { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.9 },
  office_rug:        { placementSurface: 'floor' },

  // ── Laundry ─────────────────────────────────────────────────
  washing_machine:   { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  dryer:             { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  utility_sink:      { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  laundry_cabinet:   { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  ironing_board:     { placementSurface: 'floor' },
  laundry_basket:    { placementSurface: 'floor' },
  folding_table:     { placementSurface: 'floor' },
  detergent_bottle:  { placementSurface: 'countertop' },

  // ── Entry ───────────────────────────────────────────────────
  shoe_cabinet:      { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  coat_rack:         { placementSurface: 'floor' },
  entry_bench:       { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  wall_mirror:       { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 0.5 },
  umbrella_stand:    { placementSurface: 'floor' },
  console_entry:     { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  doormat:           { placementSurface: 'floor' },

  // ── Garage ──────────────────────────────────────────────────
  car_generic:       { forwardAxis: '+Z', placementSurface: 'floor' },
  workbench:         { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  tool_cabinet:      { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  garage_shelf:      { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  storage_box_large: { placementSurface: 'floor' },
  garage_bin:        { placementSurface: 'floor' },
  wall_toolboard:    { forwardAxis: '+Z', placementSurface: 'wall', wallMounted: true, minY: 1.1 },

  // ── Outdoor ─────────────────────────────────────────────────
  pool_8x4:          { placementSurface: 'floor' },
  pool_5x3:          { placementSurface: 'floor' },
  grass_patch_5x5:   { placementSurface: 'floor' },
  patio_4x4:         { placementSurface: 'floor' },
  garden_path_1m:    { placementSurface: 'floor' },
  garden_table:      { placementSurface: 'floor' },
  garden_chair:      { forwardAxis: '+Z', placementSurface: 'floor' },
  sun_lounger:       { forwardAxis: '+Y', placementSurface: 'floor' },
  parasol:           { placementSurface: 'floor' },
  bbq_grill:         { forwardAxis: '+Z', placementSurface: 'floor' },
  planter_box:       { placementSurface: 'floor' },
  tree_small:        { placementSurface: 'floor' },
  hedge_1m:          { placementSurface: 'floor' },
  outdoor_sofa:      { forwardAxis: '+Z', placementSurface: 'floor', wallMounted: true, originAtBack: true },
  fire_pit:          { placementSurface: 'floor' },
};

export function getOrientation(assetId: string): OrientationMeta | undefined {
  return ORIENTATION[assetId];
}
