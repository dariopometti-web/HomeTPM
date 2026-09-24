#!/usr/bin/env python3
"""
Digital Home V3 · Pipeline v8.1 · TEMPLATE-BASED (NO CROP, NO WARP, NO RESIZE)

Evoluzione di v8:
    - Canvas fisso 1024x1024 (native Gemini) → nessun resize dopo generazione.
    - Nessun marker/guide visibile nel template: guide solo nel PROMPT
      (coordinate pixel esatte dei corner). Vincolo utente: nessun ritocco
      pixel sulla stanza dopo Gemini, solo alpha/background removal.
    - Prompt geometrico esplicito: coordinate pixel dei 4 corner floor,
      task presentato come COMPOSITING non generation.
    - Detection basata su colore del pavimento (HSV) invece di silhouette,
      perché il silhouette include muri e mobili sopra il pavimento.
    - No warp, no crop, no trim, no resize. Solo background removal.
    - Fase 1: nessun retry loop; solo una generazione + misura + report.

Test: solo kitchen_dining_2x1.
"""
from __future__ import annotations
import os, sys, json, time, base64, asyncio
from pathlib import Path
import cv2
import numpy as np
from dotenv import load_dotenv
from emergentintegrations.llm.chat import LlmChat, UserMessage, ImageContent

load_dotenv('/app/backend/.env')
KEY = os.getenv("EMERGENT_LLM_KEY")

ROOT = Path("/app/pipeline")
OUT = ROOT / "gemini_runs_v8_1"
OUT.mkdir(exist_ok=True)
FRONTEND_PROD = Path("/app/frontend/assets/2d/production")

# ═══ FIXED CANVAS 1024×1024 (Gemini native 1:1) ═══
CANVAS = 1024
COS30 = np.cos(np.radians(30))
SIN30 = np.sin(np.radians(30))

# Colore pavimento distintivo (BGR) — parquet oak scuro molto saturato
# per massimo contrasto contro il cream, così Gemini vede il rombo come
# ancora visiva ineludibile. Il colore rimane comunque plausibile per un
# parquet reale (Gemini lo renderà in oak realistico ma nella stessa
# gamma HSV, permettendo la detection).
FLOOR_BGR = (40, 90, 165)    # oak saturato, ben distinto da muri crema
BG_BGR    = (245, 250, 253)  # crema chiarissimo — sarà rimosso dal bg-removal
PARQUET_LINE_BGR = (25, 55, 110)  # scuro per contrasto interno
FLOOR_BORDER_BGR = (10, 35, 80)   # bordo del rombo ancora più scuro (linea nera-marrone)


def make_template(footprint: str) -> dict:
    """Compute deterministic floor corners for a footprint inside a 1024x1024
    canvas. Uses proper isometric projection (30° elevation, 45° azimuth):

        screen_x = (world_x - world_y) * cos30 * ppm
        screen_y = (world_x + world_y) * sin30 * ppm   (world y up)
        pixel_y  = cy - screen_y                        (image y down)

    For a room W wide × L deep centered at (cx, cy):
        FL (front-left, bottom vertex)  = world (-W/2, -L/2)
        FR (front-right, right vertex)  = world (+W/2, -L/2)
        BR (back-right, top vertex)     = world (+W/2, +L/2)
        BL (back-left, left vertex)     = world (-W/2, +L/2)
    """
    if footprint == "1x1":
        W, L = 4.0, 4.0
        ppm = 82
    elif footprint == "2x1":
        W, L = 8.0, 4.0
        ppm = 55
    elif footprint == "2x2":
        W, L = 8.0, 8.0
        ppm = 55
    else:
        raise ValueError(footprint)

    hx_w = W * ppm * COS30 / 2   # x-contribution of W-axis half
    hy_w = W * ppm * SIN30 / 2   # y-contribution of W-axis half
    hx_l = L * ppm * COS30 / 2   # x-contribution of L-axis half
    hy_l = L * ppm * SIN30 / 2   # y-contribution of L-axis half

    cx = CANVAS // 2
    # position front vertex (largest pixel_y) with margin below
    MARGIN_BOTTOM = 60
    front_pixel_y = CANVAS - MARGIN_BOTTOM
    # FL pixel_y = cy + hy_w + hy_l   ⇒   cy = front_pixel_y - hy_w - hy_l
    cy = front_pixel_y - hy_w - hy_l

    corners = {
        # FL = world (-W/2, -L/2): screen = (-hx_w+hx_l, -hy_w-hy_l) → pixel (cx-hx_w+hx_l, cy+hy_w+hy_l)
        "FL": (cx - hx_w + hx_l, cy + hy_w + hy_l),
        # FR = world (+W/2, -L/2): screen = (+hx_w+hx_l, +hy_w-hy_l) → pixel (cx+hx_w+hx_l, cy-hy_w+hy_l)
        "FR": (cx + hx_w + hx_l, cy - hy_w + hy_l),
        # BR = world (+W/2, +L/2): screen = (+hx_w-hx_l, +hy_w+hy_l) → pixel (cx+hx_w-hx_l, cy-hy_w-hy_l)
        "BR": (cx + hx_w - hx_l, cy - hy_w - hy_l),
        # BL = world (-W/2, +L/2): screen = (-hx_w-hx_l, -hy_w+hy_l) → pixel (cx-hx_w-hx_l, cy+hy_w-hy_l)
        "BL": (cx - hx_w - hx_l, cy + hy_w - hy_l),
    }
    return {
        "footprint": footprint, "worldWidthM": W, "worldDepthM": L,
        "canvasW": CANVAS, "canvasH": CANVAS,
        "pxPerMeter": ppm,
        "floorCornersPx": {k: (float(v[0]), float(v[1])) for k, v in corners.items()},
    }


def draw_template_png(tmpl: dict, out_path: Path):
    """Draw the reference PNG fed to Gemini:
       - cream background (BG_BGR)
       - floor rhombus in distinctive oak color (FLOOR_BGR) with parquet lines
       - HIGH-CONTRAST DARK BORDER around the rhombus (3 px) so Gemini treats
         the shape as a hard geometric constraint, not a soft suggestion.
       - NO markers, NO arrows, NO text guides outside the floor.
         Guides live ONLY in the prompt (pixel coordinates).
    """
    W, H = tmpl["canvasW"], tmpl["canvasH"]
    c = tmpl["floorCornersPx"]
    canvas = np.full((H, W, 3), BG_BGR, np.uint8)

    poly = np.array([c["FL"], c["FR"], c["BR"], c["BL"]], np.int32)
    cv2.fillPoly(canvas, [poly], FLOOR_BGR)

    # subtle parquet lines to make the floor unmistakably a floor
    FL = np.array(c["FL"], np.float32); FR = np.array(c["FR"], np.float32)
    BL = np.array(c["BL"], np.float32)
    ex = FR - FL; ey = BL - FL
    for i in range(1, 20):
        p1 = FL + (i/20)*ex; p2 = BL + (i/20)*ex
        cv2.line(canvas, tuple(p1.astype(int)), tuple(p2.astype(int)), PARQUET_LINE_BGR, 1, cv2.LINE_AA)
    for j in range(1, 10):
        p1 = FL + (j/10)*ey;  p2 = FR + (j/10)*ey
        cv2.line(canvas, tuple(p1.astype(int)), tuple(p2.astype(int)), PARQUET_LINE_BGR, 1, cv2.LINE_AA)

    # HARD BORDER — removed. Any drawn border would either be inside the
    # useful footprint (Gemini renders it → cleanup needed, violates user
    # constraint) or leak outside. The parquet lines already give Gemini a
    # strong geometric anchor without needing an outline.
    # cv2.polylines(canvas, [poly], True, FLOOR_BORDER_BGR, 3, cv2.LINE_AA)

    cv2.imwrite(str(out_path), canvas)


# ─── Prompt: compositing task, explicit pixel coords ────────────────
def build_prompt(tmpl: dict) -> str:
    c = tmpl["floorCornersPx"]
    FL, FR, BR, BL = c["FL"], c["FR"], c["BR"], c["BL"]
    # centroid of the rhombus (helps Gemini fix the pivot)
    cx = (FL[0] + FR[0] + BR[0] + BL[0]) / 4
    cy = (FL[1] + FR[1] + BR[1] + BL[1]) / 4
    return (
        "STRICT COMPOSITING TASK — you are NOT generating a new image, you are "
        "ADDING details to an existing reference. The reference geometry is IMMUTABLE.\n\n"
        f"INPUT: A reference image {tmpl['canvasW']}×{tmpl['canvasH']} pixels. It contains a "
        "CREAM background and an ISOMETRIC OAK PARQUET FLOOR drawn as a rhombus outlined "
        "with a dark border.\n\n"
        f"THE FLOOR RHOMBUS OCCUPIES THESE EXACT PIXEL POSITIONS (origin top-left, x→right, y→down):\n"
        f"  • Front-Left  corner (FL) = ({FL[0]:.0f}, {FL[1]:.0f})\n"
        f"  • Front-Right corner (FR) = ({FR[0]:.0f}, {FR[1]:.0f})\n"
        f"  • Back-Right  corner (BR) = ({BR[0]:.0f}, {BR[1]:.0f})\n"
        f"  • Back-Left   corner (BL) = ({BL[0]:.0f}, {BL[1]:.0f})\n"
        f"  • Rhombus CENTROID       = ({cx:.0f}, {cy:.0f})\n\n"
        f"HARD CONSTRAINTS ON THE OUTPUT (all mandatory, non-negotiable):\n"
        f"1. Output size EXACTLY {tmpl['canvasW']}×{tmpl['canvasH']} pixels.\n"
        "2. DO NOT TRANSLATE the floor rhombus by even one pixel. The 4 corner pixel "
        "positions above must remain floor corners in your output. Any translation "
        "invalidates the result.\n"
        "3. DO NOT ROTATE, RESIZE, SCALE, WARP, REPROJECT, or FORESHORTEN the floor. "
        "   Keep the isometric camera identical (30° elevation, 45° azimuth, orthographic, "
        "   NO vanishing points).\n"
        "4. DO NOT CROP or SHIFT the canvas. Every pixel of the input is a pixel of the output.\n"
        "5. KEEP the oak parquet color and wood grain of the floor visible in every area not "
        "   covered by furniture or wall bases.\n"
        "6. RISE two walls from the floor: LEFT wall vertically from FL→BL edge, "
        "   BACK wall vertically from BL→BR edge. NO right wall, NO front wall. "
        "   Wall color: cream/off-white matte. Wall height: about 300 px in image space.\n"
        "7. PLACE INSIDE the floor rhombus a modern kitchen-dining scene: "
        "   kitchen cabinets along the back wall (sink, gas cooktop, oven, tall fridge), "
        "   a wooden dining table with 4 chairs in the front half of the floor, "
        "   two pendant lamps hanging above the table, ceramics on floating shelves on "
        "   the left wall, one tall potted olive tree in the back-left corner. All furniture "
        "   MUST sit entirely on the floor rhombus — nothing protrudes below the FL→FR (front) edge.\n"
        "8. LEAVE the CREAM background OUTSIDE the room (canvas corners not occupied by "
        "   walls/floor/decor) UNTOUCHED — same cream color as the reference. "
        "   Do NOT fill it with sky, grass, gradient, or any decoration.\n"
        "9. NO text, NO labels, NO measurement markers, NO grids, NO arrows in the output.\n\n"
        "STYLE: warm neutral palette (cream, oak, walnut, sage green, brass). "
        "Photorealistic-stylised 3D render, editorial magazine lighting, soft shadows.\n\n"
        "REMEMBER: the floor is the GEOMETRIC ANCHOR. If any stylistic decision would "
        "require shifting or reshaping the floor, DO NOT MAKE THAT DECISION. The floor "
        "position is more important than any other visual choice."
    )


# ─── Background removal ONLY ─────────────────────────────────────
def remove_background(bgr):
    """Return an alpha channel that keeps the room (walls+floor+decor) and
    removes the cream background. Does NOT touch RGB pixels."""
    border = np.concatenate([bgr[:6,:].reshape(-1,3), bgr[-6:,:].reshape(-1,3),
                              bgr[:,:6].reshape(-1,3), bgr[:,-6:].reshape(-1,3)]).astype(np.float32)
    bg = np.median(border, axis=0)
    dist = np.linalg.norm(bgr.astype(np.float32) - bg, axis=-1)
    sim = (dist < 22).astype(np.uint8) * 255
    _, lbl = cv2.connectedComponents(sim, connectivity=8)
    bad = set()
    bad.update(lbl[0,:].tolist()); bad.update(lbl[-1,:].tolist())
    bad.update(lbl[:,0].tolist()); bad.update(lbl[:,-1].tolist()); bad.discard(0)
    bg_only = np.isin(lbl, list(bad)).astype(np.uint8) * 255
    room = cv2.bitwise_not(bg_only)
    room = cv2.morphologyEx(room, cv2.MORPH_OPEN, np.ones((3,3), np.uint8))
    return cv2.GaussianBlur(room, (0,0), 1.2)


# ─── Robust floor detection: 4 independent corners ───────────────
def detect_floor_corners(bgr, alpha, template_corners):
    """Detect all four floor rhombus corners INDEPENDENTLY from the
    generated image. Strategy:

    1. Parquet color mask (HSV threshold on oak floor color, restricted
       to the room alpha).
    2. FL = bottom-most parquet pixel.
    3. FR = furthest parquet pixel along the template FL→FR direction
       (perpendicular tolerance to allow slight rotation).
    4. BL = furthest parquet pixel along the template FL→BL direction.
    5. BR = FR + BL - FL   (parallelogram closure — this corner is
       usually occluded by the back/back-right cabinets in the render,
       so it cannot be measured directly; but the parallelogram closure
       is exact for any iso projection of a rectangle).

    Reported metrics:
      * per-corner error (px) vs template
      * maxCornerErrorPx, meanCornerErrorPx
      * angle error of each visible edge (FL→FR, FL→BL) vs template
      * scale error of the two visible edges (|detected|/|template|)
    """
    h, w = bgr.shape[:2]
    _, room_mask = cv2.threshold(alpha, 60, 255, cv2.THRESH_BINARY)
    room_mask = cv2.morphologyEx(room_mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    contours, _ = cv2.findContours(room_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return {"detected": None, "max_err_px": None, "note": "no room mask"}

    # Parquet HSV mask
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    tmpl_hsv = cv2.cvtColor(np.uint8([[FLOOR_BGR]]), cv2.COLOR_BGR2HSV)[0, 0]
    lo = np.array([max(0, int(tmpl_hsv[0]) - 18), 30, 40], dtype=np.uint8)
    hi = np.array([min(179, int(tmpl_hsv[0]) + 18), 220, 230], dtype=np.uint8)
    parquet = cv2.inRange(hsv, lo, hi)
    parquet = cv2.bitwise_and(parquet, room_mask)
    parquet = cv2.morphologyEx(parquet, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))

    # Template geometry
    T = template_corners
    FL_t = np.array(T["FL"], dtype=np.float32)
    FR_t = np.array(T["FR"], dtype=np.float32)
    BL_t = np.array(T["BL"], dtype=np.float32)
    BR_t = np.array(T["BR"], dtype=np.float32)
    v_fr = FR_t - FL_t; L_fr = float(np.linalg.norm(v_fr)); u_fr = v_fr / L_fr
    v_bl = BL_t - FL_t; L_bl = float(np.linalg.norm(v_bl)); u_bl = v_bl / L_bl

    # 1) FL = bottom-most parquet pixel (median x among the bottom-most rows)
    ys_p, xs_p = np.where(parquet > 0)
    if len(ys_p) < 100:
        return {"detected": None, "max_err_px": None,
                "note": "parquet mask too small"}
    y_max = int(ys_p.max())
    xs_at_bottom = xs_p[ys_p >= y_max - 4]
    FL_det = np.array([float(np.median(xs_at_bottom)), float(y_max)], dtype=np.float32)

    # 2) For FR and BL: find the parquet pixel FURTHEST along the expected
    #    iso direction from FL_det, within a perpendicular tolerance.
    pts = np.column_stack([xs_p, ys_p]).astype(np.float32)  # (N, 2) as (x, y)
    def furthest_along(anchor, direction, perp_tol=25, min_proj=30):
        rel = pts - anchor
        proj = rel @ direction
        perp_vec = rel - np.outer(proj, direction)
        perp = np.linalg.norm(perp_vec, axis=1)
        m = (perp < perp_tol) & (proj > min_proj)
        if m.sum() < 5:
            return None, 0
        proj_valid = proj[m]
        pts_valid = pts[m]
        # take the 95th percentile of projection (robust to outliers)
        p95_idx = int(np.argsort(proj_valid)[int(len(proj_valid) * 0.95)])
        return pts_valid[p95_idx], int(m.sum())

    FR_det, n_fr = furthest_along(FL_det, u_fr, perp_tol=25)
    BL_det, n_bl = furthest_along(FL_det, u_bl, perp_tol=25)

    # 3) BR = FR + BL - FL (parallelogram closure)
    if FR_det is not None and BL_det is not None:
        BR_det = FR_det + BL_det - FL_det
    else:
        BR_det = None

    # 4) Errors per corner
    def err(d, t):
        if d is None: return None
        return float(np.hypot(d[0]-t[0], d[1]-t[1]))
    errs = {
        "FL": err(FL_det, T["FL"]),
        "FR": err(FR_det, T["FR"]),
        "BR": err(BR_det, T["BR"]),
        "BL": err(BL_det, T["BL"]),
    }
    valid_errs = [e for e in errs.values() if e is not None]
    max_err = float(max(valid_errs)) if valid_errs else None
    mean_err = float(np.mean(valid_errs)) if valid_errs else None

    # 5) Scale error (edge length ratio detected/template)
    scale_fr = None; scale_bl = None
    if FR_det is not None:
        scale_fr = float(np.linalg.norm(FR_det - FL_det) / L_fr)
    if BL_det is not None:
        scale_bl = float(np.linalg.norm(BL_det - FL_det) / L_bl)

    # 6) Angle error (angle between detected edge and template edge)
    def ang_deg(u1, u2):
        c = float(np.clip(u1.dot(u2), -1, 1))
        return float(np.degrees(np.arccos(c)))
    ang_err_fr = None; ang_err_bl = None
    if FR_det is not None:
        u_fr_d = (FR_det - FL_det); u_fr_d = u_fr_d / (np.linalg.norm(u_fr_d) + 1e-9)
        ang_err_fr = ang_deg(u_fr_d, u_fr)
    if BL_det is not None:
        u_bl_d = (BL_det - FL_det); u_bl_d = u_bl_d / (np.linalg.norm(u_bl_d) + 1e-9)
        ang_err_bl = ang_deg(u_bl_d, u_bl)

    detected = {
        "FL": tuple(map(float, FL_det)) if FL_det is not None else None,
        "FR": tuple(map(float, FR_det)) if FR_det is not None else None,
        "BR": tuple(map(float, BR_det)) if BR_det is not None else None,
        "BL": tuple(map(float, BL_det)) if BL_det is not None else None,
    }

    return {
        "detected": detected,
        "errors_px": errs,
        "max_err_px": max_err,
        "mean_err_px": mean_err,
        "fl_error_px": errs["FL"],
        "fr_error_px": errs["FR"],
        "br_error_px": errs["BR"],
        "bl_error_px": errs["BL"],
        "scale_fr_ratio": scale_fr,
        "scale_bl_ratio": scale_bl,
        "angle_err_fr_deg": ang_err_fr,
        "angle_err_bl_deg": ang_err_bl,
        "n_pts_fr": n_fr,
        "n_pts_bl": n_bl,
        "parquet_mask_for_debug": parquet,
        "room_mask_for_debug": room_mask,
    }


# ─── Gemini image-to-image ───────────────────────────────────────
async def gemini_generate(prompt, ref_png, out_png, sess=None):
    chat = LlmChat(api_key=KEY, session_id=sess or f"v8_1-{int(time.time())}",
                   system_message="Isometric modular room tile compositor. Respect input geometry strictly.").with_model("gemini", "gemini-2.5-flash-image")
    b64 = base64.b64encode(ref_png.read_bytes()).decode()
    msg = UserMessage(text=prompt, file_contents=[ImageContent(image_base64=b64)])
    try:
        resp = await chat.send_message_multimodal_response(msg)
    except Exception as e:
        print(f"    ! gemini error: {e}"); return False
    imgs = None
    if isinstance(resp, tuple) and len(resp) > 1: imgs = resp[1]
    elif isinstance(resp, dict): imgs = resp.get("images", [])
    elif hasattr(resp, "images"): imgs = resp.images
    if not imgs: return False
    first = imgs[0]
    b = first if isinstance(first, str) else getattr(first, "data", None) or (first.get("data") if isinstance(first, dict) else None)
    if not b: return False
    if b.startswith("data:"): b = b.split(",", 1)[1]
    out_png.write_bytes(base64.b64decode(b))
    return True


# ─── Pixel integrity check ───────────────────────────────────────
def check_pixel_integrity(raw_path: Path, bg_removed_path: Path):
    """Verify runtime.png is Gemini output + alpha ONLY. RGB channels of
    bg_removed must be pixel-identical to raw (no filter, no crop, no scale,
    no color change). Returns (pass_bool, mismatched_px_count)."""
    raw_bgr = cv2.imread(str(raw_path))
    rgba = cv2.imread(str(bg_removed_path), cv2.IMREAD_UNCHANGED)
    if rgba is None or raw_bgr is None:
        return False, -1
    if rgba.shape[:2] != raw_bgr.shape[:2]:
        return False, -2
    bgr_from_rgba = rgba[:, :, :3]
    diff = cv2.absdiff(raw_bgr, bgr_from_rgba)
    n_diff = int(np.count_nonzero(diff.sum(axis=-1)))
    return (n_diff == 0), n_diff


# ─── Semantic validation (Gemini Flash) ───────────────────────────
async def validate_semantics(image_path: Path, expected_kind: str) -> dict:
    """Ask Gemini Flash to describe the image and check it matches the
    expected room kind (kitchen / bedroom / living / bathroom). Returns
    dict with pass_bool + description."""
    chat = LlmChat(api_key=KEY, session_id=f"sem-{int(time.time())}",
                   system_message="Interior room content classifier. Answer ONLY as JSON.").with_model("gemini", "gemini-2.5-flash")
    b64 = base64.b64encode(image_path.read_bytes()).decode()
    prompt = (
        "You see an isometric 3D room render. Return ONLY a compact JSON:\n"
        '{"kind": "kitchen|bedroom|living|bathroom|other", '
        '"has_bed": true|false, "has_toilet": true|false, "has_sofa": true|false, '
        '"has_kitchen_appliances": true|false, "has_dining_table": true|false, '
        '"has_bathroom_fixtures": true|false, "notes": "..."}'
    )
    msg = UserMessage(text=prompt, file_contents=[ImageContent(image_base64=b64)])
    try:
        resp = await chat.send_message_multimodal_response(msg)
    except Exception as e:
        return {"pass": False, "error": str(e)}
    text = None
    if isinstance(resp, tuple) and len(resp) > 0:
        text = resp[0]
    elif isinstance(resp, dict):
        text = resp.get("text", "")
    elif hasattr(resp, "text"):
        text = resp.text
    if not text:
        return {"pass": False, "error": "no text response"}
    # extract JSON
    import re
    m = re.search(r'\{.*\}', text, re.DOTALL)
    if not m:
        return {"pass": False, "error": "no JSON", "raw": text}
    try:
        data = json.loads(m.group(0))
    except Exception as e:
        return {"pass": False, "error": f"json parse: {e}", "raw": text}
    # Check kitchen-specific rules
    ok = True
    reasons = []
    if expected_kind == "kitchen":
        if data.get("kind") not in ("kitchen", "other"):
            ok = False; reasons.append(f"kind={data.get('kind')}")
        if data.get("has_bed"):
            ok = False; reasons.append("has_bed")
        if data.get("has_toilet"):
            ok = False; reasons.append("has_toilet")
        if data.get("has_bathroom_fixtures"):
            ok = False; reasons.append("has_bathroom_fixtures")
        if not data.get("has_kitchen_appliances"):
            ok = False; reasons.append("missing kitchen_appliances")
    return {"pass": ok, "reasons": reasons, "data": data}


# ─── Run single test on kitchen_dining_2x1 ───────────────────────
async def run_test(iteration: int = 0):
    vid = "kitchen_dining_2x1"
    tmpl = make_template("2x1")
    # Each iteration writes to a separate subdir so we can compare runs.
    tag = f"iter{iteration:02d}"
    vdir = OUT / vid / tag; vdir.mkdir(exist_ok=True, parents=True)

    template_png = vdir / "template.png"
    draw_template_png(tmpl, template_png)
    tW, tH = tmpl["canvasW"], tmpl["canvasH"]
    print(f"\n{'='*60}\n[{tag}] Template {tW}×{tH} px")

    prev = Path("/app/frontend/assets/preview_v2"); prev.mkdir(exist_ok=True)
    (prev / f"v8_1_{vid}_{tag}_template.png").write_bytes(template_png.read_bytes())

    raw = vdir / "raw.png"
    if not raw.exists():
        print(f"[{tag}] → generating with Gemini image-to-image")
        ok = await gemini_generate(build_prompt(tmpl), template_png, raw)
        if not ok:
            return {"iter": iteration, "status": "FAIL_GEN"}
    else:
        print(f"[{tag}] → reusing existing raw.png")

    raw_bgr = cv2.imread(str(raw))
    rh, rw = raw_bgr.shape[:2]
    size_match = (rw, rh) == (tW, tH)
    if not size_match:
        sx = rw / tW; sy = rh / tH
        measured_template = {k: (v[0]*sx, v[1]*sy) for k, v in tmpl["floorCornersPx"].items()}
    else:
        measured_template = tmpl["floorCornersPx"]

    # Background removal ONLY.
    alpha = remove_background(raw_bgr)
    rgba = np.dstack([raw_bgr, alpha])
    bg_removed_path = vdir / "bg_removed.png"
    cv2.imwrite(str(bg_removed_path), rgba)

    # Pixel integrity check
    pi_pass, pi_diff = check_pixel_integrity(raw, bg_removed_path)
    print(f"[{tag}] pixel integrity: {'PASS' if pi_pass else 'FAIL'}  (diff_px={pi_diff})")

    # Corner detection (independent 4-corner)
    info = detect_floor_corners(raw_bgr, alpha, measured_template)
    if info.get("detected") is None:
        return {"iter": iteration, "status": "GEOM_UNDETECTED", "note": info.get("note")}

    e = info["errors_px"]
    print(f"[{tag}] errors:  FL={e['FL']:.1f}  FR={e['FR']:.1f}  "
          f"BR={e['BR']:.1f}  BL={e['BL']:.1f}  "
          f"MAX={info['max_err_px']:.1f}  MEAN={info['mean_err_px']:.1f}")
    if info.get('scale_fr_ratio') is not None:
        print(f"[{tag}] scale:   FR={info['scale_fr_ratio']:.3f}  BL={info['scale_bl_ratio']:.3f}  "
              f"(scale_err={(max(abs(info['scale_fr_ratio']-1), abs(info['scale_bl_ratio']-1))*100):.1f}%)")
    if info.get('angle_err_fr_deg') is not None:
        print(f"[{tag}] angles:  FR={info['angle_err_fr_deg']:.2f}°  BL={info['angle_err_bl_deg']:.2f}°")

    # Semantic validation
    print(f"[{tag}] running semantic validation...")
    sem = await validate_semantics(raw, expected_kind="kitchen")
    print(f"[{tag}] semantic: {'PASS' if sem['pass'] else 'FAIL'}  reasons={sem.get('reasons', [])}")

    # Diagnostic overlay
    diag = rgba.copy()
    tmpl_poly = np.array([measured_template["FL"], measured_template["FR"],
                          measured_template["BR"], measured_template["BL"]], np.int32)
    cv2.polylines(diag, [tmpl_poly], True, (0, 255, 0, 255), 2, cv2.LINE_AA)
    for k, p in measured_template.items():
        cv2.circle(diag, (int(p[0]), int(p[1])), 14, (0, 255, 0, 255), 3)
        cv2.putText(diag, f"T-{k}", (int(p[0])+18, int(p[1])-12),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 0, 255), 2)
    d = info["detected"]
    if all(d[k] is not None for k in ["FL", "FR", "BR", "BL"]):
        det_poly = np.array([d["FL"], d["FR"], d["BR"], d["BL"]], np.int32)
        cv2.polylines(diag, [det_poly], True, (0, 0, 255, 255), 2, cv2.LINE_AA)
    for k, p in d.items():
        if p is None: continue
        color = (0, 0, 255, 255) if k in ("FL", "FR", "BL") else (255, 0, 255, 255)  # BR is derived
        cv2.circle(diag, (int(p[0]), int(p[1])), 10, color, -1)
        cv2.putText(diag, f"D-{k}", (int(p[0])+12, int(p[1])+22),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, color, 2)
    overlay_path = vdir / "overlay.png"
    cv2.imwrite(str(overlay_path), diag)

    if info.get("parquet_mask_for_debug") is not None:
        cv2.imwrite(str(vdir / "parquet_mask.png"), info["parquet_mask_for_debug"])

    # Copy previews
    (prev / f"v8_1_{vid}_{tag}_raw.png").write_bytes(raw.read_bytes())
    (prev / f"v8_1_{vid}_{tag}_overlay.png").write_bytes(overlay_path.read_bytes())
    (prev / f"v8_1_{vid}_{tag}_bg_removed.png").write_bytes(bg_removed_path.read_bytes())

    # Only iter00 goes to production frontend (single canonical asset).
    if iteration == 0:
        prod_dir = FRONTEND_PROD / vid; prod_dir.mkdir(exist_ok=True)
        (prod_dir / "runtime.png").write_bytes(bg_removed_path.read_bytes())

    scale_err_pct = None
    if info.get('scale_fr_ratio') is not None and info.get('scale_bl_ratio') is not None:
        scale_err_pct = max(abs(info['scale_fr_ratio']-1), abs(info['scale_bl_ratio']-1)) * 100
    angle_err = None
    if info.get('angle_err_fr_deg') is not None:
        angle_err = max(info['angle_err_fr_deg'], info.get('angle_err_bl_deg', 0))

    return {
        "iter": iteration,
        "size": (rw, rh),
        "size_match": size_match,
        "FL": info['errors_px']['FL'],
        "FR": info['errors_px']['FR'],
        "BR": info['errors_px']['BR'],
        "BL": info['errors_px']['BL'],
        "max_err_px": info['max_err_px'],
        "mean_err_px": info['mean_err_px'],
        "scale_fr": info.get('scale_fr_ratio'),
        "scale_bl": info.get('scale_bl_ratio'),
        "scale_err_pct": scale_err_pct,
        "angle_err_deg": angle_err,
        "angle_err_fr_deg": info.get('angle_err_fr_deg'),
        "angle_err_bl_deg": info.get('angle_err_bl_deg'),
        "semantic_pass": sem['pass'],
        "semantic_reasons": sem.get('reasons', []),
        "pixel_integrity_pass": pi_pass,
        "pixel_integrity_diff_px": pi_diff,
        "status": "PASS" if info['max_err_px'] <= 80 and sem['pass'] and pi_pass else "FAIL",
    }


async def main():
    """Stability test: run kitchen_dining_2x1 N times with EVERYTHING
    identical (same template, same prompt, same canvas, same model).
    Report per-corner errors, scale, angle, semantic, pixel integrity.
    NO retry between runs. NO manual best-pick.
    """
    N_RUNS = int(os.environ.get("N_RUNS", "3"))
    print(f"\n{'#'*60}\n#  STABILITY TEST — {N_RUNS} runs  #\n{'#'*60}")

    results = []
    for i in range(N_RUNS):
        r = await run_test(iteration=i)
        results.append(r)

    # Print summary table
    print("\n\n" + "="*100)
    print("STABILITY RESULTS")
    print("="*100)
    hdr = f"{'Run':<4} | {'FL':>6} | {'FR':>6} | {'BR':>6} | {'BL':>6} | {'MAX':>6} | {'MEAN':>6} | {'scaleErr%':>10} | {'angleErr°':>10} | {'sem':>4} | {'pxInt':>5}"
    print(hdr); print("-"*len(hdr))
    for r in results:
        if r.get('status') in ('FAIL_GEN', 'GEOM_UNDETECTED'):
            print(f"{r['iter']:<4} | ERROR: {r.get('note') or r['status']}")
            continue
        print(f"{r['iter']:<4} | {r['FL']:>6.1f} | {r['FR']:>6.1f} | {r['BR']:>6.1f} | {r['BL']:>6.1f} | "
              f"{r['max_err_px']:>6.1f} | {r['mean_err_px']:>6.1f} | "
              f"{(r['scale_err_pct'] or 0):>10.2f} | {(r['angle_err_deg'] or 0):>10.2f} | "
              f"{'PASS' if r['semantic_pass'] else 'FAIL':>4} | "
              f"{'PASS' if r['pixel_integrity_pass'] else 'FAIL':>5}")

    max_errs = [r['max_err_px'] for r in results if r.get('max_err_px') is not None]
    if max_errs:
        print(f"\nSTABILITY of maxCornerErrorPx across {len(max_errs)} runs:")
        print(f"  MIN    = {min(max_errs):.1f} px")
        print(f"  MEDIAN = {float(np.median(max_errs)):.1f} px")
        print(f"  MAX    = {max(max_errs):.1f} px")
        print(f"  MEAN   = {float(np.mean(max_errs)):.1f} px")
        print(f"  STDEV  = {float(np.std(max_errs)):.1f} px")

    # Save consolidated report
    report_path = OUT / "kitchen_dining_2x1" / "stability_report.json"
    report_path.parent.mkdir(exist_ok=True, parents=True)
    report_path.write_text(json.dumps({
        "n_runs": len(results),
        "runs": results,
        "stats": {
            "min_max_err": min(max_errs) if max_errs else None,
            "median_max_err": float(np.median(max_errs)) if max_errs else None,
            "max_max_err": max(max_errs) if max_errs else None,
            "mean_max_err": float(np.mean(max_errs)) if max_errs else None,
            "std_max_err": float(np.std(max_errs)) if max_errs else None,
        },
    }, indent=2, default=str))
    print(f"\nFull report: {report_path}")


if __name__ == "__main__":
    asyncio.run(main())
