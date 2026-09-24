import { ImageSourcePropType } from 'react-native';
import { CanonicalRoom } from '@/src/assets/roomAssets';

// -----------------------------------------------------------------------
// ISO asset registry v3 — SuperMat 2× outputs with per-asset geometry.
//
// After FASE 5, each *_iso.webp file is a full canvas (1024×1024 or
// 1408×768 depending on the source aspect ratio) with the visible room
// inset inside a transparent margin. The INTERIOR geometry of the room
// (floor diamond position, aspect ratio) is preserved from the original
// Nano-Banana generation — only the surrounding canvas is larger.
//
// v3 fix (relative to v2):
//   - `size` now refers to the CANVAS size, not the tight bbox.
//   - `floor_center` / `floor_half_w` / `floor_half_h` are per-asset,
//     measured from the visible alpha bbox by scripts/compute_iso_geometry.py.
//   - `worldScale` stays uniform (1.0) — the intentional decision from v2
//     to make every room render at the same modular size is preserved.
// -----------------------------------------------------------------------

export type IsoRoomGeometry = {
  size: [number, number];         // full canvas size in px
  floor_center: [number, number]; // (u, v) of the floor diamond centre, normalized 0..1 of canvas
  floor_half_w: number;           // normalized floor half-width relative to canvas width
  floor_half_h: number;           // normalized floor half-height relative to canvas height
  worldScale: number;             // intentional visual size lever (1.0 = default, uniform across rooms)
};

// Static requires so Metro bundles the ISO assets.
const ISO_SOURCE: Record<CanonicalRoom, ImageSourcePropType> = {
  bedroom:     require('@/assets/rooms_iso/bedroom_iso.webp'),
  living_room: require('@/assets/rooms_iso/living_room_iso.webp'),
  kitchen:     require('@/assets/rooms_iso/kitchen_iso.webp'),
  bathroom:    require('@/assets/rooms_iso/bathroom_iso.webp'),
  laundry:     require('@/assets/rooms_iso/laundry_iso.webp'),
  garage:      require('@/assets/rooms_iso/garage_iso.webp'),
  garden:      require('@/assets/rooms_iso/garden_iso.webp'),
  balcony:     require('@/assets/rooms_iso/balcony_iso.webp'),
  office:      require('@/assets/rooms_iso/office_iso.webp'),
};

// Full canvas size (what Metro/Image will report). Not tight-cropped.
const CANVAS_SIZE: Record<CanonicalRoom, [number, number]> = {
  balcony:     [1408, 768],
  bathroom:    [1408, 768],
  bedroom:     [1024, 1024],
  garage:      [1024, 1024],
  garden:      [1024, 1024],
  kitchen:     [1408, 768],
  laundry:     [1408, 768],
  living_room: [1024, 1024],
  office:      [1024, 1024],
};

// Floor diamond centre, normalized in canvas coords. Measured from the
// visible alpha bbox of the SuperMat outputs by scripts/compute_iso_geometry.py.
const FLOOR_CENTER: Record<CanonicalRoom, [number, number]> = {
  balcony:     [0.5021, 0.6530],
  bathroom:    [0.5053, 0.6546],
  bedroom:     [0.4951, 0.6113],
  garage:      [0.4995, 0.6378],
  garden:      [0.5000, 0.6293],
  kitchen:     [0.5011, 0.6541],
  laundry:     [0.5000, 0.6560],
  living_room: [0.5015, 0.6387],
  office:      [0.5005, 0.6384],
};

// Floor half-width in normalized canvas coords (bbox_w / canvas_w * 0.5).
const FLOOR_HALF_W: Record<CanonicalRoom, number> = {
  balcony:     0.3033,
  bathroom:    0.3008,
  bedroom:     0.4287,
  garage:      0.4429,
  garden:      0.4033,
  kitchen:     0.3129,
  laundry:     0.2685,
  living_room: 0.4507,
  office:      0.4165,
};

const FLOOR_HALF_H: Record<CanonicalRoom, number> = {
  balcony:     0.3089,
  bathroom:    0.3163,
  bedroom:     0.2588,
  garage:      0.2842,
  garden:      0.2556,
  kitchen:     0.3218,
  laundry:     0.3124,
  living_room: 0.2881,
  office:      0.2894,
};

// worldScale — INTENTIONALLY UNIFORM (preserved from v2).
//
// Every room renders at the same modular size, exactly like ConnectLife.
// The DIFFERENCE between rooms derives from the asset CONTENT, never from
// a scale multiplier. If the whole composition doesn't fit the viewport,
// reduce the GLOBAL house scale (via cellW at render time), never per room.
const WORLD_SCALE: Record<CanonicalRoom, number> = {
  living_room: 1.0,
  kitchen:     1.0,
  bedroom:     1.0,
  office:      1.0,
  garage:      1.0,
  garden:      1.0,
  balcony:     1.0,
  bathroom:    1.0,
  laundry:     1.0,
};

const ISO_GEOMETRY: Record<CanonicalRoom, IsoRoomGeometry> =
  Object.fromEntries(
    (Object.keys(ISO_SOURCE) as CanonicalRoom[]).map(k => [k, {
      size: CANVAS_SIZE[k],
      floor_center: FLOOR_CENTER[k],
      floor_half_w: FLOOR_HALF_W[k],
      floor_half_h: FLOOR_HALF_H[k],
      worldScale: WORLD_SCALE[k],
    }]),
  ) as Record<CanonicalRoom, IsoRoomGeometry>;

export function isoAsset(key: CanonicalRoom): ImageSourcePropType {
  return ISO_SOURCE[key];
}
export function isoGeometry(key: CanonicalRoom): IsoRoomGeometry {
  return ISO_GEOMETRY[key];
}

// -----------------------------------------------------------------------
// Isometric compositor.
// -----------------------------------------------------------------------

export type IsoWorldPlacement = { gx: number; gy: number; w: number; h: number };
export type IsoRenderRect = { x: number; y: number; width: number; height: number; z: number };

/** World (gx, gy) → screen offset (relative to world origin). */
export function isoProject(gx: number, gy: number, cellW: number): { x: number; y: number } {
  const cellH = cellW / 2;
  return {
    x: (gx - gy) * (cellW / 2),
    y: (gx + gy) * (cellH / 2),
  };
}

/**
 * Compute the screen rect for rendering an asset so its FLOOR DIAMOND
 * matches the (footprint × worldScale) area on the isometric world grid.
 *
 * The `worldScale` multiplier fine-tunes visual size independently of the
 * grid footprint so a bathroom in a 2×2 footprint can visually render at
 * 70% of a living-room's 2×2 footprint — an intentional architectural
 * scale difference, not an accident of the underlying crop dimensions.
 */
export function isoRenderRect(
  p: IsoWorldPlacement,
  geom: IsoRoomGeometry,
  cellW: number,
): IsoRenderRect {
  const cellH = cellW / 2;

  // Center of the footprint in world coords.
  const centerGX = p.gx + p.w / 2;
  const centerGY = p.gy + p.h / 2;
  // Project to screen.
  const targetCX = (centerGX - centerGY) * (cellW / 2);
  const targetCY = (centerGX + centerGY) * (cellH / 2);

  // Diamond half-width on screen for the (w × h) footprint:
  //   |right tip - left tip|_x / 2 = (w + h) * cellW / 4
  // Apply worldScale to control visual size independently of footprint.
  const targetHalfW = ((p.w + p.h) * cellW / 4) * geom.worldScale;

  // Uniform scale factor: asset floor half-width → target floor half-width.
  const assetFloorPxHalfW = geom.floor_half_w * geom.size[0];
  const scale = targetHalfW / assetFloorPxHalfW;

  const assetW = geom.size[0] * scale;
  const assetH = geom.size[1] * scale;

  // Asset's floor centre position in scaled-image local coords.
  const localCX = geom.floor_center[0] * assetW;
  const localCY = geom.floor_center[1] * assetH;

  // Position asset so its floor centre coincides with targetC.
  return {
    x: targetCX - localCX,
    y: targetCY - localCY,
    width: assetW,
    height: assetH,
    // Z-order: further-away rooms first (smaller sum), closer rooms last.
    z: (centerGY + centerGX) * 1000,
  };
}
