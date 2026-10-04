# B7 — Rules Consumer Wiring — FINAL REPORT
**Data:** 4 giugno 2026
**Status:** ✅ IMPLEMENTATO, TESTATO (892/892 ✓)
**Scope:** Ultimo pass funzionale HomeTPM 1.1. **FEATURE FREEZE** dopo questo report.

---

## 1. Consumer implementati (3)

### Consumer 1 — `most_used_room_id` (TIE-BREAKER)
- **File:** `backend/server.py` → `_sort_suggestions_for_display(docs, most_used_room_id=...)`
- **Dove si attiva:** `GET /api/suggestions?state=active`
- **Comportamento:** Entro lo STESSO bucket `(priority, schedulable)`, una suggestion con `room_id == most_used_room_id` precede le altre. Mai capace di superare priority più alta o di promuovere una suggestion `schedulable=False` davanti a una `schedulable=True` di pari priority.
- **Chiave UX:** se hai dichiarato "soggiorno" come stanza più vissuta, tra due consigli di pari urgenza quello sul soggiorno appare prima.
- **Lettura:** solo `state == "answered"` tramite query diretta `household_context` (UNKNOWN/declined/cleared → nessun boost).

### Consumer 2 — `outdoor_spaces=['none']` (SILENCE GATE)
- **File:** `backend/suggestions_engine.py` → `_b7_outdoor_denied(ctx)` + wiring in `rule_terrace_furniture`, `rule_bbq_clean`, `rule_pool_water_test`.
- **Comportamento:** Silenzia le 3 rule outdoor-seasonal SOLO quando l'utente ha risposto esplicitamente `['none']` E non esistono evidenze contrarie nel modello strutturato della casa (nessuna feature `outdoor/terrace/garden/pool/barbecue`, nessuna Room `terrace/balcony/garden`, nessuna appliance `lawn_mower/pool_pump/hedge_trimmer`).
- **Priorità al modello strutturato:** se trova evidenza contraria, la dichiarazione viene **ignorata** (HomeTPM non riscrive dati utente).
- **Chiave UX:** zero spam estivo "pulisci il barbecue" per chi non ha spazi esterni e nessuna feature outdoor.

### Consumer 6 — `heating_type` (SPECIALIZATION, zero nuove rule/task)
- **File:** `backend/suggestions_engine.py` → `rule_heating_pre_winter` arricchito con `context_snapshot.heating_variant`.
- **Frontend:** `frontend/src/components/SmartSuggestionsBlock.tsx` legge `context.heating_variant` e seleziona la i18n key `suggestions.heating_pre_winter_check.body_<variant>`.
- **i18n:** 4 varianti IT+EN (`body_radiators`, `body_underfloor`, `body_fan_coil`, `body_air_only`); default fallback a `body` generico per `other`/`unknown`/unanswered.
- **Comportamento:** la stessa suggestion di manutenzione pre-inverno (già esistente) espone un body consumer-safe pertinente al sistema di emissione dichiarato dall'utente. **Nessuna nuova rule, nessun nuovo task, dedup `maintenance.heating_seasonal_check` invariato.**
- **Rispetta la distinzione generator/emission:** il generator (`boiler`, `heat_pump`, etc.) resta tracciato tramite `appliance.category_key`; `heating_type` descrive esclusivamente l'emissione.

---

## 2. Consumer scartati e motivo (3)

### `daytime_home_presence` — COLLECTED FOR FUTURE CONTEXT, NO CURRENT SAFE CONSUMER
Proposta iniziale "rarely → ventilation less important" rigettata dall'utente: non è semanticamente sufficiente, e non abbiamo signal di occupancy istantanea. Non esiste nel sistema attuale un consumer deterministico realmente utile.
→ **Escluso dalle progressive-question auto-ask della 1.1.** Modificabile manualmente in Settings → Casa.

### `winter_target_temp` — COLLECTED FOR FUTURE CONTEXT, NO CURRENT SAFE CONSUMER
Non possediamo dati energetici reali (consumi, bolletta, baseline). Qualunque suggestion basata su confronto target vs esterno sarebbe inferenza non supportata.
→ **Escluso dalle progressive-question auto-ask.** Modificabile manualmente in Settings → Casa.

### `home_ventilation_habit` — COLLECTED FOR FUTURE CONTEXT, NO CURRENT SAFE CONSUMER
Analisi semantica dei 3 consumer proposti inizialmente:
- **5a (daily → silenzia air_out):** rigettata — `rule_air_out_home` NON è un reminder generico ma scatta solo con `_weather_is_nice`. Silenziarlo basandosi solo sull'abitudine dichiarata ignorerebbe il segnale ambientale che l'ha attivato.
- **5b (anti-condensation):** rigettata — `weather.humidity` nel WeatherContext è umidità ESTERNA. Non abbiamo sensore interno. Dedurre condensa/muffa indoor dall'umidità esterna è inferenza proxy.
- **5c (ventilazione notturna heatwave):** rigettata — `RuleContext.weather` espone solo `temp` current e `precip_next24h_mm`. Non esistono temp_min/temp_max/hourly forecast. Non possiamo affermare "ventila di notte" senza sapere che la notte sarà più fresca.
→ **Escluso dalle progressive-question auto-ask.** Modificabile manualmente in Settings → Casa.

---

## 3. Progressive-question auto-ask ATTIVE (3/6)

Il resolver (Family 7 di `select_daily_action`) può proporre **solo** questi 3 field:
- `heating_type` (autumn/winter + heating generator)
- `outdoor_spaces` (sempre contextualmente utile)
- `most_used_room_id` (quando ≥2 stanze)

Cooldown invariati: home-level 14g tra qualsiasi card, per-field 14g, max 3 decline, cleared 90g.

## 4. Field FUTURE-CONTEXT (3/6) — accessibili SOLO manualmente da Settings → Casa

- `daytime_home_presence`
- `winter_target_temp`
- `home_ventilation_habit`

Settings → Casa espone tutti e 6 i field (coerenza utente: può ancora inserirli manualmente). I 3 future-context, se l'utente li inserisce, vengono persistiti ma **non consumati** da alcuna rule nella 1.1.

---

## 5. Rules create/modificate

| File | Rule/Func | Modifica |
|---|---|---|
| `suggestions_engine.py` | `RuleContext` | +campo `household_context_answered: Dict[str, Any]` |
| `suggestions_engine.py` | `_b7_outdoor_denied()` | **NUOVO** helper (silence gate con guard anti-sovrascrittura) |
| `suggestions_engine.py` | `rule_terrace_furniture` | +gate `if _b7_outdoor_denied(ctx): return []` |
| `suggestions_engine.py` | `rule_bbq_clean` | +gate |
| `suggestions_engine.py` | `rule_pool_water_test` | +gate |
| `suggestions_engine.py` | `rule_heating_pre_winter` | +campo `context_snapshot.heating_variant` (allowed: radiators/underfloor/fan_coil/air_only; else None) |
| `server.py` | `_build_suggestions_context` | carica household_context + applica `answered_values_only` |
| `server.py` | `_sort_suggestions_for_display` | +param `most_used_room_id`, +dimensione `favored` nel sort key |
| `server.py` | `GET /api/suggestions` | legge `most_used_room_id` answered + passa a sort |
| `household_context.py` | `FIELDS_WITH_ACTIVE_CONSUMER_1_1` | **NUOVO** |
| `household_context.py` | `FUTURE_CONTEXT_FIELDS` | **NUOVO** |
| `household_context.py` | `_is_contextually_useful()` | future-context → False |
| `household_context.py` | `_PRIORITY_ORDER` | ridotto ai 3 active |
| `household_context.py` | `answered_values_only()` | **NUOVO** helper per consumer |

**Zero nuove rules, zero nuove task, zero nuove notification. Zero AI calls.**

---

## 6. Copy IT/EN introdotto/modificato (SCREEN | STATE | IT | EN | DATA SOURCE)

| Screen | State | IT | EN | Data source |
|---|---|---|---|---|
| SmartSuggestions card | heating_type=radiators | "Controlla che tutti i termosifoni scaldino in modo uniforme. Se uno resta freddo nella parte alta, può essere utile sfiatarlo." | "Make sure all radiators heat evenly. If one stays cold at the top, bleeding it can help." | i18n `suggestions.heating_pre_winter_check.body_radiators` |
| SmartSuggestions card | heating_type=underfloor | "Prima della stagione fredda vale la pena controllare che il riscaldamento a pavimento sia pronto, ad esempio con un giro di prova a bassa temperatura." | "Before the cold hits, it's worth checking that your underfloor heating is ready — a short low-temperature test cycle is enough." | i18n `.body_underfloor` |
| SmartSuggestions card | heating_type=fan_coil | "Un controllo dei filtri dei ventilconvettori prima dell'inverno aiuta a scaldare meglio e consumare meno." | "A quick look at the fan-coil filters before winter helps you heat better and use less energy." | i18n `.body_fan_coil` |
| SmartSuggestions card | heating_type=air_only | "Prima dell'inverno dai un'occhiata ai filtri delle unità interne: una pulizia veloce e saranno pronte." | "Before winter, take a look at the filters on your indoor units — a quick clean and they're ready to go." | i18n `.body_air_only` |
| SmartSuggestions card | heating_type=other/unknown/unanswered | (invariato) "Testa i termosifoni, sfiatali se serve e verifica la manutenzione della caldaia." | (invariato) "Test each radiator, bleed if needed, and confirm the boiler is due for service." | i18n `.body` (fallback generico) |

**Lettura:** Letti ad alta voce, i 4 body IT sono tecnicamente corretti, consumer-safe (nessuna istruzione invasiva), coerenti al sistema, naturali in italiano. Gli EN sono grammatical e naturali.

---

## 7. UX walkthrough — issue trovati e fix applicati

Percorso completo verificato: Home → Casa Oggi → Hero → `/intelligence` → progressive question → risposta/decline → ritorno Home → Settings → Casa → modifica/rimozione → ritorno Home.

**Issue riscontrato (1) e fixato:**
- **radiators body troppo ambiguo** — "zone fredde" sembrava riferirsi all'impianto generale ma tecnicamente il segnale di sfiato è la parte alta di UN SINGOLO termosifone. Rifinito IT ed EN per rendere l'azione inequivocabile.

**Verificato OK (nessun fix necessario):**
- Nessun raw enum in UI (tutti i canonical `radiators/underfloor/balcony/rarely` passano dal presentation layer).
- Nessun inglese nella UI italiana nelle screen B7.
- CasaOggiCard CTA `open_knowledge_question` naviga correttamente, back-navigation funzionante.
- `/settings/casa` carica lista completa (6 field), display_name umano per ciascuno, no technical names.
- Modifica/rimozione: tap "✎" → modal → salva → `router.back()`. Tap "🗑" → `confirm()` → DELETE → stato → UNKNOWN placeholder.
- Priority safety invariant verificato tramite test (vedi §8).

---

## 8. Test deterministici (892/892 ✓)

| Suite | Passing |
|---|---|
| Phase 1 (foundation) | 23/23 |
| Phase 2 (insight engine) | 37/37 |
| Phase 3 (interactive) | 91/91 |
| Phase 4 (appliance intelligence) | 57/57 |
| Phase 5 (proactive) | 52/52 |
| Hardening Pass 2 | 501/501 |
| Hardening Pass 3 | 20/20 |
| Hardening Pass 3 Phase 2 | 21/21 |
| B7 Progressive Knowledge | 53/53 |
| **B7 Consumer Wiring** (NEW) | **37/37** |
| **TOTALE** | **892/892 ✓** |

### Nuovi test B7 Consumer Wiring (positivi + negativi):
- [1] most_used_room_id tie-breaker: 5 scenari (reorder stesso bucket, LOW favored NON supera HIGH, MEDIUM favored NON supera HIGH, schedulable=False NON supera actionable, no boost senza most_used)
- [2] outdoor_spaces silence gate: 7 scenari (barbecue evidence → not denied, zero evidence → denied, balcony answer → not denied, UNKNOWN → not denied, outdoor room evidence → not denied, lawn_mower → not denied, rule_terrace end-to-end con/senza evidenza)
- [3] heating_type specialization: 7 scenari (4 varianti propagate, 3 fallback a None su unknown/other/unanswered, no-generator bail)
- [4] Future-context resolver exclusion: 4 scenari (3 field never auto-asked, no fallback)
- [5] answered_values_only: strip di declined/cleared/null/unknown
- [6] UNKNOWN stays UNKNOWN: 2 invariants (heating + outdoor)
- [7] Declined/Cleared non triggerano consumer: 2 scenari
- [8] Weather unavailable graceful: heating specialization regge
- [9] Resolver happy path nuovo utente autumn+boiler
- [10] i18n parity IT+EN per tutte 4 varianti

---

## 9. REQUIRES ON-DEVICE VALIDATION (iPhone)

Elementi non verificabili senza iPhone reale:
- **Priority tie-breaker reorder visuale su SmartSuggestions**: che l'ordine percepito tra 2+ suggestions equi-prioritarie corrisponda alla stanza preferita (test unit ok, UX reale da verificare in condizioni di contesto misto).
- **heating_variant end-to-end**: che l'utente che risponde `radiators` in autunno veda effettivamente il body specializzato nella Smart Suggestions card dopo refresh (richiede boiler appliance + mese ottobre/novembre).
- **outdoor silence gate su device**: che chi dichiara "nessuno" + non ha feature outdoor non riceva realmente le 3 rule durante primavera/estate.
- **Settings → Casa flusso completo**: tap "+", scroll chip, Salva, verifica che il field appaia come answered al ritorno; tap "✎", modifica, salva; tap "🗑", conferma, verifica torno a "Non ancora detto"; chiusura modal con dismiss gesture iOS.
- **Testo "zone fredde nella parte alta"** letto in italiano come utente non-tecnico su display 390pt: comprensibile, non ambiguo.
- **CasaOggiCard family=progressive_knowledge**: che la domanda appaia naturalmente in Casa Oggi quando il resolver cade a Family 7, non quando c'è una safety/maintenance.
- **Expo Go limitations**: nessun native-only API coinvolto (solo UI/HTTP/i18n), ma la fluidità delle transition modal (`presentation: 'modal'`) va verificata su dispositivo reale.

---

## 10. FEATURE FREEZE 1.1 — CONFERMATO

Questo è l'ultimo pass funzionale della release 1.1. Da questo momento sono ammessi esclusivamente:
- Bugfix emersi dal QA reale su iPhone.
- Regression fix.

NON verranno implementati:
- Reporting Progressive
- Modalità Aiutami
- Nuove Home card / Casa Oggi family
- Nuove intelligence feature
- Nuove progressive questions
- Nuove integrazioni
- Miglioramenti "nice to have"

Guardrail invariati:
- Zero Publish / deploy / build / submission / push reali
- Zero RevenueCat / pricing / entitlements changes
- Zero AI model / provider changes
- Zero SIWA / JWT / APNs changes
- Zero migration distruttive
- Zero chiamate AI nei code path B7

---

## 11. Design document aggiornato

Il design doc finale è `/app/memory/B7_FINAL_DESIGN.md`. Questo report `/app/memory/B7_CONSUMER_WIRING_REPORT.md` è il changelog finale della Phase 2.
