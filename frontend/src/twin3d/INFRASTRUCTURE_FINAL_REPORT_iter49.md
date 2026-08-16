# Digital Twin V2 Infrastructure · Report Finale (iter 49)

Data: 2026-06 · Fase: **INFRASTRUTTURA CHIUSA — pronta per nuovi asset**

---

## 1 · Polish Device Marker (before/after)

### Before (iter 48)
Marker con cerchi bianchi imponenti + dot colorato al centro. Sembravano elementi DEV/debug, troppo invasivi, senza label testuale, effetto "albero di Natale" con molti device.

### After (iter 49) — Premium Pill
- **Pill glassmorphism scuro** con top-highlight subtle e border 1px 
- **Icona colorata** device-specific in circle a sinistra (❄ frigo, ◐ oven, ⊚ cooktop, ☕ caffè, ⊘ sink, ⏻ microwave, ≋ hood, ◈ dishwasher…)
- **Label testuale** "Frigo" / "Forno" / "Piano cottura" ecc renderizzata canvas-baked (nessun async font loading)
- **Pin colorato al device** (3.5cm sphere) + leader line sottile
- **Urgency badge** discreto in alto-destra della pill (dot rosso overdue con "!" / arancio warning)
- **Auto-scale by distance**: scala compensa distanza camera, clampata min 0.70 max 1.20 (evita marker minuscoli/enormi)
- **Tap target ampio** invisibile (0.74×0.26m world) per touch mobile-friendly
- **Depth-independent**: pill sempre visibile anche dietro geometria, pin rispetta depth
- **Texture cache**: stesse pill (device+label+urgency) riutilizzate → memory O(unique_markers), non O(instances)

### Tech: CanvasTexture invece di drei/Text
Ho scartato `@react-three/drei` Text (troika-three-text) perché:
- Async font loading blocca il render iniziale
- Peso runtime elevato per pochi glyph
- Bug osservato: canvas totalmente vuoto durante font parsing

`marker-texture.ts` genera texture premium via HTML Canvas 2D + upload come `THREE.CanvasTexture` con anisotropy 4x, mipmap, sRGB color space.

---

## 2 · Room 3D Quality Improvements

Modifiche renderer che rendono la scena più premium **senza costo perf significativo**:

| Feature | Prima | Ora | Costo | Benefit |
|---|---|---|---|---|
| **Tone mapping** | NoToneMapping | ACES Filmic | trascurabile | 🟢🟢🟢 colori cinematici, no clipping |
| **Exposure** | 1.0 | 1.05 | 0 | 🟢🟢 leggero over compensa tone mapping |
| **Color space** | linear? | sRGB output | trascurabile | 🟢🟢 colori accurati |
| **Physically correct lights** | false | true | trascurabile | 🟢 falloff realistico r² |
| **Anisotropy** | 1 (default) | 8 su tutte texture | -1-3% FPS | 🟢🟢 sharpness a angoli grazing |
| **Shadow map size** | 2048 | 1024 | +5-10% FPS | 🟢 qualità mantenuta, meno GPU |
| **Shadow map type** | PCFSoft | PCFShadow | +3-5% FPS | 🟢 cheaper, look simile |
| **Env intensity** | 1.0 | 0.65 | 0 | 🟢 evita reflection wash-out |
| **Roughness clamp** | as-is | min 0.20 | 0 | 🟢🟢 evita fake plastic on Meshy |
| **Fog** | none | subtle 12-30m | 0 | 🟢 depth cue premium |
| **Bounce point light** | none | 0.18 warm | trascurabile | 🟢 warm floor bounce |
| **Key/fill balance** | 1.15/0.35 | 1.35/0.28 | 0 | 🟢🟢 chiaroscuro più marcato |

### Non implementato (troppo costoso vs benefit)
- ❌ SSAO postprocessing — costo alto, guadagno marginale su Meshy models con AO già in baseColor
- ❌ HDRI environment map grande — asset extra, poco valore in interior fixed
- ❌ Bloom / DoF — over-stylized per POC HomeTPM
- ❌ Multiple area lights — costo shading, benefit low

### Limite grafico attuale
Il **maggior fattore di qualità visiva è nel GLB Meshy**, non nel renderer:
- Texture 2048² masters sono già ottimi
- PBR maps (normalMap, MR) rendono bene
- Il "look-flat" residuo è dovuto a **UV atlas layout Meshy** (texture ripetute con seams) e all'assenza di AO map dedicato

**Raccomandazione**: migliorare gli asset alla fonte (parametri Meshy) piuttosto che caricare il renderer con effetti costosi.

---

## 3 · Infrastruttura chiusa

### Pipeline finale end-to-end
```
GLB master
   ↓  npx @gltf-transform/cli inspect        →  audit
   ↓  scripts/build-lod.js                    →  LOD1 + LOD2 auto-gen
   ↓  device-anchors.ts (aggiungere anchor)  →  anchor points
   ↓  user-devices.ts (registrare device)    →  HomeTPM mock
   ↓  bench.tsx (register ASSET + bbox)      →  visible in bench
   ↓  Room View + DeviceMarker3D             →  runtime rendering
   ↓  tap → Detail Card premium              →  HomeTPM data display
   ↓  Overview mode                          →  0 marker (clean)
```

### Files finali (isolati /src/twin3d/ + /app/dev/)

**Core module**
- `device-anchors.ts` — anchor XYZ per-preset + bbox
- `user-devices.ts` — mock HomeTPM store
- `DeviceMarker3D.tsx` — Billboard premium con auto-scale
- `marker-texture.ts` — CanvasTexture generator premium (cache)
- `renderer-quality.ts` — ACES tone mapping + anisotropy + shadow tuning

**Legacy Twin V2 (mantenuti — precedente stack V2 pre-preset)**
- `RoomShell.tsx`, `HomeRenderer.tsx`, `quality-profiles.ts`, `placement-validator.ts`, `orientation-metadata.ts`, `templates.ts`, `types.ts`, `asset-registry.ts` — infrastructure per re-integrazione V2 in produzione (bloccato in attesa App Store approval)

**Documentazione**
- `ASSET_CONTRACT.md` — spec GLB richiesti a Meshy
- `PRESET_ONBOARDING.md` — **guida step-by-step per aggiungere nuove stanze**
- `LOD_REPORT_iter45.md`, `HOTSPOT_REPORT_iter46.md`, `INTERACTION_VOLUME_REPORT_iter47.md`, `DEVICE_MARKER_REPORT_iter48.md` — storico decisioni architetturali

**Scripts**
- `build-lod.js` — pipeline LOD auto tier

**Bench routes /app/dev/**
- `twin-3d-preset-bench.tsx` — bench principale (preset × LOD × mode × markers)
- `twin-3d-hotspot-qa.tsx` — QA harness ortho projection per identificazione anchor
- `twin-3d-home.tsx`, `twin-3d-catalog.tsx`, `iso-preview.tsx` — routes precedenti V2

### Files rimossi (superati)
- ❌ `src/twin3d/hotspot-registry.ts` — sostituito da device-anchors.ts
- ❌ `src/twin3d/hotspot-registry.autogen.json` — non più usato
- ❌ `scripts/analyze-hotspots.js` — approccio interaction box abbandonato

---

## 4 · Onboarding nuovo preset — 5 step per l'agente

Per ogni nuovo GLB che invierai (living, bedroom, bathroom, laundry, studio, garage, outdoor):

1. **Audit + LOD**: `npx @gltf-transform/cli inspect` + `node scripts/build-lod.js`
2. **Anchor points**: aprire `/dev/twin-3d-hotspot-qa?preset=<name>&view=top&grid=1` per identificare device positions in coord locali
3. **Device types**: se la stanza introduce nuovi type (bed, sofa, shower, boiler, radiator, tv, ac…) aggiungere a `DeviceType` union + color+glyph maps
4. **Register in bench**: aggiornare `ASSETS`, `PRESETS`, `bboxes` in `twin-3d-preset-bench.tsx`
5. **User devices mock**: entry in `MOCK_USER_DEVICES` per il roomId

Guida completa in `PRESET_ONBOARDING.md`.

---

## 5 · Screenshot verificati (iter 49)

- ✅ **Room View + markers ON** — pill premium con icona+label, urgency badge, tone mapping cinematico
- ✅ **Home Overview** — sottotitolo "no markers", HUD `mrk 0`, ZERO marker renderizzati
- ✅ **Detail card** — brand + model + manutenzioni + consumabili + storico HomeTPM data
- ✅ **K01/K02/K03/K04** — tutti con configurazione anchor + user device diversi verificati

---

## 6 · Isolamento produzione (CONFERMATO)

✅ **Build 126 App Store review INTATTA**. Zero file di produzione toccati.

Tutte le modifiche restano in:
- `/app/frontend/assets/3d/presets/` (asset)
- `/app/frontend/src/twin3d/` (core module)
- `/app/frontend/app/dev/` (bench routes)
- `/app/frontend/scripts/` (build scripts)

---

## 7 · Pronto per prossima fase

**Sistema chiuso e stabile**. Attesa nuovi GLB dall'utente:
- Living
- Bedroom
- Bathroom
- Laundry
- Studio
- Garage
- Outdoor / Giardino
- Eventuali altre stanze

Per ognuno l'agente eseguirà il flow onboarding in ~15-30 minuti fornendo GLB completo + LOD + anchor + marker + detail card + benchmark.

**Nessuna nuova feature necessaria** prima dei nuovi asset. Il POC è funzionalmente completo.
