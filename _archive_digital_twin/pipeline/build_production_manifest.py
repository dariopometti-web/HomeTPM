#!/usr/bin/env python3
"""Production bundle audit + manifest generator.

Separates DEV/TOOLING files (masters, all WebP qualities, QA boards, debug
artifacts, qa_report) from the PRODUCTION runtime that must ship inside the
Expo binary.

Production runtime per variant:
  - runtime.webp                (chosen quality — q95 per user directive)
  - meta.production.json        (stripped meta with only fields the renderer needs)

Dev / tooling per variant (kept in the repo for QA/reproducibility, NOT bundled):
  - master_original.png
  - master_cutout.png
  - runtime_q90.webp
  - runtime_q92.webp
  - qa_alpha_board.png
  - qa_geometry_board.png
  - qa_theme_board.png
  - qa_compression_board.png
  - qa_report.json
"""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path

BUNDLES = Path("/app/frontend/assets/2d/rooms")
PRODUCTION_QUALITY = "runtime_q95.webp"   # user directive
PRODUCTION_DIR = Path("/app/frontend/assets/2d/production")

# Fields the renderer needs at runtime — everything else is metadata/QA history.
PRODUCTION_META_KEYS = [
    "variantId", "kind", "schemaVersion",
    "nativePixel",         # for affine transform normalization
    "logicalFootprint",    # cells + cellSizeM
    "anchor", "pivot",
    "floorCornersPx",      # § 4 alignment
    "themePolicy",         # renderer sanity check
    "qaGates",             # renderer honours MANUAL_GEOMETRY_REQUIRED
    "runtimeChecksum",     # integrity check on load
    "geometryConfidence",
]


def sha256_of(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 15), b""):
            h.update(chunk)
    return h.hexdigest()


def dir_size(p: Path) -> int:
    return sum(f.stat().st_size for f in p.rglob("*") if f.is_file())


def main():
    PRODUCTION_DIR.mkdir(parents=True, exist_ok=True)
    batch_report_path = BUNDLES / "batch_report.json"
    batch_report = json.loads(batch_report_path.read_text()) if batch_report_path.exists() else {}
    results = {r["variant_id"]: r for r in batch_report.get("results", [])}

    manifest = {
        "schemaVersion": "v1.0.0",
        "producedAt": batch_report.get("producedAt"),
        "contract": batch_report.get("contract"),
        "productionQuality": PRODUCTION_QUALITY,
        "productionMetaKeys": PRODUCTION_META_KEYS,
        "variants": {},
    }

    dev_total = 0
    prod_total = 0
    prod_included = 0
    prod_excluded_manual = 0

    for variant_dir in sorted(BUNDLES.iterdir()):
        if not variant_dir.is_dir():
            continue
        vid = variant_dir.name
        meta_path = variant_dir / "meta.json"
        runtime_src = variant_dir / PRODUCTION_QUALITY
        cutout_path = variant_dir / "master_cutout.png"
        if not meta_path.exists() or not runtime_src.exists():
            continue

        meta = json.loads(meta_path.read_text())
        gate = meta.get("qaGates", {}).get("geometry", "")
        dev_total += dir_size(variant_dir)

        # Skip MANUAL_GEOMETRY_REQUIRED from prod (contract §16)
        prod_ready = gate not in ("MANUAL_GEOMETRY_REQUIRED", "GEOMETRY_FAIL")
        if not prod_ready:
            manifest["variants"][vid] = {
                "included": False,
                "reason": f"geometry gate = {gate} — awaiting manual approval",
                "cells": meta.get("logicalFootprint", {}).get("cellsW", 1),
            }
            prod_excluded_manual += 1
            continue

        # Write production bundle
        prod_variant_dir = PRODUCTION_DIR / vid
        prod_variant_dir.mkdir(parents=True, exist_ok=True)
        # Copy runtime WebP (chosen quality) → renamed to just "runtime.webp"
        prod_runtime = prod_variant_dir / "runtime.webp"
        prod_runtime.write_bytes(runtime_src.read_bytes())
        # Write stripped meta
        prod_meta = {k: meta[k] for k in PRODUCTION_META_KEYS if k in meta}
        # replace runtimeChecksum by SHA of the newly-copied file (identical bytes)
        prod_meta["runtimeChecksum"] = sha256_of(prod_runtime)
        # Guarantee themePolicy is always present
        prod_meta.setdefault("themePolicy", {"themeAgnostic": True})
        (prod_variant_dir / "meta.production.json").write_text(
            json.dumps(prod_meta, indent=2))

        prod_size = dir_size(prod_variant_dir)
        prod_total += prod_size
        prod_included += 1

        manifest["variants"][vid] = {
            "included": True,
            "runtime": f"assets/2d/production/{vid}/runtime.webp",
            "meta":    f"assets/2d/production/{vid}/meta.production.json",
            "sizeKB":  round(prod_size / 1024, 1),
            "cells":   meta.get("logicalFootprint"),
            "kind":    meta.get("kind"),
        }

    manifest["totals"] = {
        "variantsInProduction":  prod_included,
        "variantsExcludedManual": prod_excluded_manual,
        "productionBundleBytes": prod_total,
        "productionBundleMB":    round(prod_total / (1024 * 1024), 2),
        "devBundleBytes":        dev_total,
        "devBundleMB":           round(dev_total / (1024 * 1024), 2),
        "productionShare":       round(prod_total / dev_total * 100, 1) if dev_total else 0,
    }

    manifest_path = PRODUCTION_DIR / "production-manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2))

    print("╔══════════════════════════════════════════════════════════════")
    print("║ PRODUCTION BUNDLE AUDIT")
    print("╠══════════════════════════════════════════════════════════════")
    print(f"║ Variants included in production : {prod_included}")
    print(f"║ Variants excluded (MANUAL/FAIL) : {prod_excluded_manual}")
    print(f"║ Production runtime quality      : {PRODUCTION_QUALITY}")
    print(f"║ Production bundle size          : {manifest['totals']['productionBundleMB']} MB")
    print(f"║ Dev/tooling bundle size         : {manifest['totals']['devBundleMB']} MB")
    print(f"║ Production ÷ Dev ratio          : {manifest['totals']['productionShare']}%")
    print("╠══════════════════════════════════════════════════════════════")
    print(f"║ Manifest: {manifest_path}")
    print("╚══════════════════════════════════════════════════════════════")

    # Print per-variant table
    print("\nPer-variant production sizes:")
    for vid, info in sorted(manifest["variants"].items()):
        if info.get("included"):
            print(f"  ✓ {vid:24s} {info['sizeKB']:>7.1f} KB  {info['cells']}")
        else:
            print(f"  ✗ {vid:24s}   —      excluded ({info.get('reason', '')})")


if __name__ == "__main__":
    main()
