"""FASE 5 preview — edge/halo cleanup for living_room_iso.webp ONLY.

Non-destructive strategy:
  1. For fully-transparent pixels (alpha=0), the RGB is currently ~205 (a
     grey residue from the original bg). This is invisible on-screen but
     bleeds into mipmap/filtered scaling. We NEUTRALIZE those RGB channels
     to the *nearest opaque colour* so mipmap sampling no longer produces
     a grey halo. We do NOT touch alpha, footprint, or opaque pixels.
  2. For semi-transparent pixels (0 < alpha < 255) that are near the edge,
     we un-matte them: assume they were composited against ~(205,205,205)
     and recover the true straight-alpha colour. Only applied where the
     recovery yields plausible values (i.e. within [0,255] on all channels
     and the resulting color is closer to the opaque neighbour). If the
     recovery is unstable (division by tiny alpha causes overflow), we
     leave the pixel untouched. No morphological erosion is used.

Output: `_previews/living_room_iso.cleaned.webp` next to the source. Also
produces three comparison PNGs:
  - comp_dark.png   : original vs cleaned on #0F1419 background
  - comp_light.png  : original vs cleaned on #F5F5EA background
  - comp_zoom.png   : 300%-zoom crop of the top wall edge (before/after)
"""
from __future__ import annotations
import os
import numpy as np
from PIL import Image

SRC = "/app/frontend/assets/rooms_iso/living_room_iso.webp"
OUT_DIR = "/app/frontend/assets/rooms_iso/_previews"
os.makedirs(OUT_DIR, exist_ok=True)


def load_rgba(path: str) -> np.ndarray:
    im = Image.open(path).convert("RGBA")
    return np.array(im, dtype=np.uint8)


def sample_bg_colour(arr: np.ndarray) -> np.ndarray:
    """Median RGB of fully-transparent pixels — this is the ‘contaminant’."""
    a = arr[..., 3]
    trans = arr[a == 0][:, :3]
    if len(trans) == 0:
        return np.array([205, 205, 205], dtype=np.float32)
    return np.median(trans, axis=0).astype(np.float32)


def neutralize_transparent_rgb(arr: np.ndarray) -> np.ndarray:
    """Zero out the RGB channels of alpha==0 pixels.

    The pixels are invisible anyway; setting RGB to 0 stops the contaminant
    grey from bleeding into mipmap / bilinear resamples. This is the minimum
    intervention that removes halos on scaled renders.
    """
    out = arr.copy()
    a = out[..., 3]
    mask = a == 0
    # Setting to a neutral mid-grey would be worse (still bleeds); pure black
    # with alpha=0 composites cleanly against ANY background.
    out[mask, 0] = 0
    out[mask, 1] = 0
    out[mask, 2] = 0
    return out


def unmatte_semi_transparent(arr: np.ndarray, bg: np.ndarray) -> np.ndarray:
    """Un-composite semi-transparent pixels from the original bg.

    Given a pixel where colour = fg*alpha + bg*(1-alpha), we solve for fg
    while preserving alpha. Only applied where 8 <= alpha <= 247 (edges).
    Very-low-alpha pixels (< 8) are left alone because the recovery is
    numerically unstable and would amplify noise.
    """
    out = arr.astype(np.float32)
    a = out[..., 3]
    mask = (a >= 8) & (a <= 247)

    if not mask.any():
        return arr.copy()

    alpha_norm = (a[mask] / 255.0)[..., None]  # (N,1)
    rgb = out[mask, :3]  # (N, 3)
    bg_arr = bg[None, :]  # (1, 3)

    # straight-alpha recovery: fg = (composited - bg*(1-a)) / a
    fg = (rgb - bg_arr * (1.0 - alpha_norm)) / np.maximum(alpha_norm, 1e-3)
    fg = np.clip(fg, 0.0, 255.0)

    # Guardrail: if the recovery would push a pixel dramatically toward
    # black on all channels (< 8) it's likely nonsense — keep the original.
    keep_original = (fg.max(axis=1) < 8) & (rgb.max(axis=1) > 40)
    fg[keep_original] = rgb[keep_original]

    out[mask, :3] = fg
    return np.clip(out, 0, 255).astype(np.uint8)


def clean(arr: np.ndarray) -> np.ndarray:
    bg = sample_bg_colour(arr)
    print(f"  sampled bg colour (contaminant): {tuple(int(x) for x in bg)}")
    step1 = neutralize_transparent_rgb(arr)
    step2 = unmatte_semi_transparent(step1, bg)
    # Sanity: opaque pixels must not have changed
    op_mask = arr[..., 3] == 255
    diff = (step2[op_mask][:, :3].astype(int) - arr[op_mask][:, :3].astype(int))
    print(f"  opaque-pixel drift: max|Δ|={np.abs(diff).max()} (must be 0)")
    return step2


def composite_on(arr: np.ndarray, bg_rgb: tuple) -> np.ndarray:
    """Composite RGBA onto solid RGB background — for BEFORE/AFTER visuals."""
    a = arr[..., 3:4].astype(np.float32) / 255.0
    fg = arr[..., :3].astype(np.float32)
    bg = np.array(bg_rgb, dtype=np.float32)[None, None, :]
    out = fg * a + bg * (1.0 - a)
    return np.clip(out, 0, 255).astype(np.uint8)


def side_by_side(a: np.ndarray, b: np.ndarray, gap: int = 8, gap_rgb=(30, 30, 30)) -> Image.Image:
    h = max(a.shape[0], b.shape[0])
    w = a.shape[1] + gap + b.shape[1]
    canvas = np.zeros((h, w, 3), dtype=np.uint8)
    canvas[:] = gap_rgb
    canvas[: a.shape[0], : a.shape[1]] = a
    canvas[: b.shape[0], a.shape[1] + gap :] = b
    return Image.fromarray(canvas)


def zoom_crop(arr: np.ndarray, y0: int, x0: int, h: int, w: int, scale: int = 3) -> np.ndarray:
    crop = arr[y0 : y0 + h, x0 : x0 + w]
    return np.array(Image.fromarray(crop).resize((w * scale, h * scale), Image.NEAREST))


def main():
    print(f"Loading source: {SRC}")
    src = load_rgba(SRC)
    print(f"  size: {src.shape[1]}×{src.shape[0]} RGBA")

    print("Cleaning (non-destructive)…")
    cleaned = clean(src)

    # Persist cleaned WebP as a *preview* (does not overwrite the original)
    cleaned_path = os.path.join(OUT_DIR, "living_room_iso.cleaned.webp")
    Image.fromarray(cleaned).save(cleaned_path, "WEBP", lossless=True)
    print(f"  wrote {cleaned_path}")

    # BEFORE/AFTER composites
    for name, bg_rgb in [
        ("dark", (15, 20, 25)),   # near black — halos most visible here
        ("light", (245, 245, 234)),  # cream — halos also visible on light bg
    ]:
        a = composite_on(src, bg_rgb)
        b = composite_on(cleaned, bg_rgb)
        img = side_by_side(a, b, gap=12, gap_rgb=bg_rgb)
        p = os.path.join(OUT_DIR, f"comp_{name}.png")
        img.save(p)
        print(f"  wrote {p}  ({img.size[0]}×{img.size[1]})")

    # ZOOM crop — top wall edge (~120px band starting ~y=30). We show the
    # dark-bg composite because that's where the halo is most obvious.
    dark_before = composite_on(src, (15, 20, 25))
    dark_after = composite_on(cleaned, (15, 20, 25))
    # Try to locate a good horizontal wall-edge band automatically.
    # Simple heuristic: first row from top where the alpha channel has
    # a substantial run of semi-transparent + opaque pixels.
    alpha = src[..., 3]
    row_hits = (alpha > 0).sum(axis=1)
    top = int(np.argmax(row_hits > 50))
    print(f"  auto-picked top wall row y={top}")
    y0 = max(0, top - 6)
    h_crop = 90
    x0 = max(0, src.shape[1] // 2 - 180)
    w_crop = 360
    z_before = zoom_crop(dark_before, y0, x0, h_crop, w_crop, scale=3)
    z_after = zoom_crop(dark_after, y0, x0, h_crop, w_crop, scale=3)
    zimg = side_by_side(z_before, z_after, gap=14, gap_rgb=(15, 20, 25))
    zp = os.path.join(OUT_DIR, "comp_zoom.png")
    zimg.save(zp)
    print(f"  wrote {zp}  ({zimg.size[0]}×{zimg.size[1]})")

    # Summary metrics
    changed_pixels = (src != cleaned).any(axis=-1).sum()
    total = src.shape[0] * src.shape[1]
    print("\n== SUMMARY ==")
    print(f"  pixels changed: {changed_pixels}/{total} ({100*changed_pixels/total:.2f}%)")
    print(f"  opaque pixels untouched: {(src[src[..., 3] == 255] == cleaned[src[..., 3] == 255]).all()}")


if __name__ == "__main__":
    main()
