#!/usr/bin/env python3
"""Static diagnostic image for the Canonical Alignment problem.

Per test case (1x1+1x1, 1x1+2x1, 2x1+2x1, 1x1+2x2 outdoor) we render:
  - TARGET GRID polygons at zoom 1 using canonical CELL_PX=128 iso 30°
  - SOURCE floor polygons (from detected floorCornersPx) placed with the
    current renderer's uniform-scale+translate transform
  - Shared-edge error measurement between the two adjacent rooms
  - PASS if maxSharedEdgeErrorPx ≤ 1 px @ zoom 1
"""
from __future__ import annotations
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

BUNDLES = Path("/app/frontend/assets/2d/rooms")
CELL_PX_AT_ZOOM_1 = 128
COS30 = math.cos(math.pi / 6)
SIN30 = math.sin(math.pi / 6)


def grid_to_screen(gx, gy, origin):
    return (origin[0] + (gx - gy) * CELL_PX_AT_ZOOM_1 * COS30,
            origin[1] + (gx + gy) * CELL_PX_AT_ZOOM_1 * SIN30)


def canonical_floor_polygon(gx, gy, cells_w, cells_l, origin):
    return [
        grid_to_screen(gx,           gy,          origin),
        grid_to_screen(gx + cells_w, gy,          origin),
        grid_to_screen(gx + cells_w, gy + cells_l,origin),
        grid_to_screen(gx,           gy + cells_l,origin),
    ]


def source_floor_polygon(variant_id, gx, gy, origin):
    """Transform variant's detected floorCornersPx to screen using the SAME
    uniform-scale+translate transform the current runtime renderer uses.
    """
    meta = json.loads((BUNDLES / variant_id / "meta.json").read_text())
    cells_w = meta["logicalFootprint"]["cellsW"]
    cells_l = meta["logicalFootprint"]["cellsL"]
    corners = {c["role"]: c for c in meta["floorCornersPx"]}
    fl_g = grid_to_screen(gx,           gy,           origin)
    fr_g = grid_to_screen(gx + cells_w, gy,           origin)
    imgDx = corners["frontRight"]["x"] - corners["frontLeft"]["x"]
    imgDy = corners["frontRight"]["y"] - corners["frontLeft"]["y"]
    scrDx = fr_g[0] - fl_g[0]
    scrDy = fr_g[1] - fl_g[1]
    scale = math.sqrt(scrDx * scrDx + scrDy * scrDy) / math.sqrt(imgDx * imgDx + imgDy * imgDy)
    tx = fl_g[0] - corners["frontLeft"]["x"] * scale
    ty = fl_g[1] - corners["frontLeft"]["y"] * scale
    return [
        (tx + corners["frontLeft"]["x"]  * scale, ty + corners["frontLeft"]["y"]  * scale),
        (tx + corners["frontRight"]["x"] * scale, ty + corners["frontRight"]["y"] * scale),
        (tx + corners["backRight"]["x"]  * scale, ty + corners["backRight"]["y"]  * scale),
        (tx + corners["backLeft"]["x"]   * scale, ty + corners["backLeft"]["y"]   * scale),
    ]


def edge_distance(p1, p2):
    return math.hypot(p1[0] - p2[0], p1[1] - p2[1])


def render_test_case(variant_a, gx_a, gy_a, variant_b, gx_b, gy_b, title, size=(700, 480)):
    W, H = size
    canvas = Image.new("RGB", (W, H), (18, 22, 30))
    d = ImageDraw.Draw(canvas)
    try:
        font_lg = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 15)
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 11)
    except Exception:
        font_lg = font = ImageFont.load_default()

    origin = (W / 2, H / 2 + 40)

    # Target grid polygons
    ta = canonical_floor_polygon(gx_a, gy_a,
        *map(int, [
            json.loads((BUNDLES / variant_a / "meta.json").read_text())["logicalFootprint"]["cellsW"],
            json.loads((BUNDLES / variant_a / "meta.json").read_text())["logicalFootprint"]["cellsL"],
        ]),
        origin)
    tb = canonical_floor_polygon(gx_b, gy_b,
        *map(int, [
            json.loads((BUNDLES / variant_b / "meta.json").read_text())["logicalFootprint"]["cellsW"],
            json.loads((BUNDLES / variant_b / "meta.json").read_text())["logicalFootprint"]["cellsL"],
        ]),
        origin)

    # Source (current renderer) polygons
    sa = source_floor_polygon(variant_a, gx_a, gy_a, origin)
    sb = source_floor_polygon(variant_b, gx_b, gy_b, origin)

    # Draw target grids (yellow, dashed-looking via multiple line segments)
    for poly, col in ((ta, (255, 214, 88)), (tb, (255, 214, 88))):
        d.polygon(poly, outline=col)
    # Draw source floors (translucent overlay)
    for poly, col in ((sa, (74, 200, 140)), (sb, (240, 120, 90))):
        d.polygon(poly, outline=col, fill=col + (60,) if len(col) == 3 else col)
    # Corner dots on source
    for poly, col in ((sa, (74, 200, 140)), (sb, (240, 120, 90))):
        for p in poly:
            d.ellipse([p[0] - 3, p[1] - 3, p[0] + 3, p[1] + 3], fill=col)

    # Shared-edge measurement.
    # Adjacent edge: if gx_b = gx_a + cellsW_a and gy_b = gy_a → edge is at world x=gx_a+cellsW_a.
    # Source A's frontRight = a[1]; source B's frontLeft = b[0].
    # Source A's backRight = a[2]; source B's backLeft = b[3].
    err_front = edge_distance(sa[1], sb[0])
    err_back  = edge_distance(sa[2], sb[3])
    max_err = max(err_front, err_back)
    passed = max_err <= 1.0

    status_col = (74, 220, 130) if passed else (240, 100, 100)
    status = "PASS" if passed else "FAIL"

    # Legend
    d.text((14, 14), title, fill=(240, 235, 220), font=font_lg)
    d.text((14, 36), f"A: {variant_a}   B: {variant_b}", fill=(200, 200, 220), font=font)
    d.text((14, W - 210 if W < 500 else 54),
           f"Shared edge front: {err_front:.2f} px", fill=(200, 200, 220), font=font)
    d.text((14, 68), f"Shared edge back:  {err_back:.2f} px", fill=(200, 200, 220), font=font)

    d.rectangle([W - 90, 12, W - 12, 40], fill=status_col)
    d.text((W - 80, 20), status, fill=(0, 0, 0), font=font_lg)

    # Small legend swatches
    d.rectangle([14, H - 40, 30, H - 28], outline=(255, 214, 88))
    d.text((36, H - 40), "target grid canonical", fill=(255, 214, 88), font=font)
    d.rectangle([14, H - 22, 30, H - 10], outline=(74, 200, 140), fill=(74, 200, 140))
    d.text((36, H - 22), "current renderer transform (Room A)", fill=(200, 220, 210), font=font)
    d.text((260, H - 22), "Room B", fill=(240, 120, 90), font=font)

    return canvas, {"maxErrorPx": max_err, "frontErrorPx": err_front, "backErrorPx": err_back, "passed": passed}


def main():
    tests = [
        ("Test A · 1×1 + 1×1", "living_1x1", 0, 0, "bathroom_1x1", 1, 0),
        ("Test B · 1×1 + 2×1", "living_1x1", 0, 0, "kitchen_dining_2x1", 1, 0),
        ("Test C · 2×1 + 2×1", "kitchen_dining_2x1", 0, 0, "master_bedroom_2x1", 2, 0),
        ("Test D · 1×1 + 2×2 outdoor", "living_1x1", 0, 0, "garden_2x2", 1, 0),
    ]
    imgs = []
    results = []
    for title, va, gxa, gya, vb, gxb, gyb in tests:
        img, r = render_test_case(va, gxa, gya, vb, gxb, gyb, title)
        imgs.append(img)
        results.append({"title": title, **r})
    # Assemble grid 2x2
    W, H = imgs[0].size
    board = Image.new("RGB", (W * 2 + 20, H * 2 + 20), (10, 12, 16))
    for i, im in enumerate(imgs):
        x = (i % 2) * (W + 20) + 10
        y = (i // 2) * (H + 20) + 10
        board.paste(im, (x, y))
    out = BUNDLES / "alignment_lab.png"
    board.save(str(out))
    print(f"Wrote {out}")
    for r in results:
        print(f"  {r['title']:32s} max={r['maxErrorPx']:6.2f}px  → {'PASS' if r['passed'] else 'FAIL'}")


if __name__ == "__main__":
    main()
