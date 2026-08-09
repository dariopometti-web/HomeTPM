import { ImageSourcePropType } from 'react-native';
import { CanonicalRoom } from '@/src/assets/roomAssets';

// -----------------------------------------------------------------------
// ISO asset registry — high-alpha (background-stripped) versions of the
// Gemini Nano Banana renders.
//
// Each asset is annotated with the geometry of its ISOMETRIC FLOOR
// DIAMOND inside the cropped image, in normalized 0..1 coordinates.
// The renderer uses this metadata to place raster tiles on an isometric
// world grid so adjacent rooms merge seamlessly (walls & floors align).
//
// Values are calibrated against nano-banana's consistent isometric
// projection (30° camera): all assets are drawn with the floor midline
// occupying the lower half of the frame at roughly the same vertical
// fraction.
// -----------------------------------------------------------------------

export type IsoRoomGeometry = {
  /** Cropped source size in pixels (width, height). */
  size: [number, number];
  /** Normalized (u, v) position of the floor diamond MIDLINE center. */
  floor_center: [number, number];
  /** Normalized half-width of the diamond (from center to LEFT/RIGHT tip). */
  floor_half_w: number;
  /** Normalized half-height (from center DOWN to the FRONT/bottom tip). */
  floor_half_h: number;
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

// Manually calibrated per asset (nano banana keeps the camera consistent
// but small differences in framing require per-asset tuning).
// Square 1024×1024 assets: floor midline sits ~72% from the top.
// Landscape 1408×768 assets: floor midline sits ~75% from the top.
const ISO_GEOMETRY: Record<CanonicalRoom, IsoRoomGeometry> = {
  // Square-canvas rooms (1024×1024)
  bedroom:     { size: [1024, 1024], floor_center: [0.5, 0.72], floor_half_w: 0.48, floor_half_h: 0.25 },
  garage:      { size: [1024, 1024], floor_center: [0.5, 0.72], floor_half_w: 0.48, floor_half_h: 0.25 },
  garden:      { size: [1024, 1024], floor_center: [0.5, 0.72], floor_half_w: 0.48, floor_half_h: 0.25 },
  // Landscape rooms (1408×768) — wider format, floor is proportionally taller
  living_room: { size: [1408, 768],  floor_center: [0.5, 0.72], floor_half_w: 0.47, floor_half_h: 0.24 },
  kitchen:     { size: [1408, 768],  floor_center: [0.5, 0.72], floor_half_w: 0.47, floor_half_h: 0.24 },
  bathroom:    { size: [1408, 768],  floor_center: [0.5, 0.72], floor_half_w: 0.47, floor_half_h: 0.24 },
  laundry:     { size: [1408, 768],  floor_center: [0.5, 0.72], floor_half_w: 0.47, floor_half_h: 0.24 },
  office:      { size: [1408, 768],  floor_center: [0.5, 0.72], floor_half_w: 0.47, floor_half_h: 0.24 },
  balcony:     { size: [1408, 768],  floor_center: [0.5, 0.72], floor_half_w: 0.47, floor_half_h: 0.24 },
};

export function isoAsset(key: CanonicalRoom): ImageSourcePropType {
  return ISO_SOURCE[key];
}
export function isoGeometry(key: CanonicalRoom): IsoRoomGeometry {
  return ISO_GEOMETRY[key];
}

// -----------------------------------------------------------------------
// Isometric compositor — given a placement on the world grid and a target
// isometric CELL_W pixel size, compute the on-screen bounding rect for
// the ROOM ASSET so its floor diamond lines up with the target floor.
// -----------------------------------------------------------------------

export type IsoWorldPlacement = { gx: number; gy: number; w: number; h: number };
export type IsoRenderRect = {
  /** Screen top-left of where to draw the image (pre-transform). */
  x: number; y: number;
  /** On-screen width/height of the image (asset scaled uniformly). */
  width: number; height: number;
  /** Z-order key (larger = drawn later, appears in front). */
  z: number;
};

/**
 * Convert world grid coordinate (gx, gy) to isometric screen position,
 * relative to world origin (0, 0). Diamond faces DOWN — larger gy is
 * further away (renders behind).
 */
export function isoProject(gx: number, gy: number, cellW: number): { x: number; y: number } {
  const cellH = cellW / 2;
  return {
    x: (gx - gy) * (cellW / 2),
    y: (gx + gy) * (cellH / 2),
  };
}

/**
 * Given a room placement and its iso geometry, return the on-screen rect
 * to draw the raster asset so its floor diamond matches the world footprint.
 */
export function isoRenderRect(
  p: IsoWorldPlacement,
  geom: IsoRoomGeometry,
  cellW: number,
): IsoRenderRect {
  const cellH = cellW / 2;
  // Target diamond center in screen space (world center of the footprint).
  const centerGX = p.gx + p.w / 2;
  const centerGY = p.gy + p.h / 2;
  const targetCX = (centerGX - centerGY) * (cellW / 2);
  const targetCY = (centerGX + centerGY) * (cellH / 2);

  // Target diamond half-width on screen = (w + h) * cellW / 4  ... let's derive:
  //   diamond spans from world (gx, gy+h) to (gx+w, gy) diagonally
  //   |LEFT tip - RIGHT tip| in screen X = ((gx+w) - (gy)) - ((gx) - (gy+h)) = w + h
  //     multiplied by cellW/2 for iso projection
  //   → half width = (w + h) * cellW / 4
  const targetHalfW = (p.w + p.h) * (cellW / 4);
  // Similarly half height: (w + h) * cellH / 4
  const targetHalfH = (p.w + p.h) * (cellH / 4);

  // Uniform scale factor from asset floor to target floor.
  const assetFloorPxHalfW = geom.floor_half_w * geom.size[0];
  const scale = targetHalfW / assetFloorPxHalfW;

  const assetW = geom.size[0] * scale;
  const assetH = geom.size[1] * scale;

  // Asset floor center in image-local pixels (after scale).
  const localCX = geom.floor_center[0] * assetW;
  const localCY = geom.floor_center[1] * assetH;

  // Place asset so its local floor-center coincides with targetC.
  return {
    x: targetCX - localCX,
    y: targetCY - localCY,
    width: assetW,
    height: assetH,
    // z-order by centerGY (further = smaller z = behind), tiebreak by centerGX
    z: centerGY * 1000 + centerGX,
    // We also expose targetHalfW/H via return? No, keep the type simple.
  } as IsoRenderRect;
}
