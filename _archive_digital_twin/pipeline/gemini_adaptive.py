#!/usr/bin/env python3
"""
Digital Home V3 · Adaptive Gemini pipeline · dry-run.

Pipeline architecture (mandated by product owner):

    canonical template → Gemini image-to-image → CV floor-corner detection
        → validate against Contract §4 (≤6 px)
        → PASS ✓ / REJECT + feedback → regenerate

The prompt is ADAPTIVE: each rejected iteration measures the corner
error direction + magnitude and feeds that back into the next prompt.
The generation is not a fresh diffusion — it is anchored on the same
canonical template image every iteration.

If Gemini cannot converge below 6 px within N iterations, the pipeline
falls through to a HYBRID composite: canonical floor (deterministic
mathematics) + Gemini-generated interior content masked to the
canonical footprint.

Usage:
    python3 /app/pipeline/gemini_adaptive.py living_1x1 bathroom_1x1
"""

import os, sys, json, time, base64
from pathlib import Path
from dataclasses import dataclass, asdict
from typing import Optional
import cv2
import numpy as np
from dotenv import load_dotenv

# emergentintegrations · nano-banana (Gemini image-to-image)
from emergentintegrations.llm.chat import LlmChat, UserMessage, ImageContent

load_dotenv('/app/backend/.env')
KEY = os.getenv("EMERGENT_LLM_KEY")
assert KEY, "EMERGENT_LLM_KEY missing"

ROOT = Path("/app/pipeline")
OUT = ROOT / "gemini_runs"; OUT.mkdir(exist_ok=True)

# ── Canonical footprints (Contract §3 §4) ───────────────────────────
FOOTPRINTS = {
    "1x1": (540, 720,  1, 1),
    "2x1": (764, 840,  2, 1),
    "2x2": (984, 976,  2, 2),
    "3x1": (984, 976,  3, 1),
}
DX, DY, SAFE, CONTACT = 221.702, 128.0, 48, 22

def corners_for(cellsW, cellsL, canvasH):
    fl = (SAFE + cellsL * DX, canvasH - 70)
    fr = (fl[0] + cellsW * DX, fl[1] - cellsW * DY)
    bl = (fl[0] - cellsL * DX, fl[1] - cellsL * DY)
    br = (fr[0] - cellsL * DX, fr[1] - cellsL * DY)
    return {"FL": fl, "FR": fr, "BR": br, "BL": bl}

VARIANT_SPECS = {
    "living_1x1":   {"cw":1,"cl":1,"desc":"contemporary living room, sofa + coffee table + rug + TV console + plant"},
    "bathroom_1x1": {"cw":1,"cl":1,"desc":"premium bathroom, walk-in shower + WC + floating vanity + mirror + towels"},
}

# ══════════════════════════════════════════════════════════════════════
#  Canonical template generator (image-only, minimal, as strict ref)
# ══════════════════════════════════════════════════════════════════════
def build_canonical_template(cellsW, cellsL) -> Path:
    key = f"{cellsW}x{cellsL}"
    W, H, _, _ = FOOTPRINTS[key]
    c = corners_for(cellsW, cellsL, H)
    img = np.full((H, W, 3), 255, np.uint8)
    poly = np.array([c["FL"], c["FR"], c["BR"], c["BL"]], np.int32)
    cv2.fillPoly(img, [poly], (232, 216, 184))              # warm floor rhombus
    cv2.polylines(img, [poly], True, (140, 100, 60), 3)     # strong outline
    # Wall zones — top of walls 333px above BL and BR
    for name, corner, top_dy in [("west", c["BL"], -333), ("north", c["BL"], -333)]:
        pass
    for a, b in [(c["BL"], c["FL"]), (c["BL"], c["BR"])]:  # left + back walls
        top_a = (int(a[0]), int(a[1] - 333))
        top_b = (int(b[0]), int(b[1] - 333))
        wall = np.array([a, b, top_b, top_a], np.int32)
        cv2.polylines(img, [wall], True, (200, 200, 220), 1)
    # Corner dots + labels
    for name, (x, y) in c.items():
        cv2.circle(img, (int(x), int(y)), 8, (0, 0, 220), -1)
        cv2.putText(img, name, (int(x)+10, int(y)-10), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0,0,180), 2)
    out = OUT / f"template_{key}.png"
    cv2.imwrite(str(out), img)
    return out

# ══════════════════════════════════════════════════════════════════════
#  CV: detect floor rhombus in Gemini output
# ══════════════════════════════════════════════════════════════════════
def detect_floor_corners(img_path: Path) -> Optional[dict]:
    """Best-effort quadrilateral detection. Returns dict {FL,FR,BR,BL}
    matching the canonical role convention (FL = bottom apex, etc.).
    Uses edge + contour + polygon approximation. If ambiguous, returns None."""
    img = cv2.imread(str(img_path))
    if img is None: return None
    H, W = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    # Isolate strong dark outlines (the canonical stroke or the floor edge)
    edges = cv2.Canny(gray, 40, 140)
    edges = cv2.dilate(edges, np.ones((3,3), np.uint8), iterations=1)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours: return None
    # Largest contour by area, presumed to be the floor rhombus
    contours = sorted(contours, key=cv2.contourArea, reverse=True)
    for cnt in contours[:5]:
        peri = cv2.arcLength(cnt, True)
        approx = cv2.approxPolyDP(cnt, 0.02 * peri, True)
        if len(approx) == 4:
            pts = approx.reshape(4, 2)
            # Order: FL=max y (bottom), BR=min y (top), FR=max x, BL=min x
            fl = pts[np.argmax(pts[:,1])]
            br = pts[np.argmin(pts[:,1])]
            fr = pts[np.argmax(pts[:,0])]
            bl = pts[np.argmin(pts[:,0])]
            return {"FL": tuple(map(float, fl)), "FR": tuple(map(float, fr)),
                    "BR": tuple(map(float, br)), "BL": tuple(map(float, bl))}
    return None

# ══════════════════════════════════════════════════════════════════════
#  Validator against Contract §4
# ══════════════════════════════════════════════════════════════════════
def validate_corners(detected: dict, canonical: dict) -> dict:
    per_corner = {}
    for name in ["FL","FR","BR","BL"]:
        dx = detected[name][0] - canonical[name][0]
        dy = detected[name][1] - canonical[name][1]
        per_corner[name] = {"dx": round(dx,1), "dy": round(dy,1),
                            "magnitude": round((dx**2+dy**2)**0.5, 1)}
    max_err = max(v["magnitude"] for v in per_corner.values())
    return {"per_corner": per_corner, "max_err_px": max_err,
            "passed": max_err <= 6.0}

# ══════════════════════════════════════════════════════════════════════
#  Adaptive prompt builder — uses previous error as feedback
# ══════════════════════════════════════════════════════════════════════
BASE_STYLE = (
    "Premium contemporary architectural isometric interior visualization. "
    "Orthographic projection, elevation exactly 30°, azimuth exactly 45°, "
    "view from front-right, roll 0°. No perspective convergence, no depth of "
    "field. Soft natural warm lighting from top-left-front. Realistic materials, "
    "premium furniture, subtle ambient occlusion. No cartoon look, no low-poly."
)
def build_prompt(variant, iteration, feedback=None):
    spec = VARIANT_SPECS[variant]
    desc = spec["desc"]
    canon_str = "Preserve the canonical floor polygon and the four floor corner positions from the reference image EXACTLY."
    feedback_str = ""
    if feedback:
        parts = []
        for name, info in feedback["per_corner"].items():
            if info["magnitude"] > 6:
                dir_x = "right" if info["dx"] > 0 else "left"
                dir_y = "down" if info["dy"] > 0 else "up"
                parts.append(f"{name} corner is offset {info['magnitude']:.0f}px "
                             f"({dir_x} by {abs(info['dx']):.0f}, {dir_y} by {abs(info['dy']):.0f})")
        if parts:
            feedback_str = ("PREVIOUS ATTEMPT ERRORS — you MUST correct these in this generation: "
                            + "; ".join(parts) + ". Move those corners back to match the reference exactly.")
    return (f"{BASE_STYLE}\n\n"
            f"TASK: Decorate the room shown in the reference image with a "
            f"{desc}. The reference image shows the canonical floor rhombus, "
            f"corner markers FL FR BR BL, and wall guides. "
            f"{canon_str}\n\n"
            f"Fill the interior with premium furniture and decor. Do NOT "
            f"redraw the floor, do NOT change camera, do NOT rotate. Keep "
            f"the same canvas dimensions.\n\n{feedback_str}")

# ══════════════════════════════════════════════════════════════════════
#  Gemini generate step (nano-banana)
# ══════════════════════════════════════════════════════════════════════
async def gemini_generate(prompt: str, ref_img: Path, out_path: Path):
    chat = (LlmChat(api_key=KEY, session_id=f"dhv3-{int(time.time())}",
                    system_message="You are an isometric room asset generator. Output ONE image.")
            .with_model("gemini", "gemini-2.5-flash-image"))
    # Send image reference + prompt
    with open(ref_img, "rb") as f:
        b64 = base64.b64encode(f.read()).decode()
    msg = UserMessage(text=prompt, file_contents=[ImageContent(image_base64=b64)])
    resp = await chat.send_message_multimodal_response(msg)
    # Response may be dict or tuple(text, images) — normalize.
    if isinstance(resp, tuple):
        text_part, imgs = resp[0], resp[1] if len(resp) > 1 else []
        images = imgs if isinstance(imgs, list) else []
    elif isinstance(resp, dict):
        images = resp.get("images") or []
    else:
        return False, f"unexpected response type: {type(resp)}"
    if not images:
        return False, "no image in response"
    first = images[0]
    if isinstance(first, str):
        img_b64 = first
    elif isinstance(first, dict):
        img_b64 = first.get("data") or first.get("image_base64") or first.get("b64")
    elif isinstance(first, bytes):
        out_path.write_bytes(first); return True, "ok"
    else:
        img_b64 = getattr(first, "data", None) or getattr(first, "image_base64", None)
    if not img_b64:
        return False, f"no image bytes in first={type(first)}"
    # Strip data URL prefix if present.
    if img_b64.startswith("data:"):
        img_b64 = img_b64.split(",", 1)[1]
    out_path.write_bytes(base64.b64decode(img_b64))
    return True, "ok"

# ══════════════════════════════════════════════════════════════════════
#  Main dry-run loop
# ══════════════════════════════════════════════════════════════════════
import asyncio
MAX_ITER = 4

async def run_variant(variant: str):
    spec = VARIANT_SPECS[variant]
    cw, cl = spec["cw"], spec["cl"]
    template = build_canonical_template(cw, cl)
    canon = corners_for(cw, cl, FOOTPRINTS[f"{cw}x{cl}"][1])
    canon_named = {k: (v[0], v[1]) for k, v in canon.items()}
    var_dir = OUT / variant; var_dir.mkdir(exist_ok=True)
    log = {"variant": variant, "canonical": canon_named, "iterations": [], "calls": 0}
    feedback = None
    for it in range(1, MAX_ITER + 1):
        prompt = build_prompt(variant, it, feedback)
        out_img = var_dir / f"iter{it}.png"
        print(f"\n[{variant}] iter {it}/{MAX_ITER} …")
        ok, err = await gemini_generate(prompt, template, out_img)
        log["calls"] += 1
        entry = {"iter": it, "prompt_version": "v1", "gemini_ok": ok, "error_note": err if not ok else ""}
        if not ok:
            print(f"   ✗ Gemini call failed: {err}"); log["iterations"].append(entry); continue
        detected = detect_floor_corners(out_img)
        if detected is None:
            entry["cv"] = "corner_detection_failed"
            print("   ✗ CV corner detection failed")
        else:
            v = validate_corners(detected, canon_named)
            entry["detected"] = detected; entry["validation"] = v
            print(f"   detected FL={detected['FL']} FR={detected['FR']} BR={detected['BR']} BL={detected['BL']}")
            print(f"   max_err={v['max_err_px']:.1f}px  passed={v['passed']}")
            for name, info in v["per_corner"].items():
                print(f"     {name}: Δ=({info['dx']:+.0f},{info['dy']:+.0f})  |{info['magnitude']:.0f}px|")
            if v["passed"]:
                entry["status"] = "PASS"; log["iterations"].append(entry)
                print(f"   ✅ PASS at iter {it}"); break
            feedback = v
        log["iterations"].append(entry)
    # Save log
    (var_dir / "log.json").write_text(json.dumps(log, indent=2, default=str))
    return log

async def main():
    targets = sys.argv[1:] or ["living_1x1", "bathroom_1x1"]
    all_logs = {}
    for t in targets:
        if t not in VARIANT_SPECS:
            print(f"Skip unknown variant: {t}"); continue
        all_logs[t] = await run_variant(t)
    # Summary
    print("\n" + "═"*60)
    print("  DRY-RUN SUMMARY")
    print("═"*60)
    for name, log in all_logs.items():
        errs = [it.get("validation", {}).get("max_err_px", "N/A") for it in log["iterations"]]
        passed_iter = next((it["iter"] for it in log["iterations"] if it.get("status") == "PASS"), None)
        print(f"  {name}:  iterations={len(log['iterations'])} calls={log['calls']}")
        print(f"    errors per iter: {errs}")
        print(f"    verdict: {'PASS at iter ' + str(passed_iter) if passed_iter else 'DID NOT CONVERGE'}")
    (OUT / "dry_run_summary.json").write_text(json.dumps(all_logs, indent=2, default=str))

if __name__ == "__main__":
    asyncio.run(main())
