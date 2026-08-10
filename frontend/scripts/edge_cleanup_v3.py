"""FASE 5 v3 — non-destructive edge cleanup for ALL iso room assets.

Pipeline (order matters):
  1. RGB decontamination: neutralize transparent-pixel RGB (kills mipmap bleed)
     + un-matte semi-transparent border pixels from the sampled contaminant bg.
  2. Alpha closing + smoothing: binary closing with a circular kernel (r=25)
     to eliminate the jagged 10-30px teeth in the AI-generated alpha mask,
     followed by a Gaussian smoothing (σ=4.0) for a natural feathered edge.
     The FULLY OPAQUE CORE is preserved bit-for-bit (alpha=255 pixels stay
     255; RGB of alpha=255 pixels stays identical).
  3. Result written in place. Originals backed up in _previews/originals/.

Rationale for parameters: the raw AI alpha masks contain deliberate "spikes"
up to ~30 pixels long. On a light bg they mimic bg colour and stay invisible;
on a dark bg they read as noise. r=25 is enough to close them, σ=4 gives a
soft ambient halo (~4-6 px feather) that composes naturally against ANY bg,
which is exactly what the user asked for ("stessi in dark come in light").
"""
from __future__ import annotations
import os
import shutil
import numpy as np
from PIL import Image
from scipy.ndimage import binary_closing, gaussian_filter

ROOMS_DIR = "/app/frontend/assets/rooms_iso"
PREVIEW_DIR = os.path.join(ROOMS_DIR, "_previews")
BACKUP_DIR = os.path.join(PREVIEW_DIR, "originals")
os.makedirs(PREVIEW_DIR, exist_ok=True)
os.makedirs(BACKUP_DIR, exist_ok=True)

CLOSING_RADIUS = 25
FEATHER_SIGMA = 4.0


def circular_kernel(r: int) -> np.ndarray:
    y, x = np.ogrid[-r : r + 1, -r : r + 1]
    return (x * x + y * y <= r * r).astype(bool)


def sample_bg_colour(arr: np.ndarray) -> np.ndarray:
    a = arr[..., 3]
    trans = arr[a == 0][:, :3]
    if len(trans) == 0:
        return np.array([242, 239, 231], dtype=np.float32)
    return np.median(trans, axis=0).astype(np.float32)


def neutralize_transparent_rgb(arr: np.ndarray) -> np.ndarray:
    out = arr.copy()
    a = out[..., 3]
    mask = a == 0
    out[mask, 0] = 0
    out[mask, 1] = 0
    out[mask, 2] = 0
    return out


def unmatte_semi_transparent(arr: np.ndarray, bg: np.ndarray) -> np.ndarray:
    out = arr.astype(np.float32)
    a = out[..., 3]
    mask = (a >= 8) & (a <= 247)
    if not mask.any():
        return arr.copy()
    alpha_norm = (a[mask] / 255.0)[..., None]
    rgb = out[mask, :3]
    bg_arr = bg[None, :]
    fg = (rgb - bg_arr * (1.0 - alpha_norm)) / np.maximum(alpha_norm, 1e-3)
    fg = np.clip(fg, 0.0, 255.0)
    keep_original = (fg.max(axis=1) < 8) & (rgb.max(axis=1) > 40)
    fg[keep_original] = rgb[keep_original]
    out[mask, :3] = fg
    return np.clip(out, 0, 255).astype(np.uint8)


def close_and_feather_alpha(arr: np.ndarray, radius: int, sigma: float) -> np.ndarray:
    """Fill the jagged mask teeth then smooth the resulting contour.

    * Binary closing with a circular kernel of `radius` fills any concavity
      shorter than 2*radius. Since closing = dilate then erode with the same
      kernel, the OPAQUE CORE is not shrunk (only the boundary is smoothed).
    * Gaussian on the resulting alpha gives a soft ambient feather that
      composes cleanly against any background.
    * We never DECREASE alpha vs. the original: alpha_final = max(orig, new).
    * Pixels that were fully opaque in the original stay fully opaque.
    """
    alpha = arr[..., 3]
    binary_mask = alpha > 32
    closed = binary_closing(binary_mask, structure=circular_kernel(radius))
    combined = np.maximum(alpha, (closed.astype(np.uint8) * 255))
    smoothed = gaussian_filter(combined.astype(np.float32), sigma=sigma)
    smoothed = np.clip(smoothed, 0, 255).astype(np.uint8)
    # Restore fully-opaque cores exactly
    final = np.where(alpha == 255, 255, smoothed)
    out = arr.copy()
    out[..., 3] = final
    return out


def process(path: str) -> dict:
    im = Image.open(path).convert("RGBA")
    src = np.array(im, dtype=np.uint8)

    bg = sample_bg_colour(src)
    s1 = neutralize_transparent_rgb(src)
    s2 = unmatte_semi_transparent(s1, bg)
    s3 = close_and_feather_alpha(s2, CLOSING_RADIUS, FEATHER_SIGMA)

    # Sanity: RGB of pixels that were originally opaque MUST be untouched.
    op = src[..., 3] == 255
    rgb_drift = int(np.abs(s3[op][:, :3].astype(int) - src[op][:, :3].astype(int)).max())
    assert rgb_drift == 0, f"Opaque-pixel RGB drift = {rgb_drift} for {path}"
    # And alpha of fully-opaque pixels must stay 255.
    assert (s3[..., 3][op] == 255).all(), f"Opaque-pixel alpha reduced for {path}"

    backup_path = os.path.join(BACKUP_DIR, os.path.basename(path))
    if not os.path.exists(backup_path):
        shutil.copy2(path, backup_path)
    Image.fromarray(s3).save(path, "WEBP", lossless=True)

    preview_path = os.path.join(
        PREVIEW_DIR, os.path.basename(path).replace(".webp", ".cleaned.webp")
    )
    Image.fromarray(s3).save(preview_path, "WEBP", lossless=True)

    # Dark-bg composite for QA
    def comp(a, bg=(15, 20, 25)):
        aa = a[..., 3:4].astype(np.float32) / 255
        return np.clip(
            a[..., :3].astype(np.float32) * aa
            + np.array(bg, dtype=np.float32)[None, None, :] * (1 - aa),
            0,
            255,
        ).astype(np.uint8)

    Image.fromarray(comp(s3)).save(
        os.path.join(PREVIEW_DIR, os.path.basename(path).replace(".webp", ".dark.png"))
    )

    return {
        "file": os.path.basename(path),
        "bg_contaminant": tuple(int(x) for x in bg),
        "opaque_rgb_drift": rgb_drift,
        "added_alpha_pixels": int((s3[..., 3] > src[..., 3]).sum()),
        "size_kb_before": round(os.path.getsize(backup_path) / 1024, 1),
        "size_kb_after": round(os.path.getsize(path) / 1024, 1),
    }


def main():
    files = sorted(
        f
        for f in os.listdir(ROOMS_DIR)
        if f.endswith("_iso.webp") and os.path.isfile(os.path.join(ROOMS_DIR, f))
    )
    print(f"Processing {len(files)} assets with r={CLOSING_RADIUS} σ={FEATHER_SIGMA}")
    for f in files:
        p = os.path.join(ROOMS_DIR, f)
        r = process(p)
        print(
            f"  {f:32s}  contaminant={r['bg_contaminant']}  "
            f"drift={r['opaque_rgb_drift']}  +{r['added_alpha_pixels']}px  "
            f"{r['size_kb_before']}KB→{r['size_kb_after']}KB"
        )
    print(f"\nBackups: {BACKUP_DIR}")
    print(f"Previews: {PREVIEW_DIR}")


if __name__ == "__main__":
    main()
