# Digital Home V3 · Asset & Renderer Contract
**Version:** v1.0.0  ·  **Status:** FROZEN  ·  **Signed off:** Living Golden Reference (2026‑08‑29)

This contract defines the invariants that every 2.5D room / outdoor asset MUST respect throughout the Digital Home V3 lifecycle: ingestion, storage, distribution, rendering. Any deviation MUST fail loudly. No silent fallback is allowed.

---

## Invariant 1 · Asset Integrity
The Production Master and its runtime derivatives (WebP, PNG, meta) are **immutable** after a successful QA gate.

- The pipeline MUST record `qaChecksum` (SHA‑256 of the Production Master) and `cutoutChecksum` / `runtimeChecksum` in `meta.json`.
- Any post‑ingestion operation (geometry refine, theme QA, migration) MUST take a SHA lock on `master_cutout.png` and `runtime.webp` before running and re‑verify after; a mismatch is `FAIL_CUTOUT_MUTATED`.
- No stage may mutate an approved bundle "in place" without producing a new `revision` in `meta.json`.

---

## Invariant 2 · Theme Independence
There is exactly **one** RGBA asset per variant, and it is theme‑agnostic.

- The renderer MUST NOT apply `tint`, `brightness`, `opacity`, `filter`, `blend‑mode` or any color correction to a room / outdoor asset in response to Light↔Dark switch.
- Only canvas, grid, toolbar, selection state, badges and UI chrome respond to theme.
- The asset ships once and is composited unchanged over:
  `pure white · HomeTPM Light · warm neutral · 50% gray · HomeTPM Dark · near‑black · pure black · iso grid Light · iso grid Dark`.

If a future asset cannot satisfy this on a critical background, it is `THEME_REVIEW_REQUIRED`, not "auto‑corrected".

---

## Invariant 3 · Geometry Separation
Three dimensions are ALWAYS distinct and MUST NOT be used as substitutes for one another.

| Concept              | Where it lives                       | Purpose                                                    |
|----------------------|--------------------------------------|------------------------------------------------------------|
| `nativePixel`        | `meta.nativePixel.{width,height}`    | Canvas of the Production Master. No destructive resample.  |
| `logicalFootprint`   | `meta.logicalFootprint.{cellsW,L}`   | Registry‑declared grid cells. Drives snap / adjacency.     |
| `renderedSize`       | Computed at runtime by the renderer  | Screen pixels = f(grid, camera, viewport, DPR).            |

The renderer computes `renderedSize` from `floorCornersPx` + `logicalFootprint` + current grid scale. It NEVER bakes a fixed rendered pixel size into the asset.

---

## Invariant 4 · Footprint Registry
`logicalFootprint` is **explicit and registry‑declared**. It is NEVER derived from image dimensions.

- Source of truth: `/app/pipeline/variant-registry.json`.
- Supported shapes (non‑exhaustive): `1x1`, `2x1`, `1x2`, `2x2`, `3x1`, `3x2`, larger open‑space.
- Outdoor kinds (`garden`, `garden+pool`, `terrace`, `patio`) may carry the same shapes but SHALL be tagged `kind: "outdoor"` to trigger the outdoor cutout profile (Invariant 6).

---

## Invariant 5 · Geometry QA
`floorCornersPx` MUST follow the real visible footprint of the asset.

- Detection uses **iso‑rhombus extrema + parallelogram closure** for standard iso 30° masters.
- Confidence gates:
  - `>= 0.75` and `iso_geometry_ok = true` → `GEOMETRY_PROPOSED` (subject to visual PASS).
  - `0.55 – 0.75` or slope error > 20% → `GEOMETRY_REVIEW_REQUIRED`.
  - `< 0.55` or degenerate silhouette → `GEOMETRY_FAIL`.
- No arbitrary bbox fallback (25/75 or similar) may be silently promoted to production metadata.
- A `qa_geometry_board.png` with a **300 % zoom crop on each corner** is required for every asset.

---

## Invariant 6 · Cutout Quality
The following are unconditionally forbidden in production runtime assets:

`white halo · dark halo · gray fringe · jagged edges · background contamination · shadow clipping · thin structure erosion · rectangular residue · outline that appears only in one theme`.

- Automated gate: halo detection compares edge‑band gradient vs interior gradient; `halo_ratio > 3.5` AND `edge_grad_mean > 8.0` → hard fail.
- Visual gate: Light + Dark + neutral backgrounds MUST be inspected before promotion.
- **Outdoor profile** (kind = `outdoor`, or presence of vegetation / railings / glass / pergolas):
  - Trimap erosion radius reduced to `disk(1)` (from `disk(3)`) to preserve leaves, bars and grates.
  - Wider unknown band to give matting room to work on thin structures.
  - Alpha threshold on flood‑fill unchanged (only true near‑white background gets flooded).
- If quality cannot be guaranteed, the asset is `CUTOUT_REVIEW_REQUIRED`, not "auto‑approved with best‑effort".

---

## Invariant 7 · Renderer Scaling
Assets are normalized on screen through **metadata + transforms**, never by pixel‑resampling the master.

- The renderer reads `nativePixel`, `logicalFootprint`, `floorCornersPx` and computes the on‑screen transform.
- Different pixel resolutions across variants (e.g. `1408×768` next to `2048×1152`) are handled by scale, not by re‑baking a Production Master.
- Sharpness policy: bilinear/lanczos at draw time is acceptable; a permanent resize of the WebP to force a target dimension is a contract violation.

---

## Enforcement

All 7 invariants are enforced by:

1. **Pipeline gates**: `pipeline.py` refuses to write meta.json to a bundle whose confidence / halo / SHA checks fail.
2. **Batch report**: every batch produces a `PASS / REVIEW_REQUIRED / FAIL` table. `REVIEW_REQUIRED` items are frozen out of production.
3. **Renderer runtime**: the renderer reads `themePolicy.themeAgnostic` and `renderedSize.policy` from `meta.json`; any component that violates them fails the build in dev mode.

Contract violations discovered post‑release trigger a `revision++` on the affected bundle, never a silent hotfix.
