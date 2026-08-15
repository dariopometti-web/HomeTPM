/**
 * Quality profiles per Digital Twin V2.
 *
 * OVERVIEW_QUALITY: rendering semplificato per la miniatura casa
 *   • decor hidden (small items non leggibili)
 *   • shadow map ridotta
 *   • no contact shadows
 *   • instancing aggressivo
 *
 * ROOM_QUALITY: massima fedeltà per la stanza selezionata
 *   • tutti gli asset visibili
 *   • shadow map full
 *   • contact shadows
 *   • instancing quando disponibile
 */

export type QualityProfile = 'overview' | 'room';

export interface QualityConfig {
  profile: QualityProfile;
  hideDecor: boolean;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  contactShadows: boolean;
  enableInstancing: boolean;
  /** Max texture size hint (per future use; runtime downscale se necessario) */
  maxTextureSize: number;
}

export const OVERVIEW_QUALITY: QualityConfig = {
  profile: 'overview',
  hideDecor: true,
  shadowMapSize: 1024,
  shadowsEnabled: true,
  contactShadows: false,
  enableInstancing: true,
  maxTextureSize: 1024,
};

export const ROOM_QUALITY: QualityConfig = {
  profile: 'room',
  hideDecor: false,
  shadowMapSize: 2048,
  shadowsEnabled: true,
  contactShadows: true,
  enableInstancing: true,
  maxTextureSize: 2048,
};

/**
 * Asset "decorativi" — piccoli oggetti che non contribuiscono alla leggibilità
 * di una stanza vista dall'alto/isometrica. Vengono nascosti in OVERVIEW_QUALITY.
 */
export const DECOR_ASSETS = new Set<string>([
  // Kitchen small
  'kettle', 'coffee_machine', 'toaster',
  'soap_dispenser', 'detergent_bottle', 'place_setting', 'centerpiece',
  // Wall art + curtains (visibili solo in room view — in overview senza pareti sono fluttuanti)
  'wall_picture_landscape', 'wall_picture_abstract', 'wall_picture_kids',
  'bedroom_wall_art',
  'curtain_pair_120', 'curtain_pair_180',
  'window_120x100', 'window_180x120',
  // Bedside / desk small
  'bedside_lamp', 'desk_lamp', 'teddy_bear',
  // Bath accessories
  'bath_mat', 'bathroom_shelf', 'towel_rack',
  // Doormats / small textiles
  'doormat', 'kitchen_mat', 'play_mat',
  // Office small
  'laptop_open', 'keyboard',
  // Kids small
  // Outdoor small
  'planter_box', 'garden_path_1m',
]);

export function isDecor(assetId: string): boolean {
  return DECOR_ASSETS.has(assetId);
}

/**
 * Decide se renderizzare un asset nel profilo corrente.
 */
export function shouldRender(assetId: string, cfg: QualityConfig): boolean {
  if (cfg.hideDecor && isDecor(assetId)) return false;
  return true;
}

/**
 * Group instances by (assetId, tint) — chiave stabile per InstancedMesh.
 * Solo istanze con tint identico possono condividere lo stesso InstancedMesh
 * (perché il tint clona il materiale).
 */
export function groupByBatch<T extends { assetId: string; tint?: string; scale?: number }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const it of items) {
    const scale = it.scale ?? 1;
    // Includiamo scale nella chiave solo se non è 1 — altrimenti si applica tramite matrix
    const key = `${it.assetId}::${it.tint ?? ''}`;
    void scale;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(it);
  }
  return map;
}
