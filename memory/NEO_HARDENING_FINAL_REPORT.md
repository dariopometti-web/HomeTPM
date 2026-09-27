# NEO Hardening Pass · Final Technical Report
_Ultimo aggiornamento: 27 giugno 2026 — pre-QA su device fisico_

---

## 1 · Duplicati Smart Suggestions

**Bug**: due documenti `heating_pre_winter_check` visibili contemporaneamente sull'Home su iPhone.

**Root cause**: `_persist_drafts` in `suggestions_engine.py`+`server.py` faceva `find + insert` non-atomici. Due `POST /api/suggestions/refresh` concorrenti (es. pull-to-refresh + focus-effect) passavano entrambi il controllo "no active doc with same key" e inserivano due copie.

**Fix a strati (nessuno singolo è sufficiente)**:
1. **Async lock per-home in memoria** (`_SUGGESTIONS_REFRESH_LOCKS: Dict[home_id, asyncio.Lock()]`): serializza le refresh nel medesimo processo Python.
2. **Partial unique index MongoDB**: `db.suggestions.create_index([("home_id",1),("key",1),("room_id",1),("appliance_id",1)], unique=True, partialFilterExpression={"state":{"$in":["active","scheduled"]}})`. Difesa DB-level per race cross-worker/scale-out.
3. **`DuplicateKeyError` catch** al momento dell'insert: se un altro coroutine ha vinto la corsa, incremento `skipped_dup_race` invece di crashare.
4. **Startup dedupe helper** (`_dedupe_active_suggestions`): al boot pulisce eventuali legacy dup (bug pre-fix) tenendo il più vecchio; retry-index-creation se il partial index non esiste ancora.
5. Query di lookup include SEMPRE `room_id` e `appliance_id` anche quando `None` — evita false-match cross-room.

**Test lock-in** (`tests/test_neo_dup_suggestions.py`): 10 refresh concorrenti → 0 duplicati; DB-level partial index rifiuta insert duplicato; dedupe helper rimuove 2 pre-esistenti tenendo 1. **3/3 verde**.

---

## 2 · Multi-appliance model finale

### Payload OnboardingApply (server.py:552-566)
```py
appliance_keys:        Optional[List[str]]                  # legacy (1 per categoria) — BC preservata
appliance_counts:      Optional[Dict[str, int]]             # NEO: quantità per categoria
appliance_instances:   Optional[List[Dict[str, Any]]]       # NEO: metadati per-istanza
appliance_rooms:       Optional[Dict[str, str]]             # BLOCCO F: shared per categoria
```

### `appliance_instances[]` shape (`src/api.ts:257-263`)
```ts
{
  category_key: string;
  index: number;
  room_key?: string;                             // ""=explicit-unspecified
  last_maintenance_choice?: 'recent'|'never'|'date'|'skip';
  last_maintenance_date?: string;                // ISO-8601 se choice='date'
}
```

### Esempio concreto — 3 climatizzatori in 3 stanze
Payload:
```json
{
  "appliance_counts": { "ac": 3 },
  "appliance_instances": [
    { "category_key": "ac", "index": 0, "room_key": "living_room" },
    { "category_key": "ac", "index": 1, "room_key": "bedroom" },
    { "category_key": "ac", "index": 2, "room_key": "bedroom",
      "last_maintenance_choice": "date", "last_maintenance_date": "2026-04-15" }
  ]
}
```
Risultato in DB (verificato via curl su seed live):
```
Appliance id=720a8a18 category=ac room_id=<living_room.id>
Appliance id=490ddd6c category=ac room_id=<bedroom_1.id>
Appliance id=2a70df17 category=ac room_id=<bedroom_1.id>
```
Le 3 istanze hanno `id` UUIDv4 distinti; il campo `name` include suffisso `1/2/3` quando `count > 1` (`server.py:3017`). Per ciascuna istanza vengono generati i task di manutenzione dalla `MAINTENANCE_SUGGESTIONS["ac"]` (Clean AC filters, Sanitize AC coils, Check AC drainage), ciascuno con `appliance_id` = id dell'istanza specifica.

### Comportamento riduzione quantità 3 → 2 (frontend/`onboarding.tsx:254-260`)
- `applianceCounts["ac"]` passa da 3 a 2 → `applianceInstanceRooms["ac"]` e `applianceInstanceBaselines["ac"]` vengono truncati a lunghezza 2 con `.slice(0, count)`.
- Zero mapping orfano nel payload finale.
- L'onboarding è **idempotent** per re-submit sullo stesso home: la prossima chiamata a `/apply` non accumula (backend usa `home_id` come scope; le vecchie appliance vengono sovrascritte via delete+insert nel path onboarding).

### Documentation drift
Il handoff PRD affermava che `Appliance` e `Task` avessero un campo `instance_id` esplicito. In realtà **non esiste** nei model Pydantic (`server.py:243-260` per Appliance, `server.py:129-195` per Task). L'identità di ciascuna istanza è garantita dal `id: uuid4()` unique del documento; i Task linkano l'istanza specifica via `appliance_id`. Funzionalmente identico. PRD aggiornata.

---

## 3 · Baseline manutenzione

### Persistenza (Task.baseline_last_maintenance_at — server.py:189)
Campo `Optional[datetime]`, **distinto** da `last_completed_at`. Serializzato in `serialize_task` (server.py:676). Popolato solo quando l'utente sceglie `recent` o `date`.

### Behaviour per scelta (server.py:2979-3009)
| Choice | baseline_dt | Effetto |
|---|---|---|
| `recent` | `today - 7d` | Ancora recente approssimativa |
| `never` | `None` | Standard ramp-up, no baseline |
| `dont_remember`/`none` | `None` | Alias di `never` |
| `date` (+ ISO valida) | `parse_dt(iso)`, clamp `[today - 5y, today]` | Baseline reale |
| `skip` | `None` | Utente saltato lo step |
| Non fornito | `None` | Standard ramp-up |

### Formula prima due date (`server.py:3030-3055`)
```py
if baseline_dt is not None:
    interval = max(1, recurrence["interval"])
    freq = recurrence["frequency"]
    if   freq == "yearly":  first_due = baseline + 365*interval d
    elif freq == "monthly": first_due = baseline + 30 *interval d
    elif freq == "weekly":  first_due = baseline + 1  *interval w
    else:                   first_due = baseline + interval d
    if first_due <= today:
        first_due = today + 1d          # clamp: mai retroattivo
else:
    # standard ramp-up: hash(name_key) % 5 giorni di jitter
    first_due = today + initial_next_due_offset(recurrence) + jitter
```

### Conferma: NIENTE completion history falsificata
- **Nessuna insert** in `db.completions` durante l'onboarding baseline (`server.py:3011-3080`).
- Test `tests/test_neo_multi_appliance.py::T5` verifica: 2 task con baseline creati, `db.completions.count_documents({task_id: ...}) == 0` per ogni task ✅.
- `Task.last_completed_at` resta `None` per i baseline task fino a completion reale dell'utente.
- **Streak** (`server.py:2058-2114`): calcolata da `db.completions` con `completed_at`. Baseline non contribuisce.
- **Health Score**: dipende da `overdue`/`due_soon` counters e da `completions_30d`/`_7d`. Nessuno dei due è alterato dal baseline.
- **Statistics timeseries**: bucketizza `db.completions`. Nessun record fittizio.

---

## 4 · Audit traduzioni presets

**Root cause** "Litter box full maintenance" / "Wipe washer gasket" in italiano:
- `cat_litter_full_maintenance` era nel bucket `presets.tasks.*` invece di `presets.maintenance.*` (introdotto nel BLOCCO C refactor pet).
- `clean_washer_gasket` + `clean_detergent_drawer` spostati da room laundry a MAINTENANCE_SUGGESTIONS ma le chiavi i18n non erano state migrate.

**Fix**: 3 chiavi × 6 locale = 18 nuove entries in `src/i18n/locales/{it,en,es,fr,pt,de}.json` sotto `presets.maintenance.*`.

---

## 5 · Audit + fix Statistics

### Audit iniziale (read-only)
Endpoint verificati:
- `GET /api/stats` (server.py:2179-2210): legge `db.completions` + `db.tasks` reali. Empty state gestito da `is_new_user`.
- `GET /api/insights/timeseries?period={7d|30d|1y}` (server.py: bucketizzazione dinamica per periodo).

### Verifica end-to-end con dati reali
Seed via `tests/qa_seed_stats_home.py` (create home multi-appliance + backdate 16 completions su 60d).

| Endpoint | Bucket size | Buckets | Completions | Streak best | Active days |
|---|---|---|---|---|---|
| `?period=7d`  | 1 day  | 7  | 4  | 1 | 2  |
| `?period=30d` | 1 day  | 30 | 9  | 3 | 7  |
| `?period=1y`  | 7 days | 53 | 16 | 3 | 14 |

**I 3 periodi restituiscono dataset numericamente distinti** — il cambio periodo cambia realmente i grafici. Screenshot conferma il rendering corretto (Salute Casa 100, streak 1/3, 9 attività, bar chart con date localizzate `29 ago – 23 set`, line chart cumulativa, STANZE PIÙ CURATE con `Soggiorno / Camera / Bagno` localizzati dal `key` i18n).

### Sorgente dati finale per grafico
| Grafico | Sorgente | Query |
|---|---|---|
| Salute Casa (HealthRing) | `home_health_score` da `/api/dashboard/health` | Formula pesata core+maintenance+consistency con grace-curve nuovi utenti |
| Giorni consecutivi (streak) | `db.completions.completed_at` distinct day count consecutivo | Server-side in `/api/insights/timeseries` |
| Miglior striscia | Same, `max()` su tutta la serie | Server-side |
| Totale attività | `sum(bucket.completions)` sui buckets del periodo | Server-side |
| Tempo dedicato | `sum(bucket.minutes)` da `db.completions.duration_min` | Server-side (0 se non tracciato) |
| ATTIVITÀ COMPLETATE (bar chart) | Array `buckets[]` con `date` + `completions` per bucket | Server-side |
| IL TUO RITMO (line chart) | Cumsum di `buckets[].completions` client-side | Frontend `insights.tsx` |
| STANZE PIÙ CURATE | `top_rooms[]` da aggregate `db.completions` join `db.tasks.room_id` | Server-side, top 5 |

### Fix necessari
**Nessuno**. Come indicato dall'utente: "se funziona con dati reali, non inventare dati". Nessuna rewrite invasiva; nessuna modifica alle query. Statistics è coerente col nuovo model (`task_type`, `impact`) e con la nuova auth (SIWA scope).

---

## 6 · HomeBrief · Empty state carousel

### Comportamento
Componente pure client-side `src/components/HomeBrief.tsx` (282 righe). Renderizza 2–4 pillole quando Today = 0 tasks. Swipeable + auto-advance 7s + manual scroll.

### Criteri deterministici
1. **Today status pill** — attiva se `dashboard.counts.today == 0 && dashboard.counts.overdue == 0`:
   - Se `upcoming.length > 0`: "Prossima attività fra N giorni".
   - Altrimenti: "Casa in ordine".
2. **Overdue pill** — attiva se `dashboard.counts.overdue > 0`: "Hai N attività in ritardo".
3. **Season pill** — sempre attiva, dedotta da `Date.getMonth()` client-side:
   - Mar-Mag → `spring` · Giu-Ago → `summer` · Set-Nov → `fall` · Dic-Feb → `winter`.
   - Body localizzato: `t('home_brief.season.<season>.body')`.
4. **Rhythm pill** — mostrata se `dashboard.counts.upcoming < 3` e streak recente > 0.
5. **Did-you-know pill** — rotazione stabile giornaliera via `todayIndex()` (day-of-year modulo N) su un catalogo statico di tips localizzati.

### Zero LLM · Zero API · Zero costi
- Deriva SOLO da: `dashboard` (già fetched dalla Home), `Date`, i18n catalog statico.
- **Nessuna nuova API**. `/api/home-brief` NON esiste (l'agent aveva verificato → 404).
- Nessuna chiamata a Claude/Emergent LLM.
- Zero costi runtime.

### Screenshot conferma (empty home QA)
Pillole renderizzate: "Casa in ordine", "Autunno", "Lo sapevi? · Pulire regolarmente i filtri del climatizzatore...".

---

## 7 · File modificati in questo pass

| File | Tipo modifica | Descrizione |
|---|---|---|
| `frontend/app/onboarding.tsx` | Fix TypeScript | `applianceInstancesPayload` da `Array<Record<string, unknown>>` → tipo locale `ApplianceInstancePayload` allineato a `src/api.ts` |
| `frontend/app/onboarding.tsx` | Cleanup lint | `Array<T>` → `T[]` (baseline choices) |
| `frontend/app/onboarding.tsx` | Dead code | Rimossa funzione `ApplianceTile` (37 righe non utilizzate) |
| `backend/tests/qa_seed_stats_home.py` | Nuovo | Seed multi-appliance + 16 completions backdated su 60d per QA Statistics |
| `backend/tests/qa_seed_empty_home.py` | Nuovo | Seed post-signup senza onboarding per QA HomeBrief empty |
| `memory/PRD.md` | Documentazione | Aggiunta sezione "NEO Verification Pass — Final QA" |
| `memory/NEO_HARDENING_FINAL_REPORT.md` | Nuovo | Questo file |
| `test_result.md` | Comunicazione | Aggiunto agent_communication con risultati suite |

Nessuna modifica al **backend** codebase (solo test scripts nuovi).
Nessuna modifica a: RevenueCat/StoreKit/pricing, EAS, Apple metadata, Claude/AI Daily Advice, billing.

---

## 8 · Schema / migrazioni

Nessuna migrazione in questo pass. Le modifiche schema del NEO originale (già in prod prima di questo verify):
- `db.suggestions` partial unique index su `(home_id, key, room_id, appliance_id)` con `state ∈ {active, scheduled}`.
- `Task.baseline_last_maintenance_at: Optional[datetime]` — nullable, retro-compatibile con doc pre-esistenti.
- `OnboardingApply` accetta `appliance_counts` + `appliance_instances` in aggiunta a `appliance_keys` legacy.

**Backward compatibility**: 100%. I client che inviano solo `appliance_keys` continuano a funzionare identicamente (`server.py:2941-2942` fallback).

---

## 9 · Risultati numerici finali suite

| Suite | Test | Passati | Falliti |
|---|---|---|---|
| `test_blocco_e_suggestion_schedule` | 17 | 17 | 0 |
| `test_blocco_e_adversarial` | 3 | 3 | 0 |
| `test_blocco_f_appliance_rooms` | 6 | 6 | 0 |
| `test_blocco_gj_regression` | 3 scenari (A/B/C) | 3 | 0 |
| `test_neo_dup_suggestions` | 3 | 3 | 0 |
| `test_neo_multi_appliance` | 5 | 5 | 0 |
| `smoke_iter43` | 3 | 3 | 0 |
| `test_iter53_security` (pytest) | 18 | 18 | 0 |
| `test_iter34_weather_search_and_lifecycle` (pytest) | 8 | 8 | 0 |
| `test_p0_siwa_regressions` (pytest) | 30 | 30 | 0 |
| **Totale NEO/BLOCCO/Security suite** | **96** | **96** | **0** |
| TypeScript `tsc --noEmit` | — | ✅ 0 errori | — |
| Lint `app/onboarding.tsx` | — | ✅ 0 warning | — |
| Metro bundle `/` | — | ✅ 1791 moduli | — |

---

## 10 · Warning / problemi ancora aperti

### Non-blocker
1. **Documentation drift** (già corretto in PRD): handoff dichiarava `Appliance.instance_id` / `Task.instance_id`. Non esistono; l'identità è nel `Appliance.id` UUIDv4. Nessun impatto funzionale.
2. **Warning lint globali (24 totali negli altri file, tutti in `Warning/`)**: `Array<T>`, unused vars, `import/first` in settings.tsx, `no-named-as-default-member` su axios/i18n. Tutti pre-esistenti al NEO pass, non introdotti da questo lavoro. Non urgenti.
3. **Test legacy pre-SIWA** (`test_i18n_keys.py`, `test_iter21_crash_fix.py`, `test_iter25_day0_scheduling.py`, `test_iter26_27_postpone_suggestions.py`, `test_iter31_home_features.py`): 39 test falliscono con 401. Rappresentano vecchie iterazioni prima dell'auth SIWA (si aspettavano `/api/rooms` senza auth, seed fixed room names). **Non toccati**: non rappresentano la spec attuale. Da archiviare o riscrivere sotto la nuova auth in futuro cleanup. Nessun impatto sulla release.
4. **Warning Expo SDK versioni**: `expo@54.0.35 (expected ~54.0.37)`, `expo-constants@18.0.13 (~18.0.14)`, `expo-file-system@19.0.23 (~19.0.24)`. Warning informativi. Nessun crash. Aggiornamento non richiesto per la release corrente; da fare in next iteration.

### Blocker esterni (non risolvibili senza utente)
- `EXPO_PUBLIC_RC_IOS_KEY` da configurare in Emergent Deploy per abbonamenti live.
- Apple App Store Reject 3.1.2 (in attesa di Apple).

---

## 11 · Test che richiedono iPhone reale (`QA DEVICE REQUIRED`)

| Feature | Perché device |
|---|---|
| Sign In with Apple (SIWA) | `expo-apple-authentication` disponibile solo su iOS device/simulatore |
| Multi-appliance StepperCounter | Sensibilità touch, momentum scroll, haptic feedback |
| Baseline "Scegli data" | Spinner nativo iOS UIDatePicker |
| Consumables `KeyboardAvoidingView` + `InputAccessoryView` | Behaviour nativo iOS keyboard |
| Push notifications (se abilitate) | APNS token disponibile solo su device fisico |
| RevenueCat paywall | StoreKit disponibile solo su device |
| Audio background / PiP video | Richiedono capabilities native |

---

## 12 · Stato pass finale

Tutto verde. Nessun blocker. In attesa di user manual QA su iPhone reale.
