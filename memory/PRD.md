# HomeTPM · Product Requirements Document

## Product Vision
HomeTPM è una app mobile Expo/React Native con backend FastAPI+MongoDB per la gestione premium della casa: task ricorrenti, elettrodomestici, consumabili, consigli AI, timeline, Health Score, Digital Home V3 (2.5D + 3D).

## Digital Home V3 — Single Source of Truth (giu 2026)

### Architettura
- **Editor 2.5D** (`/twin`): grid isometrica, drag-and-drop varianti, undo/redo, debug overlay.
- **Overview 2.5D** (`/twin-overview`): readonly, "load sample home", fit-home.
- **Room View** (`/twin-room`): hero con toggle 2.5D ↔ 3D. Persistenza scelta AsyncStorage.
  - 2.5D: master hybrid PNG/WebP (canonical floor + Gemini interior).
  - 3D: GLB da `frontend/assets/3d/presets/` via `RoomPresetShell`.

### Pipeline Asset 2.5D (Hybrid v2)
- Canonical floor deterministico OpenCV (0px error by construction).
- Gemini genera interior premium (arredamento, materiali, atmosfera).
- Compositing: chroma-key su bg Gemini + detection floor rhombus + warp perspective → floor canonical + interior sopra.
- Script: `/app/pipeline/gemini_hybrid_v2.py`.
- Output: 15/15 varianti PASS, tutti a 0px vs canonical. 15 chiamate Gemini totali per catalogo completo.
- Varianti: 7×1x1, 3×2x1, 2×3x1, 3×2x2 (indoor + outdoor).

### Geometria
- `canonicalMeta.ts` è la ground-truth (canvas 540x720 / 764x840 / 984x976).
- `catalog.ts` auto-generato: `floorCornersPx` coincidono ESATTAMENTE con canonicalMeta.
- `validateVariant()` → 0px error → renderer usa master. Procedural SVG solo fallback tecnico.
- `computeTileTransform()` scala+trasla il master image sul canonical polygon.

### Backend V3 Persistence
- Endpoint: `GET/PUT/DELETE /api/twin/v3/scene`.
- Scoped by `home_id` (via `SCOPED_COLLECTIONS`, index unique parziale, purge one-time).
- Client: `HomeTPM.twinSceneGet` / `twinScenePut`.
- Store V3: local-first hydrate + background reconcile con backend. Persist con sync silenzioso.

### 3D Mapping (variant → GLB preset)
- Definito in `VARIANT_3D_PRESET` in `catalog.ts` — 15/15 varianti mappate.
- Il preset viene caricato dentro un `RoomPresetShell` con shell parametrico (floor+walls+baseboards).
- Lazy import di three/fiber solo quando il toggle 3D è attivo.

## Cleanup (giu 2026)
- Rimosse route dev legacy Twin V1/V2: `/dev/twin-3d-*`, `/dev/composability`, `/dev/iso-preview`, `/dev/digital-home-v3`.
- 97MB GLB root non usati già rimossi in sessione precedente.
- `src/twin3d/` mantenuto per `RoomPresetShell` (single-room 3D). Legacy multi-room components ancora presenti ma non referenziati dalle route utente.

## Funzionalità Core Confermate Intatte
- Sign in with Apple, onboarding, Home, Tasks, checklist, stanze, elettrodomestici, consumabili, Insights, Timeline, AI Assistant, AI Vision, Settings, RevenueCat, Restore Purchases, Privacy, Terms, Delete Account, weather, Health Score.

## Testing
- 27/27 backend test PASS (incluso il fix P0 di sicurezza sulla scoping V3).
- Frontend smoke: Editor / Overview / Room 2.5D+3D toggle su 4 varianti (living, garden, kitchen, bathroom) → nessun crash.
- Report: `/app/test_reports/iteration_39.json`.

## Definition of Done
- ✅ 15/15 asset hybrid ibridi validati (0px error)
- ✅ Editor V3, Overview V3, Room View V3 (2.5D + 3D) tutti operativi
- ✅ Mapping 2.5D↔3D coerente (living↔living_01, garden↔garden_01, etc.)
- ✅ Backend V3 scene endpoint con tenant isolation
- ✅ Cleanup route dev legacy
- ✅ Funzioni core non regredite (27/27 test)
- ⚠️  Design polish minori (testID toggle chip, alcuni warning React Native deprecation) — non bloccanti
