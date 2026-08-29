# Digital Home V3 · Dev / Tooling Assets

**This directory is DEVELOPMENT TOOLING. Its contents are NOT bundled into the Expo production build.**

Bundle exclusion is enforced by `app.json → assetBundlePatterns`:
```json
"assetBundlePatterns": [
  "assets/images/**",
  "assets/fonts/**",
  "assets/2d/production/**"    ← production runtime lives here
]
```

## What's here

Per variant (e.g. `living_1x1/`):
- `master_original.png`    — raw master (JPEG bytes, preserved for provenance).
- `master_cutout.png`      — full-quality RGBA cutout (used as the source for `runtime.webp` regeneration).
- `runtime_q90.webp`, `runtime_q92.webp`, `runtime_q95.webp` — 3 encoding candidates.
- `qa_alpha_board.png`     — 6-background alpha QA (halo detection).
- `qa_geometry_board.png`  — geometry overlay + 300 % corner zooms.
- `qa_theme_board.png`     — 9 background + 500 % critical crops.
- `qa_compression_board.png` — PNG vs 3 WebP qualities.
- `meta.json`              — full metadata (schema v3.1).
- `qa_report.json`         — machine-readable QA record.

Aggregate:
- `batch_qa_board.png`     — one-shot QA overview across all 15 variants.
- `batch_report.json`      — PASS/REVIEW/MANUAL/FAIL summary.

## Production runtime

The **only** files shipped inside the Expo binary live under `../production/<variant_id>/`:
- `runtime.webp` (currently the q95 encoding, ≈70-280 KB per asset).
- `meta.production.json` (stripped meta with only the fields the renderer needs).

Regenerate at any time with:
```bash
python /app/pipeline/build_production_manifest.py
```

## Ingestion pipeline

Frozen contracts:
- `/app/pipeline/DIGITAL_HOME_V3_CONTRACT.md` v1.0.0
- `/app/pipeline/RENDERER_CONTRACT_SPEC.md` v1.0.0

Registry-driven batch:
```bash
python /app/pipeline/pipeline.py batch-registry
```

Single-variant re-processing (SHA-lock preserved on cutout):
```bash
python /app/pipeline/pipeline.py geometry  --variant-id <id> --cells-w N --cells-l M
python /app/pipeline/pipeline.py theme-qa  --variant-id <id>
```
