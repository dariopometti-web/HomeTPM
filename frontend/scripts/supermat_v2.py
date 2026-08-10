"""FASE 5 · SuperMat 2× v2 — checkerboard-aware alpha extraction.

The Nano-Banana output has a *rendered* transparency-checkerboard baked into
the RGB image (grey ~205 + white ~254 alternating cells). Simple flood-fill
against a uniform background is not appropriate. Instead we:

  1. Sample corner patches and cluster their colours (K-means-lite: median
     of each of the two dominant modes). We expect ~(205,205,205) and
     ~(254,254,254) for grey/white transparency chequers.
  2. Any grayscale-neutral pixel close to either of those two colours is a
     "checkerboard candidate".
  3. Small morphological closing bridges the tiny gaps between adjacent
     checker cells so the outer region becomes one connected blob.
  4. Border-connected flood-fill picks only the TRUE outer bg (interior
     walls or ceiling that happen to be near-white but are NOT connected
     to the border are protected).
  5. Continuous alpha built from colour distance to the *mean* of the two
     bg modes (or nearest of the two, if very different) with a smooth
     transition band. Interior bright regions forced to alpha=255.
  6. RGB defringe: unmatte semi-transparent pixels using the average bg.
  7. Downscale 2× → 1024×1024 with Lanczos on RGBA.
"""
from __future__ import annotations
import os
from typing import Tuple, List
import numpy as np
from PIL import Image
from scipy.ndimage import label as cc_label, binary_closing

SRC = "/app/frontend/assets/rooms/living_room_micro.webp"  # RGB webp is same content as PNG, smaller
OUT_DIR = "/app/frontend/assets/rooms_iso/_previews/supermat"
os.makedirs(OUT_DIR, exist_ok=True)


def load_rgb(path: str) -> np.ndarray:
    return np.array(Image.open(path).convert("RGB"), dtype=np.uint8)


def upscale(arr: np.ndarray, factor: int) -> np.ndarray:
    im = Image.fromarray(arr)
    return np.array(im.resize((arr.shape[1] * factor, arr.shape[0] * factor), Image.LANCZOS))


def downscale_rgba(arr: np.ndarray, factor: int) -> np.ndarray:
    im = Image.fromarray(arr, mode="RGBA")
    return np.array(im.resize((arr.shape[1] // factor, arr.shape[0] // factor), Image.LANCZOS))


def find_checker_modes(arr: np.ndarray, corner: int = 60) -> List[np.ndarray]:
    """Look at the four corners; the two dominant *neutral* (R≈G≈B) modes
    are the checkerboard cell colours. Returns 1 or 2 mode vectors."""
    h, w = arr.shape[:2]
    patches = np.concatenate([
        arr[:corner, :corner].reshape(-1, 3),
        arr[:corner, -corner:].reshape(-1, 3),
        arr[-corner:, :corner].reshape(-1, 3),
        arr[-corner:, -corner:].reshape(-1, 3),
    ]).astype(np.float32)
    # Only keep near-neutral (chroma < 8) so we don't pick up wall shadows.
    chroma = patches.max(axis=1) - patches.min(axis=1)
    neutral = patches[chroma < 8]
    if len(neutral) < 100:
        # Fallback: use the median of everything.
        return [np.median(patches, axis=0)]
    # Split neutrals into "dark half" and "bright half" around their median
    # of the luminance channel. Then take the mode (median) of each half.
    lum = neutral.mean(axis=1)
    med = np.median(lum)
    dark = neutral[lum <= med]
    light = neutral[lum > med]
    modes = []
    if len(dark) > 20:
        modes.append(np.median(dark, axis=0))
    if len(light) > 20:
        modes.append(np.median(light, axis=0))
    # If the two modes are actually very close, collapse to one.
    if len(modes) == 2 and np.linalg.norm(modes[0] - modes[1]) < 8:
        modes = [np.median(neutral, axis=0)]
    return modes


def bg_candidate_mask(arr: np.ndarray, modes: List[np.ndarray], tol: float = 15.0) -> np.ndarray:
    """Pixels belonging to the checker (bg) region.

    Instead of two separate colour-distance balls (which miss the sub-pixel
    transition band between 205- and 254-cells), we require the pixel to be
    (a) *strictly grayscale* — |R-G|<3 AND |G-B|<3 — and (b) within the
    luminance range spanned by the two checker modes plus a small margin.

    This admits the ~3-px anti-aliased transition band between adjacent
    checker cells (colours like 218/234/249 in the debug trace) while
    still rejecting cream walls (which almost always have a subtle warm
    colour cast — R and G differ by more than 3 units even in the brightest
    spots — so they fail the strict grayscale predicate).
    """
    a = arr.astype(np.int16)
    r_g = np.abs(a[..., 0] - a[..., 1])
    g_b = np.abs(a[..., 1] - a[..., 2])
    strictly_gray = (r_g < 3) & (g_b < 3)

    # Luminance envelope for the checker modes plus a couple of units margin.
    lums = [m.mean() for m in modes]
    lo = max(0.0, min(lums) - 8.0)
    hi = min(255.0, max(lums) + 8.0)
    lum = a.mean(axis=-1)
    in_range = (lum >= lo) & (lum <= hi)

    return strictly_gray & in_range


def flood_fill_from_corners_strict(cand: np.ndarray) -> np.ndarray:
    """Return the union of all connected components in `cand` that touch
    ANY edge of the image (top / bottom / left / right row/column).

    Because `cand` is the mode-match ∩ neutral mask, room walls (cream,
    slightly off-neutral once shaded) are NOT in `cand` and therefore
    STOP the flood at the room boundary. Interior "islands" that happen
    to match a mode but are surrounded by fg → not connected to any
    edge → excluded.
    """
    lbl, _ = cc_label(cand, structure=np.ones((3, 3), dtype=np.int8))
    border_labels = set(lbl[0, :]) | set(lbl[-1, :]) | set(lbl[:, 0]) | set(lbl[:, -1])
    border_labels.discard(0)
    if not border_labels:
        return np.zeros_like(cand, dtype=bool)
    return np.isin(lbl, np.array(sorted(border_labels), dtype=lbl.dtype))


def expand_bg_to_neighbours(border_bg: np.ndarray, arr: np.ndarray,
                            modes: List[np.ndarray], iterations: int = 4,
                            tol: float = 20.0,
                            reach_px: int = 40) -> np.ndarray:
    """After the variance-gated flood-fill identifies most bg pixels, some
    ISOLATED checker cells near the outer perimeter may still be missing.
    Two-stage absorption:

    STAGE 1 — long-range colour capture. Dilate the current bg mask by
    `reach_px` pixels and intersect with a broad "any pixel that colour-
    matches a checker mode and is neutral" mask. This absorbs ALL isolated
    checker cells within reach of the perimeter in a single pass, even if
    they weren't strictly adjacent. Because we intersect with the colour
    predicate, we cannot leak into cream walls (their colour is not close
    enough to (205,205,205) — the *dark* checker mode acts as a discriminator).

    STAGE 2 — a few iterations of tight-adjacency growth to catch the last
    aliased-edge pixels.
    """
    from scipy.ndimage import binary_dilation
    a = arr.astype(np.float32)
    chroma = a.max(axis=-1) - a.min(axis=-1)
    neutral = chroma < 16
    colour_ok = np.zeros(arr.shape[:2], dtype=bool)
    for m in modes:
        diff = a - m[None, None, :]
        d = np.sqrt((diff ** 2).sum(axis=-1))
        colour_ok |= (d < tol)
    colour_ok &= neutral

    # Stage 1: long-range dilation ∩ colour match
    reach = binary_dilation(border_bg, structure=np.ones((3, 3), dtype=np.int8),
                            iterations=reach_px, border_value=1)
    current = border_bg | (reach & colour_ok)

    # Stage 2: tight iterations for aliased edge pixels
    for _ in range(iterations):
        expanded = binary_dilation(current, structure=np.ones((3, 3), dtype=np.int8))
        newly = expanded & colour_ok & ~current
        if not newly.any():
            break
        current = current | newly
    return current


def min_distance_to_modes(arr: np.ndarray, modes: List[np.ndarray]) -> np.ndarray:
    """For each pixel, its minimum Euclidean colour distance to any bg mode."""
    a = arr.astype(np.float32)
    stack = []
    for m in modes:
        diff = a - m[None, None, :]
        stack.append(np.sqrt((diff ** 2).sum(axis=-1)))
    return np.min(np.stack(stack, axis=0), axis=0)


def flood_fill_border_connected(binary_mask: np.ndarray) -> np.ndarray:
    lbl, _ = cc_label(binary_mask, structure=np.ones((3, 3), dtype=np.int8))
    border_labels = set(lbl[0, :]) | set(lbl[-1, :]) | set(lbl[:, 0]) | set(lbl[:, -1])
    border_labels.discard(0)
    if not border_labels:
        return np.zeros_like(binary_mask, dtype=bool)
    return np.isin(lbl, np.array(sorted(border_labels), dtype=lbl.dtype))


def build_alpha_v2(border_bg: np.ndarray, sigma: float = 1.5) -> np.ndarray:
    """Binary alpha from the (variance-gated) border-connected bg mask, then
    softened with a small Gaussian blur to create a natural anti-aliased edge.

    Since border_bg is now variance-gated, interior walls / ceilings are
    ALREADY excluded — they'll show up as α=255. Only the true outer
    checkerboard band gets α=0. The Gaussian smooths the ~2-px transition.

    Post-processing (FASE 5 v2.3): eliminate ALL disconnected opaque blobs
    smaller than the main room blob. A checker cell that slipped through
    the flood-fill (2500-ish px out of 4M) shows up as a tiny opaque island
    outside the room and is visually a "checker residue". Keeping only the
    largest connected opaque region + its anti-aliased skirt kills these
    residues without touching the room interior (all room pixels are
    connected to one another via walls and floor).
    """
    from scipy.ndimage import gaussian_filter, binary_dilation
    fg_mask = (~border_bg).astype(np.float32) * 255.0
    alpha_f = gaussian_filter(fg_mask, sigma=sigma)
    alpha = np.clip(alpha_f, 0, 255).astype(np.uint8)

    # Connectivity-based residue cleanup.
    op_mask = alpha >= 128
    lbl, n = cc_label(op_mask, structure=np.ones((3, 3), dtype=np.int8))
    if n >= 1:
        sizes = np.bincount(lbl.ravel())
        # Ignore label 0 (background of the label array)
        main_label = int(np.argmax(sizes[1:])) + 1
        main_blob = (lbl == main_label)
        # Preserve the AA skirt around the main blob (3 px cushion).
        keep = binary_dilation(main_blob, iterations=3,
                               structure=np.ones((3, 3), dtype=np.int8))
        # Zero out any semi/opaque pixel that is NOT the main blob or its skirt.
        stray = (alpha > 0) & ~keep
        alpha[stray] = 0

    return alpha


def defringe(rgb: np.ndarray, alpha: np.ndarray, bg_avg: np.ndarray) -> np.ndarray:
    out = rgb.astype(np.float32)
    a = alpha.astype(np.float32) / 255.0
    mask = (a >= 6 / 255) & (a <= 249 / 255)
    if not mask.any():
        return rgb.copy()
    a3 = a[mask][:, None]
    fg = (out[mask] - bg_avg[None, :] * (1.0 - a3)) / np.maximum(a3, 1e-3)
    fg = np.clip(fg, 0.0, 255.0)
    out[mask] = fg
    return np.clip(out, 0, 255).astype(np.uint8)


def supermat(src_path: str, out_path: str, scale: int = 2) -> dict:
    rgb = load_rgb(src_path)
    up = upscale(rgb, scale)

    modes = find_checker_modes(up, corner=60)
    modes_int = [tuple(int(x) for x in m) for m in modes]

    # STRICT: mode-match ∩ neutral only. No variance gate (it fails inside
    # large checker regions whose local neighbourhood is uniform).
    cand = bg_candidate_mask(up, modes, tol=15.0)

    # Corner-seeded flood-fill on the candidate mask. Because room walls
    # (cream) are NOT in `cand`, the fill physically stops at the room
    # boundary — no leak into the interior possible.
    border_bg_seed = flood_fill_from_corners_strict(cand)

    # Small colour-adjacency expansion to catch anti-aliased edge pixels
    # that fell just outside the tol=15 ball. reach_px=0 → adjacency only.
    border_bg = expand_bg_to_neighbours(border_bg_seed, up, modes,
                                        iterations=2, tol=22.0, reach_px=0)

    # Binary α from mask, then a very small Gaussian for a natural
    # anti-aliased edge.
    alpha_up = build_alpha_v2(border_bg, sigma=1.5)

    # Defringe using the AVERAGE of the two checker modes as the composited-bg
    # estimate — that's mathematically what the model saw when rendering AA.
    bg_avg = np.mean(np.stack(modes, axis=0), axis=0) if len(modes) else np.array([224., 224., 224.])
    rgb_defringed = defringe(up, alpha_up, bg_avg)

    rgba_up = np.dstack([rgb_defringed, alpha_up])
    rgba_ds = downscale_rgba(rgba_up, scale)
    Image.fromarray(rgba_ds, "RGBA").save(out_path, "WEBP", quality=95, alpha_quality=100, method=6)

    a = rgba_ds[..., 3]
    return {
        "src_size": rgb.shape[:2],
        "detected_bg_modes": modes_int,
        "bg_avg_for_defringe": tuple(int(x) for x in bg_avg),
        "sigma": 1.5,
        "border_bg_pixels_at_2x": int(border_bg.sum()),
        "final_transparent_pct": round((a == 0).sum() / a.size * 100, 2),
        "final_semi_pct": round(((a > 0) & (a < 255)).sum() / a.size * 100, 2),
        "final_opaque_pct": round((a == 255).sum() / a.size * 100, 2),
        "out_file": out_path,
        "out_size_kb": round(os.path.getsize(out_path) / 1024, 1),
    }


# --- QA comparisons (same as v1) ---
def composite(rgba: np.ndarray, bg_rgb) -> np.ndarray:
    a = rgba[..., 3:4].astype(np.float32) / 255.0
    fg = rgba[..., :3].astype(np.float32)
    b = np.array(bg_rgb, dtype=np.float32)[None, None, :]
    return np.clip(fg * a + b * (1 - a), 0, 255).astype(np.uint8)


def sbs(a: np.ndarray, b: np.ndarray, gap_rgb=(20, 20, 20), gap_px=12) -> Image.Image:
    h = max(a.shape[0], b.shape[0])
    w = a.shape[1] + gap_px + b.shape[1]
    canvas = np.zeros((h, w, 3), dtype=np.uint8); canvas[:] = gap_rgb
    canvas[: a.shape[0], : a.shape[1]] = a
    canvas[: b.shape[0], a.shape[1] + gap_px:] = b
    return Image.fromarray(canvas)


def zoom(arr, y, x, ch, cw, s=4):
    ch = min(ch, arr.shape[0] - y); cw = min(cw, arr.shape[1] - x)
    crop = arr[y : y + ch, x : x + cw]
    return np.array(Image.fromarray(crop).resize((cw * s, ch * s), Image.NEAREST))


def make_qa(new_rgba_path: str, current_iso_path: str):
    new_rgba = np.array(Image.open(new_rgba_path).convert("RGBA"))
    cur_rgba = np.array(Image.open(current_iso_path).convert("RGBA"))
    if cur_rgba.shape[:2] != new_rgba.shape[:2]:
        cur_rgba = np.array(Image.fromarray(cur_rgba, "RGBA").resize(
            (new_rgba.shape[1], new_rgba.shape[0]), Image.LANCZOS))

    LIGHT_BG, DARK_BG = (245, 245, 234), (15, 20, 25)
    cur_dark = composite(cur_rgba, DARK_BG); new_dark = composite(new_rgba, DARK_BG)
    cur_light = composite(cur_rgba, LIGHT_BG); new_light = composite(new_rgba, LIGHT_BG)

    sbs(cur_dark, new_dark, DARK_BG).save(os.path.join(OUT_DIR, "01_dark_current_vs_supermat.png"))
    sbs(cur_light, new_light, LIGHT_BG).save(os.path.join(OUT_DIR, "02_light_current_vs_supermat.png"))
    Image.fromarray(new_dark).save(os.path.join(OUT_DIR, "03_new_on_dark.png"))
    Image.fromarray(new_light).save(os.path.join(OUT_DIR, "04_new_on_light.png"))

    # Auto-locate salient regions
    a = new_rgba[..., 3]
    top_row = int(np.argmax((a > 0).sum(axis=1) > 30))
    bottom_row = a.shape[0] - int(np.argmax((a[::-1] > 0).sum(axis=1) > 30))

    # TOP wall edge
    sbs(zoom(cur_dark, max(0, top_row - 20), 100, 140, 500),
        zoom(new_dark, max(0, top_row - 20), 100, 140, 500),
        DARK_BG).save(os.path.join(OUT_DIR, "05_zoom4x_TOP_wall_dark.png"))

    # UPPER RIGHT corner (traditionally worst area)
    right_x = a.shape[1] - 320
    sbs(zoom(cur_dark, max(0, top_row - 10), right_x, 220, 260),
        zoom(new_dark, max(0, top_row - 10), right_x, 220, 260),
        DARK_BG).save(os.path.join(OUT_DIR, "06_zoom4x_UPPER_RIGHT_dark.png"))

    # BOTTOM floor edge
    y_bt = max(0, bottom_row - 180)
    sbs(zoom(cur_dark, y_bt, 200, 180, 500),
        zoom(new_dark, y_bt, 200, 180, 500),
        DARK_BG).save(os.path.join(OUT_DIR, "07_zoom4x_BOTTOM_floor_dark.png"))

    # LIGHT bg regression check on the same TOP crop
    sbs(zoom(cur_light, max(0, top_row - 20), 100, 140, 500),
        zoom(new_light, max(0, top_row - 20), 100, 140, 500),
        LIGHT_BG).save(os.path.join(OUT_DIR, "08_zoom4x_TOP_wall_light.png"))


def main():
    # Clean previous test outputs so old files don't confuse the diff.
    for f in os.listdir(OUT_DIR):
        if f.startswith(("0", "living_room_iso.supermat")):
            try: os.remove(os.path.join(OUT_DIR, f))
            except OSError: pass

    print("=" * 70)
    print(f"SuperMat 2× v2 — TEST on {os.path.basename(SRC)}")
    print("=" * 70)
    out = os.path.join(OUT_DIR, "living_room_iso.supermat.webp")
    stats = supermat(SRC, out, scale=2)
    for k, v in stats.items():
        print(f"  {k}: {v}")

    print("\nGenerating QA comparisons…")
    make_qa(out, "/app/frontend/assets/rooms_iso/living_room_iso.webp")
    print(f"\nAll QA outputs: {OUT_DIR}")
    for f in sorted(os.listdir(OUT_DIR)):
        print(f"  - {f}")


if __name__ == "__main__":
    main()
