// Digital Home V3 · Domain types
// Contract: DIGITAL_HOME_V3_CONTRACT.md v1.0.0
// Renderer: RENDERER_CONTRACT_SPEC.md v1.0.0

export type VariantKind = "room" | "outdoor";
export type RoomCategory =
  | "living" | "kitchen" | "bedroom" | "kids" | "bathroom"
  | "office" | "utility" | "outdoor";

export interface FloorCornerPx {
  role: "frontLeft" | "frontRight" | "backRight" | "backLeft";
  x: number;
  y: number;
}

export interface VariantMeta {
  variantId: string;
  kind: VariantKind;
  nativePixel: { width: number; height: number };
  logicalFootprint: { cellsW: number; cellsL: number; cellSizeM: number };
  floorCornersPx: FloorCornerPx[];
  anchor: { type: string; px: number; py: number };
  themePolicy?: { themeAgnostic: boolean };
  qaGates?: { geometry: string; cutout: string };
  runtimeChecksum?: string;
  geometryConfidence?: number;
}

export interface VariantCatalogEntry {
  id: string;
  displayName: string;
  category: RoomCategory;
  cellsW: number;
  cellsL: number;
  kind: VariantKind;
  runtimeAsset: number;              // require() ID from Metro
  meta: VariantMeta;
  roomPreset3D?: string;             // future Room Twin 3D bridge
}

// A single placed room in the user's home.
export interface HybridRoom {
  id: string;                        // unique instance id
  variantId: string;                 // key into catalog
  gridX: number;                     // integer grid coord of frontLeft corner
  gridY: number;
  createdAt: number;                 // for stable insertion order
}

export interface HybridHome {
  version: "3.1";
  rooms: HybridRoom[];
  camera: { x: number; y: number; zoom: number };
  updatedAt: number;
}

// Runtime derived
export type GridCoord = { gx: number; gy: number };
export type ScreenPos = { sx: number; sy: number };
export type Rect      = { minX: number; minY: number; maxX: number; maxY: number };

// UI modes
export type CanvasMode = "overview" | "edit";

// Ghost placement state
export interface GhostState {
  variantId: string;
  gridX: number;
  gridY: number;
  valid: boolean;
  reason?: "overlap" | "out-of-bounds" | null;
}
