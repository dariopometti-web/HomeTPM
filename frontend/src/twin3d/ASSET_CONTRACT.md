# Digital Twin V2 — Asset Contract & Substitution Pipeline

Documentazione tecnica per garantire che i nuovi asset GLB premium possano
sostituire progressivamente i placeholder v2 senza modificare renderer, template
o codice applicativo.

---

## 1. Contract GLB (Naming, Formato, Convention)

### Formato file
- **Estensione**: `.glb` (glTF 2.0 binary)
- **Unità**: metri (1 unit = 1 m reale)
- **Up axis**: `+Y`
- **Forward axis**: `+Z` (convenzione HomeTPM)
- **Transform baked**: nessuna trasformazione da applicare in runtime
- **Camere/luci embedded**: NO (verranno gestite dal renderer)
- **Geometria**: ottimizzata mobile (target < 5k triangoli per asset "medio", < 20k per assets grandi tipo divano/frigo)
- **UV**: presenti per tutti i mesh con texture

### Materiali
- **PBR Metallic/Roughness** (glTF 2.0 spec)
- **Textures embedded** nel GLB (baseColor, roughness, metalness, normal, opzionale AO/emissive)
- **Trasparenza**: se il materiale è vetro/acqua/finestra, impostare `alphaMode: "BLEND"` + `baseColorFactor.a < 1.0` OPPURE `KHR_materials_transmission` (transmission > 0)
- **Specchi**: `metalness = 1.0`, `roughness < 0.1` (il renderer riconosce il pattern e configura)

### Naming Contract
- `assetId === filename` (senza `.glb`)
- Snake_case, tutto lowercase
- Nessun alias applicativo lato codice
- Esempi validi: `sofa_3seat`, `bed_double`, `wall_picture_landscape`
- **Nessun** rename manuale nei template: se sostituisci `sofa_3seat.glb`, mantieni lo stesso `assetId`

### Origin / Pivot
Il pivot del GLB deve rispettare la superficie di posizionamento naturale:

| `placementSurface` | Origin ideale |
|---|---|
| `floor` | Centro base (Y = 0 al pavimento) |
| `wall` (freestanding contro parete) | Vedi `originAtBack` |
| `ceiling` (pendant) | Centro top (Y = 0 sopra) |
| `countertop` | Centro base sopra il piano |
| `freestanding` | Centro base |

**`originAtBack: true`**: il pivot è al retro della bounding box (asset ancorati parete).
Quando questa flag è settata, il renderer applica automaticamente un offset di `+dimZ/2` verso il forward per posizionare correttamente contro la parete.

Applicabile a: quadri (`wall_picture_*`), specchi (`mirror_*`), TV (`tv_55`), cabinet contro parete (`base_cabinet_*`, `wall_cabinet_*`, `wardrobe_*`, `dresser`, `tv_unit`, `bookshelf`, `sofa_3seat`, ecc.).

---

## 2. Pipeline di sostituzione

```
   ┌───────────────────────────────────────────────────────────┐
   │  1. Nuovo GLB (naming corretto, pivot, PBR)               │
   │       │                                                    │
   │       ▼                                                    │
   │  2. Drop-in: /app/frontend/assets/3d/megapack_v2/<cat>/   │
   │       │                                                    │
   │       ▼                                                    │
   │  3. Aggiorna catalog.json (dimensions_m, category, tags)  │
   │       │                                                    │
   │       ▼                                                    │
   │  4. Rigenera asset-registry.ts (script Python)            │
   │       │                                                    │
   │       ▼                                                    │
   │  5. Se cambia orientamento default:                       │
   │     aggiorna orientation-metadata.ts                       │
   │       │                                                    │
   │       ▼                                                    │
   │  6. Preview via /dev/twin-3d-catalog?type=<roomType>       │
   │       │                                                    │
   │       ▼                                                    │
   │  7. Validator: nessun errore critico                      │
   │       │                                                    │
   │       ▼                                                    │
   │  8. Ship — templates INVARIATI                             │
   └───────────────────────────────────────────────────────────┘
```

### Regola d'oro
Se il nuovo asset:
- ha lo stesso `assetId`
- rispetta `dimensions_m` dichiarate in catalog
- ha lo stesso pivot / originAtBack
- rispetta la convenzione `+Z` forward

…**non serve modificare NULLA nei template o nel renderer**.

---

## 3. Script rigenerazione registry

```bash
cd /app/frontend
python3 << 'EOF'
import json, os
with open('assets/3d/megapack_v2/catalog.json') as f:
    cat = json.load(f)
lines = [
  "/* AUTO-GENERATED — do not edit. */",
  "/* eslint-disable @typescript-eslint/no-require-imports */",
  "import type { CatalogAsset } from './types';",
  "",
  "export const ASSET_MODULES: Record<string, number> = {",
]
for a in cat['assets']:
    lines.append(f"  '{a['assetId']}': require('@/assets/3d/megapack_v2/{a['file']}'),")
lines.append("};")
lines.append("")
lines.append("export const CATALOG: readonly CatalogAsset[] = " + json.dumps(cat['assets']) + " as const;")
lines.append("export function getCatalogAsset(assetId: string): CatalogAsset | undefined {")
lines.append("  return CATALOG.find((a) => a.assetId === assetId);")
lines.append("}")
with open('src/twin3d/asset-registry.ts', 'w') as f:
    f.write("\n".join(lines))
EOF
```

Poi `sudo supervisorctl restart expo`.

---

## 4. Fallback e transizione progressiva

- **Pack v2 (placeholder)** rimane in `assets/3d/megapack_v2/` finché il pack Premium non è completo
- I nuovi asset possono essere aggiunti **incrementalmente**: sostituire un GLB alla volta
- Il renderer è **asset-agnostic**: legge dimensioni dal `catalog.json`, non hardcoda alcun valore
- Il POC Kitchen v1 (`app/dev/twin-3d-demo.tsx`) usa un pack separato in `assets/3d/kitchen/` — invariato

---

## 5. Roof assets (futuri)

`RoomPlacement.roofAssetId?: string` è già presente in `types.ts`.
Quando arriverà il pack premium con roof GLB:
1. Aggiungi il GLB in `megapack_v2/structural/`
2. Rigenera registry
3. Il renderer via `<RoofGLB>` component userà quel GLB al posto del cone fallback
4. Nessuna modifica necessaria a `templates.ts`

---

## 6. Checklist pre-integrazione asset premium

- [ ] Naming: `assetId === filename` senza `.glb`
- [ ] Unità: metri, Y-up
- [ ] Transform baked, no camera/light embedded
- [ ] PBR Metallic/Roughness, textures embedded
- [ ] Trasparenza: `KHR_materials_transmission` o `alphaMode: BLEND`
- [ ] Pivot coerente con placementSurface
- [ ] `originAtBack` corretto per elementi wall-mounted
- [ ] Dimensioni reali dichiarate in catalog.json
- [ ] Test via `/dev/twin-3d-catalog?type=<roomType>` con validator = 0 errori

---

## 7. Materiale-specific handling

Il renderer ha logica di riconoscimento automatica:

| Pattern nome material | Trattamento renderer |
|---|---|
| contiene "glass", "water", "window" | `transparent = true`, `opacity 0.35`, `depthWrite = false` |
| contiene "mirror" | `metalness = 1.0`, `roughness = 0.05` |
| `transmission > 0` (glTF ext) | come "glass" |
| altrimenti | PBR embedded preservato integralmente |

---

Ultimo aggiornamento: iter 42 (milestone realism v3.1)
