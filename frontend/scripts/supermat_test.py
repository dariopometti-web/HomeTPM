"""FASE 5 · SuperMat 2× — high-quality alpha extraction for iso room assets.

Test-only. Runs on ONE file (living_room_micro.png). Writes to _previews/
folder. Does NOT touch /assets/rooms_iso/*.webp.

Pipeline
--------
1.  Load original RGB source (with solid bg intact — Nano Banana generation).
2.  Upscale 2× with Lanczos for sub-pixel accurate edge estimation.
3.  Sample bg colour from all 4 corner patches (30×30 each). Since Nano Banana
    generates a *uniform* off-white bg, median is a very stable estimate.
4.  Compute Euclidean colour-distance map from every upscaled pixel to bg.
5.  Adaptive thresholds:
      t_low  = max corner-patch distance × 1.5   (definitely bg)
      t_high = 6 × t_low, capped at ~50            (definitely fg)
6.  Flood-fill from image border on the "definitely bg" candidate mask →
    only pixels that are (a) colour-similar to bg AND (b) connected to the
    outside are marked as true background. Interior bright pixels (walls,
    ceiling) that happen to also be near-white are protected because they
    are NOT border-connected.
7.  Continuous alpha on the unknown band:
      alpha = clip((distance - t_low) / (t_high - t_low), 0, 1) × 255
    Pure bg → 0. Pure fg → 255. Anti-aliased transition ~2-4 px wide.
8.  RGB defringe: for every 0 < α < 255 pixel, invert
      C = F·α + bg·(1-α)  →  F = (C - bg·(1-α)) / α
    so the border colour reflects the real wall/floor colour, not a
    contaminated bg residue.
9.  Downscale 2× with Lanczos on RGBA (PIL preserves alpha correctly).
10. Save WebP q=95 with alpha_quality=100 (near-lossless alpha).

Non-destructive guarantees
--------------------------
* No morphological erosion.
* No arbitrary "hard threshold": alpha is *continuous* in the transition band.
* Interior bright regions (walls, ceiling, cushions) are protected by the
  border-connected component rule — they can never be flagged as bg.
* Anti-aliased edges are preserved because we work at 2× resolution and only
  downscale AT THE END.
"""
from __future__ import annotations
import os
from typing import Tuple
import numpy as np
from PIL import Image
from scipy.ndimage import label as cc_label

SRC = "/app/frontend/assets/rooms/living_room_micro.png"
OUT_DIR = "/app/frontend/assets/rooms_iso/_previews/supermat"
os.makedirs(OUT_DIR, exist_ok=True)


# --------------------------------------------------------------------------- utils
def load_rgb(path: str) -> np.ndarray:
    return np.array(Image.open(path).convert("RGB"), dtype=np.uint8)


def upscale(arr: np.ndarray, factor: int) -> np.ndarray:
    im = Image.fromarray(arr)
    return np.array(im.resize((arr.shape[1] * factor, arr.shape[0] * factor), Image.LANCZOS))


def downscale_rgba(arr: np.ndarray, factor: int) -> np.ndarray:
    im = Image.fromarray(arr, mode="RGBA")
    return np.array(im.resize((arr.shape[1] // factor, arr.shape[0] // factor), Image.LANCZOS))


def sample_bg_stats(arr: np.ndarray, corner: int = 30) -> Tuple[np.ndarray, float]:
    """Median bg colour + max colour distance observed inside the corner patches.
    Corners are guaranteed to be pure bg on Nano-Banana output.
    """
    h, w = arr.shape[:2]
    patches = np.concatenate([
        arr[:corner, :corner].reshape(-1, 3),
        arr[:corner, -corner:].reshape(-1, 3),
        arr[-corner:, :corner].reshape(-1, 3),
        arr[-corner:, -corner:].reshape(-1, 3),
    ]).astype(np.float32)
    bg = np.median(patches, axis=0)
    corner_dist = np.linalg.norm(patches - bg[None, :], axis=1)
    return bg, float(corner_dist.max())


def colour_distance(arr: np.ndarray, bg: np.ndarray) -> np.ndarray:
    diff = arr.astype(np.float32) - bg[None, None, :]
    return np.sqrt((diff ** 2).sum(axis=-1))


def flood_fill_border_connected(binary_mask: np.ndarray) -> np.ndarray:
    """Return the subset of `binary_mask` that is connected to the image border
    (i.e. the *true outer bg*). Interior bright regions are excluded.
    """
    lbl, _ = cc_label(binary_mask, structure=np.ones((3, 3), dtype=np.int8))
    border_labels = set(lbl[0, :]) | set(lbl[-1, :]) | set(lbl[:, 0]) | set(lbl[:, -1])
    border_labels.discard(0)
    if not border_labels:
        return np.zeros_like(binary_mask, dtype=bool)
    return np.isin(lbl, np.array(sorted(border_labels), dtype=lbl.dtype))


def build_alpha(dist: np.ndarray, border_bg: np.ndarray, t_low: float, t_high: float) -> np.ndarray:
    """Continuous alpha with a smooth transition band.

    * Pixels in `border_bg` AND distance < t_low  → α=0  (true bg)
    * Pixels with distance ≥ t_high              → α=255 (solid fg)
    * Everything else → linear interpolation of distance in [t_low, t_high]
    * Interior bright pixels (bright but NOT border-connected)             → α=255
    """
    # Base linear alpha from colour distance
    alpha_f = np.clip((dist - t_low) / (t_high - t_low), 0.0, 1.0)
    alpha = (alpha_f * 255).astype(np.uint8)

    # Force interior bright regions to solid fg. These are pixels the corner
    # colour-match would nominally call "bg" but that are surrounded by fg.
    interior_bright = (dist < t_low) & ~border_bg
    alpha[interior_bright] = 255

    # Force true outer bg to 0
    alpha[border_bg] = 0

    return alpha


def defringe(rgb: np.ndarray, alpha: np.ndarray, bg: np.ndarray) -> np.ndarray:
    """Un-composite: recover clean foreground colour on semi-transparent pixels.

    Given C = F·α + bg·(1-α), solve for F. Only applied where 6 ≤ α ≤ 249 to
    avoid instability at very low alpha (where 1/α blows up).
    """
    out = rgb.astype(np.float32)
    a = alpha.astype(np.float32) / 255.0
    mask = (a >= 6 / 255) & (a <= 249 / 255)
    if not mask.any():
        return rgb.copy()
    a3 = a[mask][:, None]
    bg3 = bg[None, :]
    fg = (out[mask] - bg3 * (1.0 - a3)) / np.maximum(a3, 1e-3)
    fg = np.clip(fg, 0.0, 255.0)
    out[mask] = fg
    return np.clip(out, 0, 255).astype(np.uint8)


# --------------------------------------------------------------------------- pipeline
def supermat(src_path: str, out_path: str, scale: int = 2, transition_px: float = 3.0) -> dict:
    rgb = load_rgb(src_path)
    h0, w0 = rgb.shape[:2]

    up = upscale(rgb, scale)
    bg, corner_max_dist = sample_bg_stats(up, corner=30)

    # Adaptive thresholds.
    # t_low: pixel is definitely bg if colour is within this distance from bg
    #         median. Add safety margin (×1.5) over max observed corner deviation.
    # t_high: pixel is definitely fg if colour is at least this far from bg.
    #         Multiplier chosen so the transition band spans ~2-3 physical px
    #         at working resolution.
    t_low = max(6.0, corner_max_dist * 1.5)
    t_high = max(t_low * 5.0, t_low + 25.0)

    dist = colour_distance(up, bg)
    bg_candidate = dist < t_low
    border_bg = flood_fill_border_connected(bg_candidate)
    alpha_up = build_alpha(dist, border_bg, t_low, t_high)

    rgb_defringed = defringe(up, alpha_up, bg)
    rgba_up = np.dstack([rgb_defringed, alpha_up])

    rgba_ds = downscale_rgba(rgba_up, scale)
    Image.fromarray(rgba_ds, "RGBA").save(out_path, "WEBP", quality=95, alpha_quality=100, method=6)

    return {
        "src_size": (h0, w0),
        "bg_colour": tuple(int(x) for x in bg),
        "corner_max_dist": round(corner_max_dist, 2),
        "t_low": round(t_low, 2),
        "t_high": round(t_high, 2),
        "border_bg_pixels": int(border_bg.sum()),
        "final_semi_pct": round(((rgba_ds[..., 3] > 0) & (rgba_ds[..., 3] < 255)).sum() / rgba_ds[..., 3].size * 100, 3),
        "final_opaque_pct": round((rgba_ds[..., 3] == 255).sum() / rgba_ds[..., 3].size * 100, 3),
        "out_file": out_path,
    }


# --------------------------------------------------------------------------- QA compositions
def composite(rgba: np.ndarray, bg_rgb: Tuple[int, int, int]) -> np.ndarray:
    a = rgba[..., 3:4].astype(np.float32) / 255.0
    fg = rgba[..., :3].astype(np.float32)
    b = np.array(bg_rgb, dtype=np.float32)[None, None, :]
    return np.clip(fg * a + b * (1 - a), 0, 255).astype(np.uint8)


def side_by_side(a: np.ndarray, b: np.ndarray, gap_rgb=(20, 20, 20), gap_px=12,
                 label_a: str = "", label_b: str = "") -> Image.Image:
    h = max(a.shape[0], b.shape[0])
    w = a.shape[1] + gap_px + b.shape[1]
    canvas = np.zeros((h + (28 if label_a else 0), w, 3), dtype=np.uint8)
    canvas[:] = gap_rgb
    img_offset = 28 if label_a else 0
    canvas[img_offset:img_offset + a.shape[0], : a.shape[1]] = a
    canvas[img_offset:img_offset + b.shape[0], a.shape[1] + gap_px:] = b
    return Image.fromarray(canvas)


def zoom_crop(arr: np.ndarray, y: int, x: int, ch: int, cw: int, scale: int = 4) -> np.ndarray:
    ch = min(ch, arr.shape[0] - y)
    cw = min(cw, arr.shape[1] - x)
    crop = arr[y : y + ch, x : x + cw]
    return np.array(Image.fromarray(crop).resize((cw * scale, ch * scale), Image.NEAREST))


def make_qa_comparisons(new_rgba_path: str, current_iso_path: str):
    new_rgba = np.array(Image.open(new_rgba_path).convert("RGBA"))
    cur_rgba = np.array(Image.open(current_iso_path).convert("RGBA"))

    # Normalize sizes for comparison (they may differ — resize current to new)
    if cur_rgba.shape[:2] != new_rgba.shape[:2]:
        im = Image.fromarray(cur_rgba, "RGBA")
        cur_rgba = np.array(im.resize((new_rgba.shape[1], new_rgba.shape[0]), Image.LANCZOS))

    # HomeTPM light background (from theme: soft cream)
    LIGHT_BG = (245, 245, 234)
    # HomeTPM dark background (from theme: near-black cool grey)
    DARK_BG = (15, 20, 25)

    # (A) current-iso vs new-supermat on DARK bg
    cur_dark = composite(cur_rgba, DARK_BG)
    new_dark = composite(new_rgba, DARK_BG)
    side_by_side(cur_dark, new_dark, gap_rgb=DARK_BG).save(
        os.path.join(OUT_DIR, "01_dark_current_vs_supermat.png"))

    # (B) same on LIGHT bg
    cur_light = composite(cur_rgba, LIGHT_BG)
    new_light = composite(new_rgba, LIGHT_BG)
    side_by_side(cur_light, new_light, gap_rgb=LIGHT_BG).save(
        os.path.join(OUT_DIR, "02_light_current_vs_supermat.png"))

    # (C) new alone on DARK
    Image.fromarray(new_dark).save(os.path.join(OUT_DIR, "03_new_on_dark.png"))
    # (D) new alone on LIGHT
    Image.fromarray(new_light).save(os.path.join(OUT_DIR, "04_new_on_light.png"))

    # (E) ZOOM 4× — TOP WALL EDGE. Auto-locate the top of the asset via alpha.
    a = new_rgba[..., 3]
    top_row = int(np.argmax((a > 0).sum(axis=1) > 30))
    zoom_top_before = zoom_crop(cur_dark, max(0, top_row - 20), 100, 140, 500, scale=4)
    zoom_top_after = zoom_crop(new_dark, max(0, top_row - 20), 100, 140, 500, scale=4)
    side_by_side(zoom_top_before, zoom_top_after, gap_rgb=DARK_BG).save(
        os.path.join(OUT_DIR, "05_zoom4x_TOP_wall_edge_dark.png"))

    # (F) ZOOM 4× — RIGHT UPPER CORNER (above the paintings, notoriously bad
    # in the original). Locate rightmost opaque column near top.
    right_edge = int(np.argmax((a[: a.shape[0] // 2] > 0).sum(axis=0)[::-1] > 5))
    right_x = a.shape[1] - right_edge - 260
    zoom_ur_before = zoom_crop(cur_dark, max(0, top_row - 10), max(0, right_x), 200, 250, scale=4)
    zoom_ur_after = zoom_crop(new_dark, max(0, top_row - 10), max(0, right_x), 200, 250, scale=4)
    side_by_side(zoom_ur_before, zoom_ur_after, gap_rgb=DARK_BG).save(
        os.path.join(OUT_DIR, "06_zoom4x_UPPER_RIGHT_corner_dark.png"))

    # (G) ZOOM 4× — BOTTOM FLOOR EDGE (front-facing floor tile)
    bottom_row = a.shape[0] - int(np.argmax((a[::-1] > 0).sum(axis=1) > 30))
    y = max(0, bottom_row - 180)
    zoom_bt_before = zoom_crop(cur_dark, y, 200, 180, 500, scale=4)
    zoom_bt_after = zoom_crop(new_dark, y, 200, 180, 500, scale=4)
    side_by_side(zoom_bt_before, zoom_bt_after, gap_rgb=DARK_BG).save(
        os.path.join(OUT_DIR, "07_zoom4x_BOTTOM_floor_edge_dark.png"))

    # (H) ZOOM 4× — same TOP edge but on LIGHT bg to prove NO regression
    zoom_top_light_before = zoom_crop(cur_light, max(0, top_row - 20), 100, 140, 500, scale=4)
    zoom_top_light_after = zoom_crop(new_light, max(0, top_row - 20), 100, 140, 500, scale=4)
    side_by_side(zoom_top_light_before, zoom_top_light_after, gap_rgb=LIGHT_BG).save(
        os.path.join(OUT_DIR, "08_zoom4x_TOP_wall_edge_light.png"))


def main():
    print("=" * 70)
    print(f"SuperMat 2× — TEST on {os.path.basename(SRC)}")
    print("=" * 70)
    test_out = os.path.join(OUT_DIR, "living_room_iso.supermat.webp")
    stats = supermat(SRC, test_out, scale=2)
    for k, v in stats.items():
        print(f"  {k}: {v}")

    print("\nGenerating QA comparisons…")
    current_iso = "/app/frontend/assets/rooms_iso/living_room_iso.webp"
    make_qa_comparisons(test_out, current_iso)
    print(f"\nAll QA images in: {OUT_DIR}")
    for f in sorted(os.listdir(OUT_DIR)):
        print(f"  - {f}")


if __name__ == "__main__":
    main()
