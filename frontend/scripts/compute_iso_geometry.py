"""Compute per-asset iso geometry from the CURRENT room_iso WebP files.

Emits TypeScript-friendly lookup tables that account for the new SuperMat
outputs whose canvas contains a transparent margin around the visible bbox.
The room geometry INSIDE the visible bbox is preserved from the original
Nano-Banana generation, so we can derive:
    floor_center  = ((bbox_x0 + bbox_w/2) / canvas_w,
                     (bbox_y0 + 0.66 · bbox_h) / canvas_h)
    floor_half_w  = (bbox_w / canvas_w) · 0.5
    floor_half_h  = (bbox_h / canvas_h) · 0.33
"""
import os
import numpy as np
from PIL import Image

ROOMS = "/app/frontend/assets/rooms_iso"
INSIDE_FLOOR_CENTER_V = 0.66
INSIDE_FLOOR_HALF_H = 0.33

def bbox(alpha, thresh=8):
    m = alpha >= thresh
    if not m.any():
        return None
    ys, xs = np.where(m)
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())

def main():
    entries = []
    for f in sorted(os.listdir(ROOMS)):
        if not f.endswith("_iso.webp"):
            continue
        room = f.replace("_iso.webp", "")
        p = os.path.join(ROOMS, f)
        im = Image.open(p).convert("RGBA")
        arr = np.array(im)
        cw, ch = im.size
        bb = bbox(arr[..., 3])
        if not bb:
            continue
        x0, y0, x1, y1 = bb
        bw, bh = x1 - x0 + 1, y1 - y0 + 1
        cx = (x0 + bw / 2) / cw
        cy = (y0 + INSIDE_FLOOR_CENTER_V * bh) / ch
        half_w = (bw / cw) * 0.5
        half_h = (bh / ch) * INSIDE_FLOOR_HALF_H
        entries.append((room, cw, ch, cx, cy, half_w, half_h, bw, bh))
        print(f"{room:14s}  canvas={cw}x{ch}  bbox=({x0},{y0})-({x1},{y1})  size={bw}x{bh}")

    # Emit TS lookup for pasting.
    print("\n----- PASTE INTO /app/frontend/src/assets/roomIsoAssets.ts -----\n")
    print("const CANVAS_SIZE: Record<CanonicalRoom, [number, number]> = {")
    for r, cw, ch, *_ in entries:
        print(f"  {r+':':13s} [{cw}, {ch}],")
    print("};\n")
    print("const FLOOR_CENTER: Record<CanonicalRoom, [number, number]> = {")
    for r, _, _, cx, cy, *_ in entries:
        print(f"  {r+':':13s} [{cx:.4f}, {cy:.4f}],")
    print("};\n")
    print("const FLOOR_HALF_W: Record<CanonicalRoom, number> = {")
    for r, _, _, _, _, hw, *_ in entries:
        print(f"  {r+':':13s} {hw:.4f},")
    print("};\n")
    print("const FLOOR_HALF_H: Record<CanonicalRoom, number> = {")
    for r, _, _, _, _, _, hh, *_ in entries:
        print(f"  {r+':':13s} {hh:.4f},")
    print("};")

if __name__ == "__main__":
    main()
