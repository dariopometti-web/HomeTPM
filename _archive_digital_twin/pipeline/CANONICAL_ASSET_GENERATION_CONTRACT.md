# Digital Home V3 · Canonical Asset Generation Contract
**Version:** v1.0.0 · **Status:** FROZEN · **For use with:** Gemini (or any generative tool)
**Companion image:** `canonical_template.png`

Any master delivered to the pipeline MUST comply with the values below. Compliance keeps normalization to sub-pixel micro-adjustments (`deformation_pct_of_cell ≤ 1 %`). Deviations force warp with visible distortion of furniture/walls.

---

## 1 · Camera (frozen)

| Parameter          | Value                                     |
|--------------------|-------------------------------------------|
| Projection         | **Orthographic** (NO perspective / DOF)   |
| Elevation          | **30° exact** (tan30 = 0.57735)           |
| Azimuth            | **45° exact** (diagonal cabinet iso)      |
| Roll               | 0°                                        |
| Camera FOV         | N/A (orthographic)                        |
| Camera up          | World +Y                                  |

The projection is: `sx = (X - Z) · cos30°`, `sy = (X + Z) · sin30° − Y` with `sy` growing downward on screen.

---

## 2 · Scale (frozen)

| Parameter                                | Value           |
|------------------------------------------|-----------------|
| Grid cell (world)                        | **2.0 m**       |
| Pixels per meter (canonical)             | **128 px / m**  |
| Cell edge in world units (px)            | **256 px / cell** |
| Wall height (world)                      | **2.6 m** (constant) |
| Wall height in pixels (before projection)| **333 px**      |
| Iso screen dx per +1 X-cell              | **221.70 px**   |
| Iso screen dy per +1 X-cell              | **128.00 px**   |
| Iso screen dx per +1 Z-cell              | **−221.70 px**  |
| Iso screen dy per +1 Z-cell              | **128.00 px**   |

**Nothing else is negotiable in v1.0.0.**

---

## 3 · Canvas sizes (frozen per footprint)

| Footprint | Canvas (W × H) px | Safe margin (all sides) |
|-----------|-------------------|-------------------------|
| **1 × 1** | **540 × 720**     | 48                      |
| **2 × 1** | **764 × 840**     | 48                      |
| **3 × 1** | **984 × 976**     | 48                      |
| **1 × 2** | **764 × 840**     | 48                      |
| **2 × 2** | **984 × 976**     | 48                      |
| **3 × 2** | **1208 × 1104**   | 48                      |

Rounded to multiples of 4 for encoder friendliness. Background: pure white `#FFFFFF`.
Formula (never change): `W = 96 + (cellsW + cellsL) · 221.702` (rounded up to /4);
`H = 451 + (cellsW + cellsL) · 128` (rounded up to /4). This guarantees wall top ≥ safe area.

---

## 4 · Canonical `floorCornersPx` per footprint (integer)

Derived deterministically from §2:
* `frontLeft.x = 48 + cellsL · 221.702` ; `frontLeft.y = canvasH − 70`
* `frontRight = frontLeft + cellsW · (221.702, −128)`
* `backLeft   = frontLeft + cellsL · (−221.702, −128)`
* `backRight  = frontRight + cellsL · (−221.702, −128)`

### 4.1 · 1 × 1  (540 × 720)
| Corner       | (x, y)     |
|--------------|------------|
| frontLeft    | (270, 650) |
| frontRight   | (491, 522) |
| backRight    | (270, 394) |
| backLeft     | ( 48, 522) |

### 4.2 · 2 × 1  (764 × 840)
| Corner       | (x, y)     |
|--------------|------------|
| frontLeft    | (270, 770) |
| frontRight   | (713, 514) |
| backRight    | (491, 386) |
| backLeft     | ( 48, 642) |

### 4.3 · 3 × 1  (984 × 976)
| Corner       | (x, y)     |
|--------------|------------|
| frontLeft    | (270, 906) |
| frontRight   | (935, 522) |
| backRight    | (713, 394) |
| backLeft     | ( 48, 778) |

### 4.4 · 1 × 2  (764 × 840)
| Corner       | (x, y)     |
|--------------|------------|
| frontLeft    | (491, 770) |
| frontRight   | (713, 642) |
| backRight    | (270, 386) |
| backLeft     | ( 48, 514) |

### 4.5 · 2 × 2  (984 × 976)
| Corner       | (x, y)     |
|--------------|------------|
| frontLeft    | (491, 906) |
| frontRight   | (935, 650) |
| backRight    | (491, 394) |
| backLeft     | ( 48, 650) |

### 4.6 · 3 × 2  (1208 × 1104)
| Corner       | (x, y)      |
|--------------|-------------|
| frontLeft    | (491, 1034) |
| frontRight   | (1156, 650) |
| backRight    | (713, 394)  |
| backLeft     | ( 48, 778)  |

The pipeline checks every ingested master against these exact corners.

---

## 5 · Floor position rule

`frontLeft.y` = `canvasHeight − 70` (48 safe margin + 22 contact-shadow band). The `−22` reserves a soft contact-shadow band under the floor front vertex (belongs to the asset, must remain visible).

`frontLeft.x` = `48 + cellsL · 221.702`. This centers the full floor rhombus horizontally within the canvas and accounts for the asymmetry when `cellsW ≠ cellsL`.

---

## 6 · Wall height rule

Top of every wall = 333 px above the floor corner it rises from (in screen y). Wall verticality: **strictly vertical in screen** (iso preserves 3D verticals). Any wall that leans in the master indicates wrong camera → REJECT at ingest.

---

## 7 · Lighting

| Parameter           | Value                          |
|---------------------|--------------------------------|
| Key light direction | from **top-left, front** (world (−1, +1, +1) normalized) |
| Shadow softness     | Soft (radius ≈ 12 px @ canonical scale) |
| Ambient             | 0.35 warm neutral              |
| No cast shadow OUTSIDE the floor rhombus (except the 22 px contact band) |
| No hard cast shadow on wall exteriors |

Contact shadow band under the floor front edge: 8–22 px, opacity ramp 0.35 → 0.

---

## 8 · Background

**Pure white `#FFFFFF`.** Uniform, no gradient, no vignette, no watermark, no logo. The pipeline flood-fill segments the background from the 4 corners; any tint ≥ (250, 250, 250) or non-uniformity will not be flooded and will end up in the asset.

---

## 9 · Style consistency

All assets share:
- Material palette (neutral warm woods, off-white walls, soft brass accents allowed).
- Line quality (soft edges, no cel-shading outlines).
- Furniture density: room feels "lived-in" but not cluttered (≥ 30 % floor visible).
- No text, no labels, no measurement overlays.
- No people, pets or transient objects.

The Living Golden Reference (`living_1x1`) is the visual style anchor.

---

## 10 · Tolerance (pipeline gates)

After ingestion the pipeline runs `canonical_normalize.py`:

| deformation_pct_of_cell | Verdict                                        |
|-------------------------|------------------------------------------------|
| ≤ 1.0 %                 | ✅ CANONICAL_PASS (no warp needed)             |
| 1.0 % – 3.0 %           | ✅ NORMALIZED (micro-warp, invisible)          |
| 3.0 % – 6.0 %           | ⚠️ NORMALIZED_WITH_WARNING (review)            |
| > 6.0 %                 | ❌ ASSET_GEOMETRY_INCOMPATIBLE (re-render)     |

Gate for release: **all 15 assets ≤ 3 %**. Alignment lab must reach `sharedEdgeErrorPx ≤ 1 px @ zoom 1` on all 4 tests.

---

## 11 · Prompt scaffold for Gemini

```
Render a top-down isometric room, ORTHOGRAPHIC projection, camera
elevation 30° exactly, azimuth 45° exactly (view from front-right).
No perspective. No depth of field. No motion blur.

Canvas: <W>×<H> px. Background: pure white #FFFFFF.

Grid cell = 2.0 m. Room footprint: <cellsW>×<cellsL> cells.
The floor is a rhombus whose 4 pixel corners must be within 6 px of:
  frontLeft  ( <fl.x>, <fl.y> )
  frontRight ( <fr.x>, <fr.y> )
  backRight  ( <br.x>, <br.y> )
  backLeft   ( <bl.x>, <bl.y> )

Wall height: 2.6 m. Walls rise strictly vertically in screen from the
floor corners.

Lighting: soft key from top-left-front, warm ambient. Preserve soft
contact shadow under the floor front edge (8–22 px, ramp).

No text, no labels, no logos, no watermarks, no cast shadow outside
the floor rhombus, no people.

Style: contemporary interior, warm neutral palette, soft edges,
lived-in but not cluttered (≥ 30 % floor visible).

Reference visual style: living_1x1 (Golden Reference).
```

---

## 12 · Delivery checklist per asset

- [ ] Canvas exact size from §3.
- [ ] Background = pure white.
- [ ] Floor corners within 6 px of §4 targets.
- [ ] Wall verticals strictly vertical in screen.
- [ ] Contact shadow band under floor front edge only.
- [ ] No text / logos / people / floating objects.
- [ ] Style continuity with Living Golden Reference.
