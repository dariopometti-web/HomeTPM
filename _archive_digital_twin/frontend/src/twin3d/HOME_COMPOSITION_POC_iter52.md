# Iter 52 — Home Composition POC + Build 127 Trial Removal

Data: iter 52 (post-Batch-2)  
Scope: 2 work-streams paralleli — **1)** POC assemblaggio casa (DEV) e **2)** rimozione trial per build 127 (produzione chirurgica).

---

## 1 · POC Home Composition (Twin V2 DEV)

### Contratto architetturale rispettato

```
Home ─┐
      └── Floor ─┐
                 └── RoomPlacement (world: x, z, rotationY, w, l)
                     └── RoomShell (parametric, h=2.70m source of truth)
                         └── RoomPreset (local: defaultYawInShell, offsetXZ)
                             └── GLB primitive
```

`rotationY` di `RoomPlacement` viene applicata al gruppo esterno **shell+preset**: entrambi ruotano rigidamente insieme, i mobili restano correttamente orientati rispetto alle loro pareti (letto contro back-wall della cameretta anche se la cameretta è ruotata di 90° sulla planimetria).

### File creati (tutti sotto `src/twin3d/editor/` — nessun impatto produzione)

| File | Ruolo |
|---|---|
| `room-preset-registry.ts` | Registry dei 14 preset (Batch 1+2). Contiene `defaultYawInShell`, `offsetX/Z`, `shellW`, `shellL`, refs LOD 0/1/2 |
| `layout-utils.ts` | Pure logic geometrica: `snap`, `snapRoom`, `roomAABB`, `aabbOverlaps`, `findOverlaps`, `isValidPlacement`, `findSharedWalls`, `skipWalls`, `generateOnboardingLayout` |
| `RoomPresetShell.tsx` | Bridge Placement → Shell → Preset. Applica composition di trasformazione. Supporta `skipSides` per dedup pareti condivise. Ha modalità `selected`/`ghost`/`hideCeiling` per editor |

### File modificato (DEV only)

- `app/dev/twin-3d-multiroom.tsx` — trasformato da simulatore statico Batch 2 → POC completo Onboarding/Overview/Edit-Mode.

### Feature demolita

1. **Onboarding auto-layout**
   `generateOnboardingLayout(presets[])` sceglie automaticamente cols in base al numero:
   `n≤2 → row`, `n=3 → row×3`, `n≤5 → grid 2×⌈N/2⌉`, `n≥6 → ⌈√n⌉×⌈√n⌉`.
   Colonne dimensionate sul MAX width delle stanze assegnate, righe sul MAX length. Layout compatto snap-to-0.5m, centrato attorno all'origine, stanze **adiacenti** (nessun gap forzato). Le stanze più piccole della cella possono lasciare rientri architetturali (comportamento naturale, non un bug).

2. **Home Overview**
   Camera perspective automatica, dimensionata sul `homeBounds`. Muri condivisi dedotti da `skipWalls()` → **esattamente una parete disegnata per boundary**, zero z-fighting, zero doppia superficie.

3. **Edit Mode**
   Camera top-down orthogonal-like (polar angle bloccato a 0). Griglia visibile 0.5m. Chip stanze in alto per selezione. D-pad 4-direzionale + rotate 90° + Ripristina layout. Ogni click sposta la stanza di **1 grid step (0.5 m)** e valida overlap prima di committare (i movimenti che causerebbero collisione sono silenziosamente bloccati). La rotazione viene bloccata con Alert se causa overlap.

4. **RoomPreset bridge**
   `RoomPresetShell` monta il GLB `<primitive>` con local yaw `p.defaultYawInShell` e offset `p.offsetX/Z` dentro il gruppo Shell. Attualmente tutti i preset Batch 1+2 hanno `defaultYawInShell=0` perché i modelli Meshy sono forniti già orientati con back verso −Z (verificato visivamente nelle iter precedenti). Il campo è predisposto per preset futuri che dovessero avere orientamenti diversi.

5. **Shared-wall dedup deterministico**
   Algoritmo: per ogni coppia (i,j) con `i<j`, se i box AABB combaciano lungo un asse ed hanno overlap segmentale sull'altro → shared wall. La stanza con `roomId` lessicograficamente MAGGIORE elimina la propria parete su quel lato. Deterministico, riproducibile, nessuna soluzione visiva di ripiego.

6. **Validazione live overlap**
   `findOverlaps()` in effect (sui rooms) → banner rosso `⚠ overlap N stanze` nella top-bar se qualcosa non torna. Il bottone Salva è disabilitato via Alert se lo stato è invalido.

### Screenshots di validazione

- `scripts/poc_overview.jpg` — Home Overview con 5 stanze assemblate
- `scripts/poc_editmode_topdown.jpg` — Edit Mode top-down con griglia
- `scripts/poc_editmode_selected.jpg` — Room selezionata (outline verde) + info card + D-pad
- `scripts/poc_moved.jpg` — Movimento snap-to-grid bloccato da overlap validation

### Checklist utente

| Verifica | Esito |
|---|---|
| Layout iniziale compatto (row/L, non 1×N) | ✅ 5 stanze → grid 2×3 con adiacenza reale |
| Overview casa unita quando stanze sono adiacenti | ✅ Muri condivisi dedotti, drawn una sola volta |
| Edit mode: drag + snap-to-grid | ✅ D-pad 0.5 m con snap deterministico |
| Edit mode: rotazione | ✅ Step 90°, bloccato se causa overlap |
| Overlap block | ✅ `isValidPlacement` invocato prima di ogni commit |
| RoomPlacement / RoomPreset separati | ✅ Trasformazioni composte, mai fuse |
| Rotazione preserva orientamento mobili | ✅ Preset dentro gruppo interno con `defaultYawInShell` |
| No z-fighting su pareti condivise | ✅ `skipWalls()` deterministico |
| Altezza 2.70m mantenuta | ✅ `STANDARD_ROOM_HEIGHT` in tutti i shell |

---

## 2 · Build 127 — Trial removal (surgical diff da 126)

### Filosofia
`Build 127 = Build 126 − trial UI/copy`. Nessun'altra modifica funzionale.

### File modificati

#### 2.1 `app/premium.tsx`

**Rimosso:**
- Blocco JSX `styles.trialPill` (righe 243-247 vecchie) — pill "🎁 Prova 7 giorni gratis, poi X€"
- Testo trial note sotto CTA (righe 267-269 vecchie) — "Cancella quando vuoi durante la prova..."
- Regola `styles.trialPill` (dead code cleanup)

**Aggiunto:**
- Commento esplicativo con marker "Build 127 (Apple trial fix)" per tracciabilità
- `marginTop: spacing.md` inline sulla CTA per mantenere spazio uniforme senza la pill

**Preservato:**
- Logica di subscribe/purchase/restore intatta
- Bottone CTA con testo `subscribe_cta` = "Inizia con Premium" (già generico, senza "prova")
- Debug RC info (DEV only)
- Prezzi, badge -37%, legal footer

#### 2.2 `src/i18n/locales/it.json`

**Rimosso** (3 chiavi):
```json
"trial_badge": "7 giorni gratis"
"trial_pill": "🎁 Prova 7 giorni gratis, poi {{price}}"
"trial_note": "Cancella quando vuoi durante la prova: non paghi nulla."
```
Nessun'altra chiave toccata.

#### 2.3 `src/i18n/locales/en.json`

**Rimosso** (3 chiavi):
```json
"trial_badge": "7-day free trial"
"trial_pill": "🎁 7-day free trial, then {{price}}"
"trial_note": "Cancel anytime during the trial — you won't be charged."
```
Nessun'altra chiave toccata.

### Locali non toccati
`de.json`, `es.json`, `fr.json`, `pt.json` non contenevano chiavi `trial_*` → nessuna modifica necessaria. Se un giorno serviranno traduzioni complete si aggiungeranno con paywall pulito.

### File NON toccati (verificato)
- `src/billing/revenuecat.ts` — tipo `periodType: 'trial'|'intro'|'normal'` LASCIATO invariato. Riflette solo ciò che ASC comunica, non presenta il trial all'utente. Se ASC non offre più trial, il campo semplicemente non tornerà mai a `'trial'`.
- `src/api.ts:461` — enum `platform: '…|trial|…'` è metadata backend (fonte di attivazione premium), non user-facing. Lasciato invariato per compatibilità.
- `app.json` — buildNumber gestito dal publish flow di Emergent, non modificato manualmente.
- Nessun altro file di produzione modificato.

### Prerequisito lato store (da fare PRIMA del deploy di 127)

1. **App Store Connect**: Apps → HomeTPM → Subscriptions → `homeflow_premium_monthly` e `hometpm_premium_yearly` → **eliminare Introductory Offer** (Free Trial 7 Days). Salvare. Non serve nuovo review dei prodotti IAP se si rimuove solo l'offer.
2. **Google Play Console** (se applicabile): Play Billing → subscription → rimuovere free trial phase dal base plan.
3. **RevenueCat**: nessuna modifica richiesta. Riflette automaticamente lo stato ASC.

### Verifica DOM live (localhost:3000/premium)
Screenshot: `scripts/paywall_no_trial.jpg`, `scripts/paywall_cta.jpg`.  
DOM scanner: `HAS_TRIAL_REFS = False`. Zero occorrenze di `trial`, `gratis`, `7 giorni`, `7-day`, `free`.

---

## 3 · Isolation audit finale (127 non deve includere lavoro Twin V2 sperimentale)

### Route DEV (presenti in 126 così come in 127)
```
app/dev/iso-preview.tsx
app/dev/twin-3d-catalog.tsx
app/dev/twin-3d-demo.tsx
app/dev/twin-3d-home.tsx
app/dev/twin-3d-hotspot-qa.tsx
app/dev/twin-3d-multiroom.tsx   ← modificato in iter 52
app/dev/twin-3d-preset-bench.tsx
```

### Twin V2 engine (presente in 126 così come in 127)
```
src/twin3d/*.{tsx,ts}
src/twin3d/renderer/HomeRenderer.tsx
src/twin3d/editor/*   ← NUOVO in iter 52 (3 file)
```

### Import da produzione verso Twin V2
```
$ grep -rln "from '@/src/twin3d'" app/ src/ | grep -v "app/dev" | grep -v "src/twin3d"
(vuoto)
```
**Zero import di produzione**. Tutto il lavoro DEV è impacchettato nel bundle ma **non raggiungibile via UI**:
- Nessun link/router.push/href verso `/dev/*` in app di produzione
- Nessun deep-link scheme configurato per `/dev/`
- Le route sono technically indicizzate da Expo Router (come in 126) ma raggiungibili solo digitando l'URL

### Verdetto isolation

| Aspetto | 126 | 127 (proposta) |
|---|---|---|
| `app/dev/*` presente nel bundle | ✅ (7 file) | ✅ (7 file, uno aggiornato) |
| `src/twin3d/*` presente nel bundle | ✅ | ✅ + `src/twin3d/editor/` (3 file) |
| Link UI da produzione verso `/dev/*` | ❌ | ❌ |
| Import da produzione verso `src/twin3d/` | ❌ (0) | ❌ (0) |
| Route `/dev/*` raggiungibile per URL nel binary | ⚠️ Sì (Expo Router) | ⚠️ Sì (Expo Router, invariato) |
| Superficie diff funzionale | — | Solo paywall + i18n |

**Nota su `⚠️` (invariata rispetto a 126)**: Le route `/dev/*` sono technically nel bundle di 126 e continueranno a essere nel bundle di 127. Se Apple contestasse questa presenza (finora non l'ha fatto), la soluzione futura sarà spostare `app/dev/*` fuori dal file-based routing (es. sotto `dev/` a root del progetto, escluso dal Metro entry) oppure aggiungere un `_layout.tsx` sotto `app/dev/` che ritorna `<Redirect href="/" />` in build release. **Non necessario per 127 se 126 è passata senza problemi su questo punto.**

---

## 4 · Diff sintetico Build 126 → Build 127

| Categoria | Cambio |
|---|---|
| **UI paywall** | Rimosso trial pill (verde) sopra CTA; rimosso trial note sotto CTA |
| **i18n IT** | Rimosse 3 chiavi: `trial_badge`, `trial_pill`, `trial_note` |
| **i18n EN** | Rimosse 3 chiavi: `trial_badge`, `trial_pill`, `trial_note` |
| **Stili** | Rimossa regola `trialPill` (dead code) |
| **Logica purchase** | Invariata |
| **Prezzi, prodotti IAP** | Invariati |
| **RevenueCat wrapper** | Invariato |
| **Entitlement `HomeTPM Pro`** | Invariato |
| **Bundle size** | ≈ trascurabile (poche righe rimosse; nuovi file DEV isolati aumentano il bundle di `~5KB` esclusi GLB già presenti in 126) |
| **Nuove permission / capabilities** | Nessuna |
| **Nuove route reachable via UI** | Nessuna |
| **Compatibilità RevenueCat** | Invariata (`ActiveSubSnapshot.periodType` semplicemente non tornerà più `'trial'`) |
| **StoreKit config** | Da rimuovere Introductory Offer su ASC (fase A) — separata dal build |

---

## 5 · Prossimi passi (da eseguire nell'ordine, non prima del tuo GO)

1. **Rimozione Introductory Offer su App Store Connect** (fase A, lato store)
2. **Deploy Build 127** con paywall pulito (via publish button)
3. **Screen recording Apple** — flow: apri paywall → mostra 2 piani senza trial → tap "Inizia con Premium" → verifica prompt di acquisto standard
4. **EULA / metadata** — verificare che la description dell'App Store Connect non promuova "7 days free trial"
5. **Batch 3 preset (Laundry / Studio / Garage / Outdoor)** — quando fornirai i GLB

---

## 6 · Stato POC iter 52

- 🟢 Home Composition POC: funzionante e verificato
- 🟢 Trial removal: chirurgico, applicato su 3 file (premium.tsx + it.json + en.json)
- 🟢 Isolation audit: **PASS** — nessun import di produzione da Twin V2, nessun link UI verso `/dev/*`
- 🟡 Deploy 127: **NON eseguito** — in attesa di GO utente + rimozione offer ASC
