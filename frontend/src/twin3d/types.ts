/**
 * Digital Twin V2 — Domain Model v3 (iter 41)
 *
 * Estensioni rispetto a v2:
 *   • RoomPlacement.kind: 'indoor' | 'semiOutdoor' | 'outdoor'
 *   • RoomPlacement.roof: 'flat' | 'sloped_gable' | 'sloped_mono' | 'none' | 'parapet'
 *   • RoomPlacement.floorMaterial (override)
 *   • Instance orientation metadata → orientation-metadata.ts
 *   • Structural walls tra stanze visibili in Overview
 */

export type RoomType =
  | 'kitchen'
  | 'living_room'
  | 'bedroom'
  | 'bedroom_single'
  | 'kids_room_boy'
  | 'kids_room_girl'
  | 'kids_room'
  | 'bathroom'
  | 'dining_room'
  | 'office'
  | 'study'
  | 'laundry'
  | 'entry'
  | 'storage'
  | 'garage'
  | 'basement'         // taverna/cantina
  | 'cellar'
  | 'attic'            // mansarda (soffitto inclinato)
  | 'loft'             // solaio (altezza ridotta)
  | 'balcony'
  | 'terrace'
  | 'garden'
  | 'patio'
  | 'veranda'
  | 'pool_area'
  | 'bbq_area'
  | 'driveway';

export type RoomKind = 'indoor' | 'semiOutdoor' | 'outdoor';

export type RoofMode =
  | 'flat'         // soffitto piano (default indoor)
  | 'sloped_gable' // mansarda a due falde
  | 'sloped_mono'  // solaio a una falda
  | 'parapet'      // terrazza/balcone con parapetto
  | 'none';        // outdoor totalmente aperto

export type FloorMaterial =
  | 'parquet_oak' | 'parquet_dark'
  | 'tile_light' | 'tile_dark'
  | 'marble'
  | 'concrete'     // garage, cantina
  | 'grass'        // giardino
  | 'wood_deck'    // balcone, veranda
  | 'stone_patio'  // patio
  | 'water'        // piscina
  | 'gravel';      // vialetto

export type StructuralKind =
  | 'wall' | 'door' | 'window' | 'opening' | 'column' | 'floor_patch'
  | 'railing' | 'parapet' | 'roof_slope';

export interface FloorLevel {
  floorId: string;
  level: number;
  label?: string;
  baseY?: number;
}

export interface RoomPlacement {
  roomId: string;
  type: RoomType;
  kind?: RoomKind;
  roof?: RoofMode;
  roofAssetId?: string;           // Hook per GLB tetto dedicato (fallback: cone/plane geometrico)
  floorMaterial?: FloorMaterial;
  floorId?: string;
  /**
   * Floor index (0 = piano terra, 1 = primo piano, ...). Added in S4 so the
   * editor can filter/render a single floor at a time. Optional for backward
   * compatibility — legacy callers default to 0.
   */
  floor?: number;
  x: number; z: number; rotationY: number;
  width: number; length: number; height: number;
  label?: string; color?: string;
  hasCeiling?: boolean;
}

export interface StructuralPlacement {
  structuralId: string;
  kind: StructuralKind;
  roomId: string;
  assetId?: string;
  lx: number; lz: number; ly?: number;
  rotationY: number;
  length?: number; height?: number; thickness?: number;
  tint?: string;
}

export interface InstancePlacement {
  instanceId: string;
  assetId: string;
  roomId: string;
  lx: number; lz: number; ly?: number;
  rotationY: number;
  scale?: number;
  tint?: string;
  deviceRef?: string;
  meta?: Record<string, string | number | boolean>;
}

export interface HomeConfiguration {
  homeId: string;
  version: number;
  label?: string;
  floors?: FloorLevel[];
  rooms: RoomPlacement[];
  structural?: StructuralPlacement[];
  instances: InstancePlacement[];
}

export interface PickedInstance {
  instanceId: string;
  assetId: string;
  roomId: string;
  worldX?: number;
  worldZ?: number;
}

export interface CatalogAsset {
  assetId: string;
  file: string;
  category: string;
  dimensions_m: { x: number; y: number; z: number };
  tags?: string[];
  placementType?: string;
  roomCompatibility?: string[];
  notes?: string;
}

// ── Orientation metadata per asset ───────────────────────────────────
export type ForwardAxis = '+Z' | '-Z' | '+X' | '-X';
export type PlacementSurface = 'floor' | 'wall' | 'ceiling' | 'countertop' | 'freestanding';

export interface OrientationMeta {
  /** Angolo di default (yaw in radianti) da applicare quando l'asset è "in default orientation". */
  defaultYaw?: number;
  /** Direzione "front" naturale del modello. */
  forwardAxis?: ForwardAxis;
  /** Superficie di posizionamento naturale. */
  placementSurface?: PlacementSurface;
  /** True se il centro del GLB è al retro della bounding box (utile per mount a parete). */
  originAtBack?: boolean;
  /** True se richiede appoggio contro una parete (verrà validato). */
  wallMounted?: boolean;
  /** True se richiede appoggio a soffitto. */
  ceilingMounted?: boolean;
  /** Altezza minima consigliata sopra il pavimento (per elementi appesi). */
  minY?: number;
}

// ── Validator report ─────────────────────────────────────────────────
export type PlacementIssueSeverity = 'error' | 'warning' | 'info';
export type PlacementIssueKind =
  | 'under_floor'
  | 'floating'
  | 'out_of_bounds'
  | 'overlap'
  | 'wall_far'
  | 'wrong_surface'
  | 'orientation'
  | 'missing_asset';

export interface PlacementIssue {
  severity: PlacementIssueSeverity;
  kind: PlacementIssueKind;
  instanceId: string;
  assetId: string;
  roomId: string;
  message: string;
}
