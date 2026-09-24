// Digital Home V3 · Sample home used for onboarding and QA.
//
// Layout designed to exercise every geometric guarantee of the placement
// engine — footprint variety (1×1, 2×1, 2×2), shared edges on every side,
// z-order across depth and mixed indoor/outdoor variants.
//
//     ┌──────────────┐┌──────────────┐
//     │  master 2×1  ││  garden 2×2  │
//     ├──────┬───────┤│              │
//     │ bath │ living││              │
//     │ 1×1  │  1×1  │├──────────────┤
//     ├──────┴───────┤│  (garden     │
//     │ kitchen 2×1  ││   continued) │
//     └──────────────┘└──────────────┘
//
// gridX grows east (right on screen), gridY grows north (further from
// camera = up on screen). All rooms share edges with their neighbours;
// no gap between any two adjacent modules.

import type { HybridHome } from "./types";

export function makeDemoHome(): HybridHome {
  // v6 pilot: only the 4 asset-as-source-of-truth variants are included
  // in the demo so the Overview visualises the new architecture with no
  // legacy canonical overlay artefacts.
  return {
    version: "3.1",
    updatedAt: Date.now(),
    camera: { x: 0, y: 60, zoom: 0.55 },
    rooms: [
      // Ground floor
      { id: "d-kitchen", variantId: "kitchen_dining_2x1", gridX: 0, gridY: 0, createdAt: 1 },
      { id: "d-bath",    variantId: "bathroom_1x1",       gridX: 0, gridY: 1, createdAt: 2 },
      { id: "d-living",  variantId: "living_1x1",         gridX: 1, gridY: 1, createdAt: 3 },
      { id: "d-bedroom", variantId: "bedroom_1x1",        gridX: 2, gridY: 1, createdAt: 4 },
    ],
  };
}
