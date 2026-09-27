# HomeTPM · PRD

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
