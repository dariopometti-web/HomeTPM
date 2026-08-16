# Device Marker 3D · Report Sostituzione Interaction Box (iter 48)

Data: 2026-06 · Job: sostituzione Interaction Box con Device Marker 3D driven da HomeTPM user data

---

## 1 · Verdetto architetturale

**Device Marker vince su Interaction Box** su ogni asse valutato:

| Aspetto | Interaction Box | Device Marker | Vincitore |
|---|---|---|---|
| Complessità implementazione | Alta (buildBox, safeguards, false positive tuning) | Bassa (anchor XYZ + Billboard) | ✅ Marker |
| Robustezza vs falsi positivi | Media (parete/cabinet possono matchare) | **Nulli** by design (utente dichiara device) | ✅ Marker |
| Data model alignment | Preset-driven | **HomeTPM-driven** — device = utente | ✅ Marker |
| Rendering cost | N box mesh + raycast AABB | N sprite billboard, no raycast preset | ✅ Marker |
| Load asset overhead | Nessuno | Nessuno (marker generato al volo) | Parità |
| UX discoverability | ❌ Invisibile finché tocchi | ✅ Utente vede cosa è interattivo | ✅ Marker |
| Manutenibilità nuovi preset | Detector run + QA | Solo anchor points (5 min) | ✅ Marker |
| Home Overview clutter | Non applicabile | **Zero clutter** (marker solo Room View) | ✅ Marker |
| Estendibilità nuovi device (TV/AC…) | Serve typical dims + detector logic | Solo anchor + colore | ✅ Marker |

Ho **abbandonato l'Interaction Box** e implementato il sistema Device Marker completo per tutte e 4 le cucine.

---

## 2 · Architettura implementata

```
┌─────────────────────────────────────────────────────────────┐
│                      RUNTIME COMPOSITION                     │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  ┌─────────────────┐        ┌──────────────────────────┐     │
│  │ device-anchors  │        │  user-devices (HomeTPM)  │     │
│  │  presetId →     │   ⋂    │   roomId → UserDevice[]  │     │
│  │  DeviceAnchor[] │        │  {brand, model, maint…}  │     │
│  └────────┬────────┘        └──────────┬───────────────┘     │
│           │                            │                     │
│           └──────────┬─────────────────┘                     │
│                      ↓                                       │
│         markers = anchor(matching)                           │
│                      ↓                                       │
│         <DeviceMarker3D anchor device onPress />             │
│                      ↓                                       │
│         Billboard {icon+ring+urgency badge}                  │
│                      ↓                                       │
│              tap → detail card                               │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

### Files creati

| File | Ruolo |
|---|---|
| `src/twin3d/device-anchors.ts` | Anchor points per-preset per **ogni device type possibile** nel modello 3D |
| `src/twin3d/user-devices.ts` | Mock HomeTPM user store — per POC con brand, model, manutenzioni, consumabili |
| `src/twin3d/DeviceMarker3D.tsx` | Componente Billboard leggero: ring colorato + urgency badge + leader line |
| `app/dev/twin-3d-preset-bench.tsx` | Bench aggiornata: Room/Overview mode + detail card premium |

---

## 3 · Anchor Points per preset

Riutilizzati anchor già validati (iter 46/47) + estesi con posizioni **speculative** per hood/microwave/coffee_machine (usati solo se l'utente li registra):

| Preset | Anchor definiti | Conf HIGH | Conf MEDIUM | Conf LOW |
|---|---|---|---|---|
| kitchen_01 | 6 | — | 3 (cooktop, sink, oven) | 3 (hood, microwave, coffee) |
| kitchen_02 | 7 | 1 (cooktop) | 3 (fridge, sink, hood) | 3 (dw, microwave, coffee) |
| kitchen_03 | 7 | 3 (cooktop, sink, oven) | 2 (fridge, hood) | 2 (microwave, coffee) |
| kitchen_04 | 8 | 3 (fridge, cooktop, sink) | 3 (oven, hood, dw) | 2 (microwave, coffee) |

---

## 4 · Mock User Devices (HomeTPM data)

Per validare il filtering "solo device dell'utente" ho creato 4 utenti-scenario:

| Utente/Room | Device registrati | Filtering result |
|---|---|---|
| kitchen_01 | oven + microwave | 2 marker (di 6 anchor) |
| kitchen_02 | fridge + cooktop + sink + hood | 4 marker (di 7 anchor) |
| kitchen_03 | fridge + oven + cooktop + microwave + coffee | 5 marker (di 7 anchor) |
| kitchen_04 | fridge + cooktop + sink + oven + dw | 5 marker (di 8 anchor) |

Ogni device include brand, model, upcoming manutenzioni con status (ok/warning/overdue) e consumabili — tutti visualizzati nella detail card al tap.

---

## 5 · Comportamento Room View vs Overview (screenshot verificati)

### ✅ Room View + markers ON
5 marker rendered su kitchen_03. HUD `mrk 5`.
Marker distinguibili per colore (fridge azzurro, cooktop rosso, oven arancio, sink blu, microwave viola, coffee marrone). Urgency badge (dot rosso/arancio) visibile sui device con manutenzioni warning/overdue.

### ✅ Home Overview (camera bird's-eye)
Sottotitolo mostra "no markers". HUD `mrk 0`. **Zero marker renderati** — la logica è `showMarkers = viewMode === 'room' && markersVisible`.

### ✅ Room View + markers OFF (toggle)
Icon toggle top-right cambia stato. HUD `mrk 0`. Scena pulita per screenshot / navigazione libera.

### ✅ Tap marker → Detail Card premium
Card mostra:
- Header: icona colorata + brand + model + deviceType + install date
- **Prossime manutenzioni** con dot color-coded (verde ok, arancio warning, rosso overdue) + giorni rimanenti
- **Consumabili** con prossimo refill date
- **Storico recente** (ultime attività chiuse)

Esempio K04 dishwasher: "Bosch SMV4HVX31E · dishwasher · Pulizia filtri tra 9 giorni · Sale rigenerante + Brillantante"

---

## 6 · Marker Design (premium, mobile-friendly)

- **Diametro visivo**: ~14cm world (auto-scale by distance in future)
- **Tap target invisibile**: 35×35cm world plane (>44pt equivalent a distanza tipica)
- **Layers rendering**: outer white ring + inner colored circle + white center dot + urgency badge top-right
- **Billboard**: sempre orientato verso camera via `<Billboard follow>`
- **Leader line**: 22cm vertical dark line che punta verso il device
- **Depth handling**: `depthWrite=false, depthTest=false` → marker sempre visibili anche dietro geometria (typical premium UX per POI)
- **No troika-three-text**: usiamo solo mesh circolari — nessun async font loading, render immediato

---

## 7 · Estendibilità futura

Aggiungere nuovi device type (TV, AC, washer, dryer) richiede solo:
1. Aggiungere entry in `DEVICE_COLOR` map in `DeviceMarker3D.tsx`
2. Aggiungere anchor XYZ per il preset in `device-anchors.ts`
3. Registrare device nell'user store `user-devices.ts` (o in produzione via HomeTPM API)

**Nessun** cambiamento all'analyzer, nessuna nuova detection logic, nessun rischio di falsi positivi.

---

## 8 · Legacy hotspot-registry.ts

Mantenuto come **read-only reference** delle validation iter 46-47. Non usato dalla bench aggiornata. Può essere rimosso in una futura pulizia se non serve più per riferimento storico.

---

## 9 · Isolamento produzione

✅ **Zero modifiche a file di produzione**. Build 126 App Store review resta frozen.

Tutte le modifiche isolate in:
- `src/twin3d/device-anchors.ts` (nuovo)
- `src/twin3d/user-devices.ts` (nuovo)
- `src/twin3d/DeviceMarker3D.tsx` (nuovo)
- `app/dev/twin-3d-preset-bench.tsx` (aggiornato — solo /dev/)

---

## 10 · Bilancio della iter 48

- **Interaction Box abbandonato** (approccio inferiore per POC HomeTPM)
- **Device Marker implementato completo** su tutte e 4 le cucine
- **Filtering user-driven** funzionante (marker appaiono solo per device registrati)
- **Detail card premium** con manutenzioni + consumabili + storico
- **Home Overview pulito**, zero marker
- **Tempo/crediti risparmiati**: futuri preset (living/bedroom/bathroom) richiederanno solo anchor points, non nuovo detector
