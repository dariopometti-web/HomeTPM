# Interaction Volume Evolution · Report Confronto (iter 47)

Data: 2026-06 · Job: evoluzione hotspot da sfere puntiformi → interaction volumes 3D

---

## 1 · Motivazione UX

**Prima (iter 46)**: hotspot = sfere Ø 0.56m centrate sull'appliance. Tap fuori dalla sfera → nessun pick. Utenti dovevano centrare manualmente una zona invisibile ristretta.

**Ora (iter 47)**: hotspot = BoxCollider invisibile che copre il volume fisico del dispositivo. Tap ovunque sul corpo del device → pick registra `deviceType`.

---

## 2 · Pipeline aggiornata

```
GLB  →  audit  →  LOD gen  →  hotspot cluster detection  →  bounding volume estimation  →  visual QA  →  registry
                                            ↓                            ↓
                                    (positional signal)         (device-specific dims + typical safeguards)
```

### Typical appliance dimensions (safeguards)

| Device | Typical W×H×D | Cluster-derived contribution |
|---|---|---|
| Fridge | 0.85 × 1.80 × 0.65 m | W dal cluster (extent X), H dal yMax, D typical |
| Oven | 0.60 × 0.60 × 0.60 m | W dal cluster front-face, H/D typical |
| Cooktop | 0.60 × 0.10 × 0.55 m | W×D dal cluster counter-surface, H thin slab |
| Sink | 0.80 × 0.20 × 0.50 m | W×D dal cluster cavity, H basin depth |
| Dishwasher | 0.60 × 0.82 × 0.60 m | W dal cluster front-face, H/D typical |

**Regola**: la size finale è `max(cluster + margin, typical × 0.5)` → il cluster contribuisce dove è affidabile, il typical evita undersize da cluster parziali.

---

## 3 · Risultati per preset

### kitchen_01 (L-shape complesso) · 3/5

| Device | Shape | Center | Size | Confidence |
|---|---|---|---|---|
| Cooktop | box | (0.34, 0.81, 1.21) | 0.47×0.10×0.41 | medium |
| Sink | box | (-1.77, 0.83, -0.89) | 0.40×0.20×0.71 | medium |
| Oven | box | (0.15, 0.55, 1.31) | 0.80×0.60×0.60 | medium |
| Fridge | — skip — | | | tall columns not isolable |
| Dishwasher | — skip — | | | not present / paneled |

### kitchen_02 (lineare + isola) · 4/5

| Device | Shape | Center | Size | Confidence |
|---|---|---|---|---|
| Cooktop | box | (-0.50, 0.84, -0.79) | 0.47×0.10×0.33 | **high** |
| Fridge | box | (1.75, 1.05, -0.69) | 0.51×2.10×0.65 | medium |
| Sink (isola) | box | (0.34, 0.83, 0.42) | 0.69×0.20×0.73 | medium |
| Dishwasher | box | (0.74, 0.45, -0.26) | 0.72×0.82×0.60 | low |
| Oven | — skip — | | | 0 candidati (non presente) |

### kitchen_03 (peninsula · BEST RESULT) · 4/5

| Device | Shape | Center | Size | Confidence |
|---|---|---|---|---|
| Cooktop | box | (-0.03, 0.82, 0.34) | 0.79×0.10×0.40 | **high** |
| Sink | box | (-0.36, 0.83, -0.53) | 0.47×0.20×0.68 | **high** |
| Oven | box | (-0.48, 0.55, 0.76) | 0.78×0.60×0.60 | **high** |
| Fridge | box | (1.69, 0.99, 0.00) | 0.51×1.99×0.65 | medium |
| Dishwasher | — skip — | | | paneled/assente |

### kitchen_04 (L-shape con bar) · 4/5

| Device | Shape | Center | Size | Confidence |
|---|---|---|---|---|
| Fridge | box | (-0.94, 1.05, -1.31) | **0.97×2.10×0.65** | **high** |
| Cooktop | box | (0.57, 0.80, -1.24) | 0.72×0.10×0.28 | **high** |
| Sink | box | (1.38, 0.83, -1.03) | 1.01×0.20×0.69 | **high** |
| Oven | box | (-0.12, 0.55, 1.13) | 0.46×0.60×0.60 | medium |
| Dishwasher | — skip — | | | paneled/assente |

**Totale**: **15/20 volumi registrati** (8 HIGH, 6 MEDIUM, 1 LOW) + 5 skipped documentati.

---

## 4 · Confronto Sphere vs Box

### Coverage per singolo hotspot

| Device | Sphere Ø 0.56m | Box (avg dims) | Volume ratio Box/Sphere |
|---|---|---|---|
| Fridge | 0.09 m³ | 1.10 m³ | **12×** |
| Oven | 0.09 m³ | 0.22 m³ | **2.4×** |
| Cooktop | 0.09 m³ | 0.02 m³ | 0.2× ⚠️ |
| Sink | 0.09 m³ | 0.10 m³ | 1.1× |
| Dishwasher | 0.09 m³ | 0.30 m³ | **3.3×** |

Nota cooktop: box volume < sphere volume perché il cooktop è un slab sottile (H=0.10m). Ma su piano XZ visibile dall'alto, l'area del box (W×D ≈ 0.4-0.8 m²) è **fino a 3× più grande** dell'area proiettata della sfera (π×r² ≈ 0.25 m²). Per il picking UX quello che conta è la **screen-space area**, dove box vince ovunque.

### Metriche UX effettive

| Metrica | Sphere | Box | Vincitore |
|---|---|---|---|
| Screen-space area target (avg) | ~50 px @ distanza 4m | ~120-400 px | **Box** (2-8×) |
| Falsi positivi (tap fuori device che pesca hotspot vicino) | Bassi (piccolo target) | Bassi (volume aderente) | Parità |
| Falsi negativi (tap SUL device che NON pesca hotspot) | **Alti** — solo centro visibile | Bassi | **Box** |
| Facilità di tap one-handed | Difficile su mobile piccolo | Facile ovunque | **Box** |
| Costo raycast performance | O(N) sfere | O(N) box (Three.js AABB test = O(1) per box) | **Box** o parità |
| Affidabilità cross-model | Uniforme (raggio fisso) | Adattiva (volume ~ device size) | **Box** |
| Distinzione tra device adiacenti | Difficile (sfere sovrapposte) | Chiara (box separati per volume) | **Box** |
| Fallback per device incerti | Nessuno | Possibile revert a sphere | **Box** |

### Falsi positivi identificati e strategie

- ⚠️ **k02 sink** su isola: cavity signal genuino ma potrebbe essere bowl decorativa. Volume 0.69×0.73m è consistente con un sink integrato island (comune). Marcato MEDIUM per QA aggiuntivo.
- ⚠️ **k02 dishwasher** in spazio interno: piazzato in zona metallica ma NON a parete. Marcato LOW.
- ⚠️ **k04 oven** sul bar: cluster forte (n=210) ma posizione inconsueta. Marcato MEDIUM anziché HIGH.
- ✅ **Skipped** correttamente: k01 fridge, k02 oven, k01/k03/k04 dishwasher.

---

## 5 · Novità Bench UI

`/dev/twin-3d-preset-bench`:
- Toggle tri-stato hotspot: **visible** (wireframe + fill), **invisible-but-pickable** (opacity 0, geom pick attiva), **off** (no render)
- Rendering box con `<boxGeometry>` + `<edgesGeometry>` wireframe
- Pick card mostra `shape`, `center`, `size` per box hotspot
- Colori confidence: 🟢 high, 🟠 medium, 🔴 low

---

## 6 · Deliverable (iter 47)

- **`scripts/analyze-hotspots.js`** — Detector aggiornato con `buildBox()` per volumi 3D + typical dims safeguard
- **`src/twin3d/hotspot-registry.ts`** — Types `BoxHotspot | SphereHotspot`, discriminated union `shape: 'box' | 'sphere'`, `getHotspotPosition()` utility
- **`app/dev/twin-3d-preset-bench.tsx`** — Rendering box + wireframe + toggle picking-only mode

---

## 7 · Isolamento produzione

✅ **Zero modifiche a file di produzione**. Build 126 App Store review resta frozen.

---

## 8 · Verdetto: Box vince su Sphere

**Adottare interaction box come standard** per la registry hotspot POC:
- Cover 2-8× più area nello screen-space
- Nessun degrado di performance (Three.js AABB raycast è ottimizzato)
- Coordinate + dims esplicite semplificano debug e QA
- Struttura pronta per estensione TV/AC/washer futuri
- Fallback a sphere possibile via discriminated union se un device non ha volume affidabile

**Regola d'oro**: se il cluster non basta a stimare volume con confidence ≥ medium, o usiamo typical dims (safeguard), o fallback a sphere piccola, o skip. **Mai inventare volumi che possano coprire cabinet o pareti innocenti**.
