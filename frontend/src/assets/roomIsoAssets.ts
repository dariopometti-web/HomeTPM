import { ImageSourcePropType } from 'react-native';
import { CanonicalRoom } from '@/src/assets/roomAssets';

// -----------------------------------------------------------------------
// ISO asset registry v2 — background-stripped assets + normalized geometry.
//
// KEY DESIGN CHANGE from v1:
//   Previously each asset used a hard-coded floor_half_w derived from the
//   ORIGINAL uncropped image size, which made rooms appear at inconsistent
//   architectural scales after the crop (living_room floor rendered
//   noticeably larger than a bedroom floor for the same footprint).
//
// v2 fix:
//   1. All floor-diamond geometry is expressed in NORMALIZED fractions of
//      the CROPPED image size. Because we crop to the tight opaque bbox
//      the LEFT/RIGHT tips of the floor coincide with the image edges,
//      so floor_half_w is always 0.5 by construction.
//   2. floor_center_v and floor_half_h are calibrated from bedroom (our
//      reference room). All other rooms use the SAME values → guarantees
//      identical projection between rooms.
//   3. Size differentiation is now handled by an EXPLICIT `worldScale`
//      per canonical room, so the difference between a "large" living
//      room and a "small" bathroom is INTENTIONAL and controllable, not
//      a byproduct of nano-banana crop dimensions.
// -----------------------------------------------------------------------

export type IsoRoomGeometry = {
  size: [number, number];       // cropped source size in px
  floor_center: [number, number]; // (u, v) of diamond midline, normalized 0..1
  floor_half_w: number;          // normalized half-width (LEFT..RIGHT tip)
  floor_half_h: number;          // normalized half-height (midline..bottom tip)
  worldScale: number;            // intentional visual size lever (1.0 = default)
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

// Actual cropped sizes (measured by preprocessor).
const CROP_SIZE: Record<CanonicalRoom, [number, number]> = {
  bedroom:     [873, 792],
  living_room: [1137, 682],
  kitchen:     [871, 740],
  bathroom:    [814, 724],
  laundry:     [751, 715],
  garage:      [874, 730],
  garden:      [818, 776],
  balcony:     [842, 706],
  office:      [1408, 768],
};

// Unified diamond geometry.
//
// Since the crop is tight to opaque pixels, the LEFT and RIGHT tips of
// the floor diamond touch the image edges by construction:
//   floor_half_w = 0.5
// The midline y is the average of the two tips vertical position. Nano
// banana renders all rooms with the camera angle producing a floor whose
// midline sits around 65% down and whose FRONT tip is at the bottom.
const UNIFIED_FLOOR = { center_v: 0.66, half_h: 0.33 };

// worldScale — INTENTIONALLY UNIFORM.
//
// Every room renders at the same modular size, exactly like ConnectLife.
// If a bathroom has less furniture it will feel "emptier" but the module
// itself is the same size as a living room. The DIFFERENCE between rooms
// derives from the asset CONTENT, never from a scale multiplier.
//
// If the whole composition doesn't fit the viewport, reduce the GLOBAL
// house scale (via cellW at render time), never the per-room scale.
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
      size: CROP_SIZE[k],
      floor_center: [0.5, UNIFIED_FLOOR.center_v],
      floor_half_w: 0.5,
      floor_half_h: UNIFIED_FLOOR.half_h,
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
