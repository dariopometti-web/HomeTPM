/**
 * BLOCK 2 · Preset Fit Check.
 *
 * Deterministic check whether a preset's content bounds fit inside a room's
 * architectural footprint. NO auto-resize. NO GLB mutation. NO scale change.
 * Returns FIT_OK or FIT_WARNING with overflow metrics; consumers decide what
 * to do with the warning (Block 2 does nothing; future blocks may show UI).
 */
import type { FitResult, PresetContentBounds, RoomFootprint } from './types';

export interface FitOptions {
  /**
   * Rotation of the preset RELATIVE to the room (multiples of 90°).
   * When 1 or 3 (i.e. 90°/270°), preset width and length are swapped for
   * the fit check because the asset is rotated inside the room.
   */
  presetQuarterTurns?: number;
  /** Optional safety margin (default 0.0 m — Block 2 uses no margin). */
  marginM?: number;
}

export function checkPresetFit(
  footprint: RoomFootprint,
  content: PresetContentBounds,
  opts: FitOptions = {},
): FitResult {
  const qt = ((opts.presetQuarterTurns ?? 0) % 4 + 4) % 4;
  const rotated = qt === 1 || qt === 3;
  const cw = rotated ? content.length : content.width;
  const cl = rotated ? content.width : content.length;
  const margin = opts.marginM ?? 0;
  const availW = footprint.width - margin * 2;
  const availL = footprint.length - margin * 2;

  const overW = cw - availW;
  const overL = cl - availL;
  const wideTooBig = overW > 0.01;
  const longTooBig = overL > 0.01;

  if (!wideTooBig && !longTooBig) {
    return {
      status: 'FIT_OK',
      slackWidth: -overW,
      slackLength: -overL,
    };
  }
  const reason: 'preset_too_wide' | 'preset_too_long' | 'preset_too_both' =
    wideTooBig && longTooBig ? 'preset_too_both' : wideTooBig ? 'preset_too_wide' : 'preset_too_long';
  return {
    status: 'FIT_WARNING',
    reason,
    overflowWidth: Math.max(0, overW),
    overflowLength: Math.max(0, overL),
  };
}

/** Build a `PresetContentBounds` from the bbox already measured at Meshy export. */
export function buildContentBounds(
  bboxMin: [number, number, number],
  bboxMax: [number, number, number],
): PresetContentBounds {
  return {
    width: bboxMax[0] - bboxMin[0],
    length: bboxMax[2] - bboxMin[2],
    height: bboxMax[1] - bboxMin[1],
    bboxMin,
    bboxMax,
  };
}
