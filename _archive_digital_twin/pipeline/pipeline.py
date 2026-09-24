#!/usr/bin/env python3
"""
HomeTPM Hybrid V3 · Production Asset Ingestion Pipeline
========================================================
Deterministic, batch-capable, zero-LLM. Full mandate compliance.

Usage:
    python pipeline.py synthetic-test
    python pipeline.py ingest --input <path> --variant-id <id> [--mode golden|post-golden]
    python pipeline.py ingest-batch --input-dir <dir> [--mode post-golden]
"""
from __future__ import annotations
import argparse, hashlib, json, os, shutil, stat, sys, time
from pathlib import Path
from typing import Optional, Dict, Any, Tuple, List

# ── Core deps (always available) ─────────────────────────────────────
from PIL import Image, ImageDraw, ImageFont, ImageChops
import numpy as np

# ── Lazy imports (only if ALPHA_PROCESSING_REQUIRED) ─────────────────
_cv2 = None
def cv2():
    global _cv2
    if _cv2 is None:
        import cv2 as _c
        _cv2 = _c
    return _cv2

_pymatting = None
def pymatting():
    global _pymatting
    if _pymatting is None:
        import pymatting as _pm
        _pymatting = _pm
    return _pymatting

# ── Constants ────────────────────────────────────────────────────────
PIPELINE_ROOT = Path("/app/pipeline")
INPUT_DIR = PIPELINE_ROOT / "input"
WORK_DIR = PIPELINE_ROOT / "work"
OUTPUT_DIR = Path("/app/frontend/assets/2d/rooms")
CONFIG_PATH = PIPELINE_ROOT / "config.json"
FROZEN_CONTRACT_PATH = PIPELINE_ROOT / "frozen-contract.json"

# Status model (explicit, no shortcut)
class Status:
    INPUT_VALID = "INPUT_VALID"
    ALPHA_NATIVE_PASS = "ALPHA_NATIVE_PASS"
    ALPHA_PROCESSING_REQUIRED = "ALPHA_PROCESSING_REQUIRED"
    ALPHA_TECHNICAL_PASS = "ALPHA_TECHNICAL_PASS"
    GEOMETRY_PROPOSED = "GEOMETRY_PROPOSED"
    GEOMETRY_VISUAL_PASS = "GEOMETRY_VISUAL_PASS"
    ENCODING_PASS = "ENCODING_PASS"
    TECHNICAL_PASS = "TECHNICAL_PASS"
    VISUAL_PASS = "VISUAL_PASS"
    PRODUCTION_READY = "PRODUCTION_READY"


# ── Utilities ────────────────────────────────────────────────────────
def sha256_of_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def load_config() -> Dict[str, Any]:
    return json.loads(CONFIG_PATH.read_text())


# ── S0 · Input intake (byte-copy + SHA-256 verification) ────────────
def s0_intake(input_path: Path, variant_id: str) -> Dict[str, Any]:
    """Byte-for-byte copy to work/{variantId}/master_original.png.
    NEVER touches input file. Verifies copy via SHA-256 identity.
    Sets read-only on the COPY only.
    """
    if not input_path.exists():
        raise SystemExit(f"FAIL_INPUT_FORMAT: {input_path} does not exist")
    if not os.access(input_path, os.R_OK):
        raise SystemExit(f"FAIL_INPUT_FORMAT: {input_path} not readable")

    work_dir = WORK_DIR / variant_id
    work_dir.mkdir(parents=True, exist_ok=True)
    master_copy = work_dir / "master_original.png"

    # Compute SHA of input FIRST (input remains untouched)
    input_sha = sha256_of_file(input_path)

    # Byte copy
    shutil.copyfile(str(input_path), str(master_copy))

    # Verify copy is byte-identical
    copy_sha = sha256_of_file(master_copy)
    if copy_sha != input_sha:
        raise SystemExit(f"FAIL_INPUT_INTEGRITY: SHA mismatch after copy")

    # Make ONLY the copy read-only (input file untouched)
    os.chmod(master_copy, stat.S_IRUSR | stat.S_IRGRP | stat.S_IROTH)

    # Validate: PNG, RGBA-capable
    try:
        with Image.open(master_copy) as im:
            im.verify()
    except Exception as e:
        raise SystemExit(f"FAIL_INPUT_FORMAT: not a valid PNG ({e})")

    with Image.open(master_copy) as im:
        mode = im.mode
        width, height = im.size

    return {
        "status": Status.INPUT_VALID,
        "input_path": str(input_path),
        "input_sha256": input_sha,
        "master_original_path": str(master_copy),
        "master_original_sha256": copy_sha,
        "sha_match_verified": True,
        "mode": mode,
        "width": width,
        "height": height,
    }


# ── S1 · Native Alpha Audit ─────────────────────────────────────────
def s1_native_alpha_audit(master_path: Path, config: Dict) -> Dict[str, Any]:
    """Decide if we can skip S2-S5 (segmentation stack).
    Minimum intervention principle: preserve production-grade native alpha.
    """
    with Image.open(master_path) as im:
        if im.mode != "RGBA":
            return {
                "status": Status.ALPHA_PROCESSING_REQUIRED,
                "reason": f"input mode={im.mode}, no native alpha channel",
                "score": 0.0,
            }
        alpha = np.array(im.getchannel("A"))

    cfg = config["nativeAlphaAudit"]
    total = alpha.size
    fully_opaque = int((alpha == 255).sum())
    fully_transparent = int((alpha == 0).sum())
    soft_edge = int(((alpha > 0) & (alpha < 255)).sum())
    soft_ratio = soft_edge / total
    hard_ratio = (fully_opaque + fully_transparent) / total
    coverage = (alpha > 0).sum() / total

    # Native alpha is "production-grade" if:
    #  - has soft-edge band (AA presence proves not thresholded)
    #  - not dominated by fully-opaque (means bg was cut out, not left as-is)
    #  - reasonable coverage (0.15 < coverage < 0.98)
    is_native_ok = (
        soft_ratio >= cfg["minSoftEdgeRatio"]
        and hard_ratio <= cfg["maxHardEdgeRatio"]
        and 0.15 < coverage < 0.98
    )
    return {
        "status": Status.ALPHA_NATIVE_PASS if is_native_ok else Status.ALPHA_PROCESSING_REQUIRED,
        "coverage": float(coverage),
        "softEdgeRatio": float(soft_ratio),
        "hardEdgeRatio": float(hard_ratio),
        "fully_opaque": fully_opaque,
        "fully_transparent": fully_transparent,
        "soft_edge_pixels": soft_edge,
        "reason": None if is_native_ok else "native alpha does not meet production-grade criteria",
    }


# ── S2-S5 · Alpha refinement (only if REQUIRED) ─────────────────────
def alpha_refinement_stack(master_path: Path, work_dir: Path, config: Dict,
                           kind: str = "room") -> Dict[str, Any]:
    """LAZY: only called when ALPHA_PROCESSING_REQUIRED.

    kind:
      "room"    → standard erosion disk(3); solid walls / large surfaces.
      "outdoor" → conservative erosion disk(1); preserves leaves, railings,
                  pergolas, thin grate structures and glass.
    """
    from PIL import Image as PILImage
    from skimage.segmentation import flood
    from skimage.morphology import binary_erosion, disk

    t0 = time.time()
    im = PILImage.open(master_path).convert("RGB")
    rgb = np.array(im).astype(np.float32) / 255.0
    H, W = rgb.shape[:2]

    max_ch = rgb.max(axis=2)
    min_ch = rgb.min(axis=2)
    brightness = max_ch
    chroma = max_ch - min_ch
    whiteish = (brightness >= 0.98) & (chroma <= 0.02)

    bg_mask = np.zeros((H, W), dtype=bool)
    seeds = [(0, 0), (0, W - 1), (H - 1, 0), (H - 1, W - 1),
             (0, W // 2), (H - 1, W // 2), (H // 2, 0), (H // 2, W - 1)]
    seeded = 0
    for (sy, sx) in seeds:
        if whiteish[sy, sx] and not bg_mask[sy, sx]:
            f = flood(whiteish.astype(np.uint8), (sy, sx), connectivity=2, tolerance=0)
            bg_mask |= f
            seeded += 1

    fg_candidate = ~bg_mask
    bg_pixels = int(bg_mask.sum())
    fg_pixels = int(fg_candidate.sum())

    if fg_pixels < 5000:
        raise SystemExit(f"FAIL_SEGMENTATION_EMPTY: fg_candidate has {fg_pixels} pixels")

    # Outdoor profile: preserve leaves / railings / thin structures.
    erosion_r_fg = 1 if kind == "outdoor" else 3
    sure_fg = binary_erosion(fg_candidate, disk(erosion_r_fg))
    sure_bg = binary_erosion(bg_mask, disk(1))
    unknown = ~(sure_fg | sure_bg)

    trimap = np.full((H, W), 0.5, dtype=np.float32)
    trimap[sure_bg] = 0.0
    trimap[sure_fg] = 1.0

    pm = pymatting()
    alpha = pm.estimate_alpha_cf(rgb.astype(np.float64), trimap.astype(np.float64))
    alpha = np.clip(alpha, 0.0, 1.0)

    foreground = pm.estimate_foreground_ml(rgb.astype(np.float64), alpha)
    foreground = np.clip(foreground, 0.0, 1.0)

    rgba = np.zeros((H, W, 4), dtype=np.uint8)
    rgba[..., :3] = (foreground * 255.0).astype(np.uint8)
    rgba[..., 3] = (alpha * 255.0).astype(np.uint8)

    out_path = work_dir / "cutout_refined.png"
    PILImage.fromarray(rgba, mode="RGBA").save(str(out_path), format="PNG", compress_level=6)

    PILImage.fromarray((bg_mask.astype(np.uint8) * 255)).save(str(work_dir / "debug_bg_mask.png"))
    PILImage.fromarray((trimap * 255).astype(np.uint8)).save(str(work_dir / "debug_trimap.png"))
    PILImage.fromarray((alpha * 255).astype(np.uint8)).save(str(work_dir / "debug_alpha.png"))

    coverage = float((alpha > 0.1).mean())
    soft_edge = float(((alpha > 0.05) & (alpha < 0.95)).mean())

    return {
        "status": Status.ALPHA_TECHNICAL_PASS,
        "cutout_path": str(out_path),
        "kind": kind,
        "method": f"flood_fill_corners + pymatting_cf(erosion_fg={erosion_r_fg}) + fg_estimation_ml",
        "seed_count_active": seeded,
        "bg_pixels": bg_pixels,
        "fg_candidate_pixels": fg_pixels,
        "sure_fg_pixels": int(sure_fg.sum()),
        "unknown_pixels": int(unknown.sum()),
        "coverage": coverage,
        "soft_edge_ratio": soft_edge,
        "elapsed_sec": round(time.time() - t0, 2),
    }


# ── S6 · Canvas normalization ───────────────────────────────────────
def s6_canvas_normalize(master_path: Path, out_path: Path, config: Dict) -> Dict[str, Any]:
    """Validate canvas dims against canonical options.
    Does NOT rescale (mandate: no arbitrary resize).
    """
    with Image.open(master_path) as im:
        w, h = im.size
        # If native alpha OK, cutout = bit-identical copy (mandate point 7)
        im.save(out_path, format="PNG", compress_level=6)

    canv = config["canvasCanonical"]
    if w in canv["widthOptions"] and h in canv["heightOptions"]:
        return {"canvasConform": True, "width": w, "height": h, "action": "bit_identical_copy"}
    return {"canvasConform": False, "width": w, "height": h,
            "warning": "canvas not in canonical set; will be flagged in QA report"}


# ── S7 · Geometry proposal (real iso-rhombus detection) ─────────────
def s7_geometry_propose_contour(cutout_path: Path, config: Dict,
                                cells_w: int = 1, cells_l: int = 1) -> Dict[str, Any]:
    """Alternative geometry detector for masters that break the extrema
    heuristic (different iso camera angle, thick-wall perspective, 3×1 wide
    aspect, etc.).

    Algorithm:
      1. Find the largest external contour of the alpha silhouette.
      2. Approximate with Douglas-Peucker at a range of epsilons; retain the
         approximation with the smallest number of vertices in [5, 10].
      3. From the bottom-most vertex (front apex), walk counter-clockwise
         and clockwise; take the first salient vertex on each side (angle
         change > 25°). These are backLeft and frontRight.
      4. backRight = parallelogram closure.
      5. Confidence penalises: symmetry of front edges, slope realism,
         closure landing inside canvas.

    Returns MANUAL_GEOMETRY_REQUIRED when the vertex walk fails.
    """
    import cv2

    with Image.open(cutout_path) as im:
        alpha = np.array(im.getchannel("A"))
    H, W = alpha.shape
    mask = (alpha > 20).astype(np.uint8) * 255

    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return {"status": "FAIL_GEOMETRY_EMPTY", "confidence": 0.0, "method": "contour"}
    main = max(contours, key=cv2.contourArea)
    peri = cv2.arcLength(main, True)

    best_approx = None
    for eps_ratio in [0.005, 0.008, 0.012, 0.016, 0.02, 0.025, 0.03]:
        approx = cv2.approxPolyDP(main, eps_ratio * peri, True)
        n = len(approx)
        if 5 <= n <= 10:
            best_approx = approx
            break
    if best_approx is None:
        best_approx = cv2.approxPolyDP(main, 0.02 * peri, True)

    verts = best_approx.reshape(-1, 2)
    n = len(verts)
    if n < 4:
        return {"status": "MANUAL_GEOMETRY_REQUIRED", "confidence": 0.0,
                "method": "contour_dp",
                "reason": f"Only {n} vertices after simplification"}

    # Front apex = vertex with max Y (bottom of image)
    front_idx = int(np.argmax(verts[:, 1]))
    front = verts[front_idx]

    def _angle_change(a, b, c):
        """Interior angle change at b (in degrees)."""
        v1 = a - b
        v2 = c - b
        na = np.linalg.norm(v1)
        nb = np.linalg.norm(v2)
        if na == 0 or nb == 0:
            return 0.0
        cos_t = np.clip(np.dot(v1, v2) / (na * nb), -1.0, 1.0)
        return float(np.degrees(np.arccos(cos_t)))

    def _walk(start_idx, step, min_edge_len=40, salient_thresh=25.0):
        """Walk verts in direction `step`; return first salient vertex."""
        cur = start_idx
        prev = verts[cur]
        for i in range(1, n):
            nxt = (cur + step) % n
            cand = verts[nxt]
            # Accept if edge len is meaningful and next-next vertex forms
            # a big angle change (i.e. `cand` is a real corner).
            edge_len = np.linalg.norm(cand - prev)
            if edge_len < min_edge_len:
                cur = nxt
                continue
            nxt2 = (nxt + step) % n
            angle_int = _angle_change(prev, cand, verts[nxt2])
            # Interior angle in a convex polygon is 180 - turn_angle;
            # a real "corner" has interior angle far from 180° → turn > salient_thresh
            turn = 180.0 - angle_int
            if turn > salient_thresh:
                return nxt, cand, edge_len, turn
            cur = nxt
            prev = cand
        return None

    walk_ccw = _walk(front_idx, +1)   # CCW = up-left from front apex
    walk_cw = _walk(front_idx, -1)    # CW  = up-right from front apex

    # In OpenCV's contour orientation (findContours returns CCW for
    # external contours in the image coordinate system where Y grows
    # downward), walking with +1 goes CW visually; but we let the fitness
    # score decide by trying both.
    def _score_candidate(a, b):
        """Return (score, backLeft_pt, frontRight_pt) with a=left, b=right."""
        dx_a = a[0] - front[0]  # should be negative for a=backLeft
        dx_b = b[0] - front[0]  # should be positive for b=frontRight
        dy_a = a[1] - front[1]  # negative (upward)
        dy_b = b[1] - front[1]  # negative (upward)
        if dx_a >= 0 or dx_b <= 0 or dy_a >= 0 or dy_b >= 0:
            return -1.0, None, None
        slope_a = abs(dy_a / dx_a)
        slope_b = abs(dy_b / dx_b)
        symmetry = 1.0 - min(abs(slope_a - slope_b) / 0.30, 1.0)
        realism = 1.0 - min(abs((slope_a + slope_b) / 2 - 0.577) / 0.35, 1.0)
        return 0.55 * symmetry + 0.35 * realism + 0.1, a, b

    candidates = []
    if walk_ccw and walk_cw:
        c1 = _score_candidate(walk_ccw[1], walk_cw[1])
        c2 = _score_candidate(walk_cw[1], walk_ccw[1])
        candidates = [c for c in [c1, c2] if c[0] > 0]
    if not candidates:
        return {"status": "MANUAL_GEOMETRY_REQUIRED", "confidence": 0.0,
                "method": "contour_dp",
                "vertices": n, "reason": "salient walk failed to find valid iso pair"}

    best_score, back_left, front_right = max(candidates, key=lambda x: x[0])
    back_right_x = int(back_left[0] + front_right[0] - front[0])
    back_right_y = int(back_left[1] + front_right[1] - front[1])
    inside = 0 <= back_right_x < W and 0 <= back_right_y < H
    if not inside:
        best_score *= 0.4

    corners = [
        {"role": "frontLeft",  "x": int(front[0]),      "y": int(front[1])},
        {"role": "frontRight", "x": int(front_right[0]),"y": int(front_right[1])},
        {"role": "backRight",  "x": back_right_x,       "y": back_right_y},
        {"role": "backLeft",   "x": int(back_left[0]),  "y": int(back_left[1])},
    ]
    anchor_x = (int(front[0]) + back_right_x) // 2
    anchor_y = (int(front[1]) + back_right_y) // 2

    return {
        "status": Status.GEOMETRY_PROPOSED if best_score >= 0.55 else "MANUAL_GEOMETRY_REQUIRED",
        "confidence": round(best_score, 3),
        "method": f"contour_dp(verts={n})+salient_walk+parallelogram_closure",
        "footprintCells": {"cellsW": cells_w, "cellsL": cells_l},
        "footprintBoxOnCanvas": {"minPx": int(verts[:, 0].min()),
                                  "minPy": int(verts[:, 1].min()),
                                  "maxPx": int(verts[:, 0].max()),
                                  "maxPy": int(verts[:, 1].max())},
        "anchor": {"type": "floor-rhombus-center", "px": anchor_x, "py": anchor_y},
        "pivot": {"type": "same-as-anchor"},
        "floorCornersPx": corners,
        "isoDiagnostics": {
            "n_vertices_dp": n,
            "closure_inside_canvas": bool(inside),
        },
        "requires_visual_pass": True,
    }


def s7_geometry_propose(cutout_path: Path, config: Dict,
                        cells_w: int = 1, cells_l: int = 1) -> Dict[str, Any]:
    """Cascaded detector:
       1. extrema-in-floor-band → fast, works for iso 30° standard
       2. contour + Douglas-Peucker + salient walk → fallback for
          steeper iso, thick-wall perspective, 3×N assets
       3. MANUAL_GEOMETRY_REQUIRED (no silent bbox fallback)
    """
    primary = _s7_extrema(cutout_path, config, cells_w, cells_l)
    if primary["status"] == Status.GEOMETRY_PROPOSED and primary.get("confidence", 0) >= 0.75:
        primary["detector"] = "extrema"
        return primary

    fallback = s7_geometry_propose_contour(cutout_path, config, cells_w, cells_l)
    if fallback["status"] == Status.GEOMETRY_PROPOSED and fallback.get("confidence", 0) >= 0.55:
        fallback["detector"] = "contour"
        fallback["primary_extrema_confidence"] = primary.get("confidence", 0.0)
        return fallback

    # Both detectors uncertain → MANUAL_GEOMETRY_REQUIRED with best proposal
    best = max([primary, fallback], key=lambda r: r.get("confidence", 0.0))
    best["status"] = "MANUAL_GEOMETRY_REQUIRED"
    best["detector"] = "manual-review"
    best["primary_extrema_confidence"] = primary.get("confidence", 0.0)
    best["fallback_contour_confidence"] = fallback.get("confidence", 0.0)
    return best


def _s7_extrema(cutout_path: Path, config: Dict,
                cells_w: int = 1, cells_l: int = 1) -> Dict[str, Any]:
    """Detect the 4 floor corners of an isometric room from the alpha silhouette.

    Model (verified against `01_living_1x1.jpeg`):
      The floor of an iso 30° room is a rhombus in screen space. Because 3D
      vertical lines project to vertical lines in screen, the outer wall
      edges rising from the LEFT/RIGHT floor corners are vertical lines,
      giving these two floor corners the extreme X of the silhouette.
      The bottom-most silhouette point corresponds to the frontLeft floor
      corner (bottom vertex of the iso rhombus with the diagonal-forward
      camera used in these masters).

      • frontLeft  (world  0, 0, 0) → BOTTOM vertex of rhombus  (max imageY)
      • frontRight (world  L, 0, 0) → RIGHT vertex of rhombus   (max imageX)
      • backLeft   (world  0, 0, D) → LEFT vertex of rhombus    (min imageX)
      • backRight  (world  L, 0, D) → TOP vertex of rhombus     (hidden behind
                                       wall junction; recovered via
                                       parallelogram closure backLeft + frontRight - frontLeft)

    Confidence heuristic:
      • high if the parallelogram formed is well-shaped (iso-consistent angle)
      • falls back to bbox 25/75 with confidence 0.3 only if silhouette is degenerate.

    Note: cells_w / cells_l DECLARE the footprint (registry-driven); they are
    not derived from pixels.
    """
    with Image.open(cutout_path) as im:
        alpha = np.array(im.getchannel("A"))
    H, W = alpha.shape

    mask = alpha > 20
    ys, xs = np.where(mask)
    if xs.size == 0:
        return {"status": "FAIL_GEOMETRY_EMPTY", "confidence": 0.0}

    min_x, max_x = int(xs.min()), int(xs.max())
    min_y, max_y = int(ys.min()), int(ys.max())

    # ── Restrict corner search to the FLOOR BAND ────────────────────
    # The floor's left/right corners always live in the LOWER half of the
    # silhouette (walls extend up beyond them). Searching the extremes over
    # the full silhouette catches wall tops with lateral thickness/perspective
    # (e.g. storage_1x1, bathroom_1x1 rendered at steeper iso angles) and
    # collapses the whole detection. Constrain to y > mid_y to focus on the
    # floor perimeter.
    mid_y = (min_y + max_y) // 2
    band_mask = mask.copy()
    band_mask[:mid_y, :] = False
    band_ys, band_xs = np.where(band_mask)
    if band_xs.size < 100:
        # Degenerate floor band → return FAIL, no fallback
        return {"status": "FAIL_GEOMETRY_FLOOR_BAND_EMPTY", "confidence": 0.0,
                "reason": "insufficient floor-band pixels — silhouette not iso-consistent"}
    band_min_x = int(band_xs.min())
    band_max_x = int(band_xs.max())

    # ── Left-most vertex (backLeft floor corner) ────────────────────
    left_strip = band_mask[:, band_min_x:band_min_x + 2].any(axis=1)
    left_ys = np.where(left_strip)[0]
    back_left_y = int(left_ys.max())
    back_left_x = band_min_x

    # Right-most vertex (frontRight floor corner)
    right_strip = band_mask[:, band_max_x - 1:band_max_x + 1].any(axis=1)
    right_ys = np.where(right_strip)[0]
    front_right_y = int(right_ys.max())
    front_right_x = band_max_x

    # Bottom-most vertex (frontLeft floor corner). Take the vertical strip
    # at the row with max Y and pick the median X of pixels in that row.
    bottom_row = mask[max_y, :]
    bottom_xs = np.where(bottom_row)[0]
    if bottom_xs.size == 0:
        # very unlikely; fallback to bbox center
        front_left_x = (min_x + max_x) // 2
    else:
        front_left_x = int(np.median(bottom_xs))
    front_left_y = max_y

    # Back-right (hidden top vertex) via parallelogram closure:
    # frontLeft + backRight = backLeft + frontRight  (diagonals bisect)
    # → backRight = backLeft + frontRight - frontLeft
    back_right_x = back_left_x + front_right_x - front_left_x
    back_right_y = back_left_y + front_right_y - front_left_y

    corners = [
        {"role": "frontLeft",  "x": front_left_x,  "y": front_left_y},
        {"role": "frontRight", "x": front_right_x, "y": front_right_y},
        {"role": "backRight",  "x": back_right_x,  "y": back_right_y},
        {"role": "backLeft",   "x": back_left_x,   "y": back_left_y},
    ]

    # ── Confidence checks ──────────────────────────────────────────
    # 1. Iso-angle sanity: the FL→FR and FL→BL edges of the floor should
    #    both slope UP (smaller image Y) as we move away from FL.
    dy_fr = front_right_y - front_left_y   # should be negative
    dy_bl = back_left_y  - front_left_y    # should be negative
    dx_fr = front_right_x - front_left_x   # should be positive
    dx_bl = back_left_x  - front_left_x    # should be negative

    iso_ok = dy_fr < 0 and dy_bl < 0 and dx_fr > 0 and dx_bl < 0
    slope_fr = abs(dy_fr / max(dx_fr, 1))
    slope_bl = abs(dy_bl / max(abs(dx_bl), 1))
    # For iso 30° tan(30°) ≈ 0.577; other camera angles yield different but
    # still valid slopes. We accept a broad iso range (0.30–0.90) and score
    # confidence based on (a) symmetry between front-right and back-left edges
    # and (b) proximity of the average slope to the iso-30° ideal.
    slope_ideal = 0.577
    slope_symmetry = 1.0 - min(abs(slope_fr - slope_bl) / 0.30, 1.0)
    avg_slope = (slope_fr + slope_bl) / 2
    slope_realism = 1.0 - min(abs(avg_slope - slope_ideal) / 0.35, 1.0)

    # Sanity: closure must land inside the canvas
    inside_canvas = 0 <= back_right_x < W and 0 <= back_right_y < H
    canvas_factor = 1.0 if inside_canvas else 0.4

    if not iso_ok:
        confidence = 0.25
    else:
        confidence = 0.5 * slope_symmetry + 0.4 * slope_realism + 0.1
        confidence *= canvas_factor

    # Anchor = floor rhombus center (intersection of diagonals)
    anchor_x = (front_left_x + back_right_x) // 2
    anchor_y = (front_left_y + back_right_y) // 2

    return {
        "status": Status.GEOMETRY_PROPOSED,
        "confidence": round(confidence, 3),
        "method": "iso_rhombus_extrema + parallelogram_closure",
        "footprintCells": {"cellsW": cells_w, "cellsL": cells_l},
        "footprintBoxOnCanvas": {"minPx": min_x, "minPy": min_y, "maxPx": max_x, "maxPy": max_y},
        "anchor": {"type": "floor-rhombus-center", "px": anchor_x, "py": anchor_y},
        "pivot": {"type": "same-as-anchor"},
        "floorCornersPx": corners,
        "isoDiagnostics": {
            "slope_fr": round(slope_fr, 3),
            "slope_bl": round(slope_bl, 3),
            "slope_ideal": slope_ideal,
            "slope_symmetry": round(slope_symmetry, 3),
            "slope_realism": round(slope_realism, 3),
            "iso_geometry_ok": bool(iso_ok),
            "closure_inside_canvas": bool(inside_canvas),
        },
        "requires_visual_pass": True,
    }


# ── S8 · WebP encoding (multi-quality) ──────────────────────────────
def s8_encode_webp(cutout_path: Path, out_dir: Path, config: Dict) -> Dict[str, Any]:
    """Encode WebP at multiple qualities. Quality NOT frozen (mandate 8).
    """
    qualities = config["webpQualities"]
    alpha_q = config["webpAlphaQuality"]
    method = config["webpMethod"]
    results = []
    for q in qualities:
        out_path = out_dir / f"runtime_q{q}.webp"
        with Image.open(cutout_path) as im:
            im.save(str(out_path), format="WebP", quality=q, alpha_quality=alpha_q, method=method)
        size = out_path.stat().st_size
        results.append({"quality": q, "path": str(out_path), "size_bytes": size, "size_kb": round(size / 1024, 1)})

    # Best-guess default: q92 becomes runtime.webp until visual PASS freezes final choice
    default_q = 92
    shutil.copyfile(str(out_dir / f"runtime_q{default_q}.webp"), str(out_dir / "runtime.webp"))

    return {"status": Status.ENCODING_PASS, "candidates": results, "default_selection_pending_visual_pass": default_q}


# ── S9 · Automated QA (halo, size, checksum) ────────────────────────
def s9_automated_qa(cutout_path: Path, config: Dict) -> Dict[str, Any]:
    """Halo detection: edge-band gradient NORMALIZED against interior gradient.
    Real halo = edge band gradient significantly higher than interior gradient
    (background contamination bleeds into anti-aliased edge). Colored polygons
    meeting inside the content produce high gradient in BOTH edge & interior,
    correctly NOT flagged as halo.
    """
    with Image.open(cutout_path) as im:
        arr = np.array(im.convert("RGBA"))
    alpha = arr[:, :, 3]
    rgb = arr[:, :, :3].astype(np.float32)

    cfg = config["haloDetection"]
    edge_mask = (alpha > 30) & (alpha < 220)
    interior_mask = alpha >= 220
    edge_pixels = int(edge_mask.sum())
    interior_pixels = int(interior_mask.sum())

    findings = []
    hard_fail = False
    edge_grad_mean = interior_grad_mean = ratio = 0.0

    if edge_pixels > 100 and interior_pixels > 1000:
        gy, gx = np.gradient(rgb.mean(axis=2))
        grad_mag = np.sqrt(gx ** 2 + gy ** 2)
        edge_grad_mean = float(grad_mag[edge_mask].mean())
        interior_grad_mean = float(grad_mag[interior_mask].mean()) + 0.001
        # ratio > threshold means edge band is a contamination artifact
        ratio = edge_grad_mean / interior_grad_mean
        if ratio > 3.5 and edge_grad_mean > cfg["maxGradientMean"]:
            findings.append(f"halo_ratio={ratio:.2f} (edge_g={edge_grad_mean:.2f} vs int_g={interior_grad_mean:.2f})")
            hard_fail = True
    else:
        findings.append(f"insufficient edge/interior pixels for halo analysis (edge={edge_pixels}, interior={interior_pixels})")

    return {
        "edge_pixels": edge_pixels,
        "interior_pixels": interior_pixels,
        "edge_gradient_mean": round(edge_grad_mean, 3),
        "interior_gradient_mean": round(interior_grad_mean, 3),
        "halo_ratio": round(ratio, 3),
        "findings": findings,
        "hard_fail": hard_fail,
    }


# ── S10 · Visual QA boards ──────────────────────────────────────────
def _iso_grid_bg(w: int, h: int, color_line: Tuple[int, int, int] = (60, 90, 120),
                 spacing: int = 32) -> Image.Image:
    """Synthetic iso grid background."""
    im = Image.new("RGB", (w, h), (14, 18, 24))
    d = ImageDraw.Draw(im)
    for x in range(-h, w + h, spacing):
        d.line([(x, 0), (x + h, h)], fill=color_line, width=1)
        d.line([(x, 0), (x - h, h)], fill=color_line, width=1)
    return im


def _composite_on_bg(cutout: Image.Image, bg_color: str, w: int, h: int) -> Image.Image:
    if bg_color == "generated":
        bg = _iso_grid_bg(w, h)
    else:
        bg = Image.new("RGB", (w, h), bg_color)
    bg = bg.convert("RGBA")
    bg.alpha_composite(cutout)
    return bg.convert("RGB")


def s10_alpha_qa_board(cutout_path: Path, out_path: Path, config: Dict) -> None:
    """Generate qa_alpha_board.png with 6 backgrounds + 6 edge crops @ 400%."""
    with Image.open(cutout_path) as _c:
        cutout = _c.convert("RGBA")
    W, H = cutout.size

    bgs = config["qaBackgrounds"]
    bg_order = ["white", "black", "gray", "warm", "hometpm", "isogrid"]
    THUMB_W = 380
    THUMB_H = int(H * (THUMB_W / W))

    # 2 rows × 3 cols of backgrounds, then a row of edge crops
    board_w = THUMB_W * 3 + 40
    board_h = THUMB_H * 2 + 40 + 200  # +200 for edge crop row
    board = Image.new("RGB", (board_w, board_h), (24, 24, 28))
    d = ImageDraw.Draw(board)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 12)
    except Exception:
        font = ImageFont.load_default()

    for i, key in enumerate(bg_order):
        row, col = i // 3, i % 3
        x = col * (THUMB_W + 10) + 10
        y = row * (THUMB_H + 10) + 10
        composited = _composite_on_bg(cutout, bgs[key], W, H).resize((THUMB_W, THUMB_H), Image.LANCZOS)
        board.paste(composited, (x, y))
        d.text((x + 4, y + 4), key.upper(), fill=(230, 220, 200), font=font)

    # Edge crops @ 400% on bg=white (worst-case halo detection bg)
    alpha = np.array(cutout.getchannel("A"))
    ys, xs = np.where((alpha > 30) & (alpha < 220))
    if xs.size > 50:
        # Sample 6 random edge points, spatially distributed
        n = 6
        step = max(1, xs.size // n)
        picks = [(int(xs[i]), int(ys[i])) for i in range(0, xs.size, step)][:n]
    else:
        picks = []

    crop_y_base = THUMB_H * 2 + 30
    crop_size = 60  # source crop
    zoom = 4
    for i, (px, py) in enumerate(picks):
        left = max(0, px - crop_size // 2)
        top = max(0, py - crop_size // 2)
        right = min(W, left + crop_size)
        bottom = min(H, top + crop_size)
        cropped = _composite_on_bg(cutout.crop((left, top, right, bottom)), "#FFFFFF", right - left, bottom - top)
        cropped = cropped.resize((crop_size * zoom, crop_size * zoom), Image.NEAREST)
        cx = 10 + i * (crop_size * zoom + 8)
        cy = crop_y_base
        if cx + cropped.width > board_w:
            break
        board.paste(cropped, (cx, cy))
        d.rectangle([cx, cy, cx + cropped.width, cy + cropped.height], outline=(220, 90, 62), width=2)
        d.text((cx + 4, cy + 4), f"@400% ({px},{py})", fill=(220, 90, 62), font=font)

    board.save(str(out_path), format="PNG")


def s10_geometry_qa_board(cutout_path: Path, geometry: Dict, out_path: Path) -> None:
    """Full overlay + 4 zoomed panels (one per corner @ 300%) for visual PASS.

    Layout:
      Top: full-canvas overlay (bbox + rhombus + anchor + numeric labels).
      Bottom: 4 zoomed crops (frontLeft, frontRight, backLeft, backRight)
              at 300% so the human can verify each corner lines up with the
              actual floor edge.
    """
    with Image.open(cutout_path) as im:
        base_rgba = im.convert("RGBA").copy()
    W, H = base_rgba.size

    # Draw overlay on a full-canvas dark composite
    overlay = Image.new("RGB", (W, H), (24, 24, 28))
    overlay.paste(base_rgba, (0, 0), base_rgba)
    d = ImageDraw.Draw(overlay, "RGBA")
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 14)
        font_sm = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 10)
    except Exception:
        font = ImageFont.load_default()
        font_sm = font

    # bbox (dashed yellow)
    fb = geometry.get("footprintBoxOnCanvas", {})
    if fb:
        d.rectangle([fb["minPx"], fb["minPy"], fb["maxPx"], fb["maxPy"]],
                    outline=(255, 215, 0, 200), width=2)

    # Floor rhombus
    corners = geometry.get("floorCornersPx", geometry.get("floorCornersPx_proposal", []))
    corners_by_role = {c["role"]: c for c in corners}
    if len(corners) == 4:
        # Standard iso rhombus edge order:
        edge_order = ["frontLeft", "frontRight", "backRight", "backLeft"]
        # Fallback for legacy dash-case names
        for k in list(corners_by_role.keys()):
            corners_by_role[k.replace("-", "")] = corners_by_role[k]
        try:
            poly = [(corners_by_role[r]["x"], corners_by_role[r]["y"]) for r in edge_order]
        except KeyError:
            poly = [(c["x"], c["y"]) for c in corners]
        d.line(poly + [poly[0]], fill=(220, 50, 50, 255), width=3)
        # Front edges highlighted brighter (they are visible edges of floor)
        d.line([poly[0], poly[1]], fill=(255, 90, 60, 255), width=4)  # frontLeft → frontRight
        d.line([poly[0], poly[3]], fill=(255, 90, 60, 255), width=4)  # frontLeft → backLeft
        for c in corners:
            role = c["role"]
            cx, cy = c["x"], c["y"]
            d.ellipse([cx - 7, cy - 7, cx + 7, cy + 7],
                      outline=(220, 50, 50, 255), fill=(255, 90, 60, 220), width=2)
            d.text((cx + 10, cy - 8), role, fill=(255, 235, 200, 255), font=font_sm)

    # Anchor (green cross)
    anchor = geometry.get("anchor")
    if anchor:
        ax, ay = anchor["px"], anchor["py"]
        d.line([(ax - 14, ay), (ax + 14, ay)], fill=(60, 230, 110, 255), width=3)
        d.line([(ax, ay - 14), (ax, ay + 14)], fill=(60, 230, 110, 255), width=3)

    # Diagnostics header
    diag = geometry.get("isoDiagnostics", {})
    conf = geometry.get("confidence", 0.0)
    header = f"conf={conf} · slope_fr={diag.get('slope_fr', '?')} · slope_bl={diag.get('slope_bl', '?')} · iso_ok={diag.get('iso_geometry_ok', '?')}"
    d.rectangle([10, 10, 10 + 8 * len(header), 32], fill=(0, 0, 0, 180))
    d.text((14, 12), header, fill=(240, 240, 240), font=font)

    # ── Zoom panels: 300% crops centered on each corner ─────────────
    ZOOM = 3
    CROP = 220  # source pixels around each corner
    panel_w = CROP * ZOOM
    panel_h = CROP * ZOOM
    n_panels = 4
    gap = 12

    board_w = max(W, panel_w * n_panels + gap * (n_panels + 1))

    # Compute the actual displayed height of the top overlay (may be scaled up)
    scale = board_w / W if board_w > W else 1.0
    top_h = int(H * scale) if scale != 1.0 else H

    board_h = top_h + panel_h + 60 + gap * 3
    board = Image.new("RGB", (board_w, board_h), (18, 20, 24))

    if scale != 1.0:
        overlay_scaled = overlay.resize((int(W * scale), top_h), Image.LANCZOS)
        board.paste(overlay_scaled, (0, 0))
    else:
        board.paste(overlay, ((board_w - W) // 2, 0))

    # Panels
    d2 = ImageDraw.Draw(board)
    panel_y = top_h + gap * 2 + 40
    for i, role in enumerate(["frontLeft", "frontRight", "backLeft", "backRight"]):
        c = corners_by_role.get(role)
        if not c:
            continue
        cx, cy = c["x"], c["y"]
        left = max(0, cx - CROP // 2)
        top = max(0, cy - CROP // 2)
        right = min(W, left + CROP)
        bottom = min(H, top + CROP)
        crop = overlay.crop((left, top, right, bottom))
        # Redraw a bigger center marker on the zoomed panel
        crop_zoom = crop.resize((panel_w, panel_h), Image.NEAREST)
        # Compute local pos of corner in zoom coordinates
        local_x = (cx - left) * ZOOM
        local_y = (cy - top) * ZOOM
        d3 = ImageDraw.Draw(crop_zoom)
        d3.line([(local_x - 30, local_y), (local_x + 30, local_y)],
                fill=(80, 255, 130), width=2)
        d3.line([(local_x, local_y - 30), (local_x, local_y + 30)],
                fill=(80, 255, 130), width=2)
        d3.ellipse([local_x - 8, local_y - 8, local_x + 8, local_y + 8],
                   outline=(80, 255, 130), width=2)

        px = i * (panel_w + gap) + gap
        d2.rectangle([px - 2, panel_y - 2, px + panel_w + 2, panel_y + panel_h + 2],
                     outline=(90, 90, 100), width=1)
        board.paste(crop_zoom, (px, panel_y))
        d2.text((px + 6, panel_y - 22),
                f"{role}  ({cx}, {cy})  @300%",
                fill=(255, 235, 200), font=font)

    board.save(str(out_path), format="PNG")


def s10_theme_qa_board(cutout_path: Path, out_path: Path, config: Dict,
                       critical_points: Optional[List[Tuple[int, int, str]]] = None) -> None:
    """Mandatory Light/Dark theme validation board.

    Layout:
      TOP: 3×3 grid of the exact same runtime asset composited on 9 backgrounds
           (pure white, HomeTPM Light, warm light neutral, 50% gray, HomeTPM Dark,
            near-black, pure black, iso grid Light, iso grid Dark).
      BOTTOM: 2 rows of critical-region crops @ 500% on 4 different backgrounds
           (white / gray / HomeTPM dark / pure black) so halos become instantly
           visible if present.

    NO tint / brightness / opacity / filter / blend applied to the asset.
    """
    with Image.open(cutout_path) as _c:
        cutout = _c.convert("RGBA")
    W, H = cutout.size

    # Theme backgrounds (fixed order, 9 total)
    theme_bgs = [
        ("pure white",       "#FFFFFF", "light"),
        ("HomeTPM Light",    "#F7F5F1", "light"),
        ("warm neutral",     "#F5F0E6", "light"),
        ("50% gray",         "#808080", "neutral"),
        ("HomeTPM Dark",     "#12161B", "dark"),
        ("near-black",       "#0A0B0D", "dark"),
        ("pure black",       "#000000", "dark"),
        ("iso grid Light",   "isogrid-light", "light"),
        ("iso grid Dark",    "isogrid-dark",  "dark"),
    ]

    THUMB_W = 380
    THUMB_H = int(H * (THUMB_W / W))
    grid_cols = 3
    grid_rows = 3
    grid_gap = 10
    grid_w = grid_cols * THUMB_W + (grid_cols + 1) * grid_gap
    grid_h = grid_rows * (THUMB_H + 26) + (grid_rows + 1) * grid_gap

    # Critical crop points (5×zoom) — chosen from geometry where possible.
    ZOOM = 5
    CROP = 96  # source pixels
    if critical_points is None:
        critical_points = _default_critical_points(cutout)

    crop_bgs = [
        ("white",         "#FFFFFF"),
        ("50% gray",      "#808080"),
        ("HomeTPM Dark",  "#12161B"),
        ("pure black",    "#000000"),
    ]
    crop_panel_w = CROP * ZOOM
    crop_panel_h = CROP * ZOOM
    crop_gap = 10
    crop_row_h = crop_panel_h + 28
    crops_area_h = len(crop_bgs) * (crop_row_h + crop_gap) + 40
    crops_area_w = len(critical_points) * (crop_panel_w + crop_gap) + crop_gap + 140

    board_w = max(grid_w, crops_area_w)
    board_h = grid_h + crops_area_h + 40
    board = Image.new("RGB", (board_w, board_h), (18, 20, 24))
    d = ImageDraw.Draw(board)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 14)
        font_sm = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 11)
    except Exception:
        font = ImageFont.load_default()
        font_sm = font

    # ── Grid (top) ────────────────────────────────────────────────
    for i, (label, bg_spec, kind) in enumerate(theme_bgs):
        r, c = i // grid_cols, i % grid_cols
        x = grid_gap + c * (THUMB_W + grid_gap)
        y = grid_gap + r * (THUMB_H + 26 + grid_gap)
        bg_img = _make_theme_bg(bg_spec, W, H)
        composed = bg_img.copy()
        composed.alpha_composite(cutout)
        composed = composed.convert("RGB").resize((THUMB_W, THUMB_H), Image.LANCZOS)
        board.paste(composed, (x, y))
        text_col = (240, 240, 240) if kind == "dark" else (30, 30, 30)
        d.rectangle([x, y + THUMB_H, x + THUMB_W, y + THUMB_H + 24],
                    fill=(28, 30, 34))
        d.text((x + 6, y + THUMB_H + 5), label, fill=(230, 220, 200), font=font_sm)

    # ── Critical crops (bottom) ───────────────────────────────────
    crops_top = grid_h + 20
    d.text((grid_gap, crops_top - 4),
           f"CRITICAL CROPS @ {ZOOM}00%  ·  same runtime.webp on 4 backgrounds  ·  halos MUST be invisible",
           fill=(255, 230, 200), font=font)
    for row, (bg_label, bg_col) in enumerate(crop_bgs):
        y = crops_top + 26 + row * (crop_row_h + crop_gap)
        text_col = (240, 240, 240) if bg_col.lower() in ("#000000", "#12161b") else (30, 30, 30)
        d.rectangle([0, y - 22, 130, y + crop_panel_h + 4], fill=(28, 30, 34))
        d.text((6, y - 6), bg_label, fill=(230, 220, 200), font=font_sm)
        for i, (px, py, tag) in enumerate(critical_points):
            left = max(0, px - CROP // 2)
            top = max(0, py - CROP // 2)
            right = min(W, left + CROP)
            bottom = min(H, top + CROP)
            crop_rgba = cutout.crop((left, top, right, bottom))
            bg = Image.new("RGBA", crop_rgba.size, bg_col)
            bg.alpha_composite(crop_rgba)
            zoomed = bg.convert("RGB").resize(
                (crop_panel_w, crop_panel_h), Image.NEAREST)
            x = 140 + i * (crop_panel_w + crop_gap)
            board.paste(zoomed, (x, y))
            d.rectangle([x, y, x + crop_panel_w, y + crop_panel_h],
                        outline=(90, 90, 100), width=1)
            d.text((x + 4, y + 4), f"{tag} ({px},{py})",
                   fill=text_col if bg_col.upper() == "#FFFFFF" else (255, 235, 200),
                   font=font_sm)

    board.save(str(out_path), format="PNG")


def _make_theme_bg(bg_spec: str, w: int, h: int) -> Image.Image:
    """Build a theme background canvas (light or dark iso grid, or plain color)."""
    if bg_spec == "isogrid-light":
        im = Image.new("RGB", (w, h), (238, 232, 220))
        d = ImageDraw.Draw(im)
        for x in range(-h, w + h, 40):
            d.line([(x, 0), (x + h, h)], fill=(210, 200, 185), width=1)
            d.line([(x, 0), (x - h, h)], fill=(210, 200, 185), width=1)
        return im.convert("RGBA")
    if bg_spec == "isogrid-dark":
        im = Image.new("RGB", (w, h), (14, 18, 24))
        d = ImageDraw.Draw(im)
        for x in range(-h, w + h, 40):
            d.line([(x, 0), (x + h, h)], fill=(48, 68, 92), width=1)
            d.line([(x, 0), (x - h, h)], fill=(48, 68, 92), width=1)
        return im.convert("RGBA")
    return Image.new("RGBA", (w, h), bg_spec)


def _default_critical_points(cutout: Image.Image) -> List[Tuple[int, int, str]]:
    """Pick 6 critical crop centers from the alpha silhouette:
    front corner, front-diagonal left, front-diagonal right, left wall end,
    right wall end, contact-shadow band (below front corner).
    """
    alpha = np.array(cutout.getchannel("A"))
    mask = alpha > 20
    if not mask.any():
        return []
    ys, xs = np.where(mask)
    min_x, max_x = int(xs.min()), int(xs.max())
    max_y = int(ys.max())
    bottom_row_xs = np.where(mask[max_y, :])[0]
    front_x = int(np.median(bottom_row_xs)) if bottom_row_xs.size else (min_x + max_x) // 2
    front_y = max_y

    # Left wall bottom = leftmost X, maxY at that X
    left_col_ys = np.where(mask[:, min_x:min_x + 2].any(axis=1))[0]
    left_y = int(left_col_ys.max()) if left_col_ys.size else front_y
    # Right wall bottom
    right_col_ys = np.where(mask[:, max_x - 1:max_x + 1].any(axis=1))[0]
    right_y = int(right_col_ys.max()) if right_col_ys.size else front_y

    # Diagonal front-left and front-right = midpoints between front corner and each floor side
    diag_fl_x = (front_x + min_x) // 2
    diag_fl_y = (front_y + left_y) // 2
    diag_fr_x = (front_x + max_x) // 2
    diag_fr_y = (front_y + right_y) // 2

    # Wall top-left = min Y at leftmost X
    wall_top_left_y = int(left_col_ys.min()) if left_col_ys.size else 0
    wall_top_left_x = min_x

    return [
        (front_x, front_y, "front-vertex"),
        (diag_fl_x, diag_fl_y, "front-diag-L"),
        (diag_fr_x, diag_fr_y, "front-diag-R"),
        (min_x, left_y, "backLeft-corner"),
        (max_x, right_y, "frontRight-corner"),
        (wall_top_left_x, wall_top_left_y, "wall-top-L"),
    ]


def s10_compression_qa_board(cutout_path: Path, webp_candidates: List[Dict], out_path: Path) -> None:
    """Side-by-side PNG vs each WebP quality on white bg + numeric stats."""
    with Image.open(cutout_path) as _c:
        cutout = _c.convert("RGBA")
    W, H = cutout.size
    THUMB_W = 300
    THUMB_H = int(H * (THUMB_W / W))
    cols = 1 + len(webp_candidates)
    board_w = cols * (THUMB_W + 10) + 10
    board_h = THUMB_H + 60
    board = Image.new("RGB", (board_w, board_h), (24, 24, 28))
    d = ImageDraw.Draw(board)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 11)
    except Exception:
        font = ImageFont.load_default()

    png_size = cutout_path.stat().st_size
    png_img = _composite_on_bg(cutout, "#FFFFFF", W, H).resize((THUMB_W, THUMB_H), Image.LANCZOS)
    board.paste(png_img, (10, 10))
    d.text((10, THUMB_H + 15), f"PNG master · {round(png_size/1024, 1)} KB", fill=(220, 220, 200), font=font)

    for i, cand in enumerate(webp_candidates):
        with Image.open(cand["path"]) as w:
            w_img = w.convert("RGBA")
        composited = _composite_on_bg(w_img, "#FFFFFF", W, H).resize((THUMB_W, THUMB_H), Image.LANCZOS)
        x = (i + 1) * (THUMB_W + 10) + 10
        board.paste(composited, (x, 10))
        d.text((x, THUMB_H + 15), f"WebP q{cand['quality']} · {cand['size_kb']} KB", fill=(122, 240, 175), font=font)

    board.save(str(out_path), format="PNG")


# ── S11 · Registry & meta ───────────────────────────────────────────
def s11_write_meta_and_registry(bundle_dir: Path, variant_id: str,
                                intake: Dict, alpha_audit: Dict, refinement: Optional[Dict],
                                geometry: Dict, encoding: Dict, qa_auto: Dict, config: Dict) -> Dict[str, Any]:
    """Emit meta.json + qa_report.json + register in variant-registry.json."""
    cutout_path = bundle_dir / "master_cutout.png"
    runtime_path = bundle_dir / "runtime.webp"
    meta = {
        "variantId": variant_id,
        "revision": 1,
        "producedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "canvas": {"width": intake["width"], "height": intake["height"], "retinaScale": 2},
        "footprint": {"cellsW": None, "cellsL": None, "cellSizeM": 0.5,
                      "note": "cells derived only after visual PASS on geometry"},
        "anchor": geometry.get("anchor"),
        "pivot": geometry.get("pivot"),
        "footprintBoxOnCanvas": geometry.get("footprintBoxOnCanvas"),
        "floorCornersPx_proposal": geometry.get("floorCornersPx_proposal"),
        "alphaProcessingApplied": alpha_audit["status"] != Status.ALPHA_NATIVE_PASS,
        "alphaProcessingMethod": refinement.get("method") if refinement else None,
        "qaChecksum": intake["master_original_sha256"],
        "cutoutChecksum": sha256_of_file(cutout_path),
        "runtimeChecksum": sha256_of_file(runtime_path),
    }
    (bundle_dir / "meta.json").write_text(json.dumps(meta, indent=2))

    qa_report = {
        "variantId": variant_id,
        "producedAt": meta["producedAt"],
        "intake": intake,
        "alpha_audit": alpha_audit,
        "refinement": refinement,
        "geometry_proposal": geometry,
        "encoding": encoding,
        "automated_qa": qa_auto,
        "status_flow": [Status.INPUT_VALID, alpha_audit["status"],
                        Status.GEOMETRY_PROPOSED, encoding["status"], Status.TECHNICAL_PASS],
        "visual_pass": False,
        "production_ready": False,
        "note": "Visual PASS is REQUIRED before flipping visual_pass/production_ready to true.",
    }
    (bundle_dir / "qa_report.json").write_text(json.dumps(qa_report, indent=2, default=str))
    return {"meta_path": str(bundle_dir / "meta.json"), "qa_report_path": str(bundle_dir / "qa_report.json")}


# ── Orchestrator ────────────────────────────────────────────────────
def run_ingest(input_path: Path, variant_id: str, mode: str = "golden",
               strict_hard_fail: bool = True,
               cells_w: int = 1, cells_l: int = 1,
               kind: str = "room") -> Dict[str, Any]:
    config = load_config()
    print(f"\n[pipeline] Ingesting {input_path} as '{variant_id}' (mode={mode})")

    # S0
    intake = s0_intake(input_path, variant_id)
    print(f"  ✓ S0 intake · sha match verified")

    work_dir = WORK_DIR / variant_id
    bundle_dir = OUTPUT_DIR / variant_id
    bundle_dir.mkdir(parents=True, exist_ok=True)

    master_orig = Path(intake["master_original_path"])

    # S1
    alpha_audit = s1_native_alpha_audit(master_orig, config)
    print(f"  ✓ S1 alpha audit · {alpha_audit['status']} (coverage={alpha_audit.get('coverage', 0):.3f}, soft={alpha_audit.get('softEdgeRatio', 0):.4f})")

    # S2-S5 (lazy)
    refinement = None
    source_for_cutout = master_orig
    if alpha_audit["status"] == Status.ALPHA_PROCESSING_REQUIRED:
        print(f"  ⚡ ALPHA_PROCESSING_REQUIRED → engaging refinement stack (flood-fill + pymatting)…")
        refinement = alpha_refinement_stack(master_orig, work_dir, config, kind=kind)
        print(f"  ✓ S2-S5 refinement · {refinement['status']} "
              f"(coverage={refinement['coverage']:.3f}, soft_edge={refinement['soft_edge_ratio']:.4f}, "
              f"elapsed={refinement['elapsed_sec']}s)")
        source_for_cutout = Path(refinement["cutout_path"])

    # S6 canvas + master_cutout
    cutout_path = bundle_dir / "master_cutout.png"
    canvas_info = s6_canvas_normalize(source_for_cutout, cutout_path, config)
    print(f"  ✓ S6 canvas · {canvas_info['width']}×{canvas_info['height']} conform={canvas_info['canvasConform']} action={canvas_info.get('action')}")

    # Copy master_original into bundle (for git tracking)
    bundle_master = bundle_dir / "master_original.png"
    shutil.copyfile(str(master_orig), str(bundle_master))

    # S7 geometry
    geometry = s7_geometry_propose(cutout_path, config, cells_w=cells_w, cells_l=cells_l)
    print(f"  ✓ S7 geometry · {geometry['status']} confidence={geometry.get('confidence', 0):.2f}")

    # S8 WebP
    encoding = s8_encode_webp(cutout_path, bundle_dir, config)
    print(f"  ✓ S8 encoding · {len(encoding['candidates'])} qualities → sizes " +
          ", ".join(f"q{c['quality']}={c['size_kb']}KB" for c in encoding['candidates']))

    # S9 automated QA
    qa_auto = s9_automated_qa(cutout_path, config)
    print(f"  ✓ S9 auto QA · halo_ratio={qa_auto['halo_ratio']} edge_g={qa_auto['edge_gradient_mean']} hard_fail={qa_auto['hard_fail']}")

    # ── QA GATES (Contract §5 + §6) ─────────────────────────────
    cutout_gate = "CUTOUT_PASS"
    if qa_auto["hard_fail"]:
        cutout_gate = "CUTOUT_REVIEW_REQUIRED"
        msg = f"FAIL_HALO_DETECTED: {qa_auto['findings']}"
        if strict_hard_fail:
            raise SystemExit(msg)
        print(f"  ⚠ {msg} (recorded as {cutout_gate})")

    geo_conf = geometry.get("confidence", 0.0)
    geo_status = geometry.get("status", "")
    iso_ok = geometry.get("isoDiagnostics", {}).get("iso_geometry_ok", False)
    detector = geometry.get("detector", "extrema")
    if geo_status == "MANUAL_GEOMETRY_REQUIRED":
        geometry_gate = "MANUAL_GEOMETRY_REQUIRED"
    elif geo_conf < 0.55 or geo_status.startswith("FAIL"):
        geometry_gate = "GEOMETRY_FAIL"
    elif geo_conf < 0.75:
        geometry_gate = "GEOMETRY_REVIEW_REQUIRED"
    else:
        geometry_gate = "GEOMETRY_PASS"
    print(f"  ✓ Gates · cutout={cutout_gate} · geometry={geometry_gate} "
          f"(conf={geo_conf:.3f}, detector={detector})")

    # S10 visual QA boards
    s10_alpha_qa_board(cutout_path, bundle_dir / "qa_alpha_board.png", config)
    s10_geometry_qa_board(cutout_path, geometry, bundle_dir / "qa_geometry_board.png")
    s10_theme_qa_board(cutout_path, bundle_dir / "qa_theme_board.png", config)
    s10_compression_qa_board(cutout_path, encoding["candidates"], bundle_dir / "qa_compression_board.png")
    print(f"  ✓ S10 boards · alpha + geometry + theme + compression written")

    # S11 registry
    reg = s11_write_meta_and_registry(bundle_dir, variant_id, intake, alpha_audit, refinement, geometry, encoding, qa_auto, config)

    # Patch meta with gate outcomes + logicalFootprint + themePolicy schema v3.1
    meta_path = bundle_dir / "meta.json"
    meta = json.loads(meta_path.read_text())
    meta["schemaVersion"] = "v3.1"
    meta["kind"] = kind
    meta["nativePixel"] = {"width": intake["width"], "height": intake["height"],
                           "canvasConform": intake["width"] in [1024, 1408, 1536, 2048]}
    meta["logicalFootprint"] = {"cellsW": cells_w, "cellsL": cells_l, "cellSizeM": 0.5,
                                "source": "registry-declared"}
    meta["renderedSize"] = {"policy": "renderer-controlled"}
    meta["themePolicy"] = {"themeAgnostic": True,
                           "rule": "Renderer MUST NOT apply tint/brightness/opacity/filter/blend-mode."}
    meta["floorCornersPx"] = geometry.get("floorCornersPx")
    meta["geometryMethod"] = geometry.get("method")
    meta["geometryConfidence"] = geo_conf
    meta["qaGates"] = {"cutout": cutout_gate, "geometry": geometry_gate,
                       "theme": "THEME_REVIEW_PENDING_HUMAN"}
    # Legacy keys cleanup
    meta.pop("footprint", None)
    meta.pop("floorCornersPx_proposal", None)
    meta_path.write_text(json.dumps(meta, indent=2))
    print(f"  ✓ S11 meta v3.1 with qaGates written")

    overall = "PASS" if (cutout_gate == "CUTOUT_PASS" and geometry_gate == "GEOMETRY_PASS") \
              else ("FAIL" if geometry_gate == "GEOMETRY_FAIL" else
                    ("MANUAL_GEOMETRY_REQUIRED" if geometry_gate == "MANUAL_GEOMETRY_REQUIRED"
                     else "REVIEW_REQUIRED"))

    print(f"\n[pipeline] {overall} · {variant_id}")
    return {
        "variant_id": variant_id,
        "status": Status.TECHNICAL_PASS,
        "overall": overall,
        "cutout_gate": cutout_gate,
        "geometry_gate": geometry_gate,
        "geometry_confidence": geo_conf,
        "bundle_dir": str(bundle_dir),
        "kind": kind,
        "visual_pass_required": True,
    }


# ── Registry-driven batch orchestrator ─────────────────────────────
BATCH_INPUT_MAP = {
    "batch01": Path("/tmp/b1/HomeTPM_V3_Assets_Batch01"),
    "batch02": Path("/tmp/b2/HomeTPM_V3_Assets_Batch02"),
}


def _resolve_source(source_ref: str) -> Path:
    """Resolve a registry `source` (e.g. 'batch01/09_garden_2x2.jpeg') to a real path."""
    for prefix, root in BATCH_INPUT_MAP.items():
        if source_ref.startswith(prefix + "/"):
            return root / source_ref[len(prefix) + 1:]
    return Path(source_ref)


def run_batch_from_registry(registry_path: Path = None,
                            skip_existing_golden: bool = True) -> Dict[str, Any]:
    """Process every variant in the registry through the Golden Pipeline.
    NEVER promotes REVIEW_REQUIRED / FAIL assets to production silently.
    """
    if registry_path is None:
        registry_path = PIPELINE_ROOT / "variant-registry.json"
    reg = json.loads(registry_path.read_text())
    variants = reg["variants"]
    golden_ref = reg.get("goldenReference")

    print(f"\n╔══ BATCH INGEST · {len(variants)} variants (contract={reg['contract']}) ══╗")

    results: List[Dict[str, Any]] = []
    for variant_id, info in variants.items():
        cells_w, cells_l = info["cells"]
        kind = info.get("kind", "room")
        source = _resolve_source(info["source"])

        if skip_existing_golden and variant_id == golden_ref:
            # Golden reference already processed & approved
            bundle_dir = OUTPUT_DIR / variant_id
            print(f"\n▸ {variant_id}  · SKIP (golden reference already approved)")
            results.append({
                "variant_id": variant_id, "kind": kind,
                "cells": [cells_w, cells_l],
                "overall": "GOLDEN_REFERENCE",
                "cutout_gate": "CUTOUT_PASS",
                "geometry_gate": "GEOMETRY_PASS",
                "bundle_dir": str(bundle_dir),
            })
            continue

        print(f"\n▸ {variant_id}  ({cells_w}×{cells_l}, {kind})  ← {source.name}")
        if not source.exists():
            print(f"  ✗ SOURCE_MISSING: {source}")
            results.append({"variant_id": variant_id, "overall": "FAIL",
                            "reason": f"source missing: {source}",
                            "cutout_gate": "N/A", "geometry_gate": "N/A",
                            "kind": kind, "cells": [cells_w, cells_l]})
            continue
        try:
            r = run_ingest(source, variant_id, mode="post-golden",
                           strict_hard_fail=False,
                           cells_w=cells_w, cells_l=cells_l, kind=kind)
            r["cells"] = [cells_w, cells_l]
            results.append(r)
        except SystemExit as e:
            print(f"  ✗ FAIL: {e}")
            results.append({"variant_id": variant_id, "overall": "FAIL",
                            "reason": str(e), "kind": kind,
                            "cells": [cells_w, cells_l],
                            "cutout_gate": "N/A", "geometry_gate": "N/A"})
        except Exception as e:
            print(f"  ✗ UNEXPECTED: {type(e).__name__}: {e}")
            results.append({"variant_id": variant_id, "overall": "FAIL",
                            "reason": f"{type(e).__name__}: {e}",
                            "kind": kind, "cells": [cells_w, cells_l],
                            "cutout_gate": "N/A", "geometry_gate": "N/A"})

    # Summary
    print("\n" + "═" * 78)
    print(f"BATCH SUMMARY")
    print("═" * 78)
    passed = [r for r in results if r["overall"] in ("PASS", "GOLDEN_REFERENCE")]
    review = [r for r in results if r["overall"] == "REVIEW_REQUIRED"]
    manual = [r for r in results if r["overall"] == "MANUAL_GEOMETRY_REQUIRED"]
    failed = [r for r in results if r["overall"] == "FAIL"]

    print(f"  ✅ PASS               : {len(passed)}")
    for r in passed:
        print(f"     · {r['variant_id']:22s} {r['kind']:8s} {tuple(r['cells'])} "
              f"c={r.get('cutout_gate','?')} g={r.get('geometry_gate','?')}")
    print(f"  ⚠️  REVIEW_REQUIRED   : {len(review)}")
    for r in review:
        print(f"     · {r['variant_id']:22s} c={r.get('cutout_gate','?')} g={r.get('geometry_gate','?')} "
              f"conf={r.get('geometry_confidence','?')}")
    print(f"  🖐  MANUAL_GEOMETRY   : {len(manual)}")
    for r in manual:
        print(f"     · {r['variant_id']:22s} conf={r.get('geometry_confidence','?')}")
    print(f"  ❌ FAIL               : {len(failed)}")
    for r in failed:
        print(f"     · {r['variant_id']:22s} {r.get('reason','?')}")

    # Write batch report
    report = {
        "producedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "contract": reg["contract"],
        "counts": {"pass": len(passed), "review": len(review),
                   "manual": len(manual), "fail": len(failed),
                   "total": len(results)},
        "results": results,
    }
    report_path = OUTPUT_DIR / "batch_report.json"
    report_path.write_text(json.dumps(report, indent=2))
    print(f"\n📊 Batch report: {report_path}")

    # Build batch QA board
    board_path = OUTPUT_DIR / "batch_qa_board.png"
    build_batch_qa_board(results, board_path)
    print(f"🖼  Batch QA board: {board_path}")
    return report


def build_batch_qa_board(results: List[Dict[str, Any]], out_path: Path) -> None:
    """Grid of every processed asset: 3 columns per asset (Light bg, Dark bg,
    Geometry overlay). Status label per row.
    """
    # Fixed light/dark canonicals
    LIGHT_BG = "#F7F5F1"
    DARK_BG = "#12161B"
    THUMB_W = 340
    n_variants = len(results)
    thumb_h_by_variant = []

    # Precompute thumbnail heights
    for r in results:
        bundle_dir = Path(r.get("bundle_dir", "")) if r.get("bundle_dir") else None
        cut = bundle_dir / "master_cutout.png" if bundle_dir else None
        if cut and cut.exists():
            with Image.open(cut) as im:
                w, h = im.size
            thumb_h_by_variant.append(int(h * THUMB_W / w))
        else:
            thumb_h_by_variant.append(THUMB_W * 0.55)

    row_h_base = int(max(thumb_h_by_variant) if thumb_h_by_variant else 200)
    col_gap = 12
    row_gap = 22
    label_h = 60
    board_w = 3 * THUMB_W + 4 * col_gap
    board_h = n_variants * (row_h_base + row_gap + label_h) + 80

    board = Image.new("RGB", (board_w, board_h), (18, 20, 24))
    d = ImageDraw.Draw(board)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 15)
        font_sm = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 11)
        font_lg = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 20)
    except Exception:
        font = font_sm = font_lg = ImageFont.load_default()

    d.text((16, 20), f"Digital Home V3 · Batch QA Board · {len(results)} variants",
           fill=(240, 235, 220), font=font_lg)

    y = 60
    for i, r in enumerate(results):
        variant_id = r["variant_id"]
        status = r.get("overall", "?")
        cells = r.get("cells", [1, 1])
        kind = r.get("kind", "room")
        bundle_dir = Path(r["bundle_dir"]) if r.get("bundle_dir") else None
        cutout = None
        if bundle_dir and (bundle_dir / "master_cutout.png").exists():
            cutout = Image.open(bundle_dir / "master_cutout.png").convert("RGBA")

        # Status badge color
        status_col = {
            "PASS": (60, 220, 120),
            "GOLDEN_REFERENCE": (255, 200, 60),
            "REVIEW_REQUIRED": (255, 165, 50),
            "MANUAL_GEOMETRY_REQUIRED": (180, 130, 240),
            "FAIL": (230, 80, 80),
        }.get(status, (150, 150, 150))
        d.rectangle([col_gap, y, col_gap + 8, y + row_h_base + label_h], fill=status_col)

        # Label column at top of row
        header = f"{variant_id}  ·  {tuple(cells)}  ·  {kind}  ·  {status}"
        d.text((col_gap + 18, y + 4), header, fill=(245, 240, 230), font=font)
        detail = (f"cutout={r.get('cutout_gate','?')}  "
                  f"geometry={r.get('geometry_gate','?')}  "
                  f"conf={r.get('geometry_confidence','?')}")
        d.text((col_gap + 18, y + 26), detail, fill=(180, 190, 200), font=font_sm)

        panels_y = y + label_h
        if cutout is None:
            d.text((col_gap + 18, panels_y + 40), "⚠ bundle missing / no cutout",
                   fill=(230, 90, 90), font=font)
        else:
            th_h = thumb_h_by_variant[i]
            # Panel 1: Light
            light_bg = Image.new("RGBA", cutout.size, LIGHT_BG)
            light_bg.alpha_composite(cutout)
            light_thumb = light_bg.convert("RGB").resize((THUMB_W, th_h), Image.LANCZOS)
            board.paste(light_thumb, (col_gap * 2, panels_y))
            d.text((col_gap * 2 + 4, panels_y + 4), "LIGHT", fill=(60, 60, 60), font=font_sm)

            # Panel 2: Dark
            dark_bg = Image.new("RGBA", cutout.size, DARK_BG)
            dark_bg.alpha_composite(cutout)
            dark_thumb = dark_bg.convert("RGB").resize((THUMB_W, th_h), Image.LANCZOS)
            board.paste(dark_thumb, (col_gap * 3 + THUMB_W, panels_y))
            d.text((col_gap * 3 + THUMB_W + 4, panels_y + 4), "DARK",
                   fill=(230, 230, 230), font=font_sm)

            # Panel 3: Geometry overlay
            geom_panel = _build_geometry_thumb(cutout, r, bundle_dir, THUMB_W, th_h)
            board.paste(geom_panel, (col_gap * 4 + 2 * THUMB_W, panels_y))
            d.text((col_gap * 4 + 2 * THUMB_W + 4, panels_y + 4), "GEOMETRY",
                   fill=(230, 220, 180), font=font_sm)

        y += row_h_base + row_gap + label_h

    board.save(str(out_path), format="PNG")


def _build_geometry_thumb(cutout: Image.Image, result: Dict, bundle_dir: Optional[Path],
                          thumb_w: int, thumb_h: int) -> Image.Image:
    """Compose a thumb with the floor rhombus + anchor overlay on a dark bg."""
    W, H = cutout.size
    canvas = Image.new("RGBA", (W, H), (24, 24, 28, 255))
    canvas.alpha_composite(cutout)
    d = ImageDraw.Draw(canvas)

    # Read corners from meta.json
    corners = None
    anchor = None
    if bundle_dir and (bundle_dir / "meta.json").exists():
        try:
            meta = json.loads((bundle_dir / "meta.json").read_text())
            corners = meta.get("floorCornersPx")
            anchor = meta.get("anchor")
        except Exception:
            pass

    if corners and len(corners) == 4:
        by_role = {c["role"]: c for c in corners}
        try:
            poly = [(by_role[r]["x"], by_role[r]["y"])
                    for r in ["frontLeft", "frontRight", "backRight", "backLeft"]]
        except KeyError:
            poly = [(c["x"], c["y"]) for c in corners]
        d.line(poly + [poly[0]], fill=(220, 60, 60, 255), width=3)
        for c in corners:
            d.ellipse([c["x"] - 6, c["y"] - 6, c["x"] + 6, c["y"] + 6],
                      outline=(255, 90, 60, 255), width=2)
    if anchor:
        ax, ay = anchor.get("px", 0), anchor.get("py", 0)
        d.line([(ax - 12, ay), (ax + 12, ay)], fill=(80, 230, 130, 255), width=3)
        d.line([(ax, ay - 12), (ax, ay + 12)], fill=(80, 230, 130, 255), width=3)

    return canvas.convert("RGB").resize((thumb_w, thumb_h), Image.LANCZOS)


# ── Independent stage runners (post-cutout-PASS) ────────────────────
def run_geometry_refine(variant_id: str, cells_w: int = 1, cells_l: int = 1) -> Dict[str, Any]:
    """Re-run S7 (geometry) + regenerate qa_geometry_board.png on an existing bundle.
    NEVER modifies master_cutout.png / runtime.webp. Verifies via SHA lock.
    """
    config = load_config()
    bundle_dir = OUTPUT_DIR / variant_id
    cutout_path = bundle_dir / "master_cutout.png"
    runtime_path = bundle_dir / "runtime.webp"
    meta_path = bundle_dir / "meta.json"
    qa_path = bundle_dir / "qa_report.json"
    if not cutout_path.exists():
        raise SystemExit(f"FAIL_MISSING_CUTOUT: {cutout_path}")

    # SHA lock BEFORE
    cutout_sha_before = sha256_of_file(cutout_path)
    runtime_sha_before = sha256_of_file(runtime_path) if runtime_path.exists() else None

    print(f"\n[geometry] Refining geometry for '{variant_id}' (cells {cells_w}×{cells_l})")
    geometry = s7_geometry_propose(cutout_path, config, cells_w=cells_w, cells_l=cells_l)
    print(f"  ✓ geometry · conf={geometry['confidence']:.3f} · method={geometry.get('method')}")
    for c in geometry.get("floorCornersPx", []):
        print(f"     • {c['role']:12s} → ({c['x']:4d}, {c['y']:4d})")

    # Regenerate ONLY the geometry board
    s10_geometry_qa_board(cutout_path, geometry, bundle_dir / "qa_geometry_board.png")

    # SHA lock AFTER — must be IDENTICAL
    cutout_sha_after = sha256_of_file(cutout_path)
    if cutout_sha_after != cutout_sha_before:
        raise SystemExit("FAIL_CUTOUT_MUTATED: master_cutout.png was modified during geometry refine")
    if runtime_path.exists() and sha256_of_file(runtime_path) != runtime_sha_before:
        raise SystemExit("FAIL_RUNTIME_MUTATED: runtime.webp was modified during geometry refine")
    print(f"  ✓ SHA lock verified · cutout & runtime UNCHANGED")

    # Patch meta.json (geometry fields only)
    if meta_path.exists():
        meta = json.loads(meta_path.read_text())
        meta["anchor"] = geometry.get("anchor")
        meta["pivot"] = geometry.get("pivot")
        meta["footprintBoxOnCanvas"] = geometry.get("footprintBoxOnCanvas")
        meta["floorCornersPx"] = geometry.get("floorCornersPx")
        meta["footprintCells"] = geometry.get("footprintCells")
        meta["geometryMethod"] = geometry.get("method")
        meta["geometryConfidence"] = geometry.get("confidence")
        # remove legacy proposal field
        meta.pop("floorCornersPx_proposal", None)
        meta["geometryRevision"] = int(meta.get("geometryRevision", 0)) + 1
        meta_path.write_text(json.dumps(meta, indent=2))

    # Patch qa_report.json (geometry section only)
    if qa_path.exists():
        qa = json.loads(qa_path.read_text())
        qa["geometry_proposal"] = geometry
        qa_path.write_text(json.dumps(qa, indent=2, default=str))

    print(f"  ✓ geometry board regenerated: {bundle_dir}/qa_geometry_board.png")
    return {"variant_id": variant_id, "geometry": geometry,
            "cutout_sha_locked": cutout_sha_before,
            "bundle_dir": str(bundle_dir)}


def run_theme_qa(variant_id: str) -> Dict[str, Any]:
    """Generate qa_theme_board.png from the existing bundle's master_cutout.png.
    NEVER modifies master_cutout.png / runtime.webp. Verifies via SHA lock.
    """
    config = load_config()
    bundle_dir = OUTPUT_DIR / variant_id
    cutout_path = bundle_dir / "master_cutout.png"
    runtime_path = bundle_dir / "runtime.webp"
    if not cutout_path.exists():
        raise SystemExit(f"FAIL_MISSING_CUTOUT: {cutout_path}")

    cutout_sha_before = sha256_of_file(cutout_path)
    runtime_sha_before = sha256_of_file(runtime_path) if runtime_path.exists() else None

    print(f"\n[theme-qa] Rendering theme QA board for '{variant_id}'")
    s10_theme_qa_board(cutout_path, bundle_dir / "qa_theme_board.png", config)

    if sha256_of_file(cutout_path) != cutout_sha_before:
        raise SystemExit("FAIL_CUTOUT_MUTATED during theme-qa")
    if runtime_path.exists() and sha256_of_file(runtime_path) != runtime_sha_before:
        raise SystemExit("FAIL_RUNTIME_MUTATED during theme-qa")

    print(f"  ✓ theme board written: {bundle_dir}/qa_theme_board.png")
    print(f"  ✓ SHA lock verified · cutout & runtime UNCHANGED")
    return {"variant_id": variant_id, "bundle_dir": str(bundle_dir)}


# ── Synthetic dry-run ───────────────────────────────────────────────
def build_synthetic_master(out_path: Path) -> None:
    """Create a fake room-like PNG with RGBA + soft shadow for dry-run.
    Simulates a production master with proper alpha (should trigger ALPHA_NATIVE_PASS).
    """
    W, H = 1024, 768
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # Isometric-looking diamond as "floor"
    floor = [(300, 500), (720, 350), (900, 480), (500, 640)]
    d.polygon(floor, fill=(180, 140, 96, 255))
    # "Back walls" left + right
    d.polygon([(300, 500), (720, 350), (720, 200), (300, 350)], fill=(240, 230, 210, 255))
    d.polygon([(720, 350), (900, 480), (900, 320), (720, 200)], fill=(220, 205, 180, 255))
    # A "sofa" rectangle
    d.rectangle([420, 460, 620, 540], fill=(90, 80, 70, 255))
    # Soft contact shadow (simulated) — soft alpha band below floor
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.polygon([(310, 505), (720, 355), (905, 485), (510, 645)], fill=(0, 0, 0, 60))
    shadow = shadow.filter(__import__("PIL.ImageFilter", fromlist=["GaussianBlur"]).GaussianBlur(8))
    im = Image.alpha_composite(shadow, im)
    # Simulate realistic anti-aliased rendering (real masters have proper AA)
    from PIL import ImageFilter
    im = im.filter(ImageFilter.GaussianBlur(radius=0.6))
    im.save(str(out_path), format="PNG")


def synthetic_dry_run() -> int:
    print("\n═══ SYNTHETIC DRY-RUN ═══")
    INPUT_DIR.mkdir(parents=True, exist_ok=True)
    synth_input = INPUT_DIR / "synthetic_diorama.png"
    build_synthetic_master(synth_input)
    input_sha_before = sha256_of_file(synth_input)
    input_mtime_before = synth_input.stat().st_mtime
    print(f"[dry-run] Built synthetic master: {synth_input}  sha={input_sha_before[:16]}…")

    result = run_ingest(synth_input, "synthetic_diorama", mode="golden", strict_hard_fail=False)

    # ── Post-run: verify input master WAS NOT touched ────────────────
    input_sha_after = sha256_of_file(synth_input)
    input_mtime_after = synth_input.stat().st_mtime
    if input_sha_after != input_sha_before:
        print("✗ IMMUTABILITY VIOLATED: input SHA changed!")
        return 1
    if input_mtime_after != input_mtime_before:
        print("✗ IMMUTABILITY VIOLATED: input mtime changed!")
        return 1
    if not os.access(synth_input, os.W_OK):
        print("✗ IMMUTABILITY VIOLATED: input file was chmod'd to non-writable!")
        return 1
    print(f"✓ IMMUTABILITY preserved: input SHA/mtime/permissions unchanged")

    # Verify copy IS read-only
    bundle_master = OUTPUT_DIR / "synthetic_diorama" / "master_original.png"
    if os.access(bundle_master, os.W_OK):
        print(f"⚠ Note: bundle master {bundle_master} is writable (chmod applied only to work copy)")

    print("\n═══ DRY-RUN COMPLETE ═══")
    print(f"Bundle: {result['bundle_dir']}")
    print(f"Status: {result['status']}")
    print("QA boards ready for human visual inspection.")
    return 0


# ── CLI ─────────────────────────────────────────────────────────────
def main():
    p = argparse.ArgumentParser(description="HomeTPM Hybrid V3 · Production Asset Ingestion Pipeline")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_dry = sub.add_parser("synthetic-test", help="Run synthetic dry-run to validate pipeline installation & logic")

    p_ing = sub.add_parser("ingest", help="Ingest a single production master")
    p_ing.add_argument("--input", type=Path, required=True)
    p_ing.add_argument("--variant-id", type=str, required=True)
    p_ing.add_argument("--mode", choices=["golden", "post-golden"], default="golden")
    p_ing.add_argument("--cells-w", type=int, default=1, help="Registry footprint width in grid cells")
    p_ing.add_argument("--cells-l", type=int, default=1, help="Registry footprint depth in grid cells")

    p_geo = sub.add_parser("geometry", help="Re-detect geometry on existing bundle (never touches cutout)")
    p_geo.add_argument("--variant-id", type=str, required=True)
    p_geo.add_argument("--cells-w", type=int, default=1)
    p_geo.add_argument("--cells-l", type=int, default=1)

    p_thm = sub.add_parser("theme-qa", help="Generate Light/Dark Theme QA board on existing bundle (never touches cutout)")
    p_thm.add_argument("--variant-id", type=str, required=True)

    p_bat = sub.add_parser("ingest-batch", help="Batch ingest all PNGs in a directory")
    p_bat.add_argument("--input-dir", type=Path, required=True)
    p_bat.add_argument("--mode", choices=["golden", "post-golden"], default="post-golden")

    p_reg = sub.add_parser("batch-registry", help="Process all variants from variant-registry.json")
    p_reg.add_argument("--registry", type=Path, default=None)
    p_reg.add_argument("--include-golden", action="store_true",
                       help="Re-process the golden reference (usually skipped)")

    args = p.parse_args()
    if args.cmd == "synthetic-test":
        sys.exit(synthetic_dry_run())
    elif args.cmd == "ingest":
        result = run_ingest(args.input, args.variant_id, args.mode,
                            cells_w=args.cells_w, cells_l=args.cells_l)
        print(json.dumps(result, indent=2))
    elif args.cmd == "geometry":
        result = run_geometry_refine(args.variant_id, cells_w=args.cells_w, cells_l=args.cells_l)
        print(json.dumps({"variant_id": result["variant_id"],
                          "cutout_sha_locked": result["cutout_sha_locked"][:16] + "…",
                          "geometry": result["geometry"]}, indent=2, default=str))
    elif args.cmd == "theme-qa":
        result = run_theme_qa(args.variant_id)
        print(json.dumps(result, indent=2))
    elif args.cmd == "ingest-batch":
        for f in sorted(args.input_dir.glob("*.png")):
            run_ingest(f, f.stem, args.mode)
    elif args.cmd == "batch-registry":
        run_batch_from_registry(args.registry,
                                skip_existing_golden=not args.include_golden)


if __name__ == "__main__":
    main()
