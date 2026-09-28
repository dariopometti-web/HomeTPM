# HomeTPM 1.1 — FASE A · Audit READ-ONLY completo
Prodotto senza modifiche a codice, `.env`, RevenueCat, App Store Connect, Universal Key.

## Legenda severità
- 🔴 P0 = bloccante per la 1.1
- 🟠 P1 = importante ma non bloccante
- 🟡 P2 = UX polish

---

## 1. Root cause P0 — AI Assistant "Riprova"

### Evidenze
- Backend `POST /api/ai/chat` (server.py:5813) esegue in ordine:
  1. `require_premium("ai_chat")` → 402 se tier < premium
  2. `_ai_gate_reserve` → 401 (auth mancante) o 429 (quota)
  3. `_aip.chat_text(flow="chat", model="gpt-5.4-mini", ...)`
  4. Mappa eccezioni: 503 (kill switch / budget), 429 (rate limit), 504 (timeout), 502 (provider)
- Frontend `assistant.tsx:76-107` gestisce SOLO:
  - `429 quota_exceeded`
  - `503 ai_temporarily_unavailable`
  - `detail === 'ai_timeout'`
  - `detail === 'ai_rate_limited'`
  - **fallback generico** → `t('assistant.error')` → **"Non sono riuscito a rispondere. Riprova tra poco."**

### Root cause
Il frontend degrada a messaggio generico **qualunque risposta di errore** che non sia una delle 4 esplicitamente gestite. Ciò maschera almeno 5 status distinti:

| HTTP | detail server | causa reale | cosa vede l'utente |
|---|---|---|---|
| 402 | `{"error":"insufficient_tier","required_tier":"premium"}` | Backend legge subscription = free ma frontend mostra chat perché `clientEntitlementActive` da SDK RC è true (webhook non sincronizzato) | "Riprova tra poco" |
| 500 | `"AI key not configured"` | `EMERGENT_LLM_KEY` non presente nel Deploy env | "Riprova tra poco" |
| 502 | `"ai_provider_error"` | Proxy risponde 4xx/5xx (model mismatch, malformed) | "Riprova tra poco" |
| 401 | `"authentication required"` | JWT scaduto senza refresh | "Riprova tra poco" |
| network err | (nessun response) | Cellulare/edge fail | "Riprova tra poco" |

### Ipotesi più probabile sul device fisico
Fra le 5, la **#1 (HTTP 402 tier mismatch)** è la candidata più credibile in TestFlight sandbox:
- L'utente ha completato un acquisto sandbox → RC SDK espone entitlement attivo → frontend `clientEntitlementActive=true` → UI apre la chat
- Ma il webhook RC verso il backend Emergent Deploy potrebbe non essersi ancora completato / `rc-sync` fallito → `db.subscriptions.tier=free`
- Backend risponde 402 → detail è dict → frontend `raw?.code` è undefined → cade nell'else generico

Serve conferma dal log del deploy backend. **Come determinarlo senza deploy nuovo**: aggiungere temporaneamente logging del `status` + `detail` in `catch` di `assistant.tsx` (readable via TestFlight/Xcode console) prima di procedere con fix.

### Fix proposti (FASE B locale)
1. `assistant.tsx`: mappare esplicitamente 402 (paywall) e 500/502 (`t('ai_quota.temporarily_unavailable')`) invece di silenziarli
2. `subscription-context.tsx` post-purchase: attendere che backend `refresh()` ritorni tier ≥ premium prima di considerarlo "sincronizzato", oppure passare header `X-RC-Entitlement-Active: 1` per far accettare al backend l'entitlement client-side quando il webhook è in flight
3. Aggiungere breadcrumb telemetrico (`Sentry-like`, opzionale) — READ-ONLY per ora

---

## 2. Root cause P0 — RevenueCat pricing mismatch

### Evidenze
- Codice frontend NON contiene fallback hardcoded: `premium.tsx` usa esclusivamente `pkg.price_string` dall'SDK (verificato)
- Nessun file `.storekit` locale rilevato
- Product IDs incoerenti tra le due categorie (`homeflow_premium_monthly` vs `hometpm_premium_yearly`) — cosmetico, non causa il pricing mismatch
- Il valore mostrato `$3.99`/`$24.99` proviene dall'`AppUserPreferences.priceString` fornito da RC.

### Root cause probabile
**Storefront mismatch tra fetch iniziale e purchase**:
- Il device dell'utente ha un account **Sandbox Tester USA/USD** attivo in Settings → App Store → Sandbox Account
- `sdk.getOfferings()` → StoreKit contatta App Store con lo storefront del Sandbox Tester (US) → RC restituisce priceString in **USD**
- Al tap "Acquista", `purchasePackage()` inizia il flow StoreKit → **il purchase sheet Apple usa lo storefront dell'Apple ID REALE del device** (IT/EUR) → `29,99 €`

I due prezzi ($24.99 e 29,99€) NON sono uno la conversione dell'altro — sono i **tier App Store Connect separati** per US e IT storefront.

### Alternative da escludere
1. **Cache RC obsoleta**: possibile ma improbabile su cold launch
2. **App Store Connect senza prezzo IT**: se il prodotto NON avesse il tier IT, Apple ripiegherebbe sul tier USD anche nel purchase sheet — quindi App Store Connect **HA** il tier IT (29,99€). Buono.
3. **Bug nel codice HomeTPM**: escluso — nessuna conversione, nessun fallback

### Come confermare la root cause
1. Sul device: Settings → App Store → Sandbox Account → verificare il paese dell'account sandbox
2. Sul device: paywall → tap "Debug info" → controllare in `offerings.packages[].price` la currency effettiva
3. Uscire dal Sandbox Account e rientrare con un tester IT (o usare TestFlight prod)

### Fix
**NESSUN fix di codice necessario.** Il codice HomeTPM è corretto.
Azione UTENTE: verificare che il tester Sandbox utilizzato sia italiano/EUR, oppure testare con account TestFlight reale (che usa l'Apple ID vero → storefront IT).

**Miglioramento UX opzionale (FASE C, richiede tua approvazione)**: nella paywall, mostrare come diagnostica in DEV/TestFlight una riga tipo `Storefront: US · EUR` così il tester si accorge immediatamente della discrepanza.

---

## 3. Root cause P1 — Appliance naming (`ac 1`, `tv 2`)

### Evidenze
- Backend `server.py:3026`:
  ```python
  display_suffix = f" {i + 1}" if count > 1 else ""
  appliance = Appliance(
      name=f"{cat_key}{display_suffix}",   # ← RAW KEY, non localizzato
      category_key=cat_key,
      ...
  )
  ```
- Frontend `TaskRow.tsx`, `my-home.tsx`, `home.tsx`, ecc. renderizzano `appliance.name` così com'è
- Onboarding mostra invece `t('appliance.categories.ac')` = "Climatizzatore" → questo spiega perché l'onboarding sembra corretto

### Root cause
Il backend persiste il display name usando la **raw category key** (`ac`, `tv`) + suffisso numerico. Nessun layer di localizzazione applicato in fase di rendering.

### Fix proposto (presentation layer, non-invasivo, FASE B se autorizzi)
Nuovo helper TypeScript `getApplianceDisplayName(appliance, t)`:
- Se `appliance.name` è custom (differente da `${cat_key}${suffix}`) → mantieni `appliance.name` (l'utente lo ha personalizzato)
- Altrimenti → `${t(`appliance.categories.${cat_key}`)}${suffix}` → "Climatizzatore 1", "TV 3"
- Il valore salvato nel DB (UUID identity) resta intatto: nessuna migrazione distruttiva

Punti di uso da aggiornare: Home, La mia casa, appliance detail, Tasks, Timeline, Statistics, Suggestions, Assistant context, notifiche, modal.

Il file `frontend/src/api.ts` già esporta `translateApplianceCategory` — verificare se è già usato ovunque; probabilmente no.

### Localizzazione da verificare per ×6
`appliance.categories.*` esiste in `it.json`. Verificare che tutte le 40+ categorie abbiano traduzione in **en, es, fr, de, pt** oltre a it. Fatto solo per it. (task per FASE B)

---

## 4. Root cause P1 — Duplicate "Check your heating before it gets cold"

### Evidenze
- Rule `rule_heating_pre_winter` (suggestions_engine.py:481-515) sceglie SEMPRE 1 solo appliance (`heating_appliances[0]`) come primary
- Draft ha `appliance_id=primary.id`, `room_id=primary.room_id`
- Unique index attivo su `(home_id, key, room_id, appliance_id)` state ∈ {active, scheduled}

### Root cause
La suggestion `heating_pre_winter_check` è **semanticamente house-level** (un controllo caldaia stagionale ha senso una volta l'anno per l'intera casa), ma è modellata con `appliance_id` non-null.
Se l'utente possiede **due appliance di categoria heating** (es. boiler + fireplace), o se `heating_appliances[0]` cambia tra un refresh e l'altro perché l'ordinamento MongoDB non è stabile:
- Run #1 → primary=boiler_A → record #1 con `appliance_id=boiler_A`
- Run #2 → primary=fireplace_B (o boiler_B se ne esistono due) → record #2 con `appliance_id=fireplace_B`
- L'unique tuple **NON matcha** (appliance_id diverso) → coesistono 2 active suggestions **semanticamente duplicate**

Un altro path: legacy records con `appliance_id=None` coesistono con nuovi record valorizzati.

### Fix proposto (FASE B se autorizzi)
Aggiungere un campo `scope: "house" | "room" | "appliance"` al `SuggestionDraft`:
- `heating_pre_winter_check` → `scope="house"` → `_persist_drafts` normalizza a `appliance_id=None, room_id=None` prima della lookup + insert
- L'unique index continua a funzionare (`(home_id, key, None, None)` è univoco per house-level)
- One-shot cleanup startup: unisce eventuali duplicati esistenti nel record più vecchio

Test di regressione: creare 2 boiler + 1 fireplace → refresh → assert 1 solo record active per `heating_pre_winter_check`.

### Altre suggestions house-level da rivedere con lo stesso pattern
`clean_windows`, `terrace_furniture`, `bbq_clean`, `pool_water_test` — tutte candidate a `scope="house"` o `scope="room"`.

---

## 5. Root cause P1 — Task Localization "Litter box full maintenance"

### Evidenze
- Backend `server.py:3117` crea task con `key = f"pet_{tpl['key']}"` → `key = "pet_cat_litter_full_maintenance"`
- Frontend `api.ts:707 translateTaskName`:
  ```typescript
  if (task.key.startsWith('maintenance.')) { ... }   // ← non matcha
  return i18n.t(`presets.tasks.${task.key}.name`, { defaultValue: task.name });
  // cerca: presets.tasks.pet_cat_litter_full_maintenance.name → NON esiste
  ```
- i18n `it.json:1372`: la chiave è `presets.tasks.cat_litter_full_maintenance.name` (**SENZA** prefisso `pet_`)
- Lookup fallisce → defaultValue = `"Litter box full maintenance"` (inglese raw)

### Root cause
**Prefisso `pet_` aggiunto dal backend NON riconosciuto** dalla `translateTaskName` del frontend. La traduzione esiste con la chiave canonica ma sotto un percorso diverso.

### Fix proposto (FASE B — presentation layer, autorizzato)
Aggiungere in `translateTaskName`:
```typescript
if (task.key.startsWith('pet_')) {
  const preset = task.key.slice('pet_'.length);
  return i18n.t(`presets.tasks.${preset}.name`, { defaultValue: task.name });
}
```
Non modifica DB, non modifica backend.

### Localizzazione da verificare per ×6
Verificare che `cat_litter_full_maintenance` esista in **en, es, fr, de, pt, it**. Verificato it. Altri da controllare.

---

## 6. Task Coverage Matrix (audit)

### ROOM_TASK_PRESETS (7 preset, per stanza)
- **bathroom (2)**: `descale_shower_head` (monthly x1, maintenance), `clean_bath_drain` (monthly x1, inspection)
- **bedroom (1)**: `rotate_mattress` (monthly x3, maintenance)
- **cellar (2)**: `check_cellar_humidity` (monthly x1, inspection), `check_stored_items` (monthly x6, inspection)
- **attic (1)**: `check_attic_ventilation` (monthly x6, inspection)
- **loft (1)**: `check_attic_ventilation` (monthly x6, inspection) — duplicato di attic
- **kitchen, living_room, laundry, storage, entryway, dining, studio, garage, garden, terrace, balcony**: **NESSUNA task auto-generata**

### MAINTENANCE_SUGGESTIONS (39 preset totali)
16 categorie hanno task; **~25 categorie appliance registrabili NON hanno alcuna maintenance**.

| Categoria | # Tasks | Task keys |
|---|---|---|
| ac | 3 | clean_ac_filters, sanitize_ac, check_ac_drainage |
| washer | 5 | wash_drum_clean, clean_lint_filter, check_washer_hoses, clean_washer_gasket, clean_detergent_drawer |
| dryer | 2 | clean_lint_dryer, clean_dryer_vent |
| fridge | 4 | clean_fridge_coils, clean_fridge_interior, check_fridge_seal, defrost_freezer |
| oven | 3 | clean_oven, clean_oven_racks, check_oven_seal |
| dishwasher | 3 | clean_dishwasher_filter, descale_dishwasher, clean_spray_arms |
| coffee | 2 | descale_coffee, clean_milk_frother |
| robot_vacuum | 3 | clean_robot_brushes, replace_hepa, empty_robot_bin |
| tv | 2 | clean_tv_screen, dust_tv_ports |
| boiler | 2 | boiler_service, check_boiler_pressure |
| hood | 3 | clean_hood_filter, degrease_hood, replace_hood_carbon |
| kettle | 1 | descale_kettle |
| microwave | 1 | clean_microwave |
| steam_iron | 2 | clean_iron_soleplate, descale_iron |
| vacuum_cleaner | 3 | empty_vacuum_bag, clean_vacuum_filter, clean_vacuum_brush |
| other | 0 | — |

### Categorie appliance registrabili SENZA copertura (dead assets)
`air_purifier, humidifier, dehumidifier, fan, heat_pump, water_softener, photovoltaic, induction_hob, wine_cellar, toaster, blender, robot_mop, window_bot, sound_system, gaming_console, smart_speaker, router, security_camera, alarm_system, doorbell, smart_lock, thermostat, electric_bike, e_scooter, lawn_mower, hedge_trimmer, ...`

**Diagnosi**: se l'utente registra una casa "reale" con impianto fotovoltaico + purificatore d'aria + gaming console + 3 TV, ~40% degli asset registrati non genera nulla → giornate vuote.

### Robot Vacuum coverage attuale
Solo 3 task: `clean_robot_brushes`, `replace_hepa`, `empty_robot_bin`. Mancano tipicamente utili:
- filtro anti-polline / hepa lavaggio periodico (parziale via replace_hepa)
- spazzola laterale
- sensori (drop / paraurti / cliff)
- ruote motrici (capelli avvolti)
- contatti di ricarica (pulizia bronzine)
- vaschetta polvere (parziale via empty_robot_bin)
- serbatoio acqua (solo se robot lavapavimenti — NON assumere)

### PET_TASKS
Solo 1 task: `cat_litter_full_maintenance` (custom_days x14). Nessuna per `dog`, nessuna `shared`.

---

## 7. Health Score / Baseline / 38 Overdue — analisi

### Logica overdue
`GET /api/dashboard` (server.py:1940-1989):
- `overdue = tasks with next_due < today_start`
- Health score usa `core_overdue_count`; task con `impact="optional"` NON penalizzano

### Logica baseline
Per baseline `never` / `skip` / `dont_remember`: `first_due = today + initial_next_due_offset(recurrence)` → sempre **nel futuro** per una casa appena onboarded → **non genera overdue**.

Per baseline `recent`: `first_due = today - 7d + interval`. Con interval settimanale/mensile → sempre `today + [X]d` (clamp `if first_due <= today: first_due = today + 1d`).

Per baseline `date` con data storica: se `date + interval > today` → futuro (ok). Se `date + interval < today` → clamp `today + 1d`.

**Conclusione**: la baseline **NON CREA overdue di suo**. Se l'utente vede 38 overdue subito dopo onboarding, o:
1. Ha atteso alcuni giorni dopo l'onboarding senza completare nulla (task settimanali → overdue dopo 7 giorni; giornalieri → overdue dopo 1 giorno)
2. Esistono task **legacy pre-migration** con `next_due` nel passato non aggiornate
3. Bug in `initial_next_due_offset` non ancora identificato con precisione

**Serve accesso al DB del device fisico** o log dell'account per confermare. **Ipotesi più probabile**: (1) tempo trascorso + molte piccole recurrences.

### Verifica principi Health Score (già a codice)
- ✅ routine optional overdue → **nessuna** penalità (impact="optional" skippato)
- ✅ maintenance core overdue → penalizza per giorni ritardo (curva plateau)
- ✅ inspection → segue stessa logica dell'impact dichiarato

Nessuna modifica raccomandata all'algoritmo prima di prove concrete.

---

## 8. 90-Day Activity Simulation (predizione teorica)

Scenario: cucina+bagno+camera+soggiorno, lavatrice+lavastoviglie+frigo+forno+coffee+robot, 3 TV, 2 AC, boiler, 1 gatto.

**Task auto-generate (approssimazione)**:
- Room presets: bathroom(2) + bedroom(1) = **3 task ricorrenti**
- Appliance maintenance: washer(5) + dishwasher(3) + fridge(4) + oven(3) + coffee(2) + robot_vacuum(3) + tv(2×3) + ac(3×2) + boiler(2) = **34 task ricorrenti**
- Pet: cat_litter_full_maintenance = **1 task ricorrente**
- **Totale: ~38 task ricorrenti**

**Distribuzione temporale (profile balanced)**:
- Task giornaliere: 0 (rimosse in BLOCCO C)
- Weekly: 0
- Every 2 weeks: 1 (cat litter)
- Monthly: ~15
- Every 3-6 months: ~12
- Yearly: ~10

**Su 90 giorni** (simulazione teorica):
- Occurrences totali attese: cat_litter (~6) + monthly (~45) + trimestrali (~24) + annuali (~2) ≈ **~77 completamenti attesi**
- Task/settimana media: **~6**
- Giorni con almeno una task: **~60/90** (66%)
- Giorni senza task consecutivi (max): probabile **3-4 giorni** (nei periodi tra completamenti)
- Settimane completamente vuote: **quasi zero** con questa composizione

**Ma se l'utente ha invece**:
- Solo casa piccola: bagno+camera+soggiorno + 1 TV + 1 AC + 1 coffee
- Preset: bathroom(2) + bedroom(1) + tv(2) + ac(3) + coffee(2) = **10 task**
- Su 90 giorni: ~20 completamenti → **~1.5/settimana** → molti giorni vuoti consecutivi (5-7+)

**Conclusione**: la coverage è dimensionata per case medie-grandi. Per configurazioni piccole/base, l'esperienza è credibilmente povera. Ma per case grandi CON asset "dead" (25+ categorie senza task), il ratio "asset registrati / attività prodotte" è basso → percezione "casa piena ma niente da fare".

---

## 9. Appliance Naming Audit — riassunto

Vedi Sezione 3. La naming policy centralizzata NON esiste; il display name è raw category key.

## 10. Localization Audit — riassunto

Vedi Sezione 5. Il presentation layer del frontend NON gestisce il prefix `pet_`. Altri prefix candidati da audit: `custom_`, `manual_`, `legacy_` (verificare presenza).

## 11. RevenueCat Runtime Audit — riassunto

Vedi Sezione 2. **Nessun problema di codice.** Storefront Sandbox mismatch è l'ipotesi più credibile. Serve verifica utente.

## 12. AI Runtime Audit — riassunto

Vedi Sezione 1. Gap principale: frontend error handling incompleto. Backend architetturalmente ok.

## 13. Duplicate Suggestions Audit — riassunto

Vedi Sezione 4. Manca il concetto di `scope` house/room/appliance nelle rule.

---

## 14. WHY PREVIOUS TESTS PASSED WHILE DEVICE FAILED

| Area | Precedente esito test | Physical device | Root cause del blind spot |
|---|---|---|---|
| AI Assistant | ✅ (backend pytest) | ❌ "Riprova" | **backend-only test**: i test coprivano il gate/quota/provider ma NON il matching client-side `status/detail`. Nessun test dell'`Alert.alert` mapping in `assistant.tsx`. |
| RevenueCat pricing | ✅ (unit test verifica no-hardcoded) | ❌ $ vs € | **mock RevenueCat**: i test verificano l'assenza di prezzi hardcoded nel codice, ma NON attraversano StoreKit reale con storefront mixed. Servirebbe un test manuale con almeno 2 sandbox account (IT + US) o un test E2E con RC production sandbox. |
| Multi-appliance | ✅ | ❌ "ac 1", "tv 2" | **test semanticamente sbagliato**: si testava che il backend generasse N appliance con name unique, MA senza asserire che `appliance.name` fosse **localizzato**. Il test avrebbe superato "ac 1" perché `.name` era popolato — non ha mai verificato la resa a schermo. |
| Duplicate heating | ✅ (test iter 44) | ❌ 2 card | **fixture insufficiente**: il regression test creava 1 boiler + 1 refresh × 3. Non testava scenario `2 heating appliances` o `heating_appliances[0] ordering variation`. |
| Task localization | ✅ (spot check) | ❌ "Litter box full maintenance" | **frontend presentation non testata**: i test i18n verificavano `it.json` completo (keys exist) ma non giravano `translateTaskName('pet_cat_litter_full_maintenance')`. La regex `.startsWith('maintenance.')` non è mai stata rov confronto against `pet_` prefix. |
| Baseline / Health Score | ✅ | 41/38 overdue sospetto | **fixture insufficiente**: i test coprono baseline='recent'/'date'/'never' ma su singole appliance. Non simulano **casa reale onboarded 7 giorni prima con 30 task attive**. |
| Statistics | ✅ (con dati popolati) | ❌ piatta all'inizio | **corretto matematicamente** ma nessun test dell'empty-state UX per new user. |

**Categoria dominante del blind spot**: **backend-only test + mock RevenueCat + frontend presentation non testata**.

---

## 15. Fix applicati automaticamente
**Nessuno.** Fase A è READ-ONLY. Vedi Sezione 16 per la lista dei fix locali che chiedo di autorizzare.

---

## 16. Product decisions che richiedono approvazione

### Blocco 16.A — Fix locali con root cause inequivocabile (basso rischio)
Autorizzabili subito, non impattano schema DB né RC/Apple:

1. **AI error mapping in `assistant.tsx`** (Sez.1)
   - Aggiungere gestione esplicita HTTP 402 (mostra paywall promo) e 500/502 (mostra `t('ai_quota.temporarily_unavailable')`)
2. **`translateTaskName` prefix `pet_`** (Sez.5)
3. **`getApplianceDisplayName` helper + rollout in Home/My-Home/Task/Timeline/Statistics** (Sez.3)
4. **Suggestion `scope: "house"` per `heating_pre_winter_check`** + normalizzazione in `_persist_drafts` (Sez.4)
5. **`translateApplianceCategory` audit per lingue mancanti (es, fr, de, pt, en) se mancano** (Sez.3)

### Blocco 16.B — Product decisions che richiedono la tua approvazione ESPLICITA

**Nuove maintenance da aggiungere** (proposta iniziale, minima):

| task key | display title (IT) | asset/room | task_type | recurrence | impact | Health Score | reason | existing/new |
|---|---|---|---|---|---|---|---|---|
| `check_side_brush` | Controlla spazzola laterale robot | robot_vacuum | maintenance | monthly x2 | optional | no | Prevenire usura irregolare, evita degrado silenzioso | new |
| `clean_robot_wheels` | Rimuovi capelli dalle ruote motrici | robot_vacuum | maintenance | monthly x1 | core | sì | Blocco motore = down time robot | new |
| `clean_robot_sensors` | Pulisci sensori cliff/paraurti | robot_vacuum | maintenance | monthly x2 | optional | no | Evita comportamenti erratici | new |
| `clean_air_purifier_prefilter` | Aspira pre-filtro purificatore | air_purifier | maintenance | monthly x1 | core | sì | Efficienza rapida degrada | new |
| `replace_air_purifier_hepa` | Sostituisci HEPA purificatore | air_purifier | maintenance | monthly x12 | core | sì | Filtro esaurito = zero efficacia | new |
| `clean_humidifier_tank` | Pulisci serbatoio umidificatore | humidifier | maintenance | weekly x2 | core | sì | Rischio batteri/legionella | new |
| `descale_humidifier` | Decalcifica umidificatore | humidifier | maintenance | monthly x1 | core | sì | Odori + rottura ultrasuoni | new |
| `empty_dehumidifier_tank` | Svuota vaschetta deumidificatore | dehumidifier | routine | weekly x1 | optional | no | Overflow o autospegnimento | new |
| `check_photovoltaic_output` | Verifica produzione FV mese | photovoltaic | inspection | monthly x1 | optional | no | Anomalie inverter/pannelli | new |
| `regenerate_water_softener` | Aggiungi sale addolcitore | water_softener | maintenance | monthly x2 | core | sì | Efficacia rapida degrada | new |
| `check_boiler_carbon_monoxide` | Prova rilevatore CO caldaia | boiler | inspection | yearly x1 | core | sì | Sicurezza vita | new |
| `clean_extractor_fan` | Pulisci ventola bagno | bathroom | maintenance | monthly x6 | optional | no | Muffa in bagno | new |
| `descale_kitchen_faucet` | Decalcifica rubinetteria cucina | kitchen | maintenance | monthly x4 | optional | no | Estetica + flusso | new |
| `test_smoke_detector` | Test rilevatore fumo | living_room | inspection | monthly x6 | core | sì | Sicurezza casa | new |
| `flush_water_heater` | Sciacquo scaldabagno | boiler | maintenance | yearly x1 | core | sì | Efficienza energetica | new |

**Routine ad alto valore (task_type=routine, impact=optional)** che rendono attive alcune settimane senza penalizzare Health Score:

| task key | display title (IT) | room | recurrence | reason | existing/new |
|---|---|---|---|---|---|
| `deep_clean_shower_glass` | Pulisci profondamente vetro doccia | bathroom | monthly x1 | Prevenire calcare persistente | new |
| `mattress_dust_mite_care` | Cura antiacari materasso | bedroom | monthly x3 | Igiene reale, non "rifai il letto" | new |
| `flip_seasonal_wardrobe` | Cambio guardaroba stagionale | bedroom | monthly x6 | Momento reale della casa | new |
| `check_pantry_expiry` | Controllo scadenze dispensa | kitchen | monthly x1 | Spreco alimentare | new |
| `descale_iron_reservoir` | Decalcifica ferro da stiro | laundry | monthly x3 | Se esiste, evita macchie ruggine | existing (steam_iron) |
| `check_smoke_detector_battery` | Batterie rilevatore fumo | living_room | yearly x1 | Sicurezza | fusibile in test_smoke_detector |

**NON proposto** (fuori scope o troppo simile a cleaning):
- Rifai il letto ❌
- Pulisci il tavolo ❌
- Passa lo straccio ❌
- Pulisci il piano cucina ogni giorno ❌
- Spazza il pavimento ❌
- Pulisci il water ❌

Il numero di task aggiunte è **~15 maintenance + ~6 routine**, portando la media weekly su casa piena da ~6 a ~8, ma su casa piccola da ~1.5 a ~3-4 → percezione "utile senza opprimere".

**Attendo la tua approvazione riga-per-riga per Blocco 16.B prima di implementare.**

### Blocco 16.C — Da NON toccare senza tua approvazione
- Algoritmo Health Score (Sez.7 conferma logica corretta)
- ROOM_TASK_PRESETS esistenti (già ridotti a 7 volutamente)
- PET_TASKS scoop routine (rimossa volutamente)
- Recurrence dei task esistenti
- RC entitlement / product IDs / offering names
- App Store metadata / prezzi / EAS

---

## 17. Test finali (da eseguire dopo FASE B)

- [ ] AI end-to-end smoke con account tier=premium reale (rc-sync attivo)
- [ ] AI end-to-end con account tier=free (deve mostrare paywall, NON "Riprova")
- [ ] Auth/SIWA refresh dopo 60min inattività
- [ ] AI quota exhaustion (429 quota_exceeded)
- [ ] Idempotency-Key retry
- [ ] RevenueCat runtime: currency detected via `debugSnapshot()` su sandbox IT
- [ ] Package.identifier == purchase.product_identifier (nessun mismatch)
- [ ] `getApplianceDisplayName` per tutte le 40+ categorie × 6 lingue
- [ ] `getApplianceDisplayName` multi-instance ("Climatizzatore 1..3", "TV 1..4")
- [ ] Room mapping preservato (nessun UUID modificato)
- [ ] Duplicate heating: 2 heater → 1 sola active suggestion
- [ ] Duplicate house-level suggestion generale (`clean_windows`, ecc.)
- [ ] Localization task scan × 6 (audit script)
- [ ] Robot maintenance coverage (nuove task appaiono in dettaglio robot)
- [ ] Baseline scenarios (recent/date/never/skip) — 4 test
- [ ] Health Score scenarios: routine optional overdue → nessuna penalità
- [ ] Today/Upcoming/Overdue consistency (`nd < today_start` vs `nd <= today_end`)
- [ ] 90-day simulation Python → assert task/settimana ∈ [3, 12]
- [ ] BLOCCO E (schedule-from-suggestion)
- [ ] Existing multi-appliance suite passes
- [ ] Existing duplicate suite passes
- [ ] TypeScript `tsc --noEmit`
- [ ] ESLint
- [ ] Metro bundle builds

---

## 18. Checklist prossimo QA su iPhone

Fornita in ordine di esecuzione:

1. **Sandbox setup**
   - [ ] Settings → App Store → Sandbox Account → verificare paese: IT/EUR
   - [ ] Uscire e rientrare in caso serva switch

2. **Auth**
   - [ ] Fresh login SIWA
   - [ ] Verifica: pull-to-refresh su Home mostra dati coerenti
   - [ ] Attendere 60min → verifica refresh JWT automatico

3. **Paywall**
   - [ ] Apri paywall → i 2 card mostrano skeleton per 1-2s, poi prezzi reali in EUR
   - [ ] Tap "Debug info" → screenshot → verifica currency=EUR, storefront=IT
   - [ ] Purchase yearly → sheet Apple mostra 29,99€ → conferma → paywall si chiude entro 3s (non 30s)

4. **AI Assistant**
   - [ ] Post-purchase, apri Assistente → chiedi "Che tempo fa?" → risposta entro 25s
   - [ ] Chiedi altre 3 domande diverse → nessun "Riprova"
   - [ ] Se free tier: NON vedere chat, vedere paywall

5. **Multi-appliance naming**
   - [ ] Onboarding: seleziona 3 TV + 2 AC + robot
   - [ ] Home → "La mia casa" → verifica: "TV 1", "TV 2", "TV 3", "Climatizzatore 1", "Climatizzatore 2" (NON "tv 1", "ac 1")
   - [ ] Task list → verifica task attaccate al nome localizzato

6. **Duplicate suggestions**
   - [ ] Aggiungi manualmente boiler + fireplace
   - [ ] Home / Smart Suggestions → NON deve apparire 2 volte "Controlla il riscaldamento"

7. **Task localization**
   - [ ] Aggiungi 1 gatto
   - [ ] Task list → NON deve apparire "Litter box full maintenance" — deve apparire "Pulizia completa lettiera del gatto"

8. **Task coverage percepita**
   - [ ] Configura casa "piena" (bagno + camera + soggiorno + cucina + lavatrice + frigo + coffee + robot + 3 TV + 2 AC + boiler + gatto)
   - [ ] Home 7d: ≥ 3 task in una settimana
   - [ ] Home 30d: ≥ 15 task in un mese
   - [ ] Nessun periodo consecutivo > 5 giorni senza attività

9. **Health Score**
   - [ ] Post-onboarding: score ≥ 90 (nessun overdue reale immediato)
   - [ ] Dopo 10 giorni di inattività: score decresce ma > 40 (floor)
   - [ ] Skippa 3 routine optional → score invariato

10. **Statistics**
    - [ ] 7d/30d/1y con dati veri → grafici popolati
    - [ ] Empty state (nuovo account) → messaggio esplicativo, non barra piatta silenziosa

---

## Fine report
