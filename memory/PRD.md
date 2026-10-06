# HomeTPM · PRD

## Oct 2026 · polish v5 · Home Knowledge end-to-end persistence + i18n (IMPLEMENTED — REQUIRES ON-DEVICE VALIDATION)

Two root-causes isolated via a full write→read→UI trace against the real HTTP API:

**ROOT CAUSE 1 — PERSISTENCE** (backend/server.py)
`POST /household-context/{field_key}` upsert listed `last_answered_at` in BOTH `$set` (answer branch) and `$setOnInsert`. Mongo rejects with error 40 (`"Updating the path 'last_answered_at' would create a conflict"`). Every **first save of a field** returned 500 → the UI showed an error alert, DB stayed empty. Fix: compute `$setOnInsert` dynamically, excluding keys already in `$set`. All non-string value shapes (list, int, string) now persist on first insert and on update.

**ROOT CAUSE 2 — i18n LANGUAGE LOOKUP** (backend/server.py)
Both household_context endpoints filtered preferences by `{account_id: ...}` — a field that doesn't exist on the preferences document (prefs are keyed by `{id: "singleton", home_id: ...}` via the SCOPED_COLLECTIONS proxy). The lookup ALWAYS returned `None`, forcing a hard-coded Italian fallback. EN users received Italian display copy. Fix: use `{home_id, id: PREFS_ID}` matching the canonical pattern used elsewhere.

**Canonical i18n architecture**
Added `home_knowledge` section to `it.json` and `en.json` with stable keys per `field_key.display_name`, `field_key.question`, `field_key.subtext`, and `field_key.options.<option_key>`. Question screen (`[field_key].tsx`) refactored to resolve all labels via `t('home_knowledge.fields.X.*')` — no hardcoded label maps left in the frontend. DB stores only canonical option_keys (`balanced`, `radiators`, `balcony`, …); language flip at UI time does not rewrite stored values.

**Legacy compatibility (reads only)**
`src/utils/homeKnowledgeOptions.ts` normalizes any legacy raw display label (English or Italian) back to the canonical option_key, case-insensitive, no fuzzy matching. Unknown free-text is preserved untouched. Prepopulation after upgrade therefore still highlights the correct chip.

**Protected features — NOT MODIFIED**
First Reveal lifecycle (`firstRevealConsumedRef`, `firstRevealArmed`, `firstRevealActive`, `HI_FIRST_REVEAL_PENDING_KEY`, `closePresence`, `handleFirstRevealCta`), post-onboarding cinematic transition, `igniteT`, `HomeIntelligenceSkiaNucleus`, `HomeIntelligencePresence`, Skip/Safe Area, `committedMessage`/`textOpacity`, Signal Field, Home Health Score, Casa Oggi, task localization, Assistant, notifications. `yarn.lock` and `package.json` untouched.

**Tests added**
- `backend/tests/test_home_knowledge_persistence_and_i18n.py` — 8 assertions, all green against the live backend.
- `frontend/__tests__/home_knowledge_i18n_coverage.test.mjs` — enforces IT + EN coverage of every field + option (17 option labels × 2 locales).
- `frontend/__tests__/home_knowledge_legacy_normalization.test.mjs` — 7 cases covering canonical passthrough, legacy EN→canonical, legacy IT→canonical, case-insensitive, unknown free-text, defensive edges.
- Regression suites still green: `test_b7_progressive_knowledge.py` (53/53), `test_insight_dedup_and_autoclose.py` (7/7), all five first-reveal / nucleus / casa-oggi `.test.mjs` (26/26).

**Status: IMPLEMENTED — REQUIRES ON-DEVICE VALIDATION on TestFlight**
Acceptance: save→back→visible · reopen→preselected · kill/relaunch→still present · IT→no raw English · EN→correct English.

## June 2026 · FASE 5 — Proactive Home Intelligence (COMPLETATA)
- **Scheduler proattivo**: endpoint interno `POST /api/internal/intelligence/evaluate-due` protetto da `WEBHOOK_CRON_SECRET`, invocabile dal webhook-cron Emergent pod-local. Due-home selection temporal-based (`last_scheduled_eval_at <= now - interval`), batch cap 25 home/invocazione, interval default 12h.
- **Lock atomico race-safe**: `intelligence_state.scheduler_lock` con unique index `is_home_id_unique` → verificato 3-way concurrent claim (1 vincitore).
- **4 gate separati**: `scheduled_evaluation ≠ AI call ≠ Insight ≠ push`. Riusa l'Intelligence Engine esistente — nessun motore parallelo.
- **Notification relevance gate**: nuovo modulo puro `notification_gate.py` + collezione `notification_events`. Policy: priority ≥ `medium`, type whitelist (maintenance_question, seasonal_preparation, schedule_suggestion, frequency_review, home_observation), reason_code blocklist (welcome, missing_brand, all_good), per-insight cooldown 48h, per-home burst cooldown 4h (bypassato da `high`).
- **Push relay**: wrapper Emergent SuprSend (`push_relay.py`) con installable test sender. Endpoint `POST /api/register-push` user-authed. Deep-link `/intelligence/insight/<id>` → `HomeIntelligenceSection` apre sheet dopo tap.
- **Permission UX**: contestuale (home focus, dopo `ensurePermissions` locali esistenti), weekly nudge su `canAskAgain=false` con `Linking.openSettings()`.
- **Observability**: 11 eventi strutturati (`scheduled_evaluation`, `fingerprint_unchanged`, `no_candidates`, `no_ai_opportunity`, `ai_gated`, `ai_called`, `insight_created`, `notification_gated`, `notification_sent`, `notification_failed`, `deterministic_only`). No prompt, no PII.
- **Cost simulation**: SMALL/MEDIUM/LARGE profili → €0.00023–€0.00188 AI/mo per Premium home, worst case €0.00704/mo. Margine >99.8% vs HomeTPM Pro €3.99/mese.
- **Multi-device readiness**: Insight/notification state scope `(home_id, account_id, insight_id)` → compatible con home condivisa + più device senza refactor.
- **Deployment requirement**:
  - `/app/.emergent/crons.yml` da aggiungere al deploy con entry `hometpm-intelligence-evaluate` schedule `"15 */12 * * *"`.
  - `google-services.json` da fornire dall'utente per Android (iOS non lo richiede).
  - APNs `.p8` + Google service account JSON da caricare nel wizard build Emergent.
  - `EMERGENT_PUSH_KEY=placeholder` locale → sostituito dal deployer.
- **Regression**: 52/52 FASE 5 ✓ + 358/358 suite esistenti ✓ (eccetto 1 pre-esistente `test_blocco_gj_regression.py B` non legato a FASE 5). TypeScript: 7 errori pre-esistenti identici, 0 nuovi.

## Nov 2026 · 1.1 hardening pass (post-physical-QA)
- **AI error handling**: `assistant.tsx` mappatura esplicita di 401/402/429/503/504 + auto rc-sync retry al 402. No leak Emergent/provider.
- **Appliance display names**: `getApplianceDisplayName` gestisce ora il pattern `${cat}(? \d+)?` — "ac 1" → "Climatizzatore 1", "tv 2" → "TV 2".
- **Task localization**: `translateTaskName` gestisce prefix `pet_` (root cause "Litter box full maintenance" non tradotto).
- **Timeline**: entrate serializzano `appliance_category_key` per rendering localizzato.
- **Duplicate Smart Suggestions**: nuovo campo `SuggestionDraft.scope ∈ {"appliance","room","house"}`. `heating_pre_winter_check`, `clean_windows`, `air_out_home`, `terrace_furniture_clean`, `bbq_clean`, `pool_water_test`, `aqi_stay_indoors` → `scope="house"`. `_persist_drafts` retira legacy `active` duplicates → superseded.
- **RevenueCat sync**: `syncEntitlementIfNeeded` auto-heal 402 tier mismatch (webhook lag).
- **Task Coverage v1.1** (additive, conservativo):
  - Nuove categorie maintenance: `air_purifier`, `humidifier`, `dehumidifier`, `heat_pump`, `water_softener`, `photovoltaic`, `robot_mop`, `lawn_mower`, `hedge_trimmer` (17 nuovi preset totali).
  - Robot vacuum: aggiunto `robot_full_maintenance` (monthly, aggregata: spazzole laterali/sensori/ruote/contatti).
  - Kitchen routine: `check_pantry_expiry` (task_type=routine, impact=optional, Health Score=NO).
  - i18n IT/EN/ES/FR/DE/PT: 17 preset names + 5-8 nuove chiavi UI (paywall, auth).
- **90-day simulation** (post-1.1):
  - SMALL (3 rooms, 3 appl): 3.1/wk, gap 11d, 23/90 days ✓
  - MEDIUM (5 rooms, 7 appl): 3.8/wk, gap 11d, 25/90 days ✓
  - LARGE (physical QA config): 6.5/wk, gap 11d, 46/90 days ✓
  - LARGE + 1.1 extras: 8.0/wk, gap 7d, 52/90 days ✓

## Product summary
HomeTPM applica il metodo Total Productive Maintenance alla casa: pianifica task giornaliere/settimanali/stagionali, gestisce stanze, elettrodomestici, consumabili e manutenzione. AI Assistant (Claude) + AI Vision (foto elettrodomestici) + Home Health Score.

## 2026 pivot — Digital Twin → Hero Images (September 2026)
- Digital Twin (2.5D editor + 3D toggle + pipeline Gemini) è stato **archiviato** in `/app/_archive_digital_twin/` (fuori build).
- Nuova esperienza "La tua casa": Hero image statica basata sulla tipologia di abitazione scelta dall'utente (monolocale, bilocale, trilocale, quadrilocale, casa, villa, villa con giardino, villa con piscina).
- Le stanze reali configurate continuano a guidare tutta la logica (task, pulizie, elettrodomestici, consumabili, manutenzione).
- Zero editor, zero drag&drop, zero generazione dinamica: Hero è puramente decorativa.
- Selezione tipologia: onboarding step 5 (dopo il profilo) + Settings → La tua casa.

## Cleanup impact
- **Bundle assets**: 404 MB → 7.8 MB (–396 MB, –98%)
- **Dependencies removed**: `three`, `@react-three/fiber`, `@react-three/drei`, `expo-gl`
- **Backend routes removed**: `/api/twin/*`, `/api/dhv3/*`

## Apple review
- Reject 3.1.2 **congelato** in attesa della call con Apple. Nessuna modifica speculativa.

## Repository archive
`/app/_archive_digital_twin/` contiene tutto il codice/pipeline del Digital Twin per uso futuro (mai bundled).

## Opzione 2 refactor — Task ↔ Smart Suggestions separation (June 2026)
Prima della pubblicazione, ristrutturazione strutturale del modello dati:
- **Task**: aggiunto `task_type: maintenance | routine | inspection` (ortogonale a `impact` e `category`). Rimosso `is_suggestion` workaround.
- **Suggestion**: nuova collezione dedicata `suggestions` (multi-tenant scoped). Deterministic rule engine (BLOCCO B). Zero LLM. `source: algorithm | ai`. `state: active | dismissed | scheduled`. Nessun impatto Health Score, nessuna notifica.
- **AI Daily Advice**: intatto (Premium, LLM, sistema separato).
- **Blocchi implementazione**: A ✅ data model · B rule engine · C riclassificazione preset · D UI Suggestions · E Suggestion→Task · F Appliance→Room onboarding · G Pet/Litter · H appliance presets · I home maintenance · J regression.

## BLOCCO B completed — Deterministic Rule Engine (June 2026)
- Nuovo modulo `/app/backend/suggestions_engine.py` (rule engine puro, ZERO LLM).
- 15 regole registrate: clean_windows, air_out_home, mattress_care, shower_head_descale, wipe_kitchen_counters, cat_litter_scoop, dishwasher_salt/rinse_aid, robot_water_tank, ac_pre_summer, heating_pre_winter, terrace_furniture, bbq_clean, pool_water_test, aqi_stay_indoors.
- API endpoints (multi-tenant scoped):
  - `POST /api/suggestions/refresh` — esegue l'engine, dedupe + cooldown + upsert.
  - `GET  /api/suggestions?state=active|dismissed|scheduled|all&limit=N`.
  - `POST /api/suggestions/{id}/dismiss`.
  - `GET  /api/suggestions/_debug/rules` — introspection.
- Dedup enforced su: existing task via `task_dedup_keys`, active/scheduled/dismissed suggestions (per key + room + appliance), cooldown_days, dismiss_cooldown_days.
- Testi title/body in EN come fallback; frontend traduce via `suggestions.<key>` i18n key.
- Health Score confermato invariato dalle Suggestions.

## BLOCCO C completed — Riclassificazione preset (June 2026)
- ROOM_TASK_PRESETS: 59 → 7 preset (rimosse 52 pulizie ordinarie che ora vivono nel Suggestions Engine).
- MAINTENANCE_SUGGESTIONS: 37 → 39 preset (aggiunti clean_washer_gasket + clean_detergent_drawer spostati da laundry room). Ogni entry con task_type esplicito: 34 maintenance, 5 inspection (check_ac_drainage, check_washer_hoses, check_fridge_seal, check_oven_seal, check_boiler_pressure); dust_tv_ports classificato maintenance non inspection.
- PET_TASKS refactor: clean_litter_box (aggressive core) → coperto da Smart Suggestion cat_litter_scoop + nuovo Task cat_litter_full_maintenance biweekly maintenance. clean_dog_bed e wash_pet_bowls rimossi dai Task auto-generati (candidati Suggestions future).
- Model Task/TaskCreate: `task_type` non più con default `routine` — REQUIRED. Fail-fast in Pydantic. `_preset_task_type` raise ValueError su preset senza task_type esplicito.
- Aggiornati tutti i producer: generate_tasks_for_room, onboarding_apply (2), plan/regenerate (2), add_preset_to_room, apply-suggestions, _push_pet_task, POST /api/tasks (frontend new-task.tsx aggiornato).
- Fixed task_dedup_keys mismatch nelle Suggestions (shower_head_descale, mattress_care, cat_litter_scoop) per allineare con le vere key dei Task auto-generati.
- End-to-end verify: onboarding kitchen+bathroom+bedroom+dishwasher+1cat → 7 Task (6 maintenance + 1 inspection), 4 Suggestions attive coerenti, 2 dedup task↔suggestion attivi.

## Fix UX Ricariche — keyboard/modal (June 2026)
- **File**: `frontend/app/consumables.tsx` (`AddConsumableModal`)
- **Cause originarie**: no `KeyboardAvoidingView`; `maxHeight: 90%` fisso su modalCard; 3 campi number-pad senza toolbar "Fine" iOS; no keyboardDismissMode.
- **Fix applicato (scope isolato UX)**:
  - `KeyboardAvoidingView` wrappa solo il modalCard, iOS `behavior="padding"`, Android `behavior={undefined}` per non conflictare con adjustResize.
  - Rimosso `maxHeight: '90%'` dal modalCard (KAV gestisce il resize; ScrollView interno gestisce overflow).
  - `InputAccessoryView` iOS-only con bottone "Fine" localizzato (`common.done` aggiunta in 6 locali: en/it/es/fr/pt/de), collegato ai 3 number-pad tramite `inputAccessoryViewID`.
  - `keyboardDismissMode="on-drag"` (solo iOS) sullo ScrollView per dismiss via pull.
  - `paddingBottom: spacing.xl * 2` in contentContainerStyle per bottom margin sufficiente.
  - `returnKeyType="next"` sul Nome (senza focus-chain per non allargare scope).
  - Backdrop Pressable esposto con `testID="consumable-modal-backdrop"` per test; KAV con `pointerEvents="box-none"` per non intercettare tap backdrop.
- **Business logic invariata**: createConsumable, reset(), create(), stati, categorie, CRUD, notifiche, quantità/threshold/freqDays, inventory logic. Zero cambiamenti API/DB.
- **Test verificati**: layout invariato tastiera chiusa, campi visibili, Salva CTA raggiungibile, lint OK. Il comportamento reale iOS keyboard richiede test su device (Playwright web non emula software keyboard iOS).

## BLOCCO D completed — UI Smart Suggestions (June 2026)
- Nuovo componente `frontend/src/components/SmartSuggestionsBlock.tsx` (carousel orizzontale compatto, max 5 card visibili)
- Wire nella Home tra WeatherAdviceBlock (④) e sezioni Task Overdue/Today/Upcoming (⑤)
- API client aggiunto in `frontend/src/api.ts`: `refreshSuggestions`, `listSuggestions(state)`, `dismissSuggestion(id)`
- Refresh strategy: engine refresh on mount + su focus se >15min dall'ultimo run; altrimenti cheap list-only. Nessun re-run engine ad ogni focus.
- Dismiss: optimistic UI (card scompare immediatamente), API call POST /api/suggestions/{id}/dismiss in background con fallback silent.
- Loading/empty/error: rendering NULLO (silent) in tutti e tre — la Home non mostra mai stato "spinner" o "errore" per le Suggestions per non distrarre.
- Localizzazione IT+EN: 15 chiavi `suggestions.<key>.title` + `.body` + 5 chiavi `home.smart_suggestions_*` in entrambi i locale. Altri locali (es/fr/pt/de) usano fallback backend EN via `t(key, {defaultValue: suggestion.title})`.
- Design invariante: card style "friendly-advisory" (grouped hint, calm palette, X di dismiss), MAI stile alarm/overdue. Priority "high" ha bordo brandPrimary+40 opacity, mai rosso.
- Isolamento verificato: suggestions NON appaiono in `/api/dashboard` (overdue/today/upcoming), NON in `/api/tasks`, NON in Health Score, NON in notifiche.
- AI Daily Advice / WeatherAdviceBlock invariati: nessuna modifica al file, nessuna fusione, sistema Claude Premium separato.

## BLOCCO E completed — Suggestion → Task scheduling (June 2026)
- Endpoint: `POST /api/suggestions/{id}/schedule` (utente-driven, mai chiamato dall'engine).
- Payload: `{ recurrence?, task_type?, impact?, estimated_duration_min? }`. Tutti i campi Optional, default `None` (fondamentale: default a stringa avrebbe corto-circuitato il fallback su `suggested_task_type` della Suggestion).
- Priorità risoluzione: user override > `Suggestion.suggested_task_type/suggested_impact` (declarati per-rule) > fail-fast semantic default. **MAI derivato da `category`**.
- Atomicità: transizione active→scheduled tramite `find_one_and_update({id, state:'active'}, {$set: {state:'scheduled', scheduled_task_id: pre_generated_task_id}}, return_document=AFTER)` PRIMA dell'insert del Task. Solo un chiamante vince il claim; retry/double-tap concorrenti prendono automaticamente il path idempotente e ritornano lo stesso Task.
- Rollback: se l'insert del Task fallisce, la Suggestion viene riportata allo stato precedente (active, scheduled_task_id=None) così l'utente può ritentare.
- Semantic Task dedup: se esiste già un Task con `key=f"suggestion.{suggestion.key}"` (+ room/appliance quando presenti), la Suggestion viene linked SENZA creare un duplicato; risposta `created=False`.
- Idempotency: Suggestion già `scheduled` con Task collegato → ritorna il Task pre-esistente con `created=False`, mai duplicato.
- Errori: `suggestion_not_found` → 404 · `suggestion_dismissed` → 400 · `invalid_task_type`/`invalid_impact` → 400 · `task_creation_failed` → 500 (con rollback stato) · `suggestion_state_conflict` → 409 (racing dismiss).
- Test suite: `/app/backend/tests/test_blocco_e_suggestion_schedule.py` (14 scenari — happy paths, override, propagation room/appliance, idempotency seriale, 5-way concurrent double-tap, semantic dedup, dismissed, unknown id, dashboard isolation, invalid task_type). Adversarial suite `/app/backend/tests/test_blocco_e_adversarial.py` (3 scenari — empty-body regression, 10-way concurrent, atomic rollback on insert failure). Totale 17/17 green.
- Verificata `ZERO LLM` invocations su tutto il flow /schedule (grep backend logs).
- Frontend `ScheduleSuggestionModal` (in `SmartSuggestionsBlock.tsx`) invariato: precompila da `scheduling_hint`, radio-select 5 frequenze (daily/weekly/biweekly/monthly/quarterly), guard su doppio tap tramite `submittingRef`.

## BLOCCO E hardening — schedulable flag + CTA decoupling (June 2026)
- Nuova property esplicita `Suggestion.schedulable: bool = True` (backend + frontend + suggestions_engine.py).
- 2/15 rule sono ora `schedulable=False`: `air_out_home` e `aqi_stay_indoors` (nudge effimeri).
- Endpoint `/suggestions/{id}/schedule` restituisce `400 suggestion_not_schedulable` se `schedulable=False`; il campo `scheduling_hint` è **solo** una proposta della recurrence iniziale, non più un gate.
- CTA "Programma" nel `SmartSuggestionsBlock` gated su `suggestion.schedulable !== false` (legacy docs → true per backward compat).
- Sorting persistenza + refresh: nuova pura function `_sort_suggestions_for_display` (priority DESC → schedulable first → freshness DESC) applicata a `GET /api/suggestions?state=active` e a `POST /api/suggestions/refresh`.
- Dismiss frontend: rollback ottimistico + alert se API fallisce (invece che silent divergence).
- Fallback recurrence quando nessuna `scheduling_hint` e nessuna override utente → weekly x1.
- Suite `test_blocco_e_suggestion_schedule.py` estesa a 17 scenari (T15 schedulable=false / T16 no-hint+override / T17 no-hint fallback). Tutti verdi.

## BLOCCO F completed — Onboarding Appliance→Room (June 2026)
- Nuovo step semantico `appliance_rooms` inserito **dopo** `appliances`. Chapter i18n key: `onboarding.chapter.where` (localizzato in it/en/es/fr/pt/de).
- Guardrail architetturale: refactor completo di `onboarding.tsx` da magic-number index-based a semantic step IDs via `STEPS[]` + `stepIdAt(index)`. Zero letterali `step === N` / `step !== N` residui (verificato da test statico T6 in test_blocco_f_appliance_rooms.py).
- UI: per ogni appliance selezionato, riga con icona + chip room orizzontale (opzione "Non specificato" sempre disponibile). Auto-proposta della stanza più probabile via `pickDefaultRoomForAppliance` (cascade heuristic → fallback per famiglia → prima room disponibile).
- Cleanup automatico dello state: deselezionare un appliance rimuove il mapping orfano (prevenzione del bug "orphan mapping" al submit).
- Backend `OnboardingApply.appliance_rooms: Optional[Dict[str, Optional[str]]]`. Order di risoluzione: user override valido > empty string ("non specificato") > legacy heuristic > None. Backward compatible: se il client non manda il map, il legacy `default_room_key` continua a funzionare identico.
- Maintenance Task generati dall'appliance ereditano correttamente il `room_id` scelto dall'utente.

## BLOCCO G/J completed — Regression scenarios A/B/C (June 2026)
- Scenario A (kitchen+bathroom+bedroom+dishwasher+1cat): 7 Task auto-generati, 4 Suggestions attive, HS=100. Presenza confermata di `cat_litter_full_maintenance` (maintenance biweekly). Zero task banditi (`clean_litter_box`, `wipe_kitchen_counters`, `clean_windows`, `clean_dog_bed`, `wash_pet_bowls`).
- Scenario B (5 rooms + laundry + washer+dishwasher+tv+robot_vacuum): 16 Task, ogni appliance con ≥1 task. HS=100.
- Scenario C (impeccable + AC + terrace + garden + pool + barbecue + fireplace + 1 dog): 16 Task, `barbecue` e `fireplace` auto-created come appliance dalle feature flag. Zero `water_plants_terrace` / `water_garden`. HS=100.
- Suite `test_blocco_gj_regression.py`. Tutti verdi.

## Health Score audit (June 2026)
- Nessuna modifica richiesta al calcolo: `compute_health_score()` legge solo da `db.tasks` (mai da `db.suggestions`), esclude `impact=optional`, applica penalità morbide ai soli `core` overdue, consistency bonus additivo, floor 40.
- Dashboard verificato: `today/upcoming/overdue` non contengono mai documenti dalla collezione Suggestions.

## Localization
- Aggiunte 20 chiavi × 6 locale (it/en/es/fr/pt/de) per:
  - `onboarding.chapter.where`
  - `onboarding.appliance_rooms.{title,body,empty,no_rooms_hint,none}`
  - `home.smart_suggestions_{title,subtitle,dismiss,schedule,dismiss_error_title,dismiss_error_body}`
  - `home.schedule_{title,subtitle,frequency,confirm,error,freq_daily,freq_weekly,freq_biweekly,freq_monthly,freq_quarterly}`
- Nessuna stringa hardcoded introdotta in questo blocco.

## NEO iter 44 — Duplicati / Multi-appliance / Baseline / Translations / HomeBrief (June 2026)

### 1. Fix duplicati Smart Suggestions (root cause)
- Bug: due doc `heating_pre_winter_check` attivi contemporaneamente su Home.
- Root cause: `_persist_drafts` faceva `find + insert` non-atomici; due refresh concorrenti passavano entrambi il "no match" e inserivano.
- Fix a strati:
  - **Async lock per-home** (`_SUGGESTIONS_REFRESH_LOCKS`): serializza `POST /suggestions/refresh` nello stesso processo.
  - **Partial unique index** su `(home_id, key, room_id, appliance_id)` con `partialFilterExpression: state ∈ {active, scheduled}`.
  - **`DuplicateKeyError` catch** al momento dell'insert: se un altro coroutine ha vinto la corsa, contiamo `skipped_dup_race` invece di crashare.
  - **Startup dedupe** (`_dedupe_active_suggestions`): pulisce eventuali duplicati legacy e retry-index-creation.
- Query di lookup ora include SEMPRE `room_id` e `appliance_id` (anche None) per evitare cross-contamination.
- Suite `test_neo_dup_suggestions.py`: 3/3 verdi (10-way concurrent + DB-level rejection + dedupe helper).

### 2. Multi-appliance model
- `Appliance` model già supportava istanze individuali con ID proprio; ora l'onboarding le usa.
- Nuovi campi in `OnboardingApply`:
  - `appliance_counts: Dict[str, int]` (quantità per tipo)
  - `appliance_instances: List[{category_key, index, room_key?, last_maintenance_choice?, last_maintenance_date?}]`
- Ordine risoluzione `room_id` per ciascuna istanza: per-instance override > shared `appliance_rooms` (BLOCCO F, categoria intera) > heuristic.
- Frontend: `applianceCounts` (StepperCounter), `applianceInstanceRooms` (array), `applianceInstanceBaselines` (array). Riduzione quantità → truncate arrays → nessun mapping orfano.
- Backward compat: `appliance_keys` continua a funzionare identico.

### 3. Baseline manutenzione
- Nuovo step onboarding `appliance_baseline` (chapter "history"), inserito tra `appliance_rooms` e `robot`.
- Choice: `recent | never | date | skip`. Per-instance.
- Modello Task esteso con `baseline_last_maintenance_at: Optional[datetime]` — **DISTINTO** da `last_completed_at`.
- Se baseline set → `next_due = baseline + recurrence_interval` (clamped ≥ domani).
- **Nessuna completion fittizia** creata (verificato da test). Streaks, Health Score, statistiche non toccati.

### 4. Audit traduzioni
- Root cause "Litter box full maintenance" / "Wipe washer gasket" in italiano: entries in bucket sbagliato (`presets.tasks.*` invece di `presets.maintenance.*`) o mancanti nei locale es/fr/pt/de.
- Fix: aggiunte 3 chiavi × 6 locale (`clean_washer_gasket`, `clean_detergent_drawer`, `cat_litter_full_maintenance`).

### 5. Statistiche
- Audit read-only: gli endpoint stats/insights leggono da `db.completions` e `db.tasks` reali. Empty states già gestiti (`is_new_user`). Nessuna modifica necessaria — grafici sono coerenti col nuovo modello (`task_type`, `impact`).

### 6. HomeBrief (empty state)
- Nuovo componente `HomeBrief.tsx`: carousel swipeable + auto-advance (7s) con 2–4 pill deterministiche.
- Fonti: `dashboard`, stagione corrente, catalogo statico di tips localizzati.
- **Zero LLM**, zero nuove API, zero costi runtime. NON duplica SmartSuggestions.
- 4 tipi di pillole: `today-clean`/`overdue`/`season-tip`/`rhythm`/`didyouknow`. i18n completa in 6 locale.

### Vincoli confermati non toccati
RevenueCat · StoreKit · pricing · EAS build/publish · deploy prod · AI Daily Advice/Claude · billing · DB reset distruttivo.

## NEO Verification Pass — Final QA (June 2026)

Verifica finale eseguita prima del test su device fisico. Nessuna nuova feature, solo hardening + report.

### Modifiche di questa iterazione
- **Fix TypeScript blocker (`app/onboarding.tsx:335`)**: `applianceInstancesPayload` era tipizzato come `Array<Record<string, unknown>>`, incompatibile con `ApplianceInstance` sull'`apply` payload. Introdotto `type ApplianceInstancePayload = { … }` locale allineato a `src/api.ts`. Compilazione `tsc --noEmit` ora ✅.
- **Cleanup lint onboarding.tsx**: rimossi 2 warning (`Array<T>` deprecato → `T[]`; funzione `ApplianceTile` dead code, 37 righe eliminate). Onboarding ora 0 warning, 0 errori.
- **Seed script QA (`tests/qa_seed_stats_home.py`)**: genera un home multi-appliance realistico (3 AC in 3 stanze, 5 elettrodomestici totali, 2 pet, 6 stanze, 16 completions distribuite su 60 giorni). Usato per validare Statistics con dati reali.
- **Seed script QA empty state (`tests/qa_seed_empty_home.py`)**: home post-signup senza onboarding per validare HomeBrief empty carousel.

### Risultati suite (finali)
| Suite | Esito |
|---|---|
| `test_blocco_e_suggestion_schedule` | ✅ 17/17 (routine/maintenance/inspection · idempotenza · concurrency · overrides · 400/404) |
| `test_blocco_e_adversarial` | ✅ 3/3 (empty body, 10-way concurrent /schedule, rollback su insert fail) |
| `test_blocco_f_appliance_rooms` | ✅ 6/6 (per-instance override, unspecified, invalid fallback, semantic step IDs) |
| `test_blocco_gj_regression` | ✅ Scenario A/B/C (kitchen+pet, 5 rooms + appliance mix, outdoor + optional exclusion) |
| `test_neo_dup_suggestions` | ✅ 3/3 (concurrent refresh no-dup, partial unique index, dedupe helper) |
| `test_neo_multi_appliance` | ✅ 5/5 (`counts={ac:3}` → 3 istanze distinte, per-instance room, baseline yearly next_due, `never` skip, no fake completions) |
| `smoke_iter43` | ✅ Sort priority/schedulable/freshness · full BLOCCO F payload · dashboard non contiene suggestions |
| `test_iter53_security` | ✅ 18/18 |
| `test_iter34_weather_search_and_lifecycle` | ✅ 8/8 |
| `test_p0_siwa_regressions` | ✅ 30/30 (SIWA lifecycle, cross-tenant, refresh rotation, delete-account) |
| **TypeScript `tsc --noEmit`** | ✅ 0 errori |
| **Lint app/onboarding.tsx** | ✅ 0 problemi |
| **Metro bundler `/`** | ✅ Bundled 1791 moduli, 0 errori |

### Statistics Tab · QA con dati reali (validato via curl + screenshot)
Endpoint verificati end-to-end contro `home_id` seedato:
- `GET /api/stats` → HS=100, completed_30d=9, completed_7d=4, consistency_pct=8, is_new_user=false ✅
- `GET /api/insights/timeseries?period=7d` → 7 daily buckets, 4 completions, streak 1/1, top_rooms per room_id ✅
- `GET /api/insights/timeseries?period=30d` → 30 daily buckets, 9 completions, streak 1/3, top 4 stanze ✅
- `GET /api/insights/timeseries?period=1y` → 53 **weekly** buckets (bucket_size_days=7), 16 completions, streak 1/3 ✅
Il cambio di periodo produce dataset numericamente distinti; la Statistics screen renderizza correttamente (Salute Casa 100, streak 1/3, 9 attività totali, bar chart con date localizzate `29 ago…23 set`, line chart cumulativa, "STANZE PIÙ CURATE" con `Soggiorno/Camera/Bagno` localizzate dal key i18n). Nessun dato falso generato.

### HomeBrief · Empty state
Verificato su seed `qa_seed_empty_home` (home creato ma nessun onboarding applicato):
- 3 pillole renderizzate: "Casa in ordine" (deterministico da counts=0), "Autunno" (season fall computed on-device), "Lo sapevi?" (rotation deterministica su `day_of_year`).
- Zero chiamate LLM, zero endpoint aggiuntivi (`/api/home-brief` non esiste — HomeBrief è puramente client-side; deriva da `dashboard` + `Date`).
- SmartSuggestions mostrata contemporaneamente NON è duplicata (`aqi_stay_indoors` deterministica, non-schedulable).

### BLOCCO E · Verifica E2E in produzione (via curl)
- `POST /api/suggestions/{cat_litter_scoop_id}/schedule` body `{}` → Task creato `key=suggestion.cat_litter_scoop`, `task_type=routine`, `recurrence=daily x1`, `next_due=+2d 09:00`.
- Chiamata ripetuta idempotente: stesso `task_id`, `created=false` ✅.
- `POST /schedule` su suggestion `schedulable=false` (`aqi_stay_indoors`) → 400 `suggestion_not_schedulable` ✅.

### Documentation drift (non-blocker)
- Handoff dichiarava `Appliance.instance_id` e `Task.instance_id` come campi persistiti. In realtà **non esistono nei modelli Pydantic**: l'identità di ciascuna istanza è garantita dal proprio `id: uuid4()` unique, e i Task linkano l'istanza specifica tramite `appliance_id`. Funzionalmente identico — 3 AC → 3 documenti appliances distinti → tasks distinti. Nessun impatto utente. Aggiornata questa PRD per rispecchiare l'implementazione reale.

### Legacy test files (non NEO, non rappresentano più la specifica corrente)
`test_i18n_keys.py`, `test_iter21_crash_fix.py`, `test_iter25_day0_scheduling.py`, `test_iter26_27_postpone_suggestions.py`, `test_iter31_home_features.py` — pre-SIWA, si aspettano `/api/rooms` senza auth, seeded fixed room names ("Bathroom"), reset-demo endpoint. La spec attuale richiede SIWA auth. **Non touched**: rappresentano vecchie iterazioni; non-blocker per la release. Da archiviare o riscrivere sotto la nuova auth in una futura pulizia (out of scope di questo pass).

### Test/QA che richiedono iPhone reale (`QA DEVICE REQUIRED`)
- Multi-appliance StepperCounter + per-instance room selectors: sensibilità touch, momentum scroll, haptics.
- Baseline "Scegli data" date picker: comportamento nativo iOS spinner.
- Consumables `KeyboardAvoidingView` + `InputAccessoryView` iOS-native.
- Sign In with Apple: `expo-apple-authentication` non disponibile su web/simulator.
- RevenueCat StoreKit paywall.

### Ora del pass finale
Backend + Frontend sono verdi. Nessun blocker aperto. In attesa di user manual test su iPhone.


---

## HomeTPM 1.1 · Phase 2 · B7 Progressive Home Knowledge (Jun 2026) · CHIUSURA SCOPE

### Scope
Dopo i fix di Hardening Pass 3 (A1–A8) e l'implementazione delle parti approvate di Phase 2 (B1–B6, B8–B10), questa iterazione completa la Phase 2 con B7 "Progressive Home Knowledge" con 6 campi approvati dall'utente, chiudendo lo scope funzionale della release 1.1.

### I 6 field di household_context
1. `most_used_room_id` (single-select, chiesto quando ≥2 stanze)
2. `outdoor_spaces` (multi-select, balcony/terrace/garden/courtyard/none mutex)
3. `daytime_home_presence` (rarely/some_hours/often)
4. `winter_target_temp` (int 16-24 °C, solo winter + heating generator)
5. `home_ventilation_habit` (rarely/occasional/daily) — rules anti-muffa/polline/caldo SOLO quando WeatherContext ha segnale reale
6. `heating_type` (radiators/underfloor/fan_coil/air_only/other/unknown — sistema di emissione, distinto dal generator)

### State semantics
`unknown` / `answered` / `declined` / `cleared`. Rules consumano SOLO `answered`. `declined` mai più chiesto automaticamente. `cleared` re-chiedibile dopo 90g. Zero inferenze su proxy non supportati.

### Guardrail UX
- Una domanda alla volta, mai questionario.
- Rank 7 (sotto safety/maintenance/weather/quick/check/optimize).
- Home-level cooldown 14g tra due card progressive-knowledge.
- Per-field cooldown 14g; max 3 decline → silenzio permanente.
- Settings → "Quello che HomeTPM sa della tua casa" (human copy, modifica/rimuove).
- Zero AI calls.

### Infrastruttura implementata
- Backend: `household_context.py` modulo, 3 endpoint `/api/household-context`, indice unique, resolver Family 7 attivo, integrazione context loader.
- Frontend: `/intelligence/question/[field_key]` modal con UI appropriata per field (chip/multi-chip/stepper), `/settings/casa` screen, entry Settings, CTA `open_knowledge_question` in CasaOggiCard.

### Regression finale
855/855 test passing (817 esistenti + 53 nuovi B7 + 2 aggiustamenti Phase 2 obsoleti → ora 21/21).

### Scope freeze 1.1
B7 chiude la Phase 2 della release 1.1. Nessuna nuova feature verrà aggiunta a questa release salvo bug fix o regression. Guardrail (no Publish/deploy/build/submission/push reali/RevenueCat/AI/SIWA/JWT changes) tutti rispettati.

---

## HomeTPM 1.1 · B7 Rules Consumer Wiring (Jun 2026) · ULTIMO PASS 1.1

### Scope
Dopo B7 Progressive Home Knowledge, questa iterazione completa il wiring deterministico dei consumer per i 6 field. Nessuna rule inventata, nessuna inferenza non supportata, nessuna AI call. Scope 1.1 chiuso.

### Consumer attivi (3)
1. **most_used_room_id** → tie-breaker in `_sort_suggestions_for_display` (mai supera priority più alta)
2. **outdoor_spaces=['none']** → silence gate in rule_terrace_furniture/bbq_clean/pool_water_test, ignorata se c'è evidenza contraria nel modello strutturato
3. **heating_type** → specializzazione del body di rule_heating_pre_winter con 4 varianti IT+EN (radiators/underfloor/fan_coil/air_only), fallback generico per other/unknown. Zero nuove rule/task.

### Future-context (3)
Collected ma NON auto-asked, modificabili solo manualmente in Settings → Casa:
- daytime_home_presence (no occupancy signal)
- winter_target_temp (no energy data)
- home_ventilation_habit (no indoor humidity sensor, no hourly forecast)

### Regression finale
892/892 test passing (37 nuovi B7 Consumer Wiring).

### FEATURE FREEZE 1.1
Dopo questo pass, nessuna nuova feature. Solo bugfix/regression dal QA reale.

---

## Jun 2026 polish v3 — First Reveal BIRTH + i18n PRIMARY ROUTING (Oct 6, 2026)

Follow-up to polish v2 (deterministic committedMessage SM). Three focused interventions, strict FEATURE FREEZE respected (yarn.lock untouched, no new engine rules, no new AI calls).

### 1. True "birth" of Home Intelligence (First Reveal only)
Reorchestrated the EXISTING Skia nucleus primitives (`igniteT`, convergent particles, orbit opacity, halo bloom, dust) via a new `isFirstReveal` prop. Users now perceive the sequence:
```
seed pulse (0.00-0.14) → convergent particles (0.18-0.52) → sphere forms (0.42-0.92)
→ halo swells (0.52-0.95) → orbit rings fade in (0.58-0.92) → dust appears (0.70-0.95)
→ 700ms respiro (nucleus only) → M1 text.
```
Birth totale ≈3.5-4s. Normal re-opens keep the previous rhythm. No new primitives, no new shared values, no permanent loops.

### 2. i18n routing: 4 presentation beats + CTA
Moved from inline `defaultValue` strings to real i18n keys in `it.json` + `en.json`:
- `hi_presence.first_reveal.{greeting, mission, start, learning, ready_title, ready_body, cta}`
- `hi_presence.intro.*`, `hi_presence.scanning`, `hi_presence.observed`
- `hi_presence.calm.{title,body}`, `hi_presence.signal.*`
- `hi_presence.dismiss_a11y`

DWELLS rebalanced: 2500 / 4750 / 3450 / 3450 ms (readable ~2 / ~3.3 / ~2 / ~2 s).

### 3. "Un piccolo passo oggi" — PRIMARY i18n routing via preset key
`DailyAction.source_task_key` is now exposed by `/api/home/today`. Frontend `CasaOggiCard` now routes KNOWN tasks:
```
reason_code + source_task_key
  → presets.tasks.<key>.name  OR  presets.maintenance.<key>.name
  → home.today.<reason>.{title,subtitle}  (i18n templates)
```
`localizeDynamicText` demoted to **fallback-only** for legacy / free-text / unknown keys.

Audited presets: **135 total** (80 tasks + 55 maintenance). Validated via `__tests__/casa_oggi_preset_i18n.test.mjs`.

### Testing
- Backend: 21/21 Hardening Pass 3 Phase 2 regression green with new `source_task_key` field.
- Frontend: 6/6 new i18n coverage tests + 8/8 sanitize-crash tests + existing 25/25 signin tests green.
- Lint: 0 issues on all modified files.
- Web preview: birth sequence verified via `/dev/first-reveal-preview` route (production-gated).
- Native on-device Skia + Reanimated validation: pending TestFlight.

---

## Oct 2026 polish v4 — iOS native regression hunt (Oct 6, 2026)

Follow-up to v3 after real-device TestFlight observations. Five intervention areas, all under strict FEATURE FREEZE (no new engine rules, no new AI calls, no yarn.lock touch).

### 1. Birth sequence — UNIFIED worklet gating (fixes the iOS regression)
Root cause of the "nucleus already formed" regression on real iOS: the Skia `useDerivedValue` worklets captured `isFirstReveal` as a plain JS boolean in their closure AT MOUNT. If the prop later flipped (e.g. because `firstRevealFacts` populated AFTER the Skia mount), the worklet still read the stale value and executed the normal-flow gating.

Fix: removed `isFirstReveal` from EVERY worklet. The birth choreography (seed → convergence → sphere → halo → orbits → dust) now runs on every activation. Only the DURATION varies via a plain `ignitionDurationMs` prop which is read only inside the useEffect (JS thread) and never participates in a worklet closure. Normal re-opens pass 2800ms, First Reveal 5000ms.

### 2. Onboarding → First Reveal handoff speedup
- Pending flag now resolved on the FIRST mount tick (not after `loading===false && intelLoaded`).
- Auto-open delay reduced from 600ms → 180ms.
- First Reveal fires as soon as `preferences` loads (no longer waits for dashboard+intel).
- Added a full-screen holding backdrop that renders between "armed" and "Presence open" so the user never sees the Home populate for seconds.

### 3. Home Knowledge persistence (bugfix)
`/intelligence/question/[field_key].tsx` never pre-populated the form with the current stored value. Fixed: on mount it now fetches `householdContextList()` and seeds `selected`/`outdoor`/`temp` from the matching row. Write-side flow was already correct.

### 4. Card dedup — structural identity
Added response-time dedup to `/intelligence/insights` that collapses rows by `(type, appliance_id|room_id, reason_code_family)`, keeping only the newest per key. Also wired `/household-context/{field_key}` to IMMEDIATELY close any active `missing_information` / `appliance_enrichment` / `maintenance_question` insight whose `reason_code` ends with the answered field (via Mongo `$regex`). Previously the card lingered until the next engine refresh.

### 5. Translation audit — `translateTaskName` resilience
Root cause of "Empty & wash robot dust bin" leaking into IT UI even outside CasaOggi: `translateTaskName` only tried `presets.tasks.<key>.name` and fell back to the raw EN task name. Maintenance preset keys (e.g. `empty_robot_bin`) are persisted UNPREFIXED in the DB. Fix: `translateTaskName` now tries `presets.tasks.<key>` first, then `presets.maintenance.<key>` BEFORE returning the raw backend string.

### Tests
- Frontend node:test — 27 passed (14 sanitize + 7 translateTaskName + 6 i18n coverage).
- Backend pytest-style — 27 passed (21 Hardening Pass 3 Phase 2 + 6 dedup/autoclose).
- Metro bundle clean. Lint 0 issues on modified files.
