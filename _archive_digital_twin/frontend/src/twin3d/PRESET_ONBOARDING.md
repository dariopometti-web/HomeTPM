# Preset Onboarding · Pipeline "GLB → preset pronto" (iter 49)

Guida operativa per aggiungere una nuova stanza (living, bedroom, bathroom, laundry, studio, garage, outdoor…) al Digital Twin V2.

Ogni step è **automatizzato** dal main agent. Utente deve solo fornire il GLB Meshy master.

---

## 0 · Prerequisiti Asset Contract

Il GLB deve rispettare `ASSET_CONTRACT.md`:
- Format: glTF 2.0 (.glb single-file)
- Origin: Y=0 = pavimento
- Single fused mesh (o poche mesh raggruppabili)
- PBR complete (baseColor + normal + metallicRoughness)
- UV set TEXCOORD_0
- Normals coerenti
- Texture 2048² o 1024² (verrà ridotto in LOD1/LOD2)
- Bounding box ragionevole (< 8m × 4m × 8m per interior)

Se il GLB non rispetta il contract → audit fallito → agent chiede regenerazione a Meshy con parametri corretti.

---

## 1 · Audit automatico

```bash
cd /app/frontend && npx --yes @gltf-transform/cli inspect assets/3d/presets/<preset_name>.glb
```

Verifica:
- ✅ triangles < 150k (soglia master accettabile)
- ✅ vertices < 100k
- ✅ 1 mesh, 1 primitive (fused)
- ✅ baseColor + normalMap + metallicRoughnessMap presenti
- ✅ POSITION + NORMAL + TEXCOORD_0 attributes
- ✅ bboxMin.y ≈ 0 (Y=0 = floor)
- ✅ generator = Blender / Meshy

---

## 2 · Rinomina + posiziona in assets

Convenzione: `<room_type>_<progressive>.glb`

Esempi:
- `kitchen_05.glb`, `living_01.glb`, `bedroom_01.glb`, `bathroom_01.glb`

Path: `/app/frontend/assets/3d/presets/`

---

## 3 · LOD generation (automatic)

```bash
cd /app/frontend && node scripts/build-lod.js
```

Genera automaticamente `<preset>_lod1.glb` (ratio 0.40, tex 1024²) e `<preset>_lod2.glb` (ratio 0.15, tex 512²) per ogni master GLB non ancora processato.

Target attesi:
- Master ~100k tris → LOD1 ~40k → LOD2 ~15k
- Master ~50k tris  → LOD1 ~20k → LOD2 ~7k
- Peso file: LOD1 -78%, LOD2 -94%

---

## 4 · Device Anchor definition

**Nel file `/app/frontend/src/twin3d/device-anchors.ts`** aggiungere entry:

```ts
const LIVING_01: PresetAnchors = {
  presetId: 'living_01',
  anchors: [
    { deviceType: 'tv',       lx: 0.0,  ly: 1.10, lz: -1.80, confidence: 'high',   label: 'TV' },
    { deviceType: 'ac',       lx: 1.80, ly: 2.30, lz: 0.0,   confidence: 'medium', label: 'Condizionatore' },
    // ... altri device supportati per la stanza
  ],
};

export const DEVICE_ANCHORS = {
  // ...
  living_01: LIVING_01,
};
```

**Come identificare le coordinate**:
1. Aprire `/dev/twin-3d-hotspot-qa?preset=living_01&view=top&grid=1` per top-down ortho
2. Aprire `?preset=living_01&view=front&grid=1` per elevation
3. Identificare visivamente device presenti + posizioni relative al centro (bbox center = origin)
4. Registrare anchor con confidence high/medium/low
5. Aggiungere hood/microwave/ecc solo se il device è visualmente presente

Per **stanze non-kitchen** aggiungere device type ancora non supportati in `DeviceType` union (es. `bed`, `sofa`, `shower`, `toilet`, `boiler`, `radiator`).

---

## 5 · Add DeviceMarker color + glyph

In `/src/twin3d/DeviceMarker3D.tsx` e `/src/twin3d/marker-texture.ts` aggiungere entries per nuovi device type in `PIN_COLOR` / `DEVICE_COLOR` / `DEVICE_GLYPH`.

---

## 6 · Register preset nella bench

In `/app/dev/twin-3d-preset-bench.tsx`:

```ts
const ASSETS = {
  // ... esistenti
  living_01: {
    lod0: require('@/assets/3d/presets/living_01.glb'),
    lod1: require('@/assets/3d/presets/living_01_lod1.glb'),
    lod2: require('@/assets/3d/presets/living_01_lod2.glb'),
  },
};
```

E aggiungere alla `PresetKey` type + array `PRESETS`.

Bbox override per RoomShell:
```ts
const bboxes = {
  // ...
  living_01: { min: [-2.5, 0, -2.5], max: [2.5, 2.6, 2.5] },
};
```

---

## 7 · Visual QA & benchmark

Aprire `/dev/twin-3d-preset-bench` → switch al nuovo preset:
1. LOD0 visualmente pulito, tutti i device visibili
2. LOD1 → visualmente identico da distanza Room
3. LOD2 → identificabile in Overview
4. Marker device presenti ai punti corretti (spostare anchor se sfalsati)
5. FPS ≥ target su tutti i LOD

Detail card premium al tap:
- Header con brand+model
- Prossime manutenzioni con status color-coded
- Consumabili
- Storico recente

---

## 8 · User devices mock (per POC)

Aggiungere in `/src/twin3d/user-devices.ts` un entry mock per il roomId:

```ts
MOCK_USER_DEVICES.living_01 = [
  {
    id: 'dev_living_tv',
    deviceType: 'tv',
    roomId: 'living_01',
    brand: 'LG',
    model: 'OLED55C3',
    upcomingMaintenances: [],
  },
  // ...
];
```

In produzione questo verrà rimpiazzato da HomeTPM backend API.

---

## 9 · Isolamento produzione

TUTTE le modifiche devono restare in:
- `/app/frontend/assets/3d/presets/` (asset)
- `/app/frontend/src/twin3d/` (core module)
- `/app/frontend/app/dev/` (bench + QA routes)
- `/app/frontend/scripts/` (build scripts)

**NON toccare mai**:
- `/app/frontend/app/(tabs)/*` (produzione)
- `/app/frontend/src/auth/*`
- `/app/frontend/app.json`
- Metro/package.json/env files

Build 126 App Store review resta frozen.

---

## 10 · Checklist finale per ogni nuovo preset

- [ ] GLB rispetta ASSET_CONTRACT
- [ ] Audit OK (tris < 150k, PBR complete, Y=0)
- [ ] Rinominato secondo convenzione
- [ ] LOD1/LOD2 generati e visualmente ok
- [ ] Device anchors definiti in `device-anchors.ts`
- [ ] Nuovi device type aggiunti a `DeviceType` union + color/glyph map
- [ ] Preset registrato in bench (ASSETS, PRESETS, bboxes)
- [ ] Mock user devices creati per testing
- [ ] Marker visibili correttamente nella bench Room View
- [ ] Overview mode: zero marker
- [ ] Detail card apre correttamente al tap
- [ ] FPS accettabile su LOD1 e LOD2 (target ≥30 su web preview, ≥60 su device)
- [ ] Isolamento produzione verificato
