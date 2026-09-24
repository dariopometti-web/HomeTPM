#!/usr/bin/env python3
"""Generate canonical_template.png — visual companion to the Canonical
Asset Generation Contract. Shows target floor rhombi + walls + safe area
for every supported footprint, plus camera arrow and light direction.
"""
from __future__ import annotations
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

COS30 = math.cos(math.pi / 6)
SIN30 = math.sin(math.pi / 6)
CELL_PX = 256           # world unit → px
DX = CELL_PX * COS30    # 221.702… per +1 X-cell (horizontal iso proj)
DY = CELL_PX * SIN30    # 128.000    per +1 X-cell (vertical iso proj)
WALL_PX = 333           # canonical wall height in pixels
SAFE = 48

CANVASES = {
    "1x1": (540, 720, 1, 1),
    "2x1": (764, 840, 2, 1),
    "3x1": (984, 976, 3, 1),
    "1x2": (764, 840, 1, 2),
    "2x2": (984, 976, 2, 2),
}

FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def corners_for(canvas_w, canvas_h, cells_w, cells_l):
    """Return dict of the 4 floor corners in canonical pixel coords."""
    fl_x = SAFE + cells_l * DX          # left offset for backLeft symmetry
    fl_y = canvas_h - SAFE - 22         # 22 px contact-shadow reserve
    # Anchor derived from x/z unit vectors:
    #   x_unit = ( DX, -DY )   → frontRight = fl + cells_w * x_unit
    #   z_unit = (-DX, -DY )   → backLeft  = fl + cells_l * z_unit
    fr = (fl_x + cells_w * DX,           fl_y - cells_w * DY)
    bl = (fl_x - cells_l * DX,           fl_y - cells_l * DY)
    br = (fr[0] - cells_l * DX,          fr[1] - cells_l * DY)
    return {
        "frontLeft":  (fl_x, fl_y),
        "frontRight": fr,
        "backRight":  br,
        "backLeft":   bl,
    }


def draw_canonical(canvas_w, canvas_h, cells_w, cells_l, title):
    im = Image.new("RGB", (canvas_w, canvas_h), (255, 255, 255))
    d = ImageDraw.Draw(im, "RGBA")
    try:
        font = ImageFont.truetype(FONT_PATH, 15)
        font_sm = ImageFont.truetype(FONT_PATH, 11)
    except Exception:
        font = font_sm = ImageFont.load_default()

    c = corners_for(canvas_w, canvas_h, cells_w, cells_l)
    fl, fr, br, bl = c["frontLeft"], c["frontRight"], c["backRight"], c["backLeft"]

    # Safe area rectangle (dashed-ish)
    d.rectangle([SAFE, SAFE, canvas_w - SAFE, canvas_h - SAFE],
                outline=(150, 165, 180), width=1)

    # Wall outer box (silhouette of the canonical room)
    fl_top = (fl[0], fl[1] - WALL_PX)
    fr_top = (fr[0], fr[1] - WALL_PX)
    br_top = (br[0], br[1] - WALL_PX)
    bl_top = (bl[0], bl[1] - WALL_PX)
    d.polygon([fl_top, fr_top, br_top, bl_top], outline=(90, 130, 200, 210))
    # Vertical wall edges
    for a, b in [(fl, fl_top), (fr, fr_top), (br, br_top), (bl, bl_top)]:
        d.line([a, b], fill=(90, 130, 200, 140), width=1)

    # Floor rhombus (target)
    d.polygon([fl, fr, br, bl], outline=(220, 60, 60), fill=(220, 60, 60, 40))
    d.line([fl, fr], fill=(255, 90, 60), width=3)
    d.line([fl, bl], fill=(255, 90, 60), width=3)

    # Sub-grid cells inside the floor
    for i in range(1, cells_w):
        a = (fl[0] + i * DX, fl[1] - i * DY)
        b = (bl[0] + i * DX, bl[1] - i * DY)
        d.line([a, b], fill=(220, 60, 60, 130), width=1)
    for i in range(1, cells_l):
        a = (fl[0] - i * DX, fl[1] - i * DY)
        b = (fr[0] - i * DX, fr[1] - i * DY)
        d.line([a, b], fill=(220, 60, 60, 130), width=1)

    # Corner dots + labels
    for role, pt in c.items():
        d.ellipse([pt[0] - 5, pt[1] - 5, pt[0] + 5, pt[1] + 5],
                  fill=(220, 60, 60), outline=(30, 30, 30))
        d.text((pt[0] + 8, pt[1] - 8), f"{role} ({int(pt[0])}, {int(pt[1])})",
               fill=(30, 30, 30), font=font_sm)

    # Contact shadow band (22 px below floor front vertex)
    d.rectangle([SAFE, fl[1], canvas_w - SAFE, fl[1] + 22],
                fill=(30, 30, 30, 30))

    # Camera + light legend
    d.rectangle([12, 12, 12 + 260, 90], fill=(255, 255, 255, 235), outline=(180, 180, 180))
    d.text((22, 20), title, fill=(20, 20, 20), font=font)
    d.text((22, 42), f"Canvas: {canvas_w}×{canvas_h}   Cells: {cells_w}×{cells_l}",
           fill=(60, 60, 60), font=font_sm)
    d.text((22, 58), "iso 30° · orthographic · azimuth 45°",
           fill=(60, 60, 60), font=font_sm)
    d.text((22, 72), "1 cell = 2.0 m · 128 px/m · wall 2.6 m",
           fill=(60, 60, 60), font=font_sm)

    # Camera arrow (top-right, pointing down-left = iso direction)
    cx, cy = canvas_w - 40, 40
    d.line([(cx - 22, cy - 22), (cx, cy)], fill=(30, 100, 180), width=3)
    d.polygon([(cx, cy), (cx - 7, cy - 3), (cx - 3, cy - 7)], fill=(30, 100, 180))
    d.text((cx - 90, cy + 6), "camera →", fill=(30, 100, 180), font=font_sm)

    # Light arrow (top-left, from world (-1, +1, +1))
    lx, ly = 40, 130
    d.line([(lx - 10, ly - 18), (lx + 30, ly + 12)], fill=(220, 170, 40), width=3)
    d.polygon([(lx + 30, ly + 12), (lx + 20, ly + 10), (lx + 24, ly + 4)], fill=(220, 170, 40))
    d.text((lx + 40, ly), "light", fill=(180, 130, 30), font=font_sm)

    return im


def assemble():
    tiles = [(k, *v) for k, v in CANVASES.items()]
    imgs = []
    for name, w, h, cw, cl in tiles:
        imgs.append((name, draw_canonical(w, h, cw, cl, f"Canonical {name}")))
    # 2x2 layout of the 4 canonical templates
    max_w = max(im.width for _, im in imgs)
    max_h = max(im.height for _, im in imgs)
    gap = 24
    board_w = max_w * 2 + gap * 3
    board_h = max_h * 2 + gap * 3
    board = Image.new("RGB", (board_w, board_h), (24, 26, 32))
    d = ImageDraw.Draw(board)
    try:
        title_font = ImageFont.truetype(FONT_PATH, 22)
    except Exception:
        title_font = ImageFont.load_default()
    for i, (name, im) in enumerate(imgs):
        x = gap + (i % 2) * (max_w + gap)
        y = gap + (i // 2) * (max_h + gap)
        # Center the smaller canvases in their slot
        cx = x + (max_w - im.width) // 2
        cy = y + (max_h - im.height) // 2
        board.paste(im, (cx, cy))
        d.text((cx, cy - 22), name, fill=(240, 235, 220), font=title_font)
    out = Path("/app/pipeline/canonical_template.png")
    board.save(str(out))
    print(f"Wrote {out}  ({board.size})")


if __name__ == "__main__":
    assemble()
