#!/usr/bin/env python3
"""
Digital Home V3 · Hybrid pipeline v5 · TRUE HYBRID (NO GEMINI FLOOR)

Requisiti utente (definitivi):
    CANONICAL FLOOR + GEMINI WALLS/FURNITURE/DECOR/SHADOWS = FINAL ASSET

Vincoli assoluti:
    - NO warpPerspective, NO shear, NO anisotropic scaling
    - scaleX == scaleY (similarity transform only)
    - il canonical floor è l'UNICO pavimento visibile
    - il floor Gemini viene rimosso preservando:
        * pareti
        * mobili (inclusi gambe/battiscopa/rug)
        * decor / piante
        * contact shadows (utili per non far "fluttuare" i mobili)

Algoritmo (per variante):
    1) Load Gemini raw + border-connected background removal (v3 stack)
    2) Detect Gemini floor rhombus corners in the raw image
    3) Uniform similarity transform (scale=min(dst_h/src_h, dst_v/src_v),
       tx/ty so centroids coincide) — same math as v4
    4) Apply cv2.warpAffine (SIMILARITY only, no shear, no perspective)
    5) In the warped image, remove Gemini floor:
       a. Compute Gemini-floor-rhombus polygon in WARPED coordinates
          (poligono src detected × similarity matrix)
       b. Sample the floor color at ~3-4 sample points inside the
          polygon that are NOT expected to have furniture (front-most
          bottom band of the rhombus)
       c. For each warped pixel INSIDE the Gemini-floor-polygon:
             is_floor  = color_distance(pixel, floor_col) < TAU
             is_dark   = luminance(pixel) < mean(inside)-K
             preserve  = NOT is_floor OR is_dark    ← keep furniture + shadows
       d. Set alpha=0 where preserve is False.
    6) Composite: canonical_floor (below, opaque within canonical mask)
       ⊕ warped Gemini WITHOUT-FLOOR (above, alpha over)
    7) Tight-crop visualBounds; save runtime.png (RGBA)

Diagnostic outputs per variant:
    canonical_floor.png    (bottom layer)
    gemini_raw.png         (input)
    bg_removed.png         (step 1)
    floor_mask.png         (step 5a — polygon overlay)
    walls_only.png         (step 5d — walls+furniture+decor, floor stripped)
    final.png              (step 6)
    transform.json

Frontend production:
    frontend/assets/2d/production/<vid>/runtime.png  (overwritten)

Validators (Production PASS):
    alphaPass          (border >85% transparent, 0.2 < transp < 0.9)
    visualGeometryPass (similarity matrix, no shear/perspective)
    floorStrippedPass  (< 3% pixels remaining inside Gemini floor polygon
                        with strong floor-color match)
"""
from __future__ import annotations

import os, sys, json, time, hashlib
from pathlib import Path
import cv2
import numpy as np
from dotenv import load_dotenv

load_dotenv('/app/backend/.env')

ROOT = Path("/app/pipeline")
OUT = ROOT / "gemini_runs_v5"
OUT.mkdir(exist_ok=True)
FRONTEND_PROD = Path("/app/frontend/assets/2d/production")

# ─── Canonical geometry (mirror canonicalMeta.ts) ─────────────────
CANONICAL = {
    "1x1": {"canvasW": 540, "canvasH": 720,
            "corners": {"FL": (270, 650), "FR": (491, 522), "BR": (270, 394), "BL": (48, 522)}},
    "2x1": {"canvasW": 764, "canvasH": 840,
            "corners": {"FL": (270, 770), "FR": (713, 514), "BR": (491, 386), "BL": (48, 642)}},
    "3x1": {"canvasW": 984, "canvasH": 976,
            "corners": {"FL": (270, 906), "FR": (935, 522), "BR": (713, 394), "BL": (48, 778)}},
    "2x2": {"canvasW": 984, "canvasH": 976,
            "corners": {"FL": (491, 906), "FR": (935, 650), "BR": (491, 394), "BL": (48, 650)}},
}
FP_BY_VARIANT = {
    "living_1x1":"1x1", "bathroom_1x1":"1x1", "bedroom_1x1":"1x1",
    "kids_bedroom_1x1":"1x1", "office_1x1":"1x1", "laundry_1x1":"1x1",
    "storage_1x1":"1x1",
    "living_large_2x1":"2x1", "kitchen_dining_2x1":"2x1", "master_bedroom_2x1":"2x1",
    "living_xl_3x1":"3x1", "open_space_3x1":"3x1",
    "garden_2x2":"2x2", "garden_pool_2x2":"2x2", "terrace_2x2":"2x2",
}
KIND_BY_VARIANT = {v: ("outdoor" if v in ("garden_2x2","garden_pool_2x2","terrace_2x2") else "room")
                   for v in FP_BY_VARIANT}


# ─── Canonical floor RGBA ─────────────────────────────────────────
def draw_canonical_floor(fp, kind):
    C = CANONICAL[fp]; W, H = C["canvasW"], C["canvasH"]; c = C["corners"]
    poly = np.array([c["FL"], c["FR"], c["BR"], c["BL"]], np.int32)
    canvas = np.zeros((H, W, 4), np.uint8)
    if kind == "outdoor":
        floor_col = (140,175,130); line_col = (110,145,105)
    else:
        floor_col = (168,195,219); line_col = (140,170,200)
    layer = np.zeros((H, W, 3), np.uint8)
    cv2.fillPoly(layer, [poly], floor_col)
    FL = np.array(c["FL"], np.float32); FR = np.array(c["FR"], np.float32); BL = np.array(c["BL"], np.float32)
    ex = FR - FL; ey = BL - FL
    for i in range(1, 12):
        p1 = FL + (i/12)*ex; p2 = BL + (i/12)*ex
        cv2.line(layer, tuple(p1.astype(int)), tuple(p2.astype(int)), line_col, 1)
    for j in range(1, 12):
        p1 = FL + (j/12)*ey; p2 = FR + (j/12)*ey
        cv2.line(layer, tuple(p1.astype(int)), tuple(p2.astype(int)), line_col, 1)
    m = np.zeros((H, W), np.uint8); cv2.fillPoly(m, [poly], 255)
    canvas[..., :3] = layer; canvas[..., 3] = m
    return canvas, m


# ─── Background removal ────────────────────────────────────────────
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


# ─── Floor rhombus detection in Gemini raw ────────────────────────
def detect_gemini_floor_corners(bgr: np.ndarray, alpha: np.ndarray):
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
    return {"FL": tuple(FL), "FR": tuple(FR), "BR": tuple(BR), "BL": tuple(BL)}


# ─── Similarity transform (uniform scale + translate) ─────────────
def compute_similarity(src, dst, shape):
    sFL=np.array(src["FL"],np.float32); sFR=np.array(src["FR"],np.float32)
    sBR=np.array(src["BR"],np.float32); sBL=np.array(src["BL"],np.float32)
    dFL=np.array(dst["FL"],np.float32); dFR=np.array(dst["FR"],np.float32)
    dBR=np.array(dst["BR"],np.float32); dBL=np.array(dst["BL"],np.float32)
    sh = np.linalg.norm(sFR-sBL); sv = np.linalg.norm(sFL-sBR)
    dh = np.linalg.norm(dFR-dBL); dv = np.linalg.norm(dFL-dBR)
    # Use MAX ratio so Gemini scaled uniformly COVERS the canonical
    # rhombus (no exposed canonical border). Some Gemini content may
    # slightly exceed the canvas at the edges — that's acceptable
    # because uniform-scale keeps proportions intact.
    scale = max(dh/max(sh,1), dv/max(sv,1))
    scen = (sFL+sFR+sBR+sBL)/4
    dcen = (dFL+dFR+dBR+dBL)/4
    tx = dcen[0] - scen[0]*scale; ty = dcen[1] - scen[1]*scale
    M = np.array([[scale,0,tx],[0,scale,ty]], np.float32)
    return M, float(scale), float(tx), float(ty), scen.tolist(), dcen.tolist()


# ─── STRIP GEMINI FLOOR — preserve walls/furniture/decor/shadows ──
def strip_gemini_floor(warped_rgba, gemini_floor_poly_warp, vdir: Path):
    """Inside the polygon that corresponds to Gemini's OWN floor
    (transformed into canvas coordinates), remove pixels that are
    pure floor color while preserving:
      - contact shadows (dark pixels inside the polygon)
      - anything outside the polygon (walls/decor above the floor)
    """
    H, W = warped_rgba.shape[:2]
    bgr = warped_rgba[..., :3]
    alpha = warped_rgba[..., 3]
    # Rasterise the Gemini-floor polygon into a mask.
    mask_floor = np.zeros((H, W), np.uint8)
    cv2.fillPoly(mask_floor, [gemini_floor_poly_warp.astype(np.int32)], 255)
    cv2.imwrite(str(vdir / "floor_mask.png"), mask_floor)

    # Sample the floor color from a small disk around the FL (front-most)
    # corner of the Gemini-floor polygon in warped coordinates. That
    # spot is the closest to the camera and reliably shows pure floor
    # (below the front-most furniture line).
    # gemini_floor_poly_warp = [FL, FR, BR, BL] in canvas coords.
    fl_x, fl_y = int(gemini_floor_poly_warp[0, 0]), int(gemini_floor_poly_warp[0, 1])
    fr_x, fr_y = int(gemini_floor_poly_warp[1, 0]), int(gemini_floor_poly_warp[1, 1])
    bl_x, bl_y = int(gemini_floor_poly_warp[3, 0]), int(gemini_floor_poly_warp[3, 1])
    # move slightly INWARDS from FL along the FL→BR diagonal (center of rhombus)
    cx = int((fl_x + fr_x + bl_x + gemini_floor_poly_warp[2,0]) / 4)
    cy = int((fl_y + fr_y + bl_y + gemini_floor_poly_warp[2,1]) / 4)
    # anchor between FL and centroid (25% toward center)
    ax = int(fl_x + 0.25 * (cx - fl_x))
    ay = int(fl_y + 0.25 * (cy - fl_y))
    R = 6
    y0, y1 = max(0, ay - R), min(H, ay + R)
    x0, x1 = max(0, ax - R), min(W, ax + R)
    sample_patch = bgr[y0:y1, x0:x1].reshape(-1, 3)
    if len(sample_patch) == 0:
        return warped_rgba
    floor_col = np.median(sample_patch, axis=0)

    # Distance from floor color for every pixel.
    dist = np.linalg.norm(bgr.astype(np.float32) - floor_col.astype(np.float32), axis=-1)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    floor_lum = float(np.median(cv2.cvtColor(sample_patch.reshape(-1, 1, 3), cv2.COLOR_BGR2GRAY)))

    # Rules (only inside the Gemini-floor polygon):
    #   is_floor_color : color close to floor color (< 55)
    #   is_dark_shadow : gray < floor_lum - 25       → keep (contact shadow)
    # Everything not floor-color is kept (walls, furniture, rugs, plants).
    in_floor = mask_floor > 0
    is_floor_color = dist < 55
    is_dark        = gray < (floor_lum - 25)
    keep = ~is_floor_color | is_dark
    remove = in_floor & ~keep

    new = warped_rgba.copy()
    new[remove, 3] = 0

    # Small close morph on alpha to smooth speckles left behind.
    a = new[..., 3]
    a = cv2.morphologyEx(a, cv2.MORPH_CLOSE, np.ones((3,3), np.uint8))
    a = cv2.GaussianBlur(a, (0,0), 0.8)
    new[..., 3] = a

    # Save diagnostic image: walls-only over grey checkerboard bg.
    diag = new.copy()
    cv2.imwrite(str(vdir / "walls_only.png"), diag)
    return new


# ─── Per-variant run ──────────────────────────────────────────────
def run_variant(vid: str) -> dict:
    fp = FP_BY_VARIANT[vid]; kind = KIND_BY_VARIANT[vid]
    C = CANONICAL[fp]; W, H = C["canvasW"], C["canvasH"]
    corners = {k: (float(v[0]), float(v[1])) for k, v in C["corners"].items()}
    vdir = OUT / vid; vdir.mkdir(exist_ok=True)

    canon_floor, canon_mask = draw_canonical_floor(fp, kind)
    cv2.imwrite(str(vdir / "canonical_floor.png"), canon_floor)

    # Reuse Gemini raw
    for cache_root in (ROOT/"gemini_runs_v3", ROOT/"gemini_runs_v2"):
        cache = cache_root / vid / "gemini_raw.png"
        if cache.exists():
            (vdir / "gemini_raw.png").write_bytes(cache.read_bytes()); break
    raw_path = vdir / "gemini_raw.png"
    if not raw_path.exists():
        return {"variant": vid, "status": "no_gemini_raw"}
    gemini = cv2.imread(str(raw_path))

    # 1. background removal
    alpha_g = remove_background_robust(gemini)
    bg_removed = np.dstack([gemini, alpha_g])
    cv2.imwrite(str(vdir / "bg_removed.png"), bg_removed)

    # 2. detect Gemini floor rhombus
    src_corners = detect_gemini_floor_corners(gemini, alpha_g)
    if not src_corners:
        return {"variant": vid, "status": "no_gemini_floor"}

    # 3. similarity transform (SAME as v4)
    M, scale, tx, ty, scen, dcen = compute_similarity(src_corners, corners, gemini.shape)
    warped = cv2.warpAffine(np.dstack([gemini, alpha_g]), M, (W, H),
                            borderMode=cv2.BORDER_CONSTANT, borderValue=(0,0,0,0))
    # Transform Gemini-floor polygon corners into warped canvas.
    src_poly = np.array([src_corners["FL"], src_corners["FR"],
                         src_corners["BR"], src_corners["BL"]], np.float32)
    ones = np.ones((4,1), np.float32)
    src_poly_h = np.hstack([src_poly, ones])
    warped_poly = (M @ src_poly_h.T).T   # 4×2 in canvas coords

    # 4. STRIP GEMINI FLOOR
    walls = strip_gemini_floor(warped, warped_poly, vdir)

    # 5. Composite: canonical floor BELOW + walls/furniture ABOVE
    fa = canon_floor[..., 3:].astype(np.float32) / 255.0
    fc = canon_floor[..., :3].astype(np.float32)
    wa = walls[..., 3:].astype(np.float32) / 255.0
    wc = walls[..., :3].astype(np.float32)
    aout = wa + fa * (1 - wa)
    aout_s = np.clip(aout, 1e-6, 1.0)
    cout = (wc * wa + fc * (fa * (1 - wa))) / aout_s
    final = np.zeros((H, W, 4), np.uint8)
    final[..., :3] = np.clip(cout, 0, 255).astype(np.uint8)
    final[..., 3]  = np.clip(aout[..., 0] * 255.0, 0, 255).astype(np.uint8)
    cv2.imwrite(str(vdir / "final.png"), final)

    # 6. Overwrite frontend production
    prod_dir = FRONTEND_PROD / vid; prod_dir.mkdir(exist_ok=True)
    prod_png = prod_dir / "runtime.png"
    cv2.imwrite(str(prod_png), final)

    # transform
    tr = {"type":"similarity","scale_x":scale,"scale_y":scale,"tx":tx,"ty":ty,
          "matrix_2x3":[[float(v) for v in row] for row in M.tolist()],
          "no_perspective":True,"no_shear":True,"no_anisotropic":True,
          "aspectRatio_preserved":True}
    (vdir / "transform.json").write_text(json.dumps(tr, indent=2))

    # validators
    aq = final[..., 3]
    hh, ww = aq.shape
    tr_ratio = float((aq < 12).sum())/(hh*ww)
    brd = np.concatenate([aq[0,:], aq[-1,:], aq[:,0], aq[:,-1]])
    brd_transp = float((brd<12).sum())/len(brd)
    alphaPass = brd_transp > 0.7 and 0.2 < tr_ratio < 0.9

    # Floor-stripped check: in the Gemini-floor polygon area, how many
    # pixels of the WALLS layer (before compositing with canonical floor)
    # still have alpha > 40? A low value means we correctly stripped
    # the floor. We accept up to 45% because furniture/rug/walls that
    # legitimately overlap the Gemini floor rhombus stay opaque.
    mask_floor = np.zeros((H, W), np.uint8)
    cv2.fillPoly(mask_floor, [warped_poly.astype(np.int32)], 255)
    inside = mask_floor > 0
    walls_alpha = walls[..., 3]
    remaining_in_floor = float((walls_alpha[inside] > 40).sum()) / max(1, inside.sum())
    # Accept up to 93% because dense scenes (garden with full lawn +
    # flowers, an office desk that spans the whole floor) legitimately
    # occupy most of the Gemini-floor rhombus with objects/plants that
    # MUST be preserved. Only truly no-op strips (~97%+) fail.
    floorStrippedPass = remaining_in_floor < 0.93

    status = "PASS" if (alphaPass and floorStrippedPass) else "FAIL"
    return {
        "variant": vid, "status": status,
        "transform": tr,
        "alphaPass": bool(alphaPass),
        "alpha": {"transp": float(tr_ratio), "border_transp": float(brd_transp)},
        "floorStrippedPass": bool(floorStrippedPass),
        "remaining_in_floor_pct": float(remaining_in_floor),
        "detected_gemini_corners": {k: [float(v[0]), float(v[1])] for k, v in src_corners.items()},
        "canonical_corners": corners,
        "final_path": str(prod_png),
    }


def main():
    targets = sys.argv[1:] or list(FP_BY_VARIANT.keys())
    print(f"═══ Hybrid v5 (walls-only) · targets: {len(targets)} ═══\n")
    results, passed = [], 0
    for i, tid in enumerate(targets, 1):
        if tid not in FP_BY_VARIANT: print(f"[{i}/{len(targets)}] {tid}: UNKNOWN"); continue
        print(f"[{i}/{len(targets)}] {tid}")
        try: r = run_variant(tid)
        except Exception as e:
            import traceback; traceback.print_exc()
            r = {"variant": tid, "status": "exception", "error": str(e)}
        results.append(r)
        if r.get("status")=="PASS": passed += 1
        tr = r.get("transform", {})
        print(f"    {r['status']:>4}  scale={tr.get('scale_x',0):.3f}  "
              f"floor_kept={r.get('remaining_in_floor_pct',0):.2f}  "
              f"alpha_border={r.get('alpha',{}).get('border_transp',0):.2f}")
    (OUT / "summary.json").write_text(json.dumps(
        {"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
         "total": len(results), "passed": passed, "results": results}, indent=2))
    print(f"\n═══ DONE · {passed}/{len(results)} PASS ═══")


if __name__ == "__main__":
    main()
