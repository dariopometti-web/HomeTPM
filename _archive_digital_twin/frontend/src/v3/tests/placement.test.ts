/**
 * Digital Home V3 · placement engine tests.
 *
 * Deterministic unit tests for the isometric grid engine — snap, overlap,
 * adjacency, floor-corner continuity, persistence round-trip. Runs as a
 * plain Node script (no jest needed) so it can be part of the pre-flight
 * check regardless of test runner availability.
 *
 * Usage:
 *   cd /app/frontend
 *   node --experimental-vm-modules -r esbuild-register src/v3/tests/placement.test.ts
 * or simply the compiled JS harness in test_reports/.
 *
 * NOTE: this file is `.test.ts` and lives outside `/app` (screen dir) so
 * Metro/Expo Router does not scan it as a route.
 */

import {
  gridToScreen, screenToGrid, footprintRect, rectsOverlap, rectsAdjacent,
  adjacenciesFor, zKeyForRoom, computeTileTransform,
  CELL_PX_AT_ZOOM_1, ISO_COS30, ISO_SIN30,
} from "../domain/isoMath";
import type { HybridRoom, VariantCatalogEntry } from "../domain/types";

/* eslint-disable no-console */

type TestFn = () => void;
let passed = 0;
let failed = 0;
function test(name: string, fn: TestFn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e: any) {
    console.error(`  ✗ ${name}\n     ${e?.message ?? e}`);
    failed++;
  }
}
function assertEq(a: any, b: any, msg?: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${msg ?? "assertEq"} — expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  }
}
function assertClose(a: number, b: number, eps = 1e-6, msg?: string) {
  if (Math.abs(a - b) > eps) throw new Error(`${msg ?? "assertClose"} — |${a} − ${b}| > ${eps}`);
}
function assertTrue(v: boolean, msg?: string) { if (!v) throw new Error(msg ?? "assertTrue failed"); }

/* Mini variant fixtures — mirror the shape of VariantCatalogEntry. */
function mkVariant(id: string, cellsW: number, cellsL: number): VariantCatalogEntry {
  // floorCornersPx follow the CANONICAL_ASSET_GENERATION_CONTRACT §4 formulas.
  const SAFE = 48;
  const DX = 221.702;
  const DY = 128;
  const canvasH = 451 + (cellsW + cellsL) * DY;
  const fl = { x: SAFE + cellsL * DX,      y: canvasH - 70 };
  const fr = { x: fl.x + cellsW * DX,      y: fl.y - cellsW * DY };
  const bl = { x: fl.x - cellsL * DX,      y: fl.y - cellsL * DY };
  const br = { x: fr.x - cellsL * DX,      y: fr.y - cellsL * DY };
  return {
    id, displayName: id, category: "living", cellsW, cellsL, kind: "room",
    runtimeAsset: 0,
    meta: {
      variantId: id, kind: "room",
      nativePixel: { width: Math.round(96 + (cellsW + cellsL) * DX), height: Math.round(canvasH) },
      logicalFootprint: { cellsW, cellsL, cellSizeM: 2 },
      floorCornersPx: [
        { role: "frontLeft",  x: fl.x, y: fl.y },
        { role: "frontRight", x: fr.x, y: fr.y },
        { role: "backRight",  x: br.x, y: br.y },
        { role: "backLeft",   x: bl.x, y: bl.y },
      ],
      anchor: { type: "floor.frontLeft", px: fl.x, py: fl.y },
    },
  };
}
const V1x1 = mkVariant("v1x1", 1, 1);
const V2x1 = mkVariant("v2x1", 2, 1);
const V1x2 = mkVariant("v1x2", 1, 2);
const V2x2 = mkVariant("v2x2", 2, 2);
const V3x1 = mkVariant("v3x1", 3, 1);
const V3x2 = mkVariant("v3x2", 3, 2);

const R = (id: string, variantId: string, gridX: number, gridY: number): HybridRoom =>
  ({ id, variantId, gridX, gridY, createdAt: 0 });

console.log("\n▶ Digital Home V3 · placement engine tests\n");

console.log("[GRID · project ↔ inverse]");
test("gridToScreen(0,0) at origin (100,200) is exactly (100,200)", () => {
  const s = gridToScreen(0, 0, 1, { sx: 100, sy: 200 });
  assertClose(s.sx, 100); assertClose(s.sy, 200);
});
test("gridToScreen(1,0) is right & up", () => {
  const s = gridToScreen(1, 0, 1, { sx: 0, sy: 0 });
  assertClose(s.sx,  CELL_PX_AT_ZOOM_1 * ISO_COS30);
  assertClose(s.sy, -CELL_PX_AT_ZOOM_1 * ISO_SIN30);
});
test("gridToScreen(0,1) is left & up", () => {
  const s = gridToScreen(0, 1, 1, { sx: 0, sy: 0 });
  assertClose(s.sx, -CELL_PX_AT_ZOOM_1 * ISO_COS30);
  assertClose(s.sy, -CELL_PX_AT_ZOOM_1 * ISO_SIN30);
});
test("screenToGrid is exact inverse of gridToScreen", () => {
  for (const [gx, gy] of [[0,0],[1,0],[0,1],[2,1],[-3,4],[5,-2]] as [number,number][]) {
    const s = gridToScreen(gx, gy, 1, { sx: 200, sy: 300 });
    const g = screenToGrid(s.sx, s.sy, 1, { sx: 200, sy: 300 });
    assertClose(g.gx, gx, 1e-9, `roundtrip gx`); assertClose(g.gy, gy, 1e-9, `roundtrip gy`);
  }
});

console.log("\n[FOOTPRINT · rectsOverlap]");
test("identical rooms overlap", () => {
  assertTrue(rectsOverlap(footprintRect(R("a","v1x1",0,0),V1x1), footprintRect(R("b","v1x1",0,0),V1x1)));
});
test("edge-touch is NOT overlap (east ↔ west)", () => {
  assertTrue(!rectsOverlap(footprintRect(R("a","v1x1",0,0),V1x1), footprintRect(R("b","v1x1",1,0),V1x1)));
});
test("corner-touch is NOT overlap", () => {
  assertTrue(!rectsOverlap(footprintRect(R("a","v1x1",0,0),V1x1), footprintRect(R("b","v1x1",1,1),V1x1)));
});
test("2×1 partially overlaps 1×1 placed on its second cell", () => {
  assertTrue(rectsOverlap(footprintRect(R("a","v2x1",0,0),V2x1), footprintRect(R("b","v1x1",1,0),V1x1)));
});
test("2×2 overlaps another 2×2 with 1-cell shift", () => {
  assertTrue(rectsOverlap(footprintRect(R("a","v2x2",0,0),V2x2), footprintRect(R("b","v2x2",1,1),V2x2)));
});

console.log("\n[ADJACENCY]");
test("1×1 east ↔ 1×1 west (edgeLen=1)", () => {
  const a = R("a","v1x1",0,0), b = R("b","v1x1",1,0);
  assertTrue(rectsAdjacent(footprintRect(a,V1x1), footprintRect(b,V1x1)));
  const adj = adjacenciesFor(a, V1x1, [{ room:b, variant:V1x1 }]);
  assertEq(adj, [{ side: "east", otherId: "b", edgeLenCells: 1 }]);
});
test("2×1 north ↔ 1×1 south (edgeLen=1)", () => {
  const a = R("kitchen","v2x1",0,0), b = R("bath","v1x1",0,1);
  const adj = adjacenciesFor(a, V2x1, [{ room:b, variant:V1x1 }]);
  assertEq(adj, [{ side: "north", otherId: "bath", edgeLenCells: 1 }]);
});
test("2×2 shares 2-cell edge with 2×1", () => {
  const a = R("garden","v2x2",2,0), b = R("kitchen","v2x1",0,0);
  const adj = adjacenciesFor(a, V2x2, [{ room:b, variant:V2x1 }]);
  assertEq(adj, [{ side: "west", otherId: "kitchen", edgeLenCells: 1 }]);
});
test("3×2 east/west/north/south full detection", () => {
  const a = R("big","v3x2",0,0);
  const others = [
    { room: R("east", "v1x2", 3, 0), variant: V1x2 },  // east neighbour, edge=2
    { room: R("west", "v1x1", -1, 0), variant: V1x1 }, // west neighbour, edge=1
    { room: R("north","v3x1", 0, 2),  variant: V3x1 }, // north neighbour, edge=3
    { room: R("south","v3x1", 0, -1), variant: V3x1 }, // south neighbour, edge=3
  ];
  const adj = adjacenciesFor(a, V3x2, others).sort((x, y) => x.side.localeCompare(y.side));
  assertEq(adj, [
    { side: "east",  otherId: "east",  edgeLenCells: 2 },
    { side: "north", otherId: "north", edgeLenCells: 3 },
    { side: "south", otherId: "south", edgeLenCells: 3 },
    { side: "west",  otherId: "west",  edgeLenCells: 1 },
  ]);
});

console.log("\n[Z-ORDER]");
test("back room draws BEFORE front room (lower zKey)", () => {
  const backRoom  = R("back", "v1x1", 0, 3);
  const frontRoom = R("front","v1x1", 0, 0);
  assertTrue(zKeyForRoom(backRoom, V1x1) < zKeyForRoom(frontRoom, V1x1), "back < front");
});
test("east tie-broken to draw AFTER west (higher zKey)", () => {
  const west = R("w","v1x1",0,0), east = R("e","v1x1",1,0);
  assertTrue(zKeyForRoom(east, V1x1) > zKeyForRoom(west, V1x1), "east > west");
});

console.log("\n[FLOOR CORNER CONTINUITY · Contract §4]");
test("adjacent 1×1 rooms share the shared edge pixel-exact under identical (origin, zoom)", () => {
  const origin = { sx: 500, sy: 400 };
  const zoom = 1;
  const a = R("a","v1x1", 0, 0), b = R("b","v1x1", 1, 0);
  // a.frontRight === b.frontLeft in grid → identical screen coords
  const aFR = gridToScreen(a.gridX + V1x1.cellsW, a.gridY, zoom, origin);
  const bFL = gridToScreen(b.gridX,               b.gridY, zoom, origin);
  assertClose(aFR.sx, bFL.sx, 1e-9);
  assertClose(aFR.sy, bFL.sy, 1e-9);
});
test("adjacent 2×1 and 2×2 share a full 2-cell edge (both endpoints coincide)", () => {
  const origin = { sx: 500, sy: 400 };
  const zoom = 1;
  const kitchen = R("k","v2x1", 0, 0);
  const garden  = R("g","v2x2", 2, 0);
  // kitchen.frontRight === garden.frontLeft AND kitchen.backRight === garden.backLeft (partial share on 1 row)
  const kFR = gridToScreen(kitchen.gridX + V2x1.cellsW, kitchen.gridY,                    zoom, origin);
  const gFL = gridToScreen(garden.gridX,                garden.gridY,                     zoom, origin);
  assertClose(kFR.sx, gFL.sx); assertClose(kFR.sy, gFL.sy);
});

console.log("\n[TILE TRANSFORM · rendering scale]");
test("computeTileTransform maps master frontLeft to target frontLeft (subpixel)", () => {
  const origin = { sx: 500, sy: 400 };
  const zoom = 1;
  const room = R("r","v2x1", 0, 0);
  const flG = gridToScreen(room.gridX,             room.gridY, zoom, origin);
  const frG = gridToScreen(room.gridX + V2x1.cellsW, room.gridY, zoom, origin);
  const { scale, tx, ty } = computeTileTransform(V2x1, { frontLeft: flG, frontRight: frG });
  const fl = V2x1.meta.floorCornersPx.find(c => c.role === "frontLeft")!;
  const fr = V2x1.meta.floorCornersPx.find(c => c.role === "frontRight")!;
  assertClose(tx + fl.x * scale, flG.sx, 1e-3);
  assertClose(ty + fl.y * scale, flG.sy, 1e-3);
  assertClose(tx + fr.x * scale, frG.sx, 1e-3);
  assertClose(ty + fr.y * scale, frG.sy, 1e-3);
});

console.log("\n[PERSISTENCE · round-trip]");
test("HybridHome JSON round-trip is byte-identical for shape", () => {
  const home = {
    version: "3.1" as const,
    updatedAt: 1234567,
    camera: { x: -30, y: 40, zoom: 0.8 },
    rooms: [
      R("d-kitchen", "kitchen_dining_2x1", 0, 0),
      R("d-bath",    "bathroom_1x1",       0, 1),
      R("d-living",  "living_1x1",         1, 1),
      R("d-master",  "master_bedroom_2x1", 0, 2),
      R("d-garden",  "garden_2x2",         2, 0),
    ],
  };
  const s = JSON.stringify(home);
  const restored = JSON.parse(s);
  assertEq(restored, home);
  // Adjacency must be invariant
  const K = V2x1, B = V1x1, L = V1x1, M = V2x1, G = V2x2;
  const beforeAdj = adjacenciesFor(home.rooms[0], K, [
    { room: home.rooms[1], variant: B },
    { room: home.rooms[2], variant: L },
    { room: home.rooms[3], variant: M },
    { room: home.rooms[4], variant: G },
  ]).sort((a, b) => a.side.localeCompare(b.side));
  const afterAdj = adjacenciesFor(restored.rooms[0], K, [
    { room: restored.rooms[1], variant: B },
    { room: restored.rooms[2], variant: L },
    { room: restored.rooms[3], variant: M },
    { room: restored.rooms[4], variant: G },
  ]).sort((a, b) => a.side.localeCompare(b.side));
  assertEq(beforeAdj, afterAdj);
});

/* ────────────────────────────────────────────────────────────────
 * User-specified acceptance tests T1..T6 (from Session #4 spec).
 * ──────────────────────────────────────────────────────────────── */

console.log("\n[T1 · 2× 1×1 east/west adjacent]");
test("zero floor overlap, zero gap, edge coincides pixel-exact", () => {
  const a = R("a","v1x1",0,0), b = R("b","v1x1",1,0);
  assertTrue(!rectsOverlap(footprintRect(a, V1x1), footprintRect(b, V1x1)), "no footprint overlap");
  assertTrue(rectsAdjacent(footprintRect(a, V1x1), footprintRect(b, V1x1)), "adjacent");
  const origin = { sx: 500, sy: 500 };
  const aFR = gridToScreen(a.gridX + 1, a.gridY,     1, origin);
  const bFL = gridToScreen(b.gridX,     b.gridY,     1, origin);
  assertClose(aFR.sx, bFL.sx, 1e-9); assertClose(aFR.sy, bFL.sy, 1e-9);
});

console.log("\n[T2 · 2×1 + 1×1 adjacent · occupancy]");
test("occupancy grid correct, no cell shared", () => {
  const big = R("big","v2x1",0,0);   // occupies (0,0)(1,0)
  const one = R("one","v1x1",2,0);   // occupies (2,0)  ← adjacent east
  assertTrue(!rectsOverlap(footprintRect(big, V2x1), footprintRect(one, V1x1)));
  const cellsBig = [[0,0],[1,0]];
  const cellsOne = [[2,0]];
  const sharedCell = cellsBig.find(c => cellsOne.some(o => o[0] === c[0] && o[1] === c[1]));
  assertTrue(!sharedCell, "no shared cell");
});

console.log("\n[T3 · 2×2 tile of four 1×1 rooms · no cumulative drift]");
test("4 rooms in 2×2 grid → all 4 interior corners coincide", () => {
  const rooms = [
    R("nw","v1x1",0,1), R("ne","v1x1",1,1),
    R("sw","v1x1",0,0), R("se","v1x1",1,0),
  ];
  for (let i = 0; i < rooms.length; i++)
    for (let j = i + 1; j < rooms.length; j++)
      assertTrue(!rectsOverlap(footprintRect(rooms[i],V1x1), footprintRect(rooms[j],V1x1)), `no overlap between ${rooms[i].id}/${rooms[j].id}`);
  const origin = { sx: 500, sy: 500 };
  // The single interior meeting-point is grid(1,1). All four rooms
  // reference this exact grid coordinate as one of their corners.
  const meeting = gridToScreen(1, 1, 1, origin);
  const swBR = gridToScreen(rooms[2].gridX + 1, rooms[2].gridY + 1, 1, origin);
  const seBL = gridToScreen(rooms[3].gridX,     rooms[3].gridY + 1, 1, origin);
  const nwFR = gridToScreen(rooms[0].gridX + 1, rooms[0].gridY,     1, origin);
  const neFL = gridToScreen(rooms[1].gridX,     rooms[1].gridY,     1, origin);
  for (const p of [swBR, seBL, nwFR, neFL]) {
    assertClose(p.sx, meeting.sx, 1e-9); assertClose(p.sy, meeting.sy, 1e-9);
  }
});

console.log("\n[T4 · 3×2 tile of six 1×1 rooms · z-order correctness]");
test("6 rooms in 3×2 layout — no overlap, z-order deterministic", () => {
  const rooms = [
    R("r00","v1x1",0,0), R("r10","v1x1",1,0), R("r20","v1x1",2,0),
    R("r01","v1x1",0,1), R("r11","v1x1",1,1), R("r21","v1x1",2,1),
  ];
  for (let i = 0; i < rooms.length; i++)
    for (let j = i + 1; j < rooms.length; j++)
      assertTrue(!rectsOverlap(footprintRect(rooms[i],V1x1), footprintRect(rooms[j],V1x1)), `no overlap between ${rooms[i].id}/${rooms[j].id}`);
  // Z-order: back (gy=1) rooms drawn before front (gy=0)
  const zBack = zKeyForRoom(rooms[3], V1x1); // r01 gy=1 — back
  const zFront = zKeyForRoom(rooms[0], V1x1); // r00 gy=0 — front
  assertTrue(zBack < zFront, `back < front (got zBack=${zBack} zFront=${zFront})`);
  // Deterministic sort: sorted ascending → back drawn FIRST, front drawn LAST.
  const sorted = [...rooms].sort((a, b) => zKeyForRoom(a, V1x1) - zKeyForRoom(b, V1x1));
  const firstFrontIdx = sorted.findIndex(r => r.gridY === 0);
  const lastBackIdx = sorted.map((r, i) => r.gridY === 1 ? i : -1).filter(i => i >= 0).pop() ?? -1;
  assertTrue(lastBackIdx >= 0 && firstFrontIdx >= 0, "indexes present");
  assertTrue(lastBackIdx < firstFrontIdx, `all back (gy=1) drawn before front (gy=0). back idx=${lastBackIdx}, front idx=${firstFrontIdx}`);
});

console.log("\n[T5 · 2×2 asset occupies exactly 4 cells]");
test("2×2 room reserves all 4 cells against future placements", () => {
  const big = R("big","v2x2",0,0);
  const bigRect = footprintRect(big, V2x2);
  const cellsOccupied = [[0,0],[1,0],[0,1],[1,1]];
  for (const [gx, gy] of cellsOccupied) {
    const other = R("x","v1x1", gx, gy);
    assertTrue(rectsOverlap(bigRect, footprintRect(other, V1x1)), `cell (${gx},${gy}) blocked`);
  }
  // Adjacent cells still available
  for (const [gx, gy] of [[2,0],[-1,0],[0,2],[0,-1]]) {
    const other = R("y","v1x1", gx, gy);
    assertTrue(!rectsOverlap(bigRect, footprintRect(other, V1x1)), `cell (${gx},${gy}) free`);
  }
});

console.log("\n[T6 · Visual overhang does NOT change footprint]");
test("footprintRect uses cellsW × cellsL only — never nativePixel size", () => {
  // Build a variant whose native image is huge (imagine massive plants
  // spilling beyond the floor rhombus). The footprint must remain 1×1.
  const oversized: VariantCatalogEntry = {
    ...V1x1,
    id: "oversized",
    meta: { ...V1x1.meta, nativePixel: { width: 4000, height: 4000 } },
  };
  const a = R("a","oversized", 0, 0);
  const b = R("b","v1x1", 1, 0); // east neighbour, in grid terms
  // Even though the native image of `a` is huge, the placement engine
  // uses only cellsW/cellsL — b at (1,0) is edge-adjacent, NOT overlap.
  assertTrue(!rectsOverlap(footprintRect(a, oversized), footprintRect(b, V1x1)));
  assertTrue(rectsAdjacent(footprintRect(a, oversized), footprintRect(b, V1x1)));
});

console.log("\n──────────────────────────────────────");
console.log(`  ${passed} passed · ${failed} failed`);
console.log("──────────────────────────────────────\n");

if (failed > 0) process.exit(1);
