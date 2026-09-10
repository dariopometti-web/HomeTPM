// AUTO-GENERATED · Digital Home V3 · Hybrid Pipeline v2 catalog
// Do not edit by hand — regenerated via /app/pipeline/move_to_production.py
// after each hybrid asset regeneration.
//
// Every variant here:
//   • uses a hybrid asset (canonical floor + Gemini interior)
//   • has floorCornersPx exactly matching canonicalMeta.ts (0 px error)
//   • nativePixel = canonical canvas size (540x720, 764x840, 984x976)
//   • assetGeometryValid: true → renderer draws the master image on top
//     of the canonical floor polygon (no fallback to procedural SVG).

import type { VariantCatalogEntry } from "./types";

// ── Shared canonical corners per footprint (mirror canonicalMeta.ts) ──
const C: Record<string, { canvasW: number; canvasH: number; corners: Record<string, [number, number]> }> = {
  "1x1": { canvasW: 540,  canvasH: 720,  corners: { FL: [270, 650],  FR: [491, 522], BR: [270, 394], BL: [ 48, 522] } },
  "2x1": { canvasW: 764,  canvasH: 840,  corners: { FL: [270, 770],  FR: [713, 514], BR: [491, 386], BL: [ 48, 642] } },
  "3x1": { canvasW: 984,  canvasH: 976,  corners: { FL: [270, 906],  FR: [935, 522], BR: [713, 394], BL: [ 48, 778] } },
  "2x2": { canvasW: 984,  canvasH: 976,  corners: { FL: [491, 906],  FR: [935, 650], BR: [491, 394], BL: [ 48, 650] } },
};

function metaFor(id: string, kind: "room" | "outdoor", fp: keyof typeof C) {
  const m = C[fp];
  const fl = m.corners.FL, fr = m.corners.FR, br = m.corners.BR, bl = m.corners.BL;
  const anchorPx = [(fl[0] + br[0]) / 2, (fl[1] + br[1]) / 2] as const;
  return {
    variantId: id,
    kind,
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
    themePolicy: { themeAgnostic: true, rule: "hybrid asset — canonical floor + gemini interior. renderer draws master over canonical polygon; no theme filter." },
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
    runtimeAsset: require("../../../assets/2d/production/living_1x1/runtime.webp"),
    meta: metaFor("living_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.living_1x1,
  },
  bathroom_1x1: {
    id: "bathroom_1x1", displayName: "Bathroom",
    category: "bathroom", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/bathroom_1x1/runtime.webp"),
    meta: metaFor("bathroom_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.bathroom_1x1,
  },
  bedroom_1x1: {
    id: "bedroom_1x1", displayName: "Bedroom",
    category: "bedroom", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/bedroom_1x1/runtime.webp"),
    meta: metaFor("bedroom_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.bedroom_1x1,
  },
  kids_bedroom_1x1: {
    id: "kids_bedroom_1x1", displayName: "Kids Room",
    category: "kids", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/kids_bedroom_1x1/runtime.webp"),
    meta: metaFor("kids_bedroom_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.kids_bedroom_1x1,
  },
  office_1x1: {
    id: "office_1x1", displayName: "Office",
    category: "office", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/office_1x1/runtime.webp"),
    meta: metaFor("office_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.office_1x1,
  },
  laundry_1x1: {
    id: "laundry_1x1", displayName: "Laundry",
    category: "utility", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/laundry_1x1/runtime.webp"),
    meta: metaFor("laundry_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.laundry_1x1,
  },
  storage_1x1: {
    id: "storage_1x1", displayName: "Storage",
    category: "utility", cellsW: 1, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/storage_1x1/runtime.webp"),
    meta: metaFor("storage_1x1", "room", "1x1"),
    roomPreset3D: VARIANT_3D_PRESET.storage_1x1,
  },
  living_large_2x1: {
    id: "living_large_2x1", displayName: "Living Large",
    category: "living", cellsW: 2, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/living_large_2x1/runtime.webp"),
    meta: metaFor("living_large_2x1", "room", "2x1"),
    roomPreset3D: VARIANT_3D_PRESET.living_large_2x1,
  },
  kitchen_dining_2x1: {
    id: "kitchen_dining_2x1", displayName: "Kitchen · Dining",
    category: "kitchen", cellsW: 2, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/kitchen_dining_2x1/runtime.webp"),
    meta: metaFor("kitchen_dining_2x1", "room", "2x1"),
    roomPreset3D: VARIANT_3D_PRESET.kitchen_dining_2x1,
  },
  master_bedroom_2x1: {
    id: "master_bedroom_2x1", displayName: "Master Bedroom",
    category: "bedroom", cellsW: 2, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/master_bedroom_2x1/runtime.webp"),
    meta: metaFor("master_bedroom_2x1", "room", "2x1"),
    roomPreset3D: VARIANT_3D_PRESET.master_bedroom_2x1,
  },
  living_xl_3x1: {
    id: "living_xl_3x1", displayName: "Living XL",
    category: "living", cellsW: 3, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/living_xl_3x1/runtime.webp"),
    meta: metaFor("living_xl_3x1", "room", "3x1"),
    roomPreset3D: VARIANT_3D_PRESET.living_xl_3x1,
  },
  open_space_3x1: {
    id: "open_space_3x1", displayName: "Open Space",
    category: "living", cellsW: 3, cellsL: 1, kind: "room",
    runtimeAsset: require("../../../assets/2d/production/open_space_3x1/runtime.webp"),
    meta: metaFor("open_space_3x1", "room", "3x1"),
    roomPreset3D: VARIANT_3D_PRESET.open_space_3x1,
  },
  garden_2x2: {
    id: "garden_2x2", displayName: "Garden",
    category: "outdoor", cellsW: 2, cellsL: 2, kind: "outdoor",
    runtimeAsset: require("../../../assets/2d/production/garden_2x2/runtime.webp"),
    meta: metaFor("garden_2x2", "outdoor", "2x2"),
    roomPreset3D: VARIANT_3D_PRESET.garden_2x2,
  },
  garden_pool_2x2: {
    id: "garden_pool_2x2", displayName: "Garden · Pool",
    category: "outdoor", cellsW: 2, cellsL: 2, kind: "outdoor",
    runtimeAsset: require("../../../assets/2d/production/garden_pool_2x2/runtime.webp"),
    meta: metaFor("garden_pool_2x2", "outdoor", "2x2"),
    roomPreset3D: VARIANT_3D_PRESET.garden_pool_2x2,
  },
  terrace_2x2: {
    id: "terrace_2x2", displayName: "Terrace",
    category: "outdoor", cellsW: 2, cellsL: 2, kind: "outdoor",
    runtimeAsset: require("../../../assets/2d/production/terrace_2x2/runtime.webp"),
    meta: metaFor("terrace_2x2", "outdoor", "2x2"),
    roomPreset3D: VARIANT_3D_PRESET.terrace_2x2,
  },
};

export const VARIANT_LIST: VariantCatalogEntry[] = Object.values(VARIANT_CATALOG);
