// Digital Home V3 · Canonical geometric metadata.
//
// Frozen values from CANONICAL_ASSET_GENERATION_CONTRACT §3 §4.
// Six canvas sizes × canonical floor corner coordinates for every
// footprint used by the V3 catalog. Errors: 0 px by construction.

export interface CanonicalMeta {
  canvasW: number;
  canvasH: number;
  floorCorners: { frontLeft: [number, number]; frontRight: [number, number]; backRight: [number, number]; backLeft: [number, number] };
}

// From Contract §4. Keyed by "{cellsW}x{cellsL}".
export const CANONICAL_BY_FOOTPRINT: Record<string, CanonicalMeta> = {
  "1x1": { canvasW: 540,  canvasH: 720,  floorCorners: { frontLeft: [270, 650],  frontRight: [491, 522], backRight: [270, 394], backLeft: [ 48, 522] } },
  "2x1": { canvasW: 764,  canvasH: 840,  floorCorners: { frontLeft: [270, 770],  frontRight: [713, 514], backRight: [491, 386], backLeft: [ 48, 642] } },
  "3x1": { canvasW: 984,  canvasH: 976,  floorCorners: { frontLeft: [270, 906],  frontRight: [935, 522], backRight: [713, 394], backLeft: [ 48, 778] } },
  "1x2": { canvasW: 764,  canvasH: 840,  floorCorners: { frontLeft: [491, 770],  frontRight: [713, 642], backRight: [270, 386], backLeft: [ 48, 514] } },
  "2x2": { canvasW: 984,  canvasH: 976,  floorCorners: { frontLeft: [491, 906],  frontRight: [935, 650], backRight: [491, 394], backLeft: [ 48, 650] } },
  "3x2": { canvasW: 1208, canvasH: 1104, floorCorners: { frontLeft: [491, 1034], frontRight: [1156, 650], backRight: [713, 394], backLeft: [ 48, 778] } },
};

export function canonicalFor(cellsW: number, cellsL: number): CanonicalMeta {
  const k = `${cellsW}x${cellsL}`;
  const m = CANONICAL_BY_FOOTPRINT[k];
  if (!m) throw new Error(`No canonical meta for footprint ${k}`);
  return m;
}
