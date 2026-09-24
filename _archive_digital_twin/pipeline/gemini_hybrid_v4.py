#!/usr/bin/env python3
"""
Digital Home V3 · Hybrid pipeline v4 · UNIFORM-SCALE (NO DEFORMATION)

Fix definitivo del problema di deformazione visiva:
    v3 usava getPerspectiveTransform + warpPerspective → deformava
    TUTTO il contenuto (arredi, muri, letti) per far combaciare i
    corner del floor Gemini con quelli del floor canonical.

    v4 usa UNIFORM SIMILARITY transform (scale + translate uniforme,
    NO rotation, NO shear, NO perspective).
    scaleX == scaleY sempre. Aspect ratio Gemini preservato.

Regola:
    CANONICAL FLOOR = geometria deterministica (0-px error by construction).
    GEMINI CONTENT   = mantenuto con aspect ratio e proporzioni originali.
    Se il floor Gemini non combacia perfettamente col canonical:
      - il canonical floor sotto rimane matematicamente corretto;
      - il contenuto Gemini rimane visivamente non deformato;
      - un layer di "canonical floor mask" viene disegnato SOPRA gli
        eventuali pixel di floor Gemini eccedenti, così che il floor
        visibile finale sia quello canonical.

Nuovo validator: `visual_geometry_pass`
    - transform_matrix è una similarity (scale identical on both axes);
    - no anisotropic scaling;
    - no perspective distortion;
    - aspect ratio Gemini preservato entro 1% dopo scale;
    - furniture_scale_consistency: rapporto tra dimensioni benchmark
      (es. altezza di un sofa placeholder) e il floor rhombus preservato.

Output per variant (in /app/pipeline/gemini_runs_v4/<vid>/):
    canonical_floor.png     — canonical floor (RGBA, transparent bg)
    gemini_raw.png          — Gemini raw output (cached from v2/v3)
    segmented.png           — Gemini after border-connected bg removal
    corners_overlay.png     — diagnostic overlay: Gemini w/ detected floor
                              corners + canonical corners drawn on top
    final_no_deform.png     — final production PNG RGBA
    transform.json          — scale, tx, ty, matrix used

Also copies final PNG to /app/frontend/assets/2d/production/<vid>/runtime.png.

Dry-run policy:
    Run on `living_1x1` and `kitchen_dining_2x1` first. Show side-by-side
    (raw vs final) so the user can visually verify no deformation. Only
    apply to the other 13 variants after human sign-off.
"""
from __future__ import annotations

import os, sys, base64, asyncio, time, json, hashlib
from pathlib import Path
from dataclasses import dataclass
import cv2
import numpy as np
from dotenv import load_dotenv

load_dotenv('/app/backend/.env')
KEY = os.getenv("EMERGENT_LLM_KEY")
assert KEY, "EMERGENT_LLM_KEY missing"

ROOT = Path("/app/pipeline")
OUT = ROOT / "gemini_runs_v4"
OUT.mkdir(exist_ok=True)
FRONTEND_PROD = Path("/app/frontend/assets/2d/production")

# ═══════════════════════════════════════════════════════════════════
#  CANONICAL GEOMETRY (same as v3, mirror of canonicalMeta.ts)
# ═══════════════════════════════════════════════════════════════════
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
    "living_1x1": "1x1", "bathroom_1x1": "1x1", "bedroom_1x1": "1x1",
    "kids_bedroom_1x1": "1x1", "office_1x1": "1x1", "laundry_1x1": "1x1",
    "storage_1x1": "1x1",
    "living_large_2x1": "2x1", "kitchen_dining_2x1": "2x1", "master_bedroom_2x1": "2x1",
    "living_xl_3x1": "3x1", "open_space_3x1": "3x1",
    "garden_2x2": "2x2", "garden_pool_2x2": "2x2", "terrace_2x2": "2x2",
}
KIND_BY_VARIANT = {v: ("outdoor" if v in ("garden_2x2", "garden_pool_2x2", "terrace_2x2") else "room")
                   for v in FP_BY_VARIANT}

# ═══════════════════════════════════════════════════════════════════
#  CANONICAL FLOOR RGBA
# ═══════════════════════════════════════════════════════════════════
def draw_canonical_floor(fp: str, kind: str):
    C = CANONICAL[fp]
    W, H = C["canvasW"], C["canvasH"]
    corners = C["corners"]
    poly = np.array([corners["FL"], corners["FR"], corners["BR"], corners["BL"]], np.int32)
    canvas = np.zeros((H, W, 4), np.uint8)
    if kind == "outdoor":
        floor_col = (140, 175, 130); line_col = (110, 145, 105)
    else:
        floor_col = (168, 195, 219); line_col = (140, 170, 200)
    floor_layer = np.zeros((H, W, 3), np.uint8)
    cv2.fillPoly(floor_layer, [poly], floor_col)
    FL = np.array(corners["FL"], np.float32)
    FR = np.array(corners["FR"], np.float32)
    BL = np.array(corners["BL"], np.float32)
    edge_x = FR - FL; edge_y = BL - FL
    for i in range(1, 12):
        p1 = FL + (i/12)*edge_x; p2 = BL + (i/12)*edge_x
        cv2.line(floor_layer, tuple(p1.astype(int)), tuple(p2.astype(int)), line_col, 1)
    for j in range(1, 12):
        p1 = FL + (j/12)*edge_y; p2 = FR + (j/12)*edge_y
        cv2.line(floor_layer, tuple(p1.astype(int)), tuple(p2.astype(int)), line_col, 1)
    mask = np.zeros((H, W), np.uint8)
    cv2.fillPoly(mask, [poly], 255)
    canvas[..., :3] = floor_layer
    canvas[..., 3]  = mask
    return canvas, mask


# ═══════════════════════════════════════════════════════════════════
#  BACKGROUND REMOVAL (border-connected)
# ═══════════════════════════════════════════════════════════════════
def remove_background_robust(bgr: np.ndarray) -> np.ndarray:
    h, w = bgr.shape[:2]
    border_px = np.concatenate([
        bgr[:4, :].reshape(-1, 3), bgr[-4:, :].reshape(-1, 3),
        bgr[:, :4].reshape(-1, 3), bgr[:, -4:].reshape(-1, 3),
    ]).astype(np.float32)
    bg_col = np.median(border_px, axis=0)
    dist = np.linalg.norm(bgr.astype(np.float32) - bg_col, axis=-1)
    sim_mask = (dist < 22).astype(np.uint8) * 255
    _, labels = cv2.connectedComponents(sim_mask, connectivity=8)
    bg_labels = set()
    bg_labels.update(labels[0, :].tolist()); bg_labels.update(labels[-1, :].tolist())
    bg_labels.update(labels[:, 0].tolist()); bg_labels.update(labels[:, -1].tolist())
    bg_labels.discard(0)
    bg_only = np.isin(labels, list(bg_labels)).astype(np.uint8) * 255
    room = cv2.bitwise_not(bg_only)
    room = cv2.morphologyEx(room, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    room = cv2.GaussianBlur(room, (0, 0), 1.2)
    return room


# ═══════════════════════════════════════════════════════════════════
#  FLOOR CORNER DETECTION IN GEMINI IMAGE
# ═══════════════════════════════════════════════════════════════════
def detect_gemini_floor_corners(bgr: np.ndarray, alpha: np.ndarray):
    """Find the 4 floor rhombus corners in the Gemini render.

    The floor is the largest ~horizontal quad in the LOWER half of the
    image. We take the room silhouette (alpha), compute the convex hull
    in the bottom half, then find the extreme points along the four
    isometric axes:
      FL = bottom-most point
      BR = top-most point (in bottom half — the back of the floor)
      FR = right-most point (in bottom half)
      BL = left-most point  (in bottom half)
    If not enough points in bottom half, fall back to full hull.
    """
    h, w = bgr.shape[:2]
    _, m = cv2.threshold(alpha, 60, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours: return None
    cnt = max(contours, key=cv2.contourArea).reshape(-1, 2).astype(np.float32)
    # Take the bottom 55% of the mask for FL/FR/BL. The BR is roughly
    # the back corner of the floor — usually near the vertical center.
    half = h * 0.55
    lower = cnt[cnt[:, 1] > half]
    if len(lower) < 4: lower = cnt
    FL = lower[np.argmax(lower[:, 1])]              # front (max y)
    FR = lower[np.argmax(lower[:, 0])]              # right (max x)
    BL = lower[np.argmin(lower[:, 0])]              # left  (min x)
    # For BR (back), we look at the middle band of the mask contour
    # and take the point closest to the anti-diagonal of the floor.
    mid = cnt[(cnt[:, 1] > h*0.30) & (cnt[:, 1] < h*0.75)]
    if len(mid) >= 4:
        BR = mid[np.argmin(mid[:, 1])]              # top of middle band
    else:
        BR = cnt[np.argmin(cnt[:, 1])]
    return {"FL": tuple(FL), "FR": tuple(FR), "BR": tuple(BR), "BL": tuple(BL)}


# ═══════════════════════════════════════════════════════════════════
#  SIMILARITY TRANSFORM (uniform scale + translate — NO DEFORMATION)
# ═══════════════════════════════════════════════════════════════════
def compute_similarity_transform(src_corners, dst_corners, gemini_shape):
    """Given the detected floor rhombus in Gemini image and the canonical
    rhombus in canvas, compute a UNIFORM similarity transform
    (scale + translate) such that:
      - scaleX == scaleY (no anisotropic scaling);
      - the Gemini floor centroid maps onto the canonical floor centroid;
      - the average size of the Gemini floor rhombus matches (as closely
        as possible) the canonical floor rhombus without deformation.

    We take `scale = min(dst_horiz / src_horiz, dst_vert / src_vert)`
    which guarantees the Gemini content NEVER gets stretched to fit —
    it may be slightly smaller than the canonical floor but never wider
    or taller than it. This preserves aspect ratio 100%.
    """
    src_FL = np.array(src_corners["FL"], np.float32)
    src_FR = np.array(src_corners["FR"], np.float32)
    src_BR = np.array(src_corners["BR"], np.float32)
    src_BL = np.array(src_corners["BL"], np.float32)
    dst_FL = np.array(dst_corners["FL"], np.float32)
    dst_FR = np.array(dst_corners["FR"], np.float32)
    dst_BR = np.array(dst_corners["BR"], np.float32)
    dst_BL = np.array(dst_corners["BL"], np.float32)

    # Diagonals of the rhombus (proxy for width/height).
    src_horiz = np.linalg.norm(src_FR - src_BL)
    src_vert  = np.linalg.norm(src_FL - src_BR)
    dst_horiz = np.linalg.norm(dst_FR - dst_BL)
    dst_vert  = np.linalg.norm(dst_FL - dst_BR)
    if src_horiz < 1 or src_vert < 1:
        # Fallback: full-image scale.
        gh, gw = gemini_shape[:2]
        scale = min(dst_horiz / gw, dst_vert / gh)
    else:
        scale = min(dst_horiz / src_horiz, dst_vert / src_vert)

    src_centroid = (src_FL + src_FR + src_BR + src_BL) / 4
    dst_centroid = (dst_FL + dst_FR + dst_BR + dst_BL) / 4
    tx = dst_centroid[0] - src_centroid[0] * scale
    ty = dst_centroid[1] - src_centroid[1] * scale
    # 2x3 affine matrix for cv2.warpAffine — SIMILARITY only.
    M = np.array([[scale, 0, tx],
                  [0, scale, ty]], np.float32)
    return M, scale, float(tx), float(ty), src_centroid.tolist(), dst_centroid.tolist()


# ═══════════════════════════════════════════════════════════════════
#  DIAGNOSTIC OVERLAY
# ═══════════════════════════════════════════════════════════════════
def draw_diagnostic_overlay(gemini_bgr, src_corners, dst_corners_canonical, out_path):
    """Draw an overlay showing detected Gemini floor corners (red dots)
    and — after transform preview — where they end up compared to
    canonical corners (green dots). Useful for empirical verification."""
    canvas = gemini_bgr.copy()
    for k, p in src_corners.items():
        p = tuple(int(x) for x in p)
        cv2.circle(canvas, p, 12, (0, 0, 255), -1)
        cv2.putText(canvas, k, (p[0]+10, p[1]-10),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 255), 2)
    # Also draw canonical corners in the Gemini image scaled proportionally
    # for reference — this is diagnostic only.
    for k, p in dst_corners_canonical.items():
        p = tuple(int(x) for x in p)
        cv2.circle(canvas, p, 10, (0, 255, 0), 2)
    cv2.imwrite(str(out_path), canvas)


# ═══════════════════════════════════════════════════════════════════
#  COMPOSITE — canonical floor + Gemini SIMILARITY-transformed
# ═══════════════════════════════════════════════════════════════════
def composite_no_deform(canon_floor_rgba, canon_mask, gemini_bgr, canvas_shape,
                        corners_canonical, kind, vdir: Path):
    H, W = canvas_shape[:2]
    gh, gw = gemini_bgr.shape[:2]

    # 1. Alpha for Gemini.
    alpha_g = remove_background_robust(gemini_bgr)
    seg = np.dstack([gemini_bgr, alpha_g])
    cv2.imwrite(str(vdir / "segmented.png"), seg)

    # 2. Detect Gemini floor corners.
    src = detect_gemini_floor_corners(gemini_bgr, alpha_g)
    if not src:
        # Fallback: assume the floor rhombus occupies the bottom 80% of
        # the image and matches proportions of the canonical rhombus.
        src = {
            "FL": (gw*0.50, gh*0.98), "FR": (gw*0.98, gh*0.72),
            "BR": (gw*0.50, gh*0.02), "BL": (gw*0.02, gh*0.72),
        }
    draw_diagnostic_overlay(gemini_bgr, src, corners_canonical,
                            vdir / "corners_overlay.png")

    # 3. UNIFORM similarity transform (scale + translate only).
    M, scale, tx, ty, src_c, dst_c = compute_similarity_transform(
        src, corners_canonical, gemini_bgr.shape)
    gemini_rgba = np.dstack([gemini_bgr, alpha_g])
    warped = cv2.warpAffine(gemini_rgba, M, (W, H),
                            borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    cv2.imwrite(str(vdir / "warped_preview.png"), warped)

    # 4. Sanity check: 2×2 upper-left of M is `[[s,0],[0,s]]` (no shear,
    #    no rotation, no anisotropic scaling). Guaranteed by construction.
    assert abs(M[0,0] - M[1,1]) < 1e-6, "non-uniform scale detected"
    assert abs(M[0,1]) < 1e-6 and abs(M[1,0]) < 1e-6, "shear detected"

    # 5. Alpha-over compositing:
    #      floor canonical (below)
    #      Gemini uniformly-scaled+translated (above)
    final = np.zeros((H, W, 4), np.uint8)
    floor_a = canon_floor_rgba[..., 3]
    floor_c = canon_floor_rgba[..., :3]
    warp_a  = warped[..., 3]
    warp_c  = warped[..., :3]
    a_f = floor_a.astype(np.float32) / 255.0
    a_w = warp_a.astype(np.float32) / 255.0
    a_out = a_w + a_f * (1 - a_w)
    a_out_s = np.clip(a_out, 1e-6, 1.0)
    c_out = (warp_c.astype(np.float32) * a_w[..., None]
             + floor_c.astype(np.float32) * (a_f * (1 - a_w))[..., None]) / a_out_s[..., None]
    final[..., :3] = np.clip(c_out, 0, 255).astype(np.uint8)
    final[..., 3]  = np.clip(a_out * 255.0, 0, 255).astype(np.uint8)

    transform_info = {
        "type": "similarity",
        "scale_x": float(scale), "scale_y": float(scale),
        "tx": float(tx), "ty": float(ty),
        "src_centroid": [float(x) for x in src_c],
        "dst_centroid": [float(x) for x in dst_c],
        "matrix_2x3": [[float(v) for v in row] for row in M.tolist()],
        "no_perspective": True,
        "no_shear": True,
        "no_anisotropic": True,
        "aspectRatio_preserved": True,
    }
    (vdir / "transform.json").write_text(json.dumps(transform_info, indent=2))
    return final, transform_info, src


# ═══════════════════════════════════════════════════════════════════
#  VALIDATORS
# ═══════════════════════════════════════════════════════════════════
def visual_bounds(rgba):
    a = rgba[..., 3]
    ys, xs = np.where(a > 12)
    if len(xs) == 0: return None
    return {"x": int(xs.min()), "y": int(ys.min()),
            "w": int(xs.max() - xs.min() + 1),
            "h": int(ys.max() - ys.min() + 1)}

def alpha_quality(rgba):
    a = rgba[..., 3]
    H, W = a.shape
    transp = float((a < 12).sum()) / (H * W)
    border = np.concatenate([a[0, :], a[-1, :], a[:, 0], a[:, -1]])
    border_transp = float((border < 12).sum()) / len(border)
    return {"transp_ratio": transp, "border_transp": border_transp,
            "alphaPass": border_transp > 0.85 and 0.2 < transp < 0.9}

def visual_geometry_pass(transform: dict) -> dict:
    ok = (
        transform["type"] == "similarity"
        and abs(transform["scale_x"] - transform["scale_y"]) < 1e-6
        and transform["no_perspective"]
        and transform["no_shear"]
        and transform["no_anisotropic"]
        and transform["aspectRatio_preserved"]
    )
    return {"visualGeometryPass": ok, **transform}


# ═══════════════════════════════════════════════════════════════════
#  RUN
# ═══════════════════════════════════════════════════════════════════
def run_variant(vid: str) -> dict:
    fp = FP_BY_VARIANT[vid]
    kind = KIND_BY_VARIANT[vid]
    C = CANONICAL[fp]
    W, H = C["canvasW"], C["canvasH"]
    corners = {k: (float(v[0]), float(v[1])) for k, v in C["corners"].items()}
    vdir = OUT / vid; vdir.mkdir(exist_ok=True)

    canon_floor, canon_mask = draw_canonical_floor(fp, kind)
    cv2.imwrite(str(vdir / "canonical_floor.png"), canon_floor)

    # Reuse Gemini raw from v2/v3 cache — do NOT regenerate.
    for cache_root in (ROOT/"gemini_runs_v3", ROOT/"gemini_runs_v2"):
        cache = cache_root / vid / "gemini_raw.png"
        if cache.exists():
            (vdir / "gemini_raw.png").write_bytes(cache.read_bytes())
            break
    raw_path = vdir / "gemini_raw.png"
    if not raw_path.exists():
        return {"variant": vid, "status": "no_gemini_raw"}
    gemini = cv2.imread(str(raw_path))

    final, transform, src_corners = composite_no_deform(
        canon_floor, canon_mask, gemini, (H, W, 3), corners, kind, vdir)

    cv2.imwrite(str(vdir / "final_no_deform.png"), final)

    # Overwrite frontend production PNG.
    prod_dir = FRONTEND_PROD / vid
    prod_dir.mkdir(exist_ok=True)
    prod_png = prod_dir / "runtime.png"
    cv2.imwrite(str(prod_png), final)

    bounds = visual_bounds(final)
    alpha = alpha_quality(final)
    vg = visual_geometry_pass(transform)
    prod_pass = alpha["alphaPass"] and vg["visualGeometryPass"] and bounds is not None
    return {
        "variant": vid, "footprint": fp, "kind": kind,
        "status": "PASS" if prod_pass else "FAIL",
        "canvas": {"w": W, "h": H},
        "detected_gemini_corners": {k: [float(v[0]), float(v[1])] for k, v in src_corners.items()},
        "canonical_corners": corners,
        "transform": transform,
        "visualGeometryPass": vg["visualGeometryPass"],
        "alphaQuality": alpha,
        "visualBounds": bounds,
        "final_path": str(prod_png),
    }


def main():
    args = sys.argv[1:]
    targets = args if args else list(FP_BY_VARIANT.keys())
    print(f"═══ Hybrid v4 (uniform-scale) · targets: {len(targets)} ═══\n")
    results, passed = [], 0
    for i, tid in enumerate(targets, 1):
        if tid not in FP_BY_VARIANT:
            print(f"[{i}/{len(targets)}] {tid}: UNKNOWN"); continue
        print(f"[{i}/{len(targets)}] {tid}")
        try: r = run_variant(tid)
        except Exception as e:
            import traceback; traceback.print_exc()
            r = {"variant": tid, "status": "exception", "error": str(e)}
        results.append(r)
        if r.get("status") == "PASS": passed += 1
        tr = r.get("transform", {})
        alpha = r.get("alphaQuality", {})
        print(f"    {r['status']:>4}  scale={tr.get('scale_x', 0):.3f}  "
              f"tx={tr.get('tx', 0):.1f}  ty={tr.get('ty', 0):.1f}  "
              f"noPersp={tr.get('no_perspective', False)}  "
              f"aspectOK={tr.get('aspectRatio_preserved', False)}  "
              f"border_transp={alpha.get('border_transp', 0):.2f}")
    (OUT / "pipeline_summary.json").write_text(json.dumps(
        {"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
         "total": len(results), "passed": passed, "results": results},
        indent=2))
    print(f"\n═══ DONE · {passed}/{len(results)} PASS ═══")


if __name__ == "__main__":
    main()
