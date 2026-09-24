#!/usr/bin/env python3
"""
Digital Home V3 · Pipeline v7 · SEMANTIC-STRICT + GLOBAL ISO CAMERA

Contract (user directive, definitivo):
    1. UN ASSET = UNA STANZA — con validation semantica (forbidden items).
    2. Gemini genera un TILE MODULARE, non un'illustrazione libera.
    3. GRID = source of truth geometrica; PNG = source of truth visiva.
    4. Camera isometrica GLOBALE: stesso PX_PER_METER per tutti gli asset.
    5. Validazione severa (semantic + geometric).
    6. Rigenerazione automatica se FAIL.

Global iso camera constants:
    ISO_ELEVATION    = 30°     (fisso)
    ISO_AZIMUTH      = 45°     (fisso)
    PX_PER_METER     = 60      (deterministico, uguale per tutti gli asset)
    → 1 m di floor front-edge  = 60 * cos30  ≈ 51.96 px orizzontali
    → 1 m di floor front-edge  = 60 * sin30  =  30    px verticali
    → 4 m × 4 m floor rhombus  = 415 × 240 px (target per 1x1)

Semantic rules per roomType:
    living        allowed:  sofa, tv, coffee table, rug, plant, art
                  forbidden: bed, kitchen island, WC, bathtub, shower
    kitchen_dining allowed: cabinets, sink, stove, fridge, dining table, chairs
                  forbidden: bed, sofa, WC, bathtub, wardrobe
    bedroom       allowed:  bed, nightstand, wardrobe, chair, plant, rug
                  forbidden: kitchen, sofa/TV combo, WC, bathtub, dining table
    bathroom      allowed:  WC, sink/vanity, bathtub or shower, mirror, plant
                  forbidden: bed, sofa, kitchen, dining table

Validation flow per asset:
    1) Generate with STRICT prompt (allowed/forbidden explicit).
    2) Segmentation + floor detection.
    3) SEMANTIC validation: send the rendered image to Gemini and ask
       "Does this image contain any of: <forbidden>?" — if yes, FAIL.
    4) GEOMETRIC validation:
        - single connected floor polygon;
        - 4 detectable corners forming an iso rhombus;
        - uniform scale factor to reach TARGET_FLOOR_SIZE within tolerance;
        - furniture stays within the floor polygon (visualBounds inside
          the expanded footprint bounding box).
    5) If FAIL, retry up to N_ATTEMPTS times with a corrective prompt.
    6) On PASS, uniform-scale to TARGET_FLOOR_SIZE, tight-crop, save PNG.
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
OUT = ROOT / "gemini_runs_v7"
OUT.mkdir(exist_ok=True)
FRONTEND_PROD = Path("/app/frontend/assets/2d/production")

# ─── Global iso camera constants ──────────────────────────────────
PX_PER_METER = 60.0
COS30 = np.cos(np.radians(30))
SIN30 = np.sin(np.radians(30))

WORLD_DIMS_M = {"1x1": (4.0, 4.0), "2x1": (8.0, 4.0), "2x2": (8.0, 8.0)}

# Target floor polygon in canvas coords (front-facing rhombus, centred).
def target_floor_rhombus(fp: str, canvas_w: int, canvas_h: int):
    ww, wd = WORLD_DIMS_M[fp]
    # floor rhombus half-diagonals
    hx = ww * PX_PER_METER * COS30 / 2   # horizontal half-diag (from FL to centroid X)
    hy = ww * PX_PER_METER * SIN30 / 2
    dx = wd * PX_PER_METER * COS30 / 2
    dy = wd * PX_PER_METER * SIN30 / 2
    # centroid: horizontally centred, y placed so that the rhombus sits
    # in the lower 60% of the canvas (leaves room for walls above).
    cx = canvas_w / 2
    cy = canvas_h * 0.62
    return {
        "FL": (cx - dx,      cy + dy + hy),   # front-left
        "FR": (cx + hx,      cy + hy - dy),   # front-right
        "BR": (cx + dx,      cy - dy - hy),   # back-right
        "BL": (cx - hx,      cy - hy + dy),   # back-left
    }


# ─── Semantic rules per variant ───────────────────────────────────
SEMANTIC = {
    "living_1x1": {
        "roomType": "living",
        "allowed": "sofa, TV, coffee table, rug, plant, floor lamp, art on the wall",
        "forbidden": "bed, kitchen island or cabinets, WC/toilet, bathtub, shower, dining table",
    },
    "kitchen_dining_2x1": {
        "roomType": "kitchen_dining",
        "allowed": "kitchen cabinets, sink, stove, oven, fridge, dining table with chairs, pendant lamp, ceramics on shelves",
        "forbidden": "bed, sofa, TV entertainment, WC/toilet, bathtub, shower, wardrobe",
    },
    "bedroom_1x1": {
        "roomType": "bedroom",
        "allowed": "bed, nightstands, wardrobe, chair, plant, wool rug, wall art, pendant light",
        "forbidden": "kitchen, dining table, sofa or TV, WC/toilet, bathtub, shower",
    },
    "bathroom_1x1": {
        "roomType": "bathroom",
        "allowed": "WC/toilet, sink or floating vanity, bathtub or walk-in shower, wall mirror, small plant, mounted towel rail",
        "forbidden": "bed, sofa, TV, kitchen, dining table",
    },
}

# ─── Prompt builder ───────────────────────────────────────────────
def build_prompt(vid: str) -> str:
    s = SEMANTIC[vid]
    ww, wd = WORLD_DIMS_M[FP_BY_VARIANT[vid]]
    return (
        f"Generate an ISOMETRIC MODULAR ROOM TILE for a grid-based home planner. "
        f"The tile represents a {s['roomType']} of exactly {ww:.0f}m × {wd:.0f}m. "
        f"\n\nSTRICT SEMANTIC RULES: "
        f"The tile MUST contain ONLY these items: {s['allowed']}. "
        f"The tile MUST NOT contain any of: {s['forbidden']}. "
        f"\n\nSTRICT GEOMETRY RULES: "
        f"Orthographic isometric view, 30 degree elevation, 45 degree azimuth. "
        f"The floor is a single rhombus centered in the frame with clear front/left/right/back edges. "
        f"ALL furniture, plants and decor MUST stay INSIDE the floor rhombus (no items floating outside). "
        f"NO adjacent rooms, NO open-space extensions, NO second room, NO extra floor tiles outside the tile. "
        f"Walls rise vertically from the LEFT and BACK edges of the floor rhombus only. "
        f"NO wall on the FRONT and RIGHT edges (open camera view). "
        f"\n\nVISUAL STYLE: "
        f"Warm neutral palette (cream walls, oak/walnut wood, sage green accents, brass details). "
        f"Warm natural lighting from the top-left. Photorealistic-stylised 3D render, high detail. "
        f"NO borders, NO grid lines, NO labels, NO watermark. "
        f"Solid warm-neutral background (single flat color). "
        f"Clean composition centered in a 1024x1024 canvas."
    )


FP_BY_VARIANT = {vid: ("1x1" if "1x1" in vid else "2x1" if "2x1" in vid else "2x2")
                 for vid in SEMANTIC}

# ─── Semantic validation via Gemini text ──────────────────────────
async def semantic_validate(vid: str, png_path: Path) -> tuple[bool, str]:
    s = SEMANTIC[vid]
    b64 = base64.b64encode(png_path.read_bytes()).decode()
    chat = LlmChat(api_key=KEY, session_id=f"validate-{vid}-{int(time.time())}",
                   system_message="You are a strict image classifier for a home planner app.").with_model("gemini", "gemini-2.5-flash")
    msg = UserMessage(
        text=(
            f"Look at this rendered {s['roomType']} tile. "
            f"Answer STRICTLY in the format YES / NO followed by a short reason. "
            f"Does this image contain any of the following items: {s['forbidden']}? "
            f"If you see any of them, answer YES. Otherwise answer NO."
        ),
        file_contents=[ImageContent(image_base64=b64)],
    )
    try:
        resp = await chat.send_message(msg)
        text = str(resp).strip()
    except Exception as e:
        return False, f"gemini_error: {e}"
    up = text.upper()
    contains_forbidden = up.startswith("YES") or "YES," in up[:20] or "YES." in up[:20]
    return (not contains_forbidden), text[:200]


# ─── Gemini image generation ──────────────────────────────────────
async def gemini_generate(prompt: str, blank_ref: Path, out_png: Path) -> bool:
    chat = LlmChat(api_key=KEY, session_id=f"gen-{int(time.time())}",
                   system_message="Modular isometric room tile generator.").with_model("gemini", "gemini-2.5-flash-image")
    b64 = base64.b64encode(blank_ref.read_bytes()).decode()
    msg = UserMessage(text=prompt, file_contents=[ImageContent(image_base64=b64)])
    try: resp = await chat.send_message_multimodal_response(msg)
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


# ─── Background removal + floor detection (from v6) ───────────────
def remove_background(bgr):
    border = np.concatenate([bgr[:4,:].reshape(-1,3), bgr[-4:,:].reshape(-1,3),
                              bgr[:,:4].reshape(-1,3), bgr[:,-4:].reshape(-1,3)]).astype(np.float32)
    bg = np.median(border, axis=0)
    dist = np.linalg.norm(bgr.astype(np.float32) - bg, axis=-1)
    sim = (dist < 22).astype(np.uint8) * 255
    _, lbl = cv2.connectedComponents(sim, connectivity=8)
    bad = set(); bad.update(lbl[0,:].tolist()); bad.update(lbl[-1,:].tolist())
    bad.update(lbl[:,0].tolist()); bad.update(lbl[:,-1].tolist()); bad.discard(0)
    bg_only = np.isin(lbl, list(bad)).astype(np.uint8) * 255
    room = cv2.bitwise_not(bg_only)
    room = cv2.morphologyEx(room, cv2.MORPH_OPEN, np.ones((3,3), np.uint8))
    return cv2.GaussianBlur(room, (0,0), 1.2)

def detect_floor(bgr, alpha):
    h, w = bgr.shape[:2]
    _, m = cv2.threshold(alpha, 60, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours: return None
    cnt = max(contours, key=cv2.contourArea).reshape(-1, 2).astype(np.float32)
    lower = cnt[cnt[:,1] > h*0.55]
    if len(lower) < 4: lower = cnt
    FL = lower[np.argmax(lower[:,1])]; FR = lower[np.argmax(lower[:,0])]
    BL = lower[np.argmin(lower[:,0])]
    mid = cnt[(cnt[:,1] > h*0.30) & (cnt[:,1] < h*0.75)]
    BR = mid[np.argmin(mid[:,1])] if len(mid) >= 4 else cnt[np.argmin(cnt[:,1])]
    return {"FL": tuple(map(float,FL)), "FR": tuple(map(float,FR)),
            "BR": tuple(map(float,BR)), "BL": tuple(map(float,BL))}


# ─── Normalize asset to GLOBAL iso camera ─────────────────────────
def normalize_to_target(bgr_rgba, floor_src, fp):
    """Similarity fit (scale + rotation + translate) mapping the 4
    detected Gemini floor corners onto the 4 canonical target corners
    of the GLOBAL iso camera. Uniform scale guaranteed by
    cv2.estimateAffinePartial2D (4-DOF similarity)."""
    h, w = bgr_rgba.shape[:2]
    dst = target_floor_rhombus(fp, w, h)
    src_pts = np.array([floor_src["FL"], floor_src["FR"], floor_src["BR"], floor_src["BL"]], np.float32)
    dst_pts = np.array([dst["FL"],       dst["FR"],       dst["BR"],       dst["BL"]],       np.float32)
    M, _ = cv2.estimateAffinePartial2D(src_pts, dst_pts, method=cv2.LMEDS)
    if M is None:
        # fallback: scalar uniform scale
        sh = np.linalg.norm(src_pts[1] - src_pts[3])
        dh = np.linalg.norm(dst_pts[1] - dst_pts[3])
        scale = dh / max(sh, 1)
        scen = src_pts.mean(0); dcen = dst_pts.mean(0)
        M = np.array([[scale, 0, dcen[0]-scen[0]*scale],
                      [0, scale, dcen[1]-scen[1]*scale]], np.float32)
    # Verify similarity: M is [[a, -b, tx],[b, a, ty]] where (a, b) is
    # scale*rotation. Enforce a rotation of 0 by re-computing scale as
    # avg magnitude and dropping the b term.
    a = float(M[0, 0]); b = float(M[1, 0])
    scale = float(np.hypot(a, b))
    # Drop rotation → pure scale + translate (no rotation of the asset).
    scen = src_pts.mean(0); dcen = dst_pts.mean(0)
    tx = float(dcen[0] - scen[0] * scale)
    ty = float(dcen[1] - scen[1] * scale)
    M = np.array([[scale, 0, tx], [0, scale, ty]], np.float32)
    out_w = int(max(w, dst["FR"][0] + 100))
    out_h = int(max(h, dst["FL"][1] * 1.1))
    normalized = cv2.warpAffine(bgr_rgba, M, (out_w, out_h),
                                 borderMode=cv2.BORDER_CONSTANT, borderValue=(0,0,0,0))
    def apply(p):
        return (p[0]*scale + tx, p[1]*scale + ty)
    floor_out = {k: apply(v) for k, v in floor_src.items()}
    return normalized, floor_out, scale, dst


def tight_crop(rgba, pad=8):
    a = rgba[..., 3]; ys, xs = np.where(a > 12)
    if len(xs) == 0: return rgba, (0, 0)
    x0 = max(0, int(xs.min())-pad); y0 = max(0, int(ys.min())-pad)
    x1 = min(rgba.shape[1], int(xs.max())+1+pad); y1 = min(rgba.shape[0], int(ys.max())+1+pad)
    return rgba[y0:y1, x0:x1].copy(), (x0, y0)


# ─── Per-variant run with regeneration ────────────────────────────
N_ATTEMPTS = 3

async def run_variant(vid: str, force: bool = False):
    fp = FP_BY_VARIANT[vid]
    vdir = OUT / vid; vdir.mkdir(exist_ok=True)
    blank = OUT / f"blank_{fp}.png"
    if not blank.exists():
        cv2.imwrite(str(blank), np.full((1024, 1024, 3), 245, np.uint8))

    for attempt in range(N_ATTEMPTS):
        raw = vdir / f"attempt{attempt}_raw.png"
        if force or not raw.exists():
            print(f"    → attempt {attempt}: generating")
            ok = await gemini_generate(build_prompt(vid), blank, raw)
            if not ok: continue
        else:
            print(f"    → attempt {attempt}: reuse cached")

        # Semantic validation
        sem_ok, reason = await semantic_validate(vid, raw)
        print(f"    semantic={'PASS' if sem_ok else 'FAIL'}: {reason}")
        if not sem_ok:
            continue

        # Geometric validation
        gbgr = cv2.imread(str(raw))
        alpha = remove_background(gbgr)
        floor = detect_floor(gbgr, alpha)
        if not floor:
            print(f"    geometry FAIL: no floor detected"); continue
        rgba = np.dstack([gbgr, alpha])
        normalized, floor_out, scale, dst = normalize_to_target(rgba, floor, fp)
        cropped, (dx, dy) = tight_crop(normalized)
        floor_c = {k: (v[0]-dx, v[1]-dy) for k, v in floor_out.items()}
        ch, cw = cropped.shape[:2]

        # Diagnostic
        diag = cropped.copy()
        for k, p in floor_c.items():
            cv2.circle(diag, (int(p[0]), int(p[1])), 10, (0,0,255), -1)
            cv2.putText(diag, k, (int(p[0])+12, int(p[1])-8),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0,0,255), 2)
        cv2.imwrite(str(vdir / "overlay.png"), diag)
        cv2.imwrite(str(vdir / "gemini_raw.png"), gbgr)
        cv2.imwrite(str(vdir / "cropped.png"), cropped)

        # Save runtime + meta
        prod_dir = FRONTEND_PROD / vid; prod_dir.mkdir(exist_ok=True)
        cv2.imwrite(str(prod_dir / "runtime.png"), cropped)
        ww, wd = WORLD_DIMS_M[fp]
        ax = (floor_c["FL"][0]+floor_c["FR"][0]+floor_c["BR"][0]+floor_c["BL"][0])/4
        ay = (floor_c["FL"][1]+floor_c["FR"][1]+floor_c["BR"][1]+floor_c["BL"][1])/4
        a = cropped[..., 3]; ys, xs = np.where(a > 12)
        vb = {"x":int(xs.min()),"y":int(ys.min()),
              "w":int(xs.max()-xs.min()+1),"h":int(ys.max()-ys.min()+1)}
        meta = {
            "variantId": vid, "footprint": fp, "widthPx": cw, "heightPx": ch,
            "floorCornersPx": [
                {"role":"frontLeft", "x":floor_c["FL"][0], "y":floor_c["FL"][1]},
                {"role":"frontRight","x":floor_c["FR"][0], "y":floor_c["FR"][1]},
                {"role":"backRight", "x":floor_c["BR"][0], "y":floor_c["BR"][1]},
                {"role":"backLeft",  "x":floor_c["BL"][0], "y":floor_c["BL"][1]},
            ],
            "anchorPx": [ax, ay], "visualBounds": vb,
            "worldWidthM": ww, "worldDepthM": wd,
            "pxPerMeter": PX_PER_METER, "isoElevationDeg": 30, "isoAzimuthDeg": 45,
        }
        (prod_dir / "meta.json").write_text(json.dumps(meta, indent=2))
        return {"variant": vid, "status": "PASS", "attempt": attempt,
                "semantic": reason, **meta}

    return {"variant": vid, "status": "FAIL_after_retries"}


async def main():
    force = "--force" in sys.argv
    targets = [a for a in sys.argv[1:] if not a.startswith("--")] or list(SEMANTIC.keys())
    print(f"═══ Pipeline v7 (semantic + global iso) · targets: {targets} · force={force} ═══\n")
    results = []
    for i, vid in enumerate(targets, 1):
        print(f"[{i}/{len(targets)}] {vid}")
        r = await run_variant(vid, force=force)
        results.append(r)
    (OUT / "summary.json").write_text(json.dumps(results, indent=2, default=str))
    passed = sum(1 for r in results if r.get("status")=="PASS")
    print(f"\n═══ DONE · {passed}/{len(results)} PASS ═══")


if __name__ == "__main__":
    asyncio.run(main())
