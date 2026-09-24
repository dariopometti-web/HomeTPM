#!/usr/bin/env python3
"""
Digital Home V3 · Move hybrid v2 outputs → frontend/assets/2d/production/
and emit the catalog patch (floorCornersPx = canonical, nativePixel = canonicalCanvas).
"""
import json, hashlib, subprocess
from pathlib import Path
import cv2

ROOT = Path("/app")
SRC = ROOT / "pipeline" / "gemini_runs_v2"
DST = ROOT / "frontend" / "assets" / "2d" / "production"
SUMMARY = SRC / "pipeline_summary.json"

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
    "living_large_2x1": "2x1", "kitchen_dining_2x1": "2x1",
    "master_bedroom_2x1": "2x1",
    "living_xl_3x1": "3x1", "open_space_3x1": "3x1",
    "garden_2x2": "2x2", "garden_pool_2x2": "2x2", "terrace_2x2": "2x2",
}

def encode_webp(png_path: Path, webp_path: Path):
    img = cv2.imread(str(png_path))
    if img is None:
        raise RuntimeError(f"could not read {png_path}")
    # Save with high quality
    cv2.imwrite(str(webp_path), img, [int(cv2.IMWRITE_WEBP_QUALITY), 92])

def main():
    summary = json.loads(SUMMARY.read_text())
    variants_ok = [r for r in summary["results"] if r.get("status") == "PASS"]
    print(f"Moving {len(variants_ok)} variants…")
    catalog_patch = {}
    for r in variants_ok:
        vid = r["variant"]
        fp = FP_BY_VARIANT[vid]
        C = CANONICAL[fp]
        src_png = SRC / vid / "hybrid_final.png"
        dst_dir = DST / vid
        dst_dir.mkdir(exist_ok=True)
        dst_webp = dst_dir / "runtime.webp"
        encode_webp(src_png, dst_webp)
        sha = hashlib.sha256(dst_webp.read_bytes()).hexdigest()
        c = C["corners"]
        catalog_patch[vid] = {
            "footprint": fp,
            "canvasW": C["canvasW"], "canvasH": C["canvasH"],
            "floorCornersPx": [
                {"role": "frontLeft",  "x": c["FL"][0], "y": c["FL"][1]},
                {"role": "frontRight", "x": c["FR"][0], "y": c["FR"][1]},
                {"role": "backRight",  "x": c["BR"][0], "y": c["BR"][1]},
                {"role": "backLeft",   "x": c["BL"][0], "y": c["BL"][1]},
            ],
            "anchorPx": [(c["FL"][0] + c["BR"][0]) / 2, (c["FL"][1] + c["BR"][1]) / 2],
            "checksum": sha,
            "sizeBytes": dst_webp.stat().st_size,
        }
        print(f"  ✓ {vid:22s} → {dst_webp.name} ({dst_webp.stat().st_size // 1024} KB)")
    out = SRC / "frontend_patch.json"
    out.write_text(json.dumps(catalog_patch, indent=2))
    print(f"\nPatch → {out}")

if __name__ == "__main__":
    main()
