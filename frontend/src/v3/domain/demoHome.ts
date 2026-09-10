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
  return {
    version: "3.1",
    updatedAt: Date.now(),
    camera: { x: 0, y: 60, zoom: 0.42 },
    rooms: [
      // Ground floor (gridY = 0..1)
      { id: "d-kitchen", variantId: "kitchen_dining_2x1", gridX: 0, gridY: 0,  createdAt: 1 },
      { id: "d-bath",    variantId: "bathroom_1x1",       gridX: 0, gridY: 1,  createdAt: 2 },
      { id: "d-living",  variantId: "living_1x1",         gridX: 1, gridY: 1,  createdAt: 3 },
      // Upper floor (gridY = 2..3)
      { id: "d-master",  variantId: "master_bedroom_2x1", gridX: 0, gridY: 2,  createdAt: 4 },
      // Outdoor (east side, spans full depth)
      { id: "d-garden",  variantId: "garden_2x2",         gridX: 2, gridY: 0,  createdAt: 5 },
      { id: "d-garden2", variantId: "garden_2x2",         gridX: 2, gridY: 2,  createdAt: 6 },
    ],
  };
}
