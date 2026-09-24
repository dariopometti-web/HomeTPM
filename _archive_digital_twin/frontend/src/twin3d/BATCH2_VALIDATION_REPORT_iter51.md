# Batch 2 — Multi-Room Validation Report (iter 51)

**Isolation:** DEV-only. Nessuna modifica alla produzione (Build 126 in App Store Review).  
**Percorsi toccati:** `/app/frontend/app/dev/twin-3d-multiroom.tsx`, `/app/frontend/app/dev/twin-3d-hotspot-qa.tsx` (cleanup temp IDs), `/app/frontend/scripts/inspect-batch2.js` (nuovo).

---

## 1. Regola architetturale confermata

`RoomShell` è la **source of truth** per l'altezza. Ogni RoomShell è disegnato a `STANDARD_ROOM_HEIGHT = 2.70m` **indipendentemente** dalle dimensioni del GLB.
Il GLB del preset viene inserito con `<primitive position={[x, 0, z]} />`: **nessuno scale**, **nessuna deformazione**. Se il preset è più basso, resta uno spazio "sottotetto" tra top-GLB e top-shell.

## 2. Tabella finale Batch 2 (F..J)

Dimensioni estratte direttamente dai file GLB (`scripts/inspect-batch2.js`, dequantize KHR_mesh_quantization).

| # | File originale (Meshy) | Room type identificata | Nome finale | BBox X × Y × Z (m) | maxY asset | RoomShell height | LOD0 tris | LOD1 tris | LOD2 tris | MB (L0/L1/L2) | PBR (base/normal/mr) | Markers | QA |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| F | Kids bedroom (cavallo a dondolo) | `kids_bedroom` | **kids_bedroom_01** | 3.59 × 2.20 × 3.67 | 2.20 m | 2.70 m | 119 889 | 47 941 | 17 979 | 2.95 / 0.90 / 0.34 | ✓ / ✓ / ✓ | 3 (bed, radiator, ac) | ✅ |
| G | Kids bedroom (letto rosa + pouf) | `kids_bedroom` | **kids_bedroom_02** | 4.44 × 2.00 × 3.68 | 2.00 m | 2.70 m | 120 014 | 47 989 | 17 988 | 2.23 / 0.78 / 0.31 | ✓ / ✓ / ✓ | 4 (bed, wardrobe, dresser, radiator) | ✅ |
| H | Kids bedroom (orsetto + scrivania) | `kids_bedroom` | **kids_bedroom_03** | 4.38 × 2.00 × 4.39 | 2.00 m | 2.70 m | 120 285 | 48 103 | 18 041 | 2.25 / 0.71 / 0.30 | ✓ / ✓ / ✓ | 4 (bed, desk, radiator, ac) | ✅ |
| I | Kitchen (galley + dinette) | `kitchen` | **kitchen_05** | 4.36 × 2.00 × 2.69 | 2.00 m | 2.70 m | 120 293 | 48 112 | 18 034 | 2.11 / 0.75 / 0.29 | ✓ / ✓ / ✓ | 5 (cooktop, sink, fridge, table, hood) | ✅ |
| J | Luxury master bedroom | `bedroom` | **bedroom_03** | 4.24 × 2.50 × 4.30 | 2.50 m | 2.70 m | 120 361 | 48 143 | 18 965 | 2.32 / 0.76 / 0.33 | ✓ / ✓ / ✓ | 5 (bed, dresser, ac, radiator, tv) | ✅ |

**Note pipeline:**  
Tutti i GLB originali avevano ~1M+ tris. Auto-decimation a ~120k tris come LOD0, poi `build-lod.js` per LOD1 (48k / 1024²) e LOD2 (18k / 512²). Compressione meshopt + quantizzazione KHR sempre attiva. PBR completo (baseColor + normal + metalRough) preservato su tutti i tier.

## 3. Validazione multi-room (route `/dev/twin-3d-multiroom`)

Scene: 5 preset Batch 2 composti side-by-side su un piano condiviso.  
Riferimenti visivi aggiunti:
- Wireframe verde a `y = 2.70 m` → linea del soffitto architettonico
- Wireframe rosso a `y = 0` → piano pavimento
- HUD superiore con chip per preset che mostra `maxY` runtime (`Box3.setFromObject`) e stato `FIT`/`OVER`

### 3.1 Runtime scan risultati (letto in scena live)

| Preset | maxY runtime | vs 2.70 m | Chip |
|---|---|---|---|
| kids_bedroom_01 | 2.20 m | ≤ 2.70 → FIT | 🟢 |
| kitchen_05 | 2.00 m | ≤ 2.70 → FIT | 🟢 |
| kids_bedroom_02 | 2.00 m | ≤ 2.70 → FIT | 🟢 |
| bedroom_03 | 2.50 m | ≤ 2.70 → FIT | 🟢 |
| kids_bedroom_03 | 1.99 m | ≤ 2.70 → FIT | 🟢 |

Nessun overshoot: nessun GLB richiede escalation di altezza, nessuno viene deformato.

### 3.2 Ispezione visiva (3 angolazioni)

Screenshot generati:
- `scripts/multiroom_persp.jpg` — prospettiva
- `scripts/multiroom_side.jpg` — angolo raso ai muri
- `scripts/multiroom_top.jpg` — top-down (verifica ortometrica piante)

**Osservazioni:**
- Tutti i muri terminano esattamente sotto la wireframe verde a 2.70 m
- Tutti i pavimenti giacciono sul piano `y=0` (nessuno scalino visibile)
- Dimensioni XZ dei preset ~3.6–4.4 m: proporzioni realistiche
- Contenuti (letti, armadi, cassettiere, cucina) orientati correttamente verso pareti back/left
- kids_bedroom_01 mostra il gap "sottotetto" più visibile (asset 2.20 vs shell 2.70): comportamento atteso → RoomShell non si abbassa

## 4. Verdetti architetturali (checklist utente)

| Check | Esito |
|---|---|
| RoomShell a 2.70 m come source of truth per tutte le stanze dello stesso piano | ✅ PASS |
| Pavimenti perfettamente complanari (tutti a y=0) | ✅ PASS |
| Muri adiacenti con la stessa altezza (2.70 m uniforme) | ✅ PASS |
| Nessuno scalino/disallineamento tra RoomShell | ✅ PASS |
| Nessun GLB determina o altera l'altezza architettonica | ✅ PASS |
| Elementi del preset oltre 2.70 m → segnalati, NON scalati | ✅ PASS (nessun overshoot in Batch 2; sistema di scan runtime + chip HUD già attivo per batch futuri) |
| Dimensioni/orientamento plausibili nell'assemblaggio (non solo altezza) | ✅ PASS |

### Verdetti finali

- **Multi-room floor alignment:** ✅ **PASS**
- **Multi-room wall height alignment:** ✅ **PASS**
- **Preset vertical fit:** ✅ **PASS**
- **Overall multi-room composition:** ✅ **PASS**

## 5. Nessuna anomalia da correggere

Nessuna deformazione, nessuno scale automatico applicato in produzione. Il renderer del Twin V2 DEV rispetta il contratto: RoomShell impone l'altezza, il GLB conserva le proprie dimensioni reali. Il sistema è già pronto ad accogliere Laundry / Studio / Garage / Outdoor.

## 6. Cleanup collaterale

- Rimossi riferimenti stale `temp_F..temp_J` in `twin-3d-hotspot-qa.tsx` (bloccavano il bundling della route multiroom); `PresetKey` ora include l'elenco completo dei 14 preset attualmente in libreria.

---

**Stato Batch 2:** CHIUSO. In attesa di Batch 3 (Laundry / Studio / Garage / Outdoor).
