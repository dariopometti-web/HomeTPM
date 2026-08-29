// Digital Home V3 · Sample home used for onboarding and QA.
// Uses only real production variants (no placeholders).
// Composition tests: indoor + outdoor adjacency, multi-cell mix.

import type { HybridHome } from "./types";

export function makeDemoHome(): HybridHome {
  return {
    version: "3.1",
    updatedAt: Date.now(),
    camera: { x: -40, y: 120, zoom: 0.55 },
    rooms: [
      { id: "d-kitchen",  variantId: "kitchen_dining_2x1",  gridX: -2, gridY: -1, createdAt: 1 },
      { id: "d-living",   variantId: "living_1x1",           gridX: 0,  gridY: -1, createdAt: 2 },
      { id: "d-master",   variantId: "master_bedroom_2x1",   gridX: -2, gridY: 0,  createdAt: 3 },
      { id: "d-bath",     variantId: "bathroom_1x1",         gridX: 0,  gridY: 0,  createdAt: 4 },
      { id: "d-garden",   variantId: "garden_2x2",           gridX: 1,  gridY: -1, createdAt: 5 },
    ],
  };
}
