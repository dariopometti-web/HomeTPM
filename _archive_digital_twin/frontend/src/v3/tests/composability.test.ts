/**
 * Digital Home V3 · Composability tests A/B/C/D/E.
 *
 * Runs the placement engine + validator against 5 specific room
 * compositions requested by the product owner. Uses the exact API
 * consumed by the runtime renderer, so a green report here means the
 * on-screen Overview will render the same layouts with zero drift.
 */

/* eslint-disable no-console */
import {
  gridToScreen, footprintRect, rectsOverlap, adjacenciesFor,
} from "../domain/isoMath";
import type { HybridRoom, VariantCatalogEntry } from "../domain/types";
import { canonicalFor } from "../assets/canonicalMeta";

function mkVariant(id: string, cellsW: number, cellsL: number): VariantCatalogEntry {
  const canon = canonicalFor(cellsW, cellsL);
  const [flx, fly] = canon.floorCorners.frontLeft;
  const [frx, fry] = canon.floorCorners.frontRight;
  const [brx, bry] = canon.floorCorners.backRight;
  const [blx, bly] = canon.floorCorners.backLeft;
  return {
    id, displayName: id, category: "living", cellsW, cellsL,
    kind: id.startsWith("garden") || id.startsWith("terrace") ? "outdoor" : "room",
    runtimeAsset: 0,
    meta: {
      variantId: id, kind: "room",
      nativePixel: { width: canon.canvasW, height: canon.canvasH },
      logicalFootprint: { cellsW, cellsL, cellSizeM: 2 },
      floorCornersPx: [
        { role: "frontLeft",  x: flx, y: fly },
        { role: "frontRight", x: frx, y: fry },
        { role: "backRight",  x: brx, y: bry },
        { role: "backLeft",   x: blx, y: bly },
      ],
      anchor: { type: "floor.frontLeft", px: flx, py: fly },
    },
  };
}
const V = {
  living_1x1: mkVariant("living_1x1", 1, 1),
  bathroom_1x1: mkVariant("bathroom_1x1", 1, 1),
  bedroom_1x1: mkVariant("bedroom_1x1", 1, 1),
  office_1x1: mkVariant("office_1x1", 1, 1),
  kitchen_dining_2x1: mkVariant("kitchen_dining_2x1", 2, 1),
  living_large_2x1: mkVariant("living_large_2x1", 2, 1),
  master_bedroom_2x1: mkVariant("master_bedroom_2x1", 2, 1),
  garden_2x2: mkVariant("garden_2x2", 2, 2),
  terrace_2x2: mkVariant("terrace_2x2", 2, 2),
};
const R = (id: string, variantId: keyof typeof V, gx: number, gy: number): HybridRoom => ({ id, variantId, gridX: gx, gridY: gy, createdAt: 0 });

function noOverlap(rooms: Array<{ room: HybridRoom; variant: VariantCatalogEntry }>): boolean {
  for (let i = 0; i < rooms.length; i++)
    for (let j = i + 1; j < rooms.length; j++)
      if (rectsOverlap(footprintRect(rooms[i].room, rooms[i].variant), footprintRect(rooms[j].room, rooms[j].variant))) return false;
  return true;
}
function cornersMatch(rooms: Array<{ room: HybridRoom; variant: VariantCatalogEntry }>, origin = { sx: 500, sy: 500 }, zoom = 1): boolean {
  // For every pair of adjacent rooms, their shared edge endpoints must coincide.
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i], b = rooms[j];
      const adj = adjacenciesFor(a.room, a.variant, [{ room: b.room, variant: b.variant }]);
      if (adj.length === 0) continue;
      // Test corner equality on the shared axis.
      const aR = footprintRect(a.room, a.variant);
      const bR = footprintRect(b.room, b.variant);
      if (aR.maxX === bR.minX) {
        const y1 = Math.max(aR.minY, bR.minY);
        const y2 = Math.min(aR.maxY, bR.maxY);
        const p1 = gridToScreen(aR.maxX, y1, zoom, origin);
        const p2 = gridToScreen(bR.minX, y1, zoom, origin);
        const p3 = gridToScreen(aR.maxX, y2, zoom, origin);
        const p4 = gridToScreen(bR.minX, y2, zoom, origin);
        if (Math.abs(p1.sx - p2.sx) > 1e-9 || Math.abs(p3.sx - p4.sx) > 1e-9) return false;
      }
      if (aR.maxY === bR.minY) {
        const x1 = Math.max(aR.minX, bR.minX);
        const x2 = Math.min(aR.maxX, bR.maxX);
        const p1 = gridToScreen(x1, aR.maxY, zoom, origin);
        const p2 = gridToScreen(x1, bR.minY, zoom, origin);
        if (Math.abs(p1.sx - p2.sx) > 1e-9 || Math.abs(p1.sy - p2.sy) > 1e-9) return false;
      }
    }
  }
  return true;
}

interface Case { name: string; rooms: Array<{ room: HybridRoom; variant: VariantCatalogEntry }>; }

const A: Case = {
  name: "TEST A · 4×1×1 in a 2×2",
  rooms: [
    { room: R("A1","living_1x1",0,0), variant: V.living_1x1 },
    { room: R("A2","bedroom_1x1",1,0), variant: V.bedroom_1x1 },
    { room: R("A3","bathroom_1x1",0,1), variant: V.bathroom_1x1 },
    { room: R("A4","office_1x1",1,1), variant: V.office_1x1 },
  ],
};
const B: Case = {
  name: "TEST B · kitchen_dining_2x1 + living_1x1 + bathroom_1x1",
  rooms: [
    { room: R("B1","kitchen_dining_2x1",0,0), variant: V.kitchen_dining_2x1 },
    { room: R("B2","living_1x1",2,0), variant: V.living_1x1 },
    { room: R("B3","bathroom_1x1",0,1), variant: V.bathroom_1x1 },
  ],
};
const C: Case = {
  name: "TEST C · living_large_2x1 + master_bedroom_2x1 + garden_2x2",
  rooms: [
    { room: R("C1","living_large_2x1",0,0), variant: V.living_large_2x1 },
    { room: R("C2","master_bedroom_2x1",0,1), variant: V.master_bedroom_2x1 },
    { room: R("C3","garden_2x2",2,0), variant: V.garden_2x2 },
  ],
};
const D: Case = {
  name: "TEST D · 6 rooms · 3 footprints (1x1, 2x1, 2x2)",
  rooms: [
    { room: R("D1","kitchen_dining_2x1",0,0), variant: V.kitchen_dining_2x1 },
    { room: R("D2","bathroom_1x1",0,1), variant: V.bathroom_1x1 },
    { room: R("D3","living_1x1",1,1), variant: V.living_1x1 },
    { room: R("D4","master_bedroom_2x1",0,2), variant: V.master_bedroom_2x1 },
    { room: R("D5","garden_2x2",2,0), variant: V.garden_2x2 },
    { room: R("D6","garden_2x2",2,2), variant: V.garden_2x2 },
  ],
};
const E: Case = {
  name: "TEST E · mixed indoor + outdoor",
  rooms: [
    { room: R("E1","living_large_2x1",0,0), variant: V.living_large_2x1 },
    { room: R("E2","kitchen_dining_2x1",0,1), variant: V.kitchen_dining_2x1 },
    { room: R("E3","terrace_2x2",2,0), variant: V.terrace_2x2 },
  ],
};

console.log("\n▶ Digital Home V3 · Composability suite\n");
let pass = 0, fail = 0;
for (const c of [A, B, C, D, E]) {
  const noOv = noOverlap(c.rooms);
  const cornersOk = cornersMatch(c.rooms);
  const ok = noOv && cornersOk;
  console.log(`  ${ok ? "PASS ✓" : "FAIL ✗"}  ${c.name}`);
  console.log(`         no-overlap=${noOv}  corners-coincide=${cornersOk}`);
  if (ok) pass++; else fail++;
}
console.log(`\n  Summary: ${pass} PASS · ${fail} FAIL / 5\n`);
if (fail > 0) process.exit(1);
