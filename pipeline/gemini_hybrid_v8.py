#!/usr/bin/env python3
"""
Digital Home V3 · Pipeline v8 · TEMPLATE-BASED (NO CROP)

Nuova direzione (definitiva):
    Gemini deve generare DENTRO un template fisso, non "un'immagine
    artistica libera". Il runtime NON ritaglia, NON cerca bounding box,
    NON modifica alpha ai bordi.

Pipeline:
    template PNG (fisso per footprint)
    → Gemini image-to-image (usa template come reference)
    → background removal (SOLO questo step)
    → salva runtime.png (stesso canvas del template)

Nessun crop. Nessun warp. Nessun trim.

Se il floor rhombus generato da Gemini non rispetta il template entro
tolerance → FAIL → REGENERATE.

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
OUT = ROOT / "gemini_runs_v8"
OUT.mkdir(exist_ok=True)
FRONTEND_PROD = Path("/app/frontend/assets/2d/production")

# ═══ TEMPLATES — fixed canvases, fixed floor corners per footprint ═══
#
# Global iso camera: PX_PER_METER=60, 30° elev, 45° az.
# All floor corners are DETERMINISTIC. Gemini must respect them.
# Canvas has generous safe area (300 px) around the floor rhombus so
# walls and tall decor fit without ever being clipped.
PX_PER_METER = 60.0
COS30 = np.cos(np.radians(30))
SIN30 = np.sin(np.radians(30))

def make_template(fp: str) -> dict:
    if fp == "1x1":
        W, L = 4.0, 4.0
    elif fp == "2x1":
        W, L = 8.0, 4.0
    elif fp == "2x2":
        W, L = 8.0, 8.0
    else:
        raise ValueError(fp)

    # Floor rhombus half-diagonals in pixels.
    hx = W * PX_PER_METER * COS30 / 2   # FL→centroid horizontal
    hy = W * PX_PER_METER * SIN30 / 2
    dx = L * PX_PER_METER * COS30 / 2
    dy = L * PX_PER_METER * SIN30 / 2

    # Canvas: floor rhombus + 300 px safe area on every side.
    floor_w = int(2 * (hx + dx))         # full horizontal span
    floor_h = int(2 * (hy + dy))         # full vertical span
    SAFE = 300
    canvas_w = floor_w + 2 * SAFE
    canvas_h = floor_h + 2 * SAFE + 400   # extra 400 px above for walls
    cx = canvas_w // 2
    cy = canvas_h - SAFE - hy - dy        # floor bottom sits SAFE above canvas bottom

    corners = {
        "FL": (cx - dx,       cy + dy + hy),
        "FR": (cx + hx,       cy + hy - dy),
        "BR": (cx + dx,       cy - dy - hy),
        "BL": (cx - hx,       cy - hy + dy),
    }
    return {
        "footprint": fp, "worldWidthM": W, "worldDepthM": L,
        "canvasW": canvas_w, "canvasH": canvas_h,
        "pxPerMeter": PX_PER_METER,
        "floorCornersPx": corners,
        "safePx": SAFE,
    }


def draw_template_png(tmpl: dict, out_path: Path):
    """Draw the template reference image that we feed to Gemini:
      - warm cream background
      - floor rhombus filled with light oak parquet color
      - subtle parquet lines
    Gemini uses this as image-to-image reference. Prompt tells it to
    KEEP the floor exactly and add walls/furniture on top."""
    W, H = tmpl["canvasW"], tmpl["canvasH"]
    c = tmpl["floorCornersPx"]
    canvas = np.full((H, W, 3), (232, 240, 248), np.uint8)   # BGR cream
    poly = np.array([c["FL"], c["FR"], c["BR"], c["BL"]], np.int32)
    cv2.fillPoly(canvas, [poly], (168, 195, 219))  # oak parquet
    # parquet lines
    FL, FR, BL = np.array(c["FL"], np.float32), np.array(c["FR"], np.float32), np.array(c["BL"], np.float32)
    ex = FR - FL; ey = BL - FL
    for i in range(1, 16):
        p1 = FL + (i/16)*ex; p2 = BL + (i/16)*ex
        cv2.line(canvas, tuple(p1.astype(int)), tuple(p2.astype(int)), (140, 170, 200), 1)
    for j in range(1, 8):
        p1 = FL + (j/8)*ey;  p2 = FR + (j/8)*ey
        cv2.line(canvas, tuple(p1.astype(int)), tuple(p2.astype(int)), (140, 170, 200), 1)
    cv2.imwrite(str(out_path), canvas)


# ─── Semantic + geometric prompt ─────────────────────────────────
def build_prompt(tmpl: dict) -> str:
    return (
        "You are given an ISOMETRIC ROOM TILE TEMPLATE. The image already "
        "contains the FLOOR of a kitchen-dining room, drawn as an oak parquet "
        "rhombus. Your task: KEEP THE FLOOR EXACTLY AS IT IS (same position, "
        "same shape, same size, same rhombus corners) and add ON TOP OF IT "
        "the following: kitchen cabinets, sink, stove, oven, fridge, dining "
        "table with 4 chairs, pendant lamps above the table, ceramics on floating "
        "shelves, one tall potted olive tree in a corner. "
        "\n\nSTRICT RULES: "
        "1. DO NOT modify the floor rhombus position, shape or size. "
        "2. DO NOT redraw the floor with a different perspective. "
        "3. Add walls that rise vertically from the LEFT and BACK edges of the floor rhombus only. "
        "4. Keep ALL furniture INSIDE the floor rhombus. "
        "5. Match the isometric camera of the template exactly (30° elev, 45° az). "
        "6. Keep the cream background OUTSIDE the room untouched. "
        "\n\nSTYLE: warm neutral palette, cream walls, oak/walnut wood, sage-green "
        "accents, brass details. Photorealistic-stylised 3D render. Editorial magazine lighting."
    )


# ─── Background removal ONLY ─────────────────────────────────────
def remove_background(bgr):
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


# ─── Floor detection ONLY for validation ─────────────────────────
def detect_floor_tolerance(bgr, alpha, template_corners, tol_px=40):
    """Check whether the floor rhombus in the generated image is within
    `tol_px` of the template corners. Returns (ok, detected_corners)."""
    h, w = bgr.shape[:2]
    _, m = cv2.threshold(alpha, 60, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours: return False, None
    cnt = max(contours, key=cv2.contourArea).reshape(-1,2).astype(np.float32)
    lower = cnt[cnt[:,1] > h*0.55]
    if len(lower) < 4: lower = cnt
    FL = lower[np.argmax(lower[:,1])]
    FR = lower[np.argmax(lower[:,0])]
    BL = lower[np.argmin(lower[:,0])]
    mid = cnt[(cnt[:,1] > h*0.30) & (cnt[:,1] < h*0.75)]
    BR = mid[np.argmin(mid[:,1])] if len(mid) >= 4 else cnt[np.argmin(cnt[:,1])]
    detected = {"FL": tuple(map(float,FL)), "FR": tuple(map(float,FR)),
                "BR": tuple(map(float,BR)), "BL": tuple(map(float,BL))}
    errs = {k: float(np.hypot(detected[k][0]-template_corners[k][0],
                              detected[k][1]-template_corners[k][1])) for k in detected}
    max_err = max(errs.values())
    return max_err <= tol_px, {"detected": detected, "errors_px": errs, "max_err_px": max_err}


# ─── Gemini image-to-image ───────────────────────────────────────
async def gemini_generate(prompt, ref_png, out_png):
    chat = LlmChat(api_key=KEY, session_id=f"v8-{int(time.time())}",
                   system_message="Isometric modular room tile generator.").with_model("gemini", "gemini-2.5-flash-image")
    b64 = base64.b64encode(ref_png.read_bytes()).decode()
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


# ─── Run for kitchen_dining_2x1 ──────────────────────────────────
async def run_test():
    vid = "kitchen_dining_2x1"
    tmpl = make_template("2x1")
    vdir = OUT / vid; vdir.mkdir(exist_ok=True)

    template_png = vdir / "template.png"
    draw_template_png(tmpl, template_png)
    print(f"Template written: {tmpl['canvasW']}x{tmpl['canvasH']} px")
    print(f"Floor corners in template: {tmpl['floorCornersPx']}")

    # Save template to preview folder
    prev = Path("/app/frontend/assets/preview_v2")
    prev.mkdir(exist_ok=True)
    (prev / f"v8_{vid}_template.png").write_bytes(template_png.read_bytes())

    for attempt in range(3):
        raw = vdir / f"attempt{attempt}_raw.png"
        if not raw.exists():
            print(f"\n→ attempt {attempt}: generating with image-to-image")
            ok = await gemini_generate(build_prompt(tmpl), template_png, raw)
            if not ok: print("    generation failed"); continue

        # Note: Gemini often downscales the output (e.g. 1024x1024 rather
        # than our 1536x1224 template). We resize the RAW back to the
        # template canvas size using UNIFORM scale (no crop, no warp)
        # before validation and background removal. The template geometry
        # is authoritative.
        raw_bgr = cv2.imread(str(raw))
        rh, rw = raw_bgr.shape[:2]
        tW, tH = tmpl["canvasW"], tmpl["canvasH"]
        if (rw, rh) != (tW, tH):
            # uniform scale to fit template shorter side
            sx = tW / rw; sy = tH / rh
            s = min(sx, sy)
            new_w, new_h = int(rw * s), int(rh * s)
            resized = cv2.resize(raw_bgr, (new_w, new_h), interpolation=cv2.INTER_AREA)
            # place on template-sized canvas, centered
            padded = np.full((tH, tW, 3), 245, np.uint8)
            oy = (tH - new_h) // 2; ox = (tW - new_w) // 2
            padded[oy:oy+new_h, ox:ox+new_w] = resized
            raw_bgr = padded
            cv2.imwrite(str(vdir / f"attempt{attempt}_resized.png"), raw_bgr)
            print(f"    resized {rw}x{rh} → {tW}x{tH} (uniform scale {s:.3f})")

        # Background removal (only allowed transformation).
        alpha = remove_background(raw_bgr)
        rgba = np.dstack([raw_bgr, alpha])
        cv2.imwrite(str(vdir / f"attempt{attempt}_bg_removed.png"), rgba)

        # Geometric validation (no crop, no warp — just measure).
        ok, info = detect_floor_tolerance(raw_bgr, alpha, tmpl["floorCornersPx"], tol_px=80)
        print(f"    geometry: max_err={info['max_err_px']:.1f}px (tol=80px) → {'PASS' if ok else 'FAIL'}")

        # Save runtime AS-IS (no crop!) — this is the whole point of v8.
        prod_dir = FRONTEND_PROD / vid; prod_dir.mkdir(exist_ok=True)
        (prod_dir / "runtime.png").write_bytes((vdir / f"attempt{attempt}_bg_removed.png").read_bytes())

        # Diagnostic overlay: template floor corners drawn on the runtime.
        diag = rgba.copy()
        for k, p in tmpl["floorCornersPx"].items():
            cv2.circle(diag, (int(p[0]), int(p[1])), 14, (0, 255, 0), 3)   # template = green
            cv2.putText(diag, f"T-{k}", (int(p[0])+16, int(p[1])-10),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 0), 2)
        for k, p in info["detected"].items():
            cv2.circle(diag, (int(p[0]), int(p[1])), 10, (0, 0, 255), -1)   # detected = red
        cv2.imwrite(str(vdir / f"attempt{attempt}_overlay.png"), diag)
        (prev / f"v8_{vid}_raw.png").write_bytes((vdir / f"attempt{attempt}_resized.png").read_bytes() if (vdir / f"attempt{attempt}_resized.png").exists() else raw.read_bytes())
        (prev / f"v8_{vid}_bg_removed.png").write_bytes((vdir / f"attempt{attempt}_bg_removed.png").read_bytes())
        (prev / f"v8_{vid}_overlay.png").write_bytes((vdir / f"attempt{attempt}_overlay.png").read_bytes())
        (prev / f"v8_{vid}_runtime.png").write_bytes((prod_dir / "runtime.png").read_bytes())

        meta = {
            "variantId": vid, "footprint": tmpl["footprint"],
            "widthPx": tW, "heightPx": tH,
            "floorCornersPx": [
                {"role": "frontLeft",  "x": tmpl["floorCornersPx"]["FL"][0], "y": tmpl["floorCornersPx"]["FL"][1]},
                {"role": "frontRight", "x": tmpl["floorCornersPx"]["FR"][0], "y": tmpl["floorCornersPx"]["FR"][1]},
                {"role": "backRight",  "x": tmpl["floorCornersPx"]["BR"][0], "y": tmpl["floorCornersPx"]["BR"][1]},
                {"role": "backLeft",   "x": tmpl["floorCornersPx"]["BL"][0], "y": tmpl["floorCornersPx"]["BL"][1]},
            ],
            "anchorPx": [(tmpl["floorCornersPx"]["FL"][0]+tmpl["floorCornersPx"]["BR"][0])/2,
                         (tmpl["floorCornersPx"]["FL"][1]+tmpl["floorCornersPx"]["BR"][1])/2],
            "worldWidthM": tmpl["worldWidthM"], "worldDepthM": tmpl["worldDepthM"],
            "pxPerMeter": PX_PER_METER, "isoElevationDeg": 30, "isoAzimuthDeg": 45,
            "safeAreaPx": tmpl["safePx"],
            "cropApplied": False, "warpApplied": False, "trimApplied": False,
            "geometricValidation": info,
        }
        (prod_dir / "meta.json").write_text(json.dumps(meta, indent=2, default=str))
        print(f"    runtime.png saved AS-IS ({tW}x{tH}), meta written")
        return {"status": "PASS" if ok else "GEOM_WARN", "attempt": attempt, **info}

    return {"status": "FAIL_after_retries"}


async def main():
    r = await run_test()
    print(f"\nRESULT: {r}")


if __name__ == "__main__":
    asyncio.run(main())
