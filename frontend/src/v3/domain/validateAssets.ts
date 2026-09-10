// Digital Home V3 · Asset geometry validator.
//
// For each variant in the runtime catalog, verify that its
// `floorCornersPx` conform to CANONICAL_ASSET_GENERATION_CONTRACT §4
// within a strict pixel tolerance. Assets that fail validation are
// tagged `assetGeometryValid: false` and the renderer will fall back
// to a canonical floor polygon (no perspective warp on the master),
// so the placement engine remains geometrically correct regardless of
// asset quality.
//
// This module is pure — no side effects, no store touch. It is invoked
// at catalog load time from `catalog.ts`.

import type { VariantCatalogEntry } from "./types";

export interface AssetValidationResult {
  valid: boolean;
  maxErrorPx: number;
  reasons: string[];
}

const DX_PER_CELL = 221.702;  // canonical iso screen dx per +1 X-cell (px)
const DY_PER_CELL = 128;      // canonical iso screen dy per +1 X-cell (px)
const TOLERANCE_PX = 6;       // Contract §12 tolerance

/**
 * Verify that the four floorCornersPx of a variant obey the canonical
 * iso projection with the declared logical footprint. Returns a
 * validation result with the maximum pixel error observed.
 */
export function validateVariant(v: VariantCatalogEntry): AssetValidationResult {
  const reasons: string[] = [];
  const corners = v.meta.floorCornersPx.reduce<Record<string, { x: number; y: number }>>(
    (acc, c) => { acc[c.role] = { x: c.x, y: c.y }; return acc; }, {}
  );
  const fl = corners.frontLeft, fr = corners.frontRight, bl = corners.backLeft, br = corners.backRight;
  if (!fl || !fr || !bl || !br) {
    return { valid: false, maxErrorPx: Infinity, reasons: ["missing corners"] };
  }
  const { cellsW, cellsL } = v;
  const expected = {
    fr: { dx: cellsW * DX_PER_CELL,   dy: -cellsW * DY_PER_CELL },
    bl: { dx: -cellsL * DX_PER_CELL,  dy: -cellsL * DY_PER_CELL },
    br: { dx: (cellsW - cellsL) * DX_PER_CELL, dy: -(cellsW + cellsL) * DY_PER_CELL },
  };
  const observed = {
    fr: { dx: fr.x - fl.x, dy: fr.y - fl.y },
    bl: { dx: bl.x - fl.x, dy: bl.y - fl.y },
    br: { dx: br.x - fl.x, dy: br.y - fl.y },
  };
  const errors = [
    Math.abs(observed.fr.dx - expected.fr.dx), Math.abs(observed.fr.dy - expected.fr.dy),
    Math.abs(observed.bl.dx - expected.bl.dx), Math.abs(observed.bl.dy - expected.bl.dy),
    Math.abs(observed.br.dx - expected.br.dx), Math.abs(observed.br.dy - expected.br.dy),
  ];
  const maxErr = Math.max(...errors);
  const valid = maxErr <= TOLERANCE_PX;
  if (!valid) {
    reasons.push(
      `frontRight Δ=(${observed.fr.dx.toFixed(1)},${observed.fr.dy.toFixed(1)}) expected=(${expected.fr.dx.toFixed(1)},${expected.fr.dy.toFixed(1)})`,
      `backLeft Δ=(${observed.bl.dx.toFixed(1)},${observed.bl.dy.toFixed(1)}) expected=(${expected.bl.dx.toFixed(1)},${expected.bl.dy.toFixed(1)})`,
      `max_err=${maxErr.toFixed(1)}px  tolerance=${TOLERANCE_PX}px`
    );
  }
  return { valid, maxErrorPx: maxErr, reasons };
}

/** Validate every variant of a catalog. Returns a map keyed by variantId. */
export function validateCatalog(catalog: Record<string, VariantCatalogEntry>): Record<string, AssetValidationResult> {
  const out: Record<string, AssetValidationResult> = {};
  for (const id in catalog) out[id] = validateVariant(catalog[id]);
  return out;
}
