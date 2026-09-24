#!/usr/bin/env python3
"""
Digital Home V3 · Pipeline v6 · ASSET-AS-SOURCE-OF-TRUTH

New architecture (per user directive):
    GEMINI RAW
    → BACKGROUND REMOVAL
    → FLOOR POLYGON DETECTION (in the untouched Gemini pixels)
    → VISUAL BOUNDS DETECTION
    → TIGHT CROP (small technical padding)
    → METADATA GENERATION (floor corners, world dimensions)
    → RUNTIME PNG RGBA

NO canonical floor drawn under the asset.
NO warpPerspective, NO shear, NO anisotropic scaling.
The Gemini floor is the visible, authoritative floor.

Output for each variant:
    /app/frontend/assets/2d/production/<vid>/runtime.png
        Cropped RGBA asset (Gemini original, only outside-bg removed).
    /app/frontend/assets/2d/production/<vid>/meta.json
        {
          "variantId":     "living_1x1",
          "widthPx":       … tight-crop native pixel width,
          "heightPx":      … tight-crop native pixel height,
          "floorCornersPx": [{role, x, y}, …]   ← relative to the PNG
          "worldWidthM":    (metric, from footprint category)
          "worldDepthM":    (metric, from footprint category)
          "anchorPx":      centroid of floor polygon,
          "visualBounds":  {x, y, w, h}
        }

Diagnostic artefacts kept for the two proof variants:
    /app/pipeline/gemini_runs_v6/<vid>/{gemini_raw, bg_removed, cropped, overlay}.png

Notes on world dimensions:
    Room size is derived FROM the asset (via the detected floor polygon
    ratio) mapped to a nominal per-footprint dimension. The current
    footprint categories act as *size classes*:
        1x1 → 4.0 × 4.0 m
        2x1 → 8.0 × 4.0 m
        3x1 → 12.0 × 4.0 m
        2x2 → 8.0 × 8.0 m
    The grid unit remains 0.5 m in the frontend renderer. The frontend
    uses these world dimensions to compute grid occupancy and adjacency.
"""
from __future__ import annotations
import os, sys, json, time
from pathlib import Path
import cv2
import numpy as np

ROOT = Path("/app/pipeline")
OUT = ROOT / "gemini_runs_v6"
OUT.mkdir(exist_ok=True)
FRONTEND_PROD = Path("/app/frontend/assets/2d/production")

FP_BY_VARIANT = {
    "living_1x1":"1x1", "bathroom_1x1":"1x1", "bedroom_1x1":"1x1",
    "kids_bedroom_1x1":"1x1", "office_1x1":"1x1", "laundry_1x1":"1x1",
    "storage_1x1":"1x1",
    "living_large_2x1":"2x1", "kitchen_dining_2x1":"2x1", "master_bedroom_2x1":"2x1",
    "living_xl_3x1":"3x1", "open_space_3x1":"3x1",
    "garden_2x2":"2x2", "garden_pool_2x2":"2x2", "terrace_2x2":"2x2",
}
WORLD_DIMS_M = {
    "1x1": (4.0, 4.0),
    "2x1": (8.0, 4.0),
    "3x1": (12.0, 4.0),
    "2x2": (8.0, 8.0),
}


# ─── Background removal (unchanged from v5) ───────────────────────
def remove_background_robust(bgr: np.ndarray) -> np.ndarray:
    border = np.concatenate([bgr[:4,:].reshape(-1,3), bgr[-4:,:].reshape(-1,3),
                              bgr[:,:4].reshape(-1,3), bgr[:,-4:].reshape(-1,3)]).astype(np.float32)
    bg = np.median(border, axis=0)
    dist = np.linalg.norm(bgr.astype(np.float32) - bg, axis=-1)
    sim = (dist < 22).astype(np.uint8) * 255
    _, lbl = cv2.connectedComponents(sim, connectivity=8)
    bad = set()
    bad.update(lbl[0,:].tolist()); bad.update(lbl[-1,:].tolist())
    bad.update(lbl[:,0].tolist()); bad.update(lbl[:,-1].tolist())
    bad.discard(0)
    bg_only = np.isin(lbl, list(bad)).astype(np.uint8) * 255
    room = cv2.bitwise_not(bg_only)
    room = cv2.morphologyEx(room, cv2.MORPH_OPEN, np.ones((3,3), np.uint8))
    room = cv2.GaussianBlur(room, (0,0), 1.2)
    return room


# ─── Floor rhombus detection ──────────────────────────────────────
def detect_floor_corners(bgr, alpha):
    h, w = bgr.shape[:2]
    _, m = cv2.threshold(alpha, 60, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours: return None
    cnt = max(contours, key=cv2.contourArea).reshape(-1, 2).astype(np.float32)
    lower = cnt[cnt[:,1] > h*0.55]
    if len(lower) < 4: lower = cnt
    FL = lower[np.argmax(lower[:,1])]
    FR = lower[np.argmax(lower[:,0])]
    BL = lower[np.argmin(lower[:,0])]
    mid = cnt[(cnt[:,1] > h*0.30) & (cnt[:,1] < h*0.75)]
    BR = mid[np.argmin(mid[:,1])] if len(mid) >= 4 else cnt[np.argmin(cnt[:,1])]
    return {"FL": tuple(map(float, FL)),
            "FR": tuple(map(float, FR)),
            "BR": tuple(map(float, BR)),
            "BL": tuple(map(float, BL))}


# ─── Tight crop ───────────────────────────────────────────────────
def tight_crop(rgba: np.ndarray, pad_px: int = 8):
    a = rgba[..., 3]
    ys, xs = np.where(a > 12)
    if len(xs) == 0: return rgba, (0, 0)
    x0 = max(0, int(xs.min()) - pad_px)
    y0 = max(0, int(ys.min()) - pad_px)
    x1 = min(rgba.shape[1], int(xs.max()) + 1 + pad_px)
    y1 = min(rgba.shape[0], int(ys.max()) + 1 + pad_px)
    return rgba[y0:y1, x0:x1].copy(), (x0, y0)


# ─── Per-variant run ──────────────────────────────────────────────
def run_variant(vid: str) -> dict:
    fp = FP_BY_VARIANT[vid]
    world_w, world_d = WORLD_DIMS_M[fp]
    vdir = OUT / vid; vdir.mkdir(exist_ok=True)

    # Cache Gemini raw
    for cache_root in (ROOT/"gemini_runs_v3", ROOT/"gemini_runs_v2"):
        c = cache_root / vid / "gemini_raw.png"
        if c.exists():
            (vdir / "gemini_raw.png").write_bytes(c.read_bytes()); break
    raw_path = vdir / "gemini_raw.png"
    if not raw_path.exists():
        return {"variant": vid, "status": "no_gemini_raw"}
    gemini = cv2.imread(str(raw_path))

    # 1. Background removal — ONLY external background, floor untouched.
    alpha = remove_background_robust(gemini)
    rgba = np.dstack([gemini, alpha])
    cv2.imwrite(str(vdir / "bg_removed.png"), rgba)

    # 2. Detect floor rhombus corners IN THE UNTOUCHED PIXELS.
    floor = detect_floor_corners(gemini, alpha)
    if not floor:
        return {"variant": vid, "status": "no_floor_detected"}

    # 3. Tight crop.
    cropped, (dx, dy) = tight_crop(rgba, pad_px=8)
    ch, cw = cropped.shape[:2]

    # 4. Recompute floor corners in cropped coordinates.
    floor_c = {k: (v[0] - dx, v[1] - dy) for k, v in floor.items()}

    # 5. Diagnostic overlay: floor corners drawn on the cropped asset.
    diag = cropped.copy()
    for k, p in floor_c.items():
        cv2.circle(diag, (int(p[0]), int(p[1])), 10, (0, 0, 255), -1)
        cv2.putText(diag, k, (int(p[0])+12, int(p[1])-8),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 255), 2)
    cv2.imwrite(str(vdir / "overlay.png"), diag)

    # 6. Save cropped PNG as runtime.
    prod_dir = FRONTEND_PROD / vid; prod_dir.mkdir(exist_ok=True)
    prod_png = prod_dir / "runtime.png"
    cv2.imwrite(str(prod_png), cropped)
    cv2.imwrite(str(vdir / "cropped.png"), cropped)

    # 7. Compute anchor as floor centroid.
    ax = (floor_c["FL"][0] + floor_c["FR"][0] + floor_c["BR"][0] + floor_c["BL"][0]) / 4
    ay = (floor_c["FL"][1] + floor_c["FR"][1] + floor_c["BR"][1] + floor_c["BL"][1]) / 4

    # 8. Visual bounds (tight bounds of the alpha).
    a = cropped[..., 3]; ys, xs = np.where(a > 12)
    vb = {"x": int(xs.min()), "y": int(ys.min()),
          "w": int(xs.max() - xs.min() + 1),
          "h": int(ys.max() - ys.min() + 1)}

    meta = {
        "variantId": vid,
        "footprint": fp,
        "widthPx": cw, "heightPx": ch,
        "floorCornersPx": [
            {"role": "frontLeft",  "x": floor_c["FL"][0], "y": floor_c["FL"][1]},
            {"role": "frontRight", "x": floor_c["FR"][0], "y": floor_c["FR"][1]},
            {"role": "backRight",  "x": floor_c["BR"][0], "y": floor_c["BR"][1]},
            {"role": "backLeft",   "x": floor_c["BL"][0], "y": floor_c["BL"][1]},
        ],
        "anchorPx": [ax, ay],
        "visualBounds": vb,
        "worldWidthM": world_w,
        "worldDepthM": world_d,
    }
    (prod_dir / "meta.json").write_text(json.dumps(meta, indent=2))
    return {"variant": vid, "status": "PASS", **meta}


def main():
    targets = sys.argv[1:] or list(FP_BY_VARIANT.keys())
    print(f"═══ Pipeline v6 (asset-as-source-of-truth) · targets: {len(targets)} ═══\n")
    results, passed = [], 0
    for i, tid in enumerate(targets, 1):
        if tid not in FP_BY_VARIANT: print(f"[{i}] {tid} UNKNOWN"); continue
        print(f"[{i}/{len(targets)}] {tid}")
        try: r = run_variant(tid)
        except Exception as e:
            import traceback; traceback.print_exc()
            r = {"variant": tid, "status": "exception", "error": str(e)}
        results.append(r)
        if r.get("status") == "PASS":
            passed += 1
            print(f"    PASS  {r['widthPx']}x{r['heightPx']}  "
                  f"floor=[FL({r['floorCornersPx'][0]['x']:.0f},{r['floorCornersPx'][0]['y']:.0f})"
                  f"→FR({r['floorCornersPx'][1]['x']:.0f},{r['floorCornersPx'][1]['y']:.0f})]  "
                  f"world={r['worldWidthM']}×{r['worldDepthM']}m")
    (OUT / "summary.json").write_text(json.dumps(
        {"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
         "total": len(results), "passed": passed, "results": results}, indent=2))
    print(f"\n═══ DONE · {passed}/{len(results)} PASS ═══")


if __name__ == "__main__":
    main()
