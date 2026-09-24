#!/usr/bin/env python3
"""Canonical asset normalization (offline, one-time per asset).

Root cause we're fixing:
  Different masters were rendered with SLIGHTLY different iso cameras.
  Their detected `floorCornersPx` therefore describe rhombi with slightly
  different slopes / aspect ratios. Placing them on a shared grid via a
  runtime uniform scale+translate can only match ONE edge exactly; the
  three others drift by a few pixels. Two adjacent rooms end up with a
  visible seam or overlap.

Fix (offline):
  For every bundle, apply a perspective warp that maps the detected
  floor corners → the EXACT canonical iso-30° rhombus corners for the
  variant's (cellsW × cellsL) footprint. Save the warped RGBA as
  `normalized_runtime.png` and re-encode WebP. Store `canonicalFloor
  CornersPx` and `canonicalCanvas` in meta.

  All assets with the same footprint now share the same canonical corners
  → the runtime places them by a single uniform scale, and shared edges
  coincide within sub-pixel tolerance.

Guardrail:
  If the homography needs to deform an asset > `MAX_DEFORM_PCT` (default
  6 % of a cell edge), we DO NOT warp and mark
  `ASSET_GEOMETRY_INCOMPATIBLE` — the user must supply a re-render.
"""
from __future__ import annotations
import json
import math
from pathlib import Path
from typing import Dict, Any

import numpy as np
import cv2  # from opencv-python-headless
from PIL import Image

CANON_CELL = 256      # canonical cell edge (px) at reference resolution
MAX_DEFORM_PCT = 0.06  # 6 % of canonical cell = ~15 px; above → incompatible
COS30 = math.cos(math.pi / 6)
SIN30 = math.sin(math.pi / 6)


def _corners_dict(floor_corners_list):
    return {c["role"]: c for c in floor_corners_list}


def normalize_asset(cutout_path: Path, floor_corners_px, cells_w: int, cells_l: int,
                    output_png: Path) -> Dict[str, Any]:
    corners = _corners_dict(floor_corners_px)
    src = np.array([
        [corners["frontLeft"]["x"],  corners["frontLeft"]["y"]],
        [corners["frontRight"]["x"], corners["frontRight"]["y"]],
        [corners["backRight"]["x"],  corners["backRight"]["y"]],
        [corners["backLeft"]["x"],   corners["backLeft"]["y"]],
    ], dtype=np.float32)

    im_pil = Image.open(cutout_path).convert("RGBA")
    im = np.array(im_pil)
    H_src, W_src = im.shape[:2]

    # ── Canonical rhombus corners ──────────────────────────────
    # frontLeft placed at origin; use unit vectors:
    #  X-axis (right in world)  → screen ( cos30 * CELL,  sin30 * CELL)
    #  Z-axis (back in world)   → screen (-cos30 * CELL,  sin30 * CELL)
    #  (image y grows downward; frontLeft is BOTTOM vertex of floor)
    x_unit = np.array([CANON_CELL * COS30, -CANON_CELL * SIN30])   # frontRight direction from FL
    z_unit = np.array([-CANON_CELL * COS30, -CANON_CELL * SIN30])  # backLeft direction from FL

    fl_c = np.array([0.0, 0.0])
    fr_c = fl_c + cells_w * x_unit
    bl_c = fl_c + cells_l * z_unit
    br_c = fr_c + cells_l * z_unit  # = fl + cells_w * X + cells_l * Z

    # Canvas needs to contain:
    #   floor rhombus (fl,fr,br,bl) — spread in X: [bl_c.x, fr_c.x], Y: [br_c.y, fl_c.y]
    #   walls above frontLeft (up to top-of-source-silhouette).
    # Scale factor from source pixels → canonical pixels.
    src_edge_len = np.linalg.norm(src[1] - src[0])   # frontLeft→frontRight in source
    canonical_edge_len = np.linalg.norm(fr_c - fl_c)  # frontLeft→frontRight in canonical
    scale = canonical_edge_len / src_edge_len

    # Wall vertical extent (source Y from top of silhouette to frontLeft.y)
    alpha_arr = np.array(im_pil.getchannel("A"))
    ys_alpha = np.where(alpha_arr > 20)[0]
    top_y_src = int(ys_alpha.min()) if ys_alpha.size else 0
    wall_space_src = corners["frontLeft"]["y"] - top_y_src
    wall_space_c = wall_space_src * scale

    # Canvas size
    floor_min_x = min(fl_c[0], fr_c[0], br_c[0], bl_c[0])
    floor_max_x = max(fl_c[0], fr_c[0], br_c[0], bl_c[0])
    floor_min_y = min(fl_c[1], fr_c[1], br_c[1], bl_c[1])  # negative
    floor_max_y = max(fl_c[1], fr_c[1], br_c[1], bl_c[1])  # 0 (frontLeft)

    pad = 24
    canvas_w = int(floor_max_x - floor_min_x + 2 * pad)
    canvas_h = int(wall_space_c + (floor_max_y - floor_min_y) + 2 * pad)

    # Position frontLeft in canvas:
    fl_canvas_x = int(pad - floor_min_x)     # so leftmost floor corner sits at pad
    fl_canvas_y = int(canvas_h - pad)        # frontLeft is bottom-most of floor
    offset = np.array([fl_canvas_x, fl_canvas_y])

    fl_dst = fl_c + offset
    fr_dst = fr_c + offset
    br_dst = br_c + offset
    bl_dst = bl_c + offset
    dst = np.array([fl_dst, fr_dst, br_dst, bl_dst], dtype=np.float32)

    # ── Homography ─────────────────────────────────────────────
    M = cv2.getPerspectiveTransform(src, dst)

    # Deformation quantification: compare against uniform-scale expected positions.
    expected = np.array([fl_dst + (src[i] - src[0]) * scale for i in range(4)])
    deviations = np.linalg.norm(dst - expected, axis=1)   # px in canonical canvas
    max_dev = float(deviations.max())
    max_dev_pct = max_dev / CANON_CELL

    incompatible = max_dev_pct > MAX_DEFORM_PCT

    result: Dict[str, Any] = {
        "canonicalCellPx": CANON_CELL,
        "canonicalCanvas": {"width": canvas_w, "height": canvas_h},
        "canonicalFloorCornersPx": {
            "frontLeft":  {"x": int(fl_dst[0]), "y": int(fl_dst[1])},
            "frontRight": {"x": int(fr_dst[0]), "y": int(fr_dst[1])},
            "backRight":  {"x": int(br_dst[0]), "y": int(br_dst[1])},
            "backLeft":   {"x": int(bl_dst[0]), "y": int(bl_dst[1])},
        },
        "sourceCornersPx": {
            "frontLeft":  {"x": int(src[0][0]), "y": int(src[0][1])},
            "frontRight": {"x": int(src[1][0]), "y": int(src[1][1])},
            "backRight":  {"x": int(src[2][0]), "y": int(src[2][1])},
            "backLeft":   {"x": int(src[3][0]), "y": int(src[3][1])},
        },
        "deformations_px": [round(d, 2) for d in deviations.tolist()],
        "deformation_pct_of_cell": round(max_dev_pct, 4),
        "uniformScaleUsed": round(scale, 4),
    }

    if incompatible:
        result["status"] = "ASSET_GEOMETRY_INCOMPATIBLE"
        return result

    # Apply warp with alpha preservation
    warped = cv2.warpPerspective(
        im, M, (canvas_w, canvas_h),
        flags=cv2.INTER_LANCZOS4,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(0, 0, 0, 0),
    )
    Image.fromarray(warped).save(str(output_png), format="PNG", compress_level=6)
    result["status"] = "NORMALIZED"
    return result


def normalize_bundle(variant_id: str, bundle_root: Path, quality: int = 95) -> Dict[str, Any]:
    """Runs on an existing bundle: reads meta.json, produces normalized_runtime.png + .webp,
    updates meta.json with canonical* fields (without touching original cutout / runtime.webp).
    """
    bundle = bundle_root / variant_id
    meta_path = bundle / "meta.json"
    cutout_path = bundle / "master_cutout.png"
    if not meta_path.exists() or not cutout_path.exists():
        raise SystemExit(f"missing bundle: {bundle}")

    meta = json.loads(meta_path.read_text())
    cells_w = meta["logicalFootprint"]["cellsW"]
    cells_l = meta["logicalFootprint"]["cellsL"]
    floor_corners = meta["floorCornersPx"]

    norm_png = bundle / "normalized_cutout.png"
    norm_webp = bundle / "normalized_runtime.webp"
    result = normalize_asset(cutout_path, floor_corners, cells_w, cells_l, norm_png)

    if result["status"] == "NORMALIZED":
        # Encode to WebP quality
        im = Image.open(norm_png)
        im.save(str(norm_webp), format="WEBP", quality=quality, lossless=False, method=6)

    meta["canonicalNormalization"] = result
    meta_path.write_text(json.dumps(meta, indent=2))
    return result


def main():
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument("--variant-id", type=str, default=None)
    p.add_argument("--all", action="store_true")
    p.add_argument("--bundle-root", type=Path, default=Path("/app/frontend/assets/2d/rooms"))
    args = p.parse_args()

    if args.all:
        reg = json.loads(Path("/app/pipeline/variant-registry.json").read_text())
        for vid in reg["variants"]:
            print(f"[normalize] {vid} …")
            r = normalize_bundle(vid, args.bundle_root)
            print(f"  → {r['status']}  deform={r.get('deformation_pct_of_cell', 0)*100:.2f}%  "
                  f"deviations_px={r.get('deformations_px')}")
    elif args.variant_id:
        r = normalize_bundle(args.variant_id, args.bundle_root)
        print(json.dumps(r, indent=2))
    else:
        p.print_help()


if __name__ == "__main__":
    main()
