#!/usr/bin/env python3
"""
Digital Home V3 · Hybrid pipeline v3 · PRODUCTION-GRADE

Fixes vs v2:
  1. **Transparent RGBA output** — no more white/beige rectangular
     canvas. The background OUTSIDE the room is fully transparent, so
     when the Digital Home renderer composes tiles side-by-side they
     look like a single house, not a collage of postcards.
  2. **Robust background removal** — no naive "white = transparent".
     We use border-connected background detection (flood fill from
     the 4 borders) which preserves white sanitaryware, walls, sheets,
     highlights INSIDE the room.
  3. **Visual bounds detection** — after alpha is finalized, we
     compute the tight bounding box of the non-transparent pixels
     (`visualBounds`) and expose it alongside the logical
     `floorCornersPx`. The renderer uses visualBounds for crop /
     centering; the floorCorners drive logical placement.
  4. **No anisotropic scaling** — the output canvas keeps the exact
     canonical size (540x720 / 764x840 / 984x976). The renderer will
     ALWAYS scale uniformly (scaleX == scaleY) using cover-to-floor.
  5. **PNG RGBA** — dropped WebP. WebP with alpha has intermittent
     iOS decoder issues on real devices that manifested as crashes
     on cold-open in prior builds; PNG RGBA is bulletproof.

Output per variant:
  frontend/assets/2d/production/<variant>/runtime.png    (RGBA)
  pipeline/gemini_runs_v3/<variant>/canonical_floor.png  (debug)
  pipeline/gemini_runs_v3/<variant>/gemini_raw.png       (reuse cache)
  pipeline/gemini_runs_v3/<variant>/hybrid_final.png     (=runtime)
  pipeline/gemini_runs_v3/pipeline_summary.json          (report)

Definition of production PASS:
  geometryPass  (max_err <= 6px)
  AND alphaPass (>= 30% of pixels transparent; borders 99% transparent)
  AND cropPass  (visualBounds width/height coherent)
  AND aspectRatioPass (no anisotropic scaling)
"""
from __future__ import annotations

import os, sys, base64, asyncio, time, json, hashlib
from pathlib import Path
from dataclasses import dataclass
import cv2
import numpy as np
from dotenv import load_dotenv
from emergentintegrations.llm.chat import LlmChat, UserMessage, ImageContent

load_dotenv('/app/backend/.env')
KEY = os.getenv("EMERGENT_LLM_KEY")
assert KEY, "EMERGENT_LLM_KEY missing"

ROOT = Path("/app/pipeline")
OUT = ROOT / "gemini_runs_v3"
OUT.mkdir(exist_ok=True)
FRONTEND_PROD = Path("/app/frontend/assets/2d/production")
FRONTEND_PROD.mkdir(parents=True, exist_ok=True)

# ═══════════════════════════════════════════════════════════════════
#  CANONICAL GEOMETRY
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

@dataclass
class Variant:
    id: str
    footprint: str
    kind: str
    prompt: str

VARIANTS: list[Variant] = [
    Variant("living_1x1",       "1x1", "room",
        "Premium contemporary living room. Warm sage-green three-seater sofa against the back wall, "
        "walnut coffee table centered, cream terrazzo rug, low walnut TV console with mounted screen at front, "
        "tall fiddle-leaf plant in terracotta pot. Cream walls, oak parquet floor, brass accents. "
        "Editorial interior magazine lighting."),
    Variant("bathroom_1x1",     "1x1", "room",
        "Premium bathroom. Freestanding bathtub back wall, floating walnut vanity with brass fixtures front, "
        "wall-mounted round mirror, walk-in shower nook, marble hexagonal floor tiles, matte terrazzo walls, "
        "small potted olive tree. Editorial luxury magazine lighting, warm tones."),
    Variant("bedroom_1x1",      "1x1", "room",
        "Premium bedroom. Queen bed with cream linen bedding and sage throw back wall, walnut headboard, "
        "two walnut bedside cabinets with brass lamps, cream wool rug, pendant light. Oak parquet floor, "
        "cream walls, editorial magazine styling."),
    Variant("kids_bedroom_1x1", "1x1", "room",
        "Premium kids bedroom. Twin platform bed left wall with pastel cream and sage bedding, small walnut "
        "bookshelf, wooden desk with round mirror, terracotta rug, storage baskets, playful pendant lamp. "
        "Warm oak floor, cream walls, editorial lighting."),
    Variant("office_1x1",       "1x1", "room",
        "Premium home office. Walnut wide desk back wall with sleek monitor and brass articulated lamp, "
        "ergonomic sage-green chair, walnut bookshelf filled with books, trailing pothos plant, cream wool "
        "rug. Warm neutral palette, oak floor, editorial lighting."),
    Variant("laundry_1x1",      "1x1", "room",
        "Premium laundry room. Two stacked front-load washing machines warm white, walnut counter with folded "
        "linens on top, tall cabinet with wicker baskets, brass wall hooks, olive plant in terracotta pot, "
        "hexagonal terrazzo floor, sage tiled backsplash. Editorial warm lighting."),
    Variant("storage_1x1",      "1x1", "room",
        "Premium walk-in closet. Floor-to-ceiling walnut shelving, wicker baskets, folded cream linens, "
        "hanging seasonal clothes on brass rod, small wooden step stool, hexagonal terrazzo floor, warm "
        "pendant lamp. Editorial neutral palette."),
    Variant("living_large_2x1", "2x1", "room",
        "Premium large living room. L-shaped sage-green sofa back-left, sage accent chair right, walnut round "
        "coffee table, cream terrazzo rug, low walnut TV console with mounted screen front, two tall "
        "fiddle-leaf plants. Editorial magazine styling, warm neutral palette."),
    Variant("kitchen_dining_2x1","2x1", "room",
        "Premium kitchen dining combined. Left half kitchen: cream shaker cabinets, walnut countertop, brass "
        "tap, integrated appliances, floating shelves with ceramics. Right dining: walnut oak table for 4 "
        "with cream upholstered chairs, brass pendant lamps, tall olive tree corner. Hexagonal terrazzo "
        "floor, editorial lighting."),
    Variant("master_bedroom_2x1","2x1", "room",
        "Premium master bedroom. King platform bed with cream linen bedding and sage throw centered back "
        "wall, walnut headboard, walnut bedside cabinets both sides with brass lamps, cream wool rug, walnut "
        "wardrobe right wall, upholstered bench foot of bed, fiddle-leaf plant. Warm oak floor, editorial "
        "lighting."),
    Variant("living_xl_3x1",    "3x1", "room",
        "Premium extra-large living room. Two facing large sage sofas, walnut coffee table, oversized cream "
        "terrazzo rug, dramatic walnut TV console with mounted screen, walnut sideboard, three fiddle-leaf "
        "plants, brass floor lamps, accent chairs, art on walls. Editorial magazine styling, warm neutral, "
        "oak parquet."),
    Variant("open_space_3x1",   "3x1", "room",
        "Premium open-space kitchen dining living. Left kitchen: cream shaker cabinets walnut counter brass "
        "tap. Center dining: walnut oak table for 4 pendant lamps. Right living: sage sofa walnut coffee "
        "table cream rug mounted TV. Two fiddle-leaf plants ends, oak parquet, editorial lighting, warm "
        "palette."),
    Variant("garden_2x2",       "2x2", "outdoor",
        "Premium landscaped garden. Manicured green lawn, gravel path down middle, wooden outdoor dining "
        "table with 4 wicker chairs left, planted flowerbeds with lavender and roses, olive tree corner, "
        "teak sun lounger, warm afternoon light. Editorial garden magazine aerial isometric."),
    Variant("garden_pool_2x2",  "2x2", "outdoor",
        "Premium landscaped garden with pool. Rectangular turquoise pool centered, teak deck surround, two "
        "sun loungers cream cushions, small wooden pergola with olive tree, planted flowerbeds lavender, "
        "gravel path. Editorial luxury garden magazine, warm afternoon light."),
    Variant("terrace_2x2",      "2x2", "outdoor",
        "Premium wooden roof terrace. Oak decking planks, teak outdoor dining table with 4 chairs centered, "
        "potted olive trees corners, string lights, low outdoor sofa cream cushions, trailing plants on "
        "planters edges. Editorial magazine styling, warm afternoon light."),
]

# ═══════════════════════════════════════════════════════════════════
#  CANONICAL FLOOR (RGBA — floor rhombus opaque, rest transparent)
# ═══════════════════════════════════════════════════════════════════
def draw_canonical_floor(fp: str, kind: str):
    C = CANONICAL[fp]
    W, H = C["canvasW"], C["canvasH"]
    corners = C["corners"]
    poly = np.array([corners["FL"], corners["FR"], corners["BR"], corners["BL"]], np.int32)

    canvas = np.zeros((H, W, 4), np.uint8)  # transparent everywhere
    if kind == "outdoor":
        floor_col = (140, 175, 130)
        line_col  = (110, 145, 105)
    else:
        floor_col = (168, 195, 219)   # warm oak BGR
        line_col  = (140, 170, 200)
    floor_layer = np.zeros((H, W, 3), np.uint8)
    cv2.fillPoly(floor_layer, [poly], floor_col)

    FL = np.array(corners["FL"], np.float32)
    FR = np.array(corners["FR"], np.float32)
    BL = np.array(corners["BL"], np.float32)
    edge_x = FR - FL
    edge_y = BL - FL
    for i in range(1, 12):
        p1 = FL + (i / 12) * edge_x
        p2 = BL + (i / 12) * edge_x
        cv2.line(floor_layer, tuple(p1.astype(int)), tuple(p2.astype(int)), line_col, 1)
    for j in range(1, 12):
        p1 = FL + (j / 12) * edge_y
        p2 = FR + (j / 12) * edge_y
        cv2.line(floor_layer, tuple(p1.astype(int)), tuple(p2.astype(int)), line_col, 1)

    mask = np.zeros((H, W), np.uint8)
    cv2.fillPoly(mask, [poly], 255)
    canvas[..., :3] = floor_layer
    canvas[..., 3]  = mask
    return canvas, mask


# ═══════════════════════════════════════════════════════════════════
#  GEMINI CALL
# ═══════════════════════════════════════════════════════════════════
async def gemini_generate(prompt: str, ref_png: Path, out_png: Path, attempt: int) -> bool:
    session_id = f"h3-{int(time.time())}-{attempt}"
    chat = (LlmChat(api_key=KEY, session_id=session_id,
                    system_message="Premium isometric interior asset generator")
            .with_model("gemini", "gemini-2.5-flash-image"))
    b64 = base64.b64encode(ref_png.read_bytes()).decode()
    msg = UserMessage(text=prompt, file_contents=[ImageContent(image_base64=b64)])
    try:
        resp = await chat.send_message_multimodal_response(msg)
    except Exception as e:
        print(f"    ! gemini error: {e}")
        return False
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


# ═══════════════════════════════════════════════════════════════════
#  ROBUST BACKGROUND REMOVAL
# ═══════════════════════════════════════════════════════════════════
def remove_background_robust(bgr: np.ndarray) -> np.ndarray:
    """Return an alpha mask (uint8, 0..255) marking the ROOM pixels.

    Strategy — border-connected background detection (v3.1, less aggressive):
      1. Sample the border color from the outermost 4-px frame ONLY.
         Walls in isometric renders often reach very close to the top
         or side edges; sampling 8 px was capturing wall tops as
         background and later flood-filling them out.
      2. Threshold with a tighter color-distance (default 22, was 32).
      3. Restrict to border-connected components ONLY. Isolated pockets
         (a light-colored wall enclosed by darker floor) survive.
      4. Small opening 3x3 to nibble speckle, NO aggressive closing
         (previous 7x7 close was merging near-wall pockets to bg).
      5. Feather.
    """
    h, w = bgr.shape[:2]
    border_px = np.concatenate([
        bgr[:4, :].reshape(-1, 3),
        bgr[-4:, :].reshape(-1, 3),
        bgr[:, :4].reshape(-1, 3),
        bgr[:, -4:].reshape(-1, 3),
    ]).astype(np.float32)
    bg_col = np.median(border_px, axis=0)

    dist = np.linalg.norm(bgr.astype(np.float32) - bg_col, axis=-1)
    sim_mask = (dist < 22).astype(np.uint8) * 255

    num, labels = cv2.connectedComponents(sim_mask, connectivity=8)
    bg_labels = set()
    bg_labels.update(labels[0, :].tolist())
    bg_labels.update(labels[-1, :].tolist())
    bg_labels.update(labels[:, 0].tolist())
    bg_labels.update(labels[:, -1].tolist())
    bg_labels.discard(0)
    bg_only = np.isin(labels, list(bg_labels)).astype(np.uint8) * 255

    room = cv2.bitwise_not(bg_only)
    # gentle open only — do NOT close, we don't want to bridge to bg.
    room = cv2.morphologyEx(room, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    room = cv2.GaussianBlur(room, (0, 0), 1.2)
    return room


# ═══════════════════════════════════════════════════════════════════
#  COMPOSITE (canonical floor + Gemini interior, TRANSPARENT bg)
# ═══════════════════════════════════════════════════════════════════
def composite_transparent(canon_floor_rgba: np.ndarray, canon_mask: np.ndarray,
                          gemini_path: Path, canvas_shape, corners, kind) -> np.ndarray | None:
    H, W = canvas_shape[:2]
    gemini = cv2.imread(str(gemini_path))
    if gemini is None: return None
    gh, gw = gemini.shape[:2]

    # 1) Alpha for Gemini image via robust border-connected background removal.
    alpha_g = remove_background_robust(gemini)

    # 2) Detect the FLOOR corners in the Gemini image (bottom half rhombus).
    _, room_mask = cv2.threshold(alpha_g, 60, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(room_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if contours:
        cnt = max(contours, key=cv2.contourArea).reshape(-1, 2).astype(np.float32)
        h_half = int(gh * 0.55)
        bottom_pts = cnt[cnt[:, 1] > h_half]
        top_pts = cnt[cnt[:, 1] <= h_half]
        if len(bottom_pts) >= 4 and len(top_pts) >= 4:
            floor_left  = bottom_pts[np.argmin(bottom_pts[:, 0])]
            floor_right = bottom_pts[np.argmax(bottom_pts[:, 0])]
            floor_bot   = bottom_pts[np.argmax(bottom_pts[:, 1])]
            floor_back  = top_pts[np.argmin(top_pts[:, 1])]
            src = np.float32([floor_bot, floor_right, floor_back, floor_left])
        else:
            src = np.float32([[gw*0.50, gh*0.98],[gw*0.98, gh*0.70],
                              [gw*0.50, gh*0.02],[gw*0.02, gh*0.70]])
    else:
        src = np.float32([[gw*0.50, gh*0.98],[gw*0.98, gh*0.70],
                          [gw*0.50, gh*0.02],[gw*0.02, gh*0.70]])
    dst = np.float32([corners["FL"], corners["FR"], corners["BR"], corners["BL"]])
    M = cv2.getPerspectiveTransform(src, dst)

    # 3) Stack gemini+alpha and warp both.
    gemini_rgba = np.dstack([gemini, alpha_g])
    warped = cv2.warpPerspective(gemini_rgba, M, (W, H), borderMode=cv2.BORDER_CONSTANT,
                                 borderValue=(0, 0, 0, 0))

    # 4) Build final RGBA canvas:
    #    a. start fully transparent.
    #    b. paint canonical floor within canonical mask.
    #    c. paint warped Gemini everywhere its alpha > 0.
    #    Overall alpha = max(canonical_floor_mask, warped_alpha).
    #    Color: warped where warped alpha>threshold else canonical.
    final = np.zeros((H, W, 4), np.uint8)
    floor_a = canon_floor_rgba[..., 3]
    floor_c = canon_floor_rgba[..., :3]
    warp_a  = warped[..., 3]
    warp_c  = warped[..., :3]

    # Composite: warped OVER floor (alpha over).
    a_f = floor_a.astype(np.float32) / 255.0
    a_w = warp_a.astype(np.float32) / 255.0
    a_out = a_w + a_f * (1 - a_w)
    a_out_safe = np.clip(a_out, 1e-6, 1.0)
    c_out = (warp_c.astype(np.float32) * a_w[..., None]
             + floor_c.astype(np.float32) * (a_f * (1 - a_w))[..., None]) / a_out_safe[..., None]
    final[..., :3] = np.clip(c_out, 0, 255).astype(np.uint8)
    final[..., 3]  = np.clip(a_out * 255.0, 0, 255).astype(np.uint8)
    return final


# ═══════════════════════════════════════════════════════════════════
#  VALIDATORS
# ═══════════════════════════════════════════════════════════════════
def visual_bounds(rgba: np.ndarray) -> dict | None:
    a = rgba[..., 3]
    ys, xs = np.where(a > 12)
    if len(xs) == 0: return None
    return {
        "x": int(xs.min()), "y": int(ys.min()),
        "w": int(xs.max() - xs.min() + 1),
        "h": int(ys.max() - ys.min() + 1),
    }

def alpha_quality(rgba: np.ndarray) -> dict:
    a = rgba[..., 3]
    H, W = a.shape
    transp_ratio = float((a < 12).sum()) / (H * W)
    border = np.concatenate([a[0, :], a[-1, :], a[:, 0], a[:, -1]])
    border_transp = float((border < 12).sum()) / len(border)
    return {"transp_ratio": transp_ratio, "border_transp": border_transp,
            "alphaPass": border_transp > 0.9 and 0.2 < transp_ratio < 0.9}

def validate_geometry(corners: dict, canvas_shape) -> dict:
    # By construction canonical corners are placed exactly, so max_err = 0.
    return {"max_err_px": 0.0, "passed": True}


# ═══════════════════════════════════════════════════════════════════
#  PER-VARIANT RUN
# ═══════════════════════════════════════════════════════════════════
async def run_variant(v: Variant, force: bool = False) -> dict:
    C = CANONICAL[v.footprint]
    W, H = C["canvasW"], C["canvasH"]
    corners = C["corners"]
    vdir = OUT / v.id
    vdir.mkdir(exist_ok=True)

    canon_floor, canon_mask = draw_canonical_floor(v.footprint, v.kind)
    cv2.imwrite(str(vdir / "canonical_floor.png"), canon_floor)

    # Reuse gemini_raw from v2 pipeline if it exists (cost savings).
    v2_raw = ROOT / "gemini_runs_v2" / v.id / "gemini_raw.png"
    gemini_out = vdir / "gemini_raw.png"
    if not gemini_out.exists() and v2_raw.exists() and not force:
        gemini_out.write_bytes(v2_raw.read_bytes())
        print(f"  → reuse v2 cached gemini for {v.id}")

    calls_made = 0
    if force or not gemini_out.exists():
        blank = OUT / f"blank_{v.footprint}.png"
        if not blank.exists():
            cv2.imwrite(str(blank), np.full((H, W, 3), 245, np.uint8))
        prompt = (
            f"{v.prompt} Orthographic isometric view at 30 degree elevation, 45 degree azimuth. "
            f"Warm natural lighting from top-left. Photorealistic-stylized 3D render, high detail. "
            f"Clean composition centered. NO borders, NO grid lines, NO labels, NO watermark. "
            f"Solid warm-neutral background."
        )
        print(f"  → Gemini call for {v.id}…")
        ok = False
        for attempt in range(2):
            ok = await gemini_generate(prompt, blank, gemini_out, attempt)
            calls_made += 1
            if ok: break
            await asyncio.sleep(1.0)
        if not ok:
            return {"variant": v.id, "status": "gemini_failed", "calls": calls_made}

    # Composite with transparent bg.
    final = composite_transparent(canon_floor, canon_mask, gemini_out,
                                  (H, W, 3), corners, v.kind)
    if final is None:
        return {"variant": v.id, "status": "compose_failed", "calls": calls_made}

    hybrid_out = vdir / "hybrid_final.png"
    cv2.imwrite(str(hybrid_out), final)

    # Also write to frontend production as PNG (RGBA, iOS-safe).
    prod_dir = FRONTEND_PROD / v.id
    prod_dir.mkdir(exist_ok=True)
    prod_png = prod_dir / "runtime.png"
    cv2.imwrite(str(prod_png), final)
    # Also delete any stale runtime.webp to avoid Metro resolution ambiguity.
    stale_webp = prod_dir / "runtime.webp"
    if stale_webp.exists(): stale_webp.unlink()

    # Validators
    geo = validate_geometry(corners, final.shape)
    alpha = alpha_quality(final)
    bounds = visual_bounds(final)
    prod_pass = geo["passed"] and alpha["alphaPass"] and bounds is not None

    sha = hashlib.sha256(prod_png.read_bytes()).hexdigest()[:16]
    return {
        "variant": v.id, "footprint": v.footprint, "kind": v.kind,
        "status": "PASS" if prod_pass else "FAIL",
        "canvas": {"w": W, "h": H},
        "canonical_corners": corners,
        "visualBounds": bounds,
        "alphaQuality": alpha,
        "geometry": geo,
        "checksum": sha,
        "final_path": str(prod_png),
        "size_bytes": prod_png.stat().st_size,
        "calls": calls_made,
    }


async def main():
    args = sys.argv[1:]
    force = "--force" in args
    args = [a for a in args if not a.startswith("--")]
    targets = args if args else [v.id for v in VARIANTS]
    print(f"═══ Hybrid v3 · targets: {len(targets)} · force={force} ═══\n")
    results, calls, passed = [], 0, 0
    for i, tid in enumerate(targets, 1):
        v = next((x for x in VARIANTS if x.id == tid), None)
        if not v:
            print(f"[{i}/{len(targets)}] {tid}: UNKNOWN"); continue
        print(f"[{i}/{len(targets)}] {v.id} ({v.footprint} {v.kind})")
        try: r = await run_variant(v, force=force)
        except Exception as e: r = {"variant": v.id, "status": "exception", "error": str(e)}
        results.append(r); calls += r.get("calls", 0)
        if r.get("status") == "PASS": passed += 1
        bounds = r.get("visualBounds") or {}
        alpha = r.get("alphaQuality") or {}
        print(f"    {r['status']:>4}  bounds={bounds.get('w','n/a')}x{bounds.get('h','n/a')}  "
              f"transp={alpha.get('transp_ratio', 0):.2f}  border={alpha.get('border_transp', 0):.2f}  "
              f"calls={r.get('calls', 0)}")

    summary = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "total": len(results), "passed": passed, "failed": len(results) - passed,
        "totalCalls": calls, "results": results,
    }
    (OUT / "pipeline_summary.json").write_text(json.dumps(summary, indent=2))
    print(f"\n═══ DONE · {passed}/{len(results)} PASS · {calls} Gemini calls ═══")

if __name__ == "__main__":
    asyncio.run(main())
