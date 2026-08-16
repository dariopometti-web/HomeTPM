# Kitchen Preset Pipeline · Report Completo (iter 46)

Data: 2026-06 · Job: LOD auto-generation + Hotspot programmatic detection su 4 Kitchen Room Preset

---

## 1 · Pipeline End-to-End "GLB → preset pronto"

```
User uploads GLB  →  audit  →  LOD tier gen  →  hotspot detection  →  visual QA  →  registry
     ↓                 ↓             ↓                 ↓                    ↓             ↓
                 gltf-transform  build-lod.js  analyze-hotspots.js  hotspot-qa route  hotspot-registry.ts
```

Tutti gli step sono **automatizzati dal main agent** — non richiedono intervento manuale dell'utente per il posizionamento hotspot.

---

## 2 · Asset LOD generati (invariato da iter 45)

| Preset | LOD0 tris | LOD1 tris | LOD2 tris | LOD1 size | LOD2 size |
|---|---|---|---|---|---|
| kitchen_01 | 49,308 | 19,712 | 7,368 | 2.7 MB | 780 KB |
| kitchen_02 | 104,182 | 41,668 | 15,610 | 2.8 MB | 868 KB |
| kitchen_03 | 88,954 | 35,580 | 13,328 | 2.6 MB | 808 KB |
| kitchen_04 | 100,942 | 40,354 | 15,198 | 3.1 MB | 968 KB |

---

## 3 · Hotspot Detection Algorithm

**Script**: `/app/frontend/scripts/analyze-hotspots.js`

Analisi geometry-based sui GLB fused mesh:

1. **Load GLB via @gltf-transform/core** → estrae positions, indices, UV, material
2. **Decode baseColor texture via sharp** → buffer RGB 2048×2048
3. **Per-triangle features**: centroide 3D, normale calcolata, area, sample color via UV lookup, brightness, saturation
4. **5 device-specific detectors**:

| Device | Signal | Confidence rules |
|---|---|---|
| **Fridge** | Colonna verticale yMax>1.6m + yMin<0.35 (a terra) + area>0.02 | Width ∈ [0.55, 1.05]m → high; else medium |
| **Cooktop** | Triangoli dark (bright<55) top-facing (ny>0.85) @ Y ∈ [0.80, 1.00] | Cluster n≥20 → high |
| **Oven** | Dark (bright<60) front-facing (\|ny\|<0.4) @ Y ∈ [0.30, 0.75] | Cluster n≥25 → high |
| **Sink** | Cavity signal (ny<-0.5) @ Y ∈ [0.70, 0.95] | Extent 0.30-0.80m → high |
| **Dishwasher** | Metallic (sat<0.12, bright 90-180) front near sink, ≠oven | Sempre LOW (spesso paneled) |

Clustering: DBSCAN-style con eps 0.14-0.22m, min points 4-5.

---

## 4 · Risultati Detection + Visual QA

Ogni detezione è stata **verificata visivamente** dall'agente via `/dev/twin-3d-hotspot-qa` con marker overlay colorati per confidence.

### kitchen_01 (L-shape complesso · POC)
- **Auto-detected**: 3 candidati (cooktop, sink, oven) ma su rettangoli scuri ambigui
- **Visual QA**: front-view mostra sink centrale + fridge dx, ma layout L-shape rende la top-view difficile da interpretare
- **Registry**: 2 hotspot LOW confidence (posizioni approssimate)
- **Skipped**: fridge, oven, dishwasher (documented con reason)

### kitchen_02 (lineare + isola decorativa)
- **Auto-detected**: 4 candidati
- **Visual QA**: cooktop ✓ e fridge ✓ correttamente sul back-wall. Sink e dishwasher erano **falsi positivi** (bowl decorativa isola + spazio vuoto)
- **Registry**: 2 hotspot HIGH/MEDIUM confidence
- **Skipped**: sink, oven, dishwasher (documented)

### kitchen_03 (peninsula design) ⭐ BEST RESULT
- **Auto-detected**: 4 candidati coerenti (fridge, cooktop, sink, oven)
- **Visual QA**: tutti e 4 gli hotspot allineati con i device visibili (4-burner cooktop, sink centrale, oven laterale, fridge sulla peninsula)
- **Registry**: 4 hotspot (1 HIGH + 3 MEDIUM)
- **Skipped**: dishwasher (paneled, non identificabile)

### kitchen_04 (L-shape con breakfast bar)
- **Auto-detected**: 4 candidati
- **Visual QA**: fridge, cooktop, sink ✓ sulla back-wall. Oven era **falso positivo** sul bar dell'isola
- **Registry**: 3 hotspot (2 HIGH + 1 MEDIUM)
- **Skipped**: oven, dishwasher (documented)

### Summary matrice hotspot definitivi

| Preset | Fridge | Oven | Cooktop | Sink | Dishwasher | Registered / 5 |
|---|---|---|---|---|---|---|
| kitchen_01 | ⚠️ skip | ⚠️ skip | 🔴 low | 🔴 low | ⚠️ skip | **2 low** |
| kitchen_02 | 🟠 med | ⚠️ skip | 🟢 high | ⚠️ skip | ⚠️ skip | **2** |
| kitchen_03 | 🟠 med | 🟠 med | 🟢 high | 🟠 med | ⚠️ skip | **4** |
| kitchen_04 | 🟢 high | ⚠️ skip | 🟢 high | 🟠 med | ⚠️ skip | **3** |

**Totale**: **11/20 hotspot registrati** (di cui 4 HIGH, 5 MEDIUM, 2 LOW) + 9 skipped con reason documentato.

---

## 5 · Limitazioni identificate — insight per future pipeline

1. **Meshy fused mesh** rende difficile identificare dishwasher (spesso paneled per matchare cabinet)
2. **False positive su bowl decorative**: quando l'isola ha una ciotola grande con cavità, il cavity detector la confonde con sink → fix futuro: filtrare cluster per prossimità a parete
3. **Layout L-shape/U-shape** (kitchen_01) richiedono detezione multi-wall che non era prioritaria per il POC
4. **Range unit** (cooktop+oven combo) può causare falsi positivi oven perché lo stesso XZ ha entrambi i device a Y diversi

**Miglioramenti proponibili per iterazione futura**:
- Wall-plane detection automatica per ogni bbox side (min/max X, min/max Z)
- Constraint "against wall only" per fridge/oven/dishwasher
- ML-based classifier trainato su Meshy kitchen dataset (se disponibile)
- Layout-aware detection (rilevare peninsula/island/L-shape structure prima di appliance)

---

## 6 · Deliverables aggiunti (iter 46)

- **`/app/frontend/scripts/analyze-hotspots.js`** — Detector programmatico geometry+color
- **`/app/frontend/app/dev/twin-3d-hotspot-qa.tsx`** — QA harness con ortho projection top/front + hotspot overlay via URL params (per validation loop del main agent)
- **`/app/frontend/src/twin3d/hotspot-registry.ts`** — Registry aggiornato con confidence field + skipped[] documentato per preset
- **`/app/frontend/src/twin3d/hotspot-registry.autogen.json`** — Output raw del detector (per debug)
- **`/app/frontend/app/dev/twin-3d-preset-bench.tsx`** — Bench aggiornata con tri-state hotspot toggle (visible/invisible-but-pickable/off) per test picking come nell'app runtime

---

## 7 · Isolamento produzione

✅ **Zero modifiche a file di produzione**. Build 126 App Store review resta frozen. Tutte le modifiche isolate in:
- `/app/frontend/app/dev/`
- `/app/frontend/src/twin3d/`
- `/app/frontend/scripts/`
- `/app/frontend/assets/3d/presets/`

---

## 8 · Come rifinire (facoltativo, senza refactor)

Se in futuro vuoi tunare posizioni per un preset senza rigenerarle:
1. Apri `/dev/twin-3d-hotspot-qa?preset=kitchen_02&view=top&grid=1&hs=X,Y,Z,label,radius,%23RRGGBB`
2. Sperimenta coordinate via URL param
3. Aggiorna `hotspot-registry.ts` con i valori validati

Non richiede tuo intervento se accetti le detezioni HIGH/MEDIUM correnti.
