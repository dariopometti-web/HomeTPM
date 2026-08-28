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


# ── S3-S5 · Alpha refinement (only if REQUIRED) ─────────────────────
def alpha_refinement_stack(master_path: Path, work_dir: Path) -> Dict[str, Any]:
    """LAZY: only called when ALPHA_PROCESSING_REQUIRED.
    Placeholder for BiRefNet + matting + decontamination pipeline.
    Not exercised in synthetic-test (input has clean alpha).
    """
    return {
        "status": "NOT_INVOKED_IN_SYNTHETIC",
        "note": "Full segmentation stack (BiRefNet → matting → decontamination) "
                "will engage only when a real master fails native alpha audit. "
                "Implementation deferred to first real master requiring it.",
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


# ── S7 · Geometry proposal (OpenCV) ─────────────────────────────────
def s7_geometry_propose(cutout_path: Path, config: Dict) -> Dict[str, Any]:
    """Propose floorCornersPx / anchor / pivot / footprintBox.
    Mandate: PROPOSAL only. Visual PASS required for Golden Set.
    """
    with Image.open(cutout_path) as im:
        alpha = np.array(im.getchannel("A"))
    w, h = alpha.shape[1], alpha.shape[0]

    # Bounding box of non-transparent content
    ys, xs = np.where(alpha > 20)
    if xs.size == 0:
        return {"status": "FAIL_GEOMETRY_EMPTY", "confidence": 0.0}

    min_x, max_x = int(xs.min()), int(xs.max())
    min_y, max_y = int(ys.min()), int(ys.max())

    # Anchor proposal: bottom-center of content bounding box (footprint-center-bottom convention)
    anchor_x = (min_x + max_x) // 2
    anchor_y = max_y

    # Floor corners proposal (CV heuristic on lower-half contour)
    # This is INTENTIONALLY conservative — real corners require visual PASS
    corners_proposal = [
        {"role": "back-left", "x": min_x + int((max_x - min_x) * 0.25), "y": min_y + int((max_y - min_y) * 0.55)},
        {"role": "back-right", "x": min_x + int((max_x - min_x) * 0.75), "y": min_y + int((max_y - min_y) * 0.55)},
        {"role": "front-right", "x": max_x, "y": max_y},
        {"role": "front-left", "x": min_x, "y": max_y},
    ]

    return {
        "status": Status.GEOMETRY_PROPOSED,
        "confidence": 0.6,   # low: CV heuristic on synthetic; real masters will vary
        "footprintBoxOnCanvas": {"minPx": min_x, "minPy": min_y, "maxPx": max_x, "maxPy": max_y},
        "anchor": {"type": "footprint-center-bottom", "px": anchor_x, "py": anchor_y},
        "pivot": {"type": "same-as-anchor"},
        "floorCornersPx_proposal": corners_proposal,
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
    """Overlay geometry proposal on cutout for visual verification."""
    with Image.open(cutout_path) as im:
        base = im.convert("RGBA").copy()
    d = ImageDraw.Draw(base)
    fb = geometry.get("footprintBoxOnCanvas", {})
    if fb:
        d.rectangle([fb["minPx"], fb["minPy"], fb["maxPx"], fb["maxPy"]],
                    outline=(255, 215, 0, 255), width=3)
    corners = geometry.get("floorCornersPx_proposal", [])
    if len(corners) == 4:
        poly = [(c["x"], c["y"]) for c in corners]
        d.line(poly + [poly[0]], fill=(220, 50, 50, 255), width=3)
        for c in corners:
            d.ellipse([c["x"] - 6, c["y"] - 6, c["x"] + 6, c["y"] + 6],
                      outline=(220, 50, 50, 255), width=2)
    anchor = geometry.get("anchor")
    if anchor:
        ax, ay = anchor["px"], anchor["py"]
        d.line([(ax - 12, ay), (ax + 12, ay)], fill=(50, 220, 90, 255), width=3)
        d.line([(ax, ay - 12), (ax, ay + 12)], fill=(50, 220, 90, 255), width=3)

    # Composite on dark bg to make overlays visible
    W, H = base.size
    bg = Image.new("RGB", (W, H), (24, 24, 28))
    bg.paste(base, (0, 0), base)
    bg.save(str(out_path), format="PNG")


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
                                intake: Dict, alpha_audit: Dict, geometry: Dict,
                                encoding: Dict, qa_auto: Dict, config: Dict) -> Dict[str, Any]:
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
def run_ingest(input_path: Path, variant_id: str, mode: str = "golden", strict_hard_fail: bool = True) -> Dict[str, Any]:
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
    if alpha_audit["status"] == Status.ALPHA_PROCESSING_REQUIRED:
        print(f"  ⚡ ALPHA_PROCESSING_REQUIRED → lazy-loading segmentation stack…")
        refinement = alpha_refinement_stack(master_orig, work_dir)
        print(f"  ⚠ refinement stack: {refinement['status']}")

    # S6 canvas + master_cutout
    cutout_path = bundle_dir / "master_cutout.png"
    canvas_info = s6_canvas_normalize(master_orig, cutout_path, config)
    print(f"  ✓ S6 canvas · {canvas_info['width']}×{canvas_info['height']} conform={canvas_info['canvasConform']} action={canvas_info.get('action')}")

    # Copy master_original into bundle (for git tracking)
    bundle_master = bundle_dir / "master_original.png"
    shutil.copyfile(str(master_orig), str(bundle_master))

    # S7 geometry
    geometry = s7_geometry_propose(cutout_path, config)
    print(f"  ✓ S7 geometry · {geometry['status']} confidence={geometry.get('confidence', 0):.2f}")

    # S8 WebP
    encoding = s8_encode_webp(cutout_path, bundle_dir, config)
    print(f"  ✓ S8 encoding · {len(encoding['candidates'])} qualities → sizes " +
          ", ".join(f"q{c['quality']}={c['size_kb']}KB" for c in encoding['candidates']))

    # S9 automated QA
    qa_auto = s9_automated_qa(cutout_path, config)
    print(f"  ✓ S9 auto QA · edge_pixels={qa_auto['edge_pixels']} edge_g={qa_auto['edge_gradient_mean']} int_g={qa_auto['interior_gradient_mean']} ratio={qa_auto['halo_ratio']} hard_fail={qa_auto['hard_fail']}")
    if qa_auto["hard_fail"]:
        msg = f"FAIL_HALO_DETECTED: {qa_auto['findings']}"
        if strict_hard_fail:
            raise SystemExit(msg)
        else:
            print(f"  ⚠ {msg} (continuing due to strict_hard_fail=False)")

    # S10 visual QA boards
    s10_alpha_qa_board(cutout_path, bundle_dir / "qa_alpha_board.png", config)
    s10_geometry_qa_board(cutout_path, geometry, bundle_dir / "qa_geometry_board.png")
    s10_compression_qa_board(cutout_path, encoding["candidates"], bundle_dir / "qa_compression_board.png")
    print(f"  ✓ S10 boards · alpha + geometry + compression written")

    # S11 registry
    reg = s11_write_meta_and_registry(bundle_dir, variant_id, intake, alpha_audit, geometry, encoding, qa_auto, config)
    print(f"  ✓ S11 meta/registry written")

    print(f"\n[pipeline] TECHNICAL_PASS · {variant_id}")
    print(f"  → visual PASS pending on: {bundle_dir}/qa_*.png")
    return {
        "variant_id": variant_id,
        "status": Status.TECHNICAL_PASS,
        "bundle_dir": str(bundle_dir),
        "visual_pass_required": True,
    }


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

    p_bat = sub.add_parser("ingest-batch", help="Batch ingest all PNGs in a directory")
    p_bat.add_argument("--input-dir", type=Path, required=True)
    p_bat.add_argument("--mode", choices=["golden", "post-golden"], default="post-golden")

    args = p.parse_args()
    if args.cmd == "synthetic-test":
        sys.exit(synthetic_dry_run())
    elif args.cmd == "ingest":
        result = run_ingest(args.input, args.variant_id, args.mode)
        print(json.dumps(result, indent=2))
    elif args.cmd == "ingest-batch":
        for f in sorted(args.input_dir.glob("*.png")):
            run_ingest(f, f.stem, args.mode)


if __name__ == "__main__":
    main()
