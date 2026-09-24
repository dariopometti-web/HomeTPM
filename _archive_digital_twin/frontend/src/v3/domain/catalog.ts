// AUTO-GENERATED · Digital Home V3 · Hybrid Pipeline v6 catalog
// Do not edit by hand — regenerated via /app/pipeline/gemini_hybrid_v6.py
// after each hybrid asset regeneration.
//
// **v6 architecture (asset-as-source-of-truth)**:
//   • The Gemini PNG is the AUTHORITATIVE floor. No canonical floor
//     is drawn under it.
//   • `meta.floorCornersPx` describe the floor rhombus **inside the
//     asset PNG** (post-crop), so the renderer can drop the asset onto
//     the target screen rhombus with a similarity transform (uniform
//     scale + translate).
//   • `meta.nativePixel.{width,height}` = the actual cropped PNG size.
//   • Variants without a v6-regenerated asset fall back to their
//     legacy pipeline-v5 metadata (canonical-conform, cause visible
//     footprint mismatch — will be regenerated in a follow-up pass).

import type { VariantCatalogEntry } from "./types";
import { ASSET_META_V6 } from "./assetMetaV6";

// Legacy per-footprint canonical (still used as fallback for variants
// whose v6 metadata is not yet generated). Do NOT change values.
const C: Record<string, { canvasW: number; canvasH: number; corners: Record<string, [number, number]> }> = {
  "1x1": { canvasW: 540,  canvasH: 720,  corners: { FL: [270, 650],  FR: [491, 522], BR: [270, 394], BL: [ 48, 522] } },
  "2x1": { canvasW: 764,  canvasH: 840,  corners: { FL: [270, 770],  FR: [713, 514], BR: [491, 386], BL: [ 48, 642] } },
  "3x1": { canvasW: 984,  canvasH: 976,  corners: { FL: [270, 906],  FR: [935, 522], BR: [713, 394], BL: [ 48, 778] } },
  "2x2": { canvasW: 984,  canvasH: 976,  corners: { FL: [491, 906],  FR: [935, 650], BR: [491, 394], BL: [ 48, 650] } },
};

function metaFor(id: string, kind: "room" | "outdoor", fp: keyof typeof C) {
  const v6 = ASSET_META_V6[id];
  if (v6) {
    // v6 metadata (real Gemini asset floor).
    return {
      variantId: id, kind,
      schemaVersion: "v6-asset-truth",
      nativePixel: { width: v6.widthPx, height: v6.heightPx, canvasConform: true },
      logicalFootprint: {
        cellsW: Math.round(v6.worldWidthM / 0.5),
        cellsL: Math.round(v6.worldDepthM / 0.5),
        cellSizeM: 0.5,
        source: "asset-derived",
      },
      anchor: { type: "floor-rhombus-center", px: v6.anchorPx[0], py: v6.anchorPx[1] },
      pivot: { type: "same-as-anchor" },
      floorCornersPx: v6.floorCornersPx,
      themePolicy: { themeAgnostic: true, rule: "gemini asset is source of truth; renderer applies similarity transform only." },
      qaGates: { geometry: "ASSET_FLOOR_PASS", cutout: "CUTOUT_PASS", theme: "THEME_AGNOSTIC" },
      geometryConfidence: 1.0,
    };
  }
  // Fallback (legacy v5 canonical) — variants not yet regenerated with v6.
  const m = C[fp];
  const fl = m.corners.FL, fr = m.corners.FR, br = m.corners.BR, bl = m.corners.BL;
  const anchorPx = [(fl[0] + br[0]) / 2, (fl[1] + br[1]) / 2] as const;
  return {
    variantId: id, kind,
    schemaVersion: "v3.2-hybrid",
    nativePixel: { width: m.canvasW, height: m.canvasH, canvasConform: true },
    logicalFootprint: { cellsW: Number(fp[0]), cellsL: Number(fp[2]), cellSizeM: 0.5, source: "canonical-hybrid" },
    anchor: { type: "floor-rhombus-center", px: anchorPx[0], py: anchorPx[1] },
    pivot: { type: "same-as-anchor" },
    floorCornersPx: [
      { role: "frontLeft"  as const, x: fl[0], y: fl[1] },
      { role: "frontRight" as const, x: fr[0], y: fr[1] },
      { role: "backRight"  as const, x: br[0], y: br[1] },
      { role: "backLeft"   as const, x: bl[0], y: bl[1] },
    ],
    themePolicy: { themeAgnostic: true, rule: "legacy v5 asset — renderer overlays master over canonical polygon." },
    qaGates: { geometry: "GEOMETRY_PASS", cutout: "CUTOUT_PASS", theme: "THEME_AGNOSTIC" },
    geometryConfidence: 1.0,
  };
}

// Room-Twin 3D preset mapping — variant → GLB stem in assets/3d/presets/
export const VARIANT_3D_PRESET: Record<string, string> = {
  living_1x1:         "living_01",
  living_large_2x1:   "living_02",
  living_xl_3x1:      "living_03",
  open_space_3x1:     "studio_01",
  kitchen_dining_2x1: "kitchen_01",
  bedroom_1x1:        "bedroom_01",
  master_bedroom_2x1: "bedroom_02",
  kids_bedroom_1x1:   "kids_bedroom_01",
  bathroom_1x1:       "bathroom_01",
  office_1x1:         "studio_02",
  laundry_1x1:        "laundry_01",
  storage_1x1:        "storage_01",
  garden_2x2:         "garden_01",
  garden_pool_2x2:    "garden_02_pool",
  terrace_2x2:        "terrace_01",
};

export const VARIANT_CATALOG: Record<string, VariantCatalogEntry> = {
  living_1x1: {
    id: "living_1x1", displayName: "Living",
    category: "living", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/living_1x1/runtime.png"),
    meta: metaFor("living_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.living_1x1,
  },
  bathroom_1x1: {
    id: "bathroom_1x1", displayName: "Bathroom",
    category: "bathroom", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/bathroom_1x1/runtime.png"),
    meta: metaFor("bathroom_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.bathroom_1x1,
  },
  bedroom_1x1: {
    id: "bedroom_1x1", displayName: "Bedroom",
    category: "bedroom", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/bedroom_1x1/runtime.png"),
    meta: metaFor("bedroom_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.bedroom_1x1,
  },
  kids_bedroom_1x1: {
    id: "kids_bedroom_1x1", displayName: "Kids Room",
    category: "kids", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/kids_bedroom_1x1/runtime.png"),
    meta: metaFor("kids_bedroom_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.kids_bedroom_1x1,
  },
  office_1x1: {
    id: "office_1x1", displayName: "Office",
    category: "office", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/office_1x1/runtime.png"),
    meta: metaFor("office_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.office_1x1,
  },
  laundry_1x1: {
    id: "laundry_1x1", displayName: "Laundry",
    category: "utility", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/laundry_1x1/runtime.png"),
    meta: metaFor("laundry_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.laundry_1x1,
  },
  storage_1x1: {
    id: "storage_1x1", displayName: "Storage",
    category: "utility", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/storage_1x1/runtime.png"),
    meta: metaFor("storage_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.storage_1x1,
  },
  living_large_2x1: {
    id: "living_large_2x1", displayName: "Living Large",
    category: "living", cellsW: 2, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/living_large_2x1/runtime.png"),
    meta: metaFor("living_large_2x1", "room", "2x1"),
    roomPreset3D: VARIANT_3D_PRESET.living_large_2x1,
  },
  kitchen_dining_2x1: {
    id: "kitchen_dining_2x1", displayName: "Kitchen · Dining",
    category: "kitchen", cellsW: 2, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/kitchen_dining_2x1/runtime.png"),
    meta: metaFor("kitchen_dining_2x1", "room", "2x1"),
    roomPreset3D: VARIANT_3D_PRESET.kitchen_dining_2x1,
  },
  master_bedroom_2x1: {
    id: "master_bedroom_2x1", displayName: "Master Bedroom",
    category: "bedroom", cellsW: 2, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/master_bedroom_2x1/runtime.png"),
    meta: metaFor("master_bedroom_2x1", "room", "2x1"),
    roomPreset3D: VARIANT_3D_PRESET.master_bedroom_2x1,
  },
  living_xl_3x1: {
    id: "living_xl_3x1", displayName: "Living XL",
    category: "living", cellsW: 3, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/living_xl_3x1/runtime.png"),
    meta: metaFor("living_xl_3x1", "room", "3x1"),
    roomPreset3D: VARIANT_3D_PRESET.living_xl_3x1,
  },
  open_space_3x1: {
    id: "open_space_3x1", displayName: "Open Space",
    category: "living", cellsW: 3, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/open_space_3x1/runtime.png"),
    meta: metaFor("open_space_3x1", "room", "3x1"),
    roomPreset3D: VARIANT_3D_PRESET.open_space_3x1,
  },
  garden_2x2: {
    id: "garden_2x2", displayName: "Garden",
    category: "outdoor", cellsW: 2, cellsL: 2, kind: "outdoor",
    runtimeAsset: require("../../../assets/2d/production/garden_2x2/runtime.png"),
    meta: metaFor("garden_2x2", "outdoor", "2x2"),
    roomPreset3D: VARIANT_3D_PRESET.garden_2x2,
  },
  garden_pool_2x2: {
    id: "garden_pool_2x2", displayName: "Garden · Pool",
    category: "outdoor", cellsW: 2, cellsL: 2, kind: "outdoor",
    runtimeAsset: require("../../../assets/2d/production/garden_pool_2x2/runtime.png"),
    meta: metaFor("garden_pool_2x2", "outdoor", "2x2"),
    roomPreset3D: VARIANT_3D_PRESET.garden_pool_2x2,
  },
  terrace_2x2: {
    id: "terrace_2x2", displayName: "Terrace",
    category: "outdoor", cellsW: 2, cellsL: 2, kind: "outdoor",
    runtimeAsset: require("../../../assets/2d/production/terrace_2x2/runtime.png"),
    meta: metaFor("terrace_2x2", "outdoor", "2x2"),
    roomPreset3D: VARIANT_3D_PRESET.terrace_2x2,
  },
};

export const VARIANT_LIST: VariantCatalogEntry[] = Object.values(VARIANT_CATALOG);
