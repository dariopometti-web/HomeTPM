# Digital Home V3 · Renderer Contract Spec
**Version:** v1.0.0  ·  **Status:** FROZEN  ·  **Consumes:** `meta.json v3.1` produced by `pipeline.py`

This specification defines EXACTLY how the Digital Home V3 renderer interprets the metadata bundled with each room / outdoor asset. It is the counterpart of `DIGITAL_HOME_V3_CONTRACT.md` and MUST be respected by every renderer (React Native / Reanimated 2.5D canvas, future web dashboard, potential admin editor).

Any renderer that violates a clause here is non‑conformant and MUST fail loudly in dev builds.

---

## 1 · Coordinate systems

| System | Range | Purpose |
|---|---|---|
| **World grid** | integers `(gx, gy)` | Logical position on the floor plan. `+gx` = right in world, `+gy` = back in world. |
| **World meters** | `gx × cellSizeM`, `gy × cellSizeM` | Physical size in metres. `cellSizeM = 0.5` (from `meta.logicalFootprint.cellSizeM`). |
| **Screen pixels** | `(sx, sy)` | On‑device screen after DPR. `sy` grows **downward**. |
| **Native pixels** | `(px, py)` inside the master image | The coordinate system in which `floorCornersPx` and `anchor` are defined. |

`floorCornersPx` and `anchor` are ALWAYS expressed in the master's native pixel coordinates. The renderer converts to screen via the world→screen matrix defined below.

---

## 2 · Canonical grid cell

- **Cell size in metres:** `0.5 m` (frozen).
- **Canonical cell size on screen** at 1.0 zoom, 1.0 DPR:  
  `CELL_PX = 128 px`.
- Screen cell size at runtime: `CELL_PX × zoom / DPR`.

The world→screen iso 30° transform for a world grid point `(gx, gy)`:

```
sx = origin.x + (gx - gy) * (CELL_PX * cos(30°)) * zoom
sy = origin.y + (gx + gy) * (CELL_PX * sin(30°)) * zoom
```

`origin` is the on‑screen position of world grid `(0, 0)`. Every RoomTile is drawn relative to this origin.

---

## 3 · Placing a tile on the grid

Given a tile with `logicalFootprint = { cellsW, cellsL }` placed at world grid `(gx, gy)`:

- The **four LOGICAL floor corners** in world grid are:
  - `frontLeftG  = (gx,          gy)`
  - `frontRightG = (gx + cellsW, gy)`
  - `backRightG  = (gx + cellsW, gy + cellsL)`
  - `backLeftG   = (gx,          gy + cellsL)`
- Convert each to screen pixels via §2 → these are the **target screen positions** of the 4 corners.

The renderer then MUST place the tile's pixel image so that its **`floorCornersPx`** align with these 4 target screen positions.

---

## 4 · Alignment via floor corners (NEVER via bbox)

The renderer computes an affine transform `T` such that the mapping
`floorCornersPx[role] → target_screen_pos[role]` is respected for the 4 roles.

Since 3 non‑collinear points define an affine transform uniquely, using 3 corners suffices; the 4th is a redundancy check (must lie within 1 % tolerance).

**HARD RULE:** the tile's transparent bounding box, its native pixel resolution, or the extent of its walls MUST NOT influence placement. Two variants with different native resolutions but identical `logicalFootprint` MUST occupy the same grid geometry.

The image is drawn using this transform:

```
finalImage = master_cutout.png sampled through affine T
```

Sampling: bilinear at draw time. **No permanent resize of the runtime asset is allowed.**

---

## 5 · Anchor / pivot

- `meta.anchor = { px, py }` — the on‑screen anchor. By construction: the floor rhombus center.
- The anchor is used for: selection outlines, contextual toolbar attachment, drag origin, tooltip positioning.
- `meta.pivot` currently mirrors `anchor` (same-as-anchor); in future versions it MAY diverge for tall assets (e.g. multi‑storey).

---

## 6 · Depth (z‑order) sorting

Iso rooms overlap when adjacent. Rendering order MUST follow the "back‑to‑front" rule:

```
zKey = (backRightG.gx + backRightG.gy)   // 3D-back proximity
```

Larger `zKey` = further from camera = drawn first (behind). Ties broken by insertion order.

Every RoomTile records `zKey` on placement; the renderer sorts children of the canvas layer by ascending `zKey` before painting.

---

## 7 · Adjacency

Two tiles A and B are **adjacent** iff their logical footprint rectangles share at least one grid edge (not just a corner). Formally:

```
A.gx + A.cellsW == B.gx   OR   B.gx + B.cellsW == A.gx  → vertical shared edge
A.gy + A.cellsL == B.gy   OR   B.gy + B.cellsL == A.gy  → horizontal shared edge
AND the shared axis interval on the other axis has non‑zero overlap.
```

Adjacency is computed on the grid, never from pixel proximity.

The renderer MAY (v1.0.0 does not yet) suppress the pixels of walls between adjacent rooms; that feature will require `wallDefinitions` in a future meta schema (v3.2+).

---

## 8 · Overlap detection

Two tiles overlap iff their logical footprint rectangles have non‑empty intersection on both axes.

**HARD RULE:** overlap is a placement error. During drag, the renderer paints the overlapping ghost with a `invalid` visual state (border + tint on GHOST, never on the asset itself).

Overlap is computed exclusively on `logicalFootprint`. Pixel overlap of walls between adjacent rooms is not an overlap.

---

## 9 · Drag & ghost placement

Interaction phases:

1. **Idle** — normal render.
2. **DragBegin** — user touches the tile; renderer lifts it visually (subtle shadow / scale ≤ 1.02).
3. **Dragging** — the tile's anchor snaps continuously to the nearest cell corner. A GHOST rectangle in world grid coords is drawn at the snap target:
   - `ghost.valid`   if the target cells are free within canvas.
   - `ghost.invalid` if any overlap or out‑of‑canvas.
4. **DragEnd** — if `ghost.valid` → commit; else → snap back to origin cell.

The GHOST rendering colours belong to the theme; the ASSET itself is never tinted during drag (contract §2).

---

## 10 · Snap‑to‑grid

Snap target for a drag operation:

```
snapCells = (round((pointer.x - origin.x) / (CELL_PX * cos(30°) * zoom)),
             round((pointer.y - origin.y) / (CELL_PX * sin(30°) * zoom)))
             // then rebalanced by (gx-gy, gx+gy) inversion
```

Snap uses integer grid coordinates only. Sub‑cell placement is not supported in v1.0.0.

---

## 11 · Rotation policy (FROZEN)

- **RUNTIME ROTATION OF THE ASSET IS FORBIDDEN.**
  Rotating an iso‑baked master image breaks camera direction, wall relations, baked shadows and lighting. The renderer MUST NOT apply CSS/Reanimated `rotate` to a RoomTile.
- **LOGICAL FOOTPRINT ROTATION IS ALSO DISABLED IN v1.0.0.**
  Swapping `cellsW` ↔ `cellsL` without rotating the visual is inconsistent (a 2×1 kitchen visually points a specific way).
- **Future support:** if a rotated orientation is required for a specific room, the asset pipeline will generate an **orientation‑specific master** (`kitchen_dining_2x1_rot90`) with its own bundle. The registry will link the orientations; the renderer will treat them as separate variants.
- Any UI control that suggests "rotate room" MUST redirect to variant switching (once orientation‑specific masters exist) or be hidden in v1.0.0.

This decision is deliberate and frozen; changing it requires a new contract revision.

---

## 12 · Light / Dark theme

- The renderer MUST NOT apply `tint`, `brightness`, `opacity`, `filter`, `blend‑mode` or color correction to any room / outdoor asset in response to theme.
- Theme responds only through: canvas background, grid line colour, toolbar colours, selection highlight, badges, cursor / ghost tint.
- Verified against 9 canonical backgrounds in each asset's `qa_theme_board.png`.

The renderer's theme layer is defined at `<canvas>` and `<uiChrome>` level, siblings of `<tilesLayer>`, never inside a RoomTile.

---

## 13 · Indoor vs Outdoor

Both share the same rendering path. Outdoor tiles carry `meta.kind == "outdoor"`. The renderer:

- Uses the same iso 30° transform, same grid, same snap.
- MAY use a different ambient light hint on the canvas (subtle sky gradient behind outdoor tiles); this is a canvas‑level effect, never applied to the asset (contract §2 still holds).
- Adjacency between indoor and outdoor tiles is allowed; the wall between them behaves like any other adjacency edge.

---

## 14 · Native resolution independence

`nativePixel.{width, height}` differs across variants (1408×768, 1792×592, 2048×1152, etc.). This is normal and MUST NOT drive layout.

The affine transform in §4 handles it: whether the master is 1408 px wide or 2048 px wide, the same 4 `floorCornersPx` map to the same 4 target screen positions, so the tile occupies the same grid area at the same size on screen.

---

## 15 · `renderedSize` (informational only)

`meta.renderedSize.policy = "renderer-controlled"` — the tile's screen size is a pure function of grid + zoom + `floorCornersPx`. It is **never** read from meta; it is **never** stored per variant. This eliminates a whole class of "different pixel densities → visual size drift" bugs.

---

## 16 · MANUAL_GEOMETRY_REQUIRED tiles

Assets marked `qaGates.geometry == "MANUAL_GEOMETRY_REQUIRED"` in `meta.json`:

- MUST NOT be selectable in the room picker without a warning banner.
- The renderer MAY still display them (using the best proposal) for QA sessions, but the ghost during drag shows `pending review` state.
- Drop is disabled until human approves the corners.

Currently in this state: `open_space_3x1`, `living_xl_3x1`.

---

## 17 · Contract cross‑references

- Asset & Renderer Contract: `DIGITAL_HOME_V3_CONTRACT.md` v1.0.0 (§ Theme, § Geometry, § Cutout).
- Variant registry: `variant-registry.json`.
- Production bundle manifest: `production-manifest.json` (defines which files ship to the app binary).

Any change to §4 (alignment), §6 (z‑order), §11 (rotation), §12 (theme) requires bumping this spec to v1.1.0+ and re‑approving via the same gates.
