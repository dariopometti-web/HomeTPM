# B7 — Progressive Home Knowledge — REPORT FINALE
**Data:** 4 giugno 2026
**Status:** ✅ IMPLEMENTATO E TESTATO
**Scope:** HomeTPM 1.1 · chiusura Phase 2

---

## Riepilogo

Implementazione completa di B7 con 6 campi di household context, resolver deterministico, API, UI dedicata e sezione Settings → Casa, nel rispetto di tutti i guardrail e delle modifiche richieste dall'utente.

## Modifiche implementate (6 campi)

| # | Field | Valori canonical | Quando chiesto | Decisione concreta |
|---|---|---|---|---|
| 1 | `most_used_room_id` | room.id dell'utente | ≥2 stanze | Cadence vacuum per stanza |
| 2 | `outdoor_spaces` | balcony/terrace/garden/courtyard/none (multi, none mutex) | sempre | Gate suggerimenti outdoor |
| 3 | `daytime_home_presence` | rarely/some_hours/often | sempre | Finestre notifica |
| 4 | `winter_target_temp` | int 16–24 °C | winter + heating generator | AI comfort enabler |
| 5 | `home_ventilation_habit` | rarely/occasional/daily | sempre | Rules anti-muffa/polline/caldo (SOLO con WeatherContext reale) |
| 6 | `heating_type` | radiators/underfloor/fan_coil/air_only/other/unknown | autumn-winter + heating generator | Manutenzione per impianto di emissione |

Scelta architetturale: `heating_type` è **sistema di emissione** (termosifoni, pavimento, ecc.), non duplicato del generator (già tracciato tramite appliance category `boiler/heat_pump/fireplace/wood_stove`).

## State semantics (approvato)

- `unknown` → mai chiesto, non usato dai rules.
- `answered` → unico stato consumato dai rules.
- `declined` → utente ha detto "preferisco non dirlo", **mai più chiesto**.
- `cleared` → utente ha rimosso dalla Settings, re-chiedibile dopo 90 giorni.
- **UNKNOWN rimane UNKNOWN**: zero inferenze. Rules non emettono mai suggestions su proxy non supportati (es. no inference di "cottura intensa", no proxy outdoor_spaces→ventilation).

## Guardrail UX approvati e rispettati

- ✅ Una domanda alla volta, mai questionario.
- ✅ Solo quando il resolver cade a rank 7 (safety/maintenance/weather/quick/check/optimize non hanno nulla).
- ✅ Solo quando il field è contestualmente utile ORA.
- ✅ Cooldown home-level 14 giorni tra due card progressive-knowledge (NON una domanda ogni 7g: solo quando il contesto la rende utile).
- ✅ Max 3 decline per field → silenzio permanente (settings-only).
- ✅ Non domina Casa Oggi (rank 7, safety/maintenance/weather vincono sempre).
- ✅ Rimozione da Settings → UNKNOWN, non reinferito.
- ✅ `appliance_use_frequency` **esplicitamente escluso** da household_context (resta progressive knowledge per singolo appliance).
- ✅ Zero chiamate AI nel codice B7.

## File modificati / creati

### Backend
- **CREATO** `/app/backend/household_context.py` — modulo con taxonomie, validatori, resolver `select_progressive_candidate`, copy localizzato IT/EN.
- **MODIFICATO** `/app/backend/intelligence_engine.py`:
  - `InsightContext` + campi `household_context_rows`, `last_progressive_asked_at`.
  - `select_daily_action()`: Family 7 ora attivo (importa `household_context`).
- **MODIFICATO** `/app/backend/server.py`:
  - `_build_insight_context` carica `household_context` da Mongo e calcola `last_progressive_asked_at`.
  - Nuovo endpoint `GET /api/household-context`.
  - Nuovo endpoint `POST /api/household-context/{field_key}` (action: answer / decline).
  - Nuovo endpoint `DELETE /api/household-context/{field_key}` (sets state=cleared).
  - `/home/today` quando ritorna family=progressive_knowledge aggiorna `last_asked_at` sulla row.
  - Nuovo indice unique `(home_id, field_key)` su collection `household_context`.

### Frontend
- **CREATO** `/app/frontend/app/intelligence/question/[field_key].tsx` — modal full-screen con input appropriato per ciascun field (chip, multi-chip, stepper), bottoni "Preferisco non dirlo" e "Salva".
- **CREATO** `/app/frontend/app/settings/casa.tsx` — screen "Quello che HomeTPM sa della tua casa" con human copy, modifica/rimuove per ciascun field.
- **MODIFICATO** `/app/frontend/src/api.ts` — tipi `HouseholdFieldKey`, `HouseholdContextField`, 3 metodi API.
- **MODIFICATO** `/app/frontend/src/components/CasaOggiCard.tsx` — gestisce nuovo CTA type `open_knowledge_question`.
- **MODIFICATO** `/app/frontend/app/settings.tsx` — nuova entry "Quello che HomeTPM sa della tua casa".
- **MODIFICATO** `/app/frontend/app/_layout.tsx` — registrate le 2 nuove route (`settings/casa` card + `intelligence/question/[field_key]` modal).

### Tests
- **CREATO** `/app/backend/tests/test_b7_progressive_knowledge.py` — 53 test passanti.
- **MODIFICATO** `/app/backend/tests/test_hardening_pass_3_phase2.py` — test "quiet home" aggiornato per gestire la nuova Family 7 attiva (21/21 passanti).

## Regression finale

| Suite | Risultato |
|---|---|
| Phase 1 (foundation) | 23/23 ✓ |
| Phase 2 (insight engine) | 37/37 ✓ |
| Phase 3 (interactive) | 91/91 ✓ |
| Phase 4 (appliance intelligence) | 57/57 ✓ |
| Phase 5 (proactive) | 52/52 ✓ |
| Hardening Pass 2 | 501/501 ✓ |
| Hardening Pass 3 | 20/20 ✓ |
| Hardening Pass 3 Phase 2 | 21/21 ✓ |
| **B7 Progressive Knowledge** | **53/53 ✓** |
| **TOTALE** | **855/855 ✓** |

Lint JS: nessun nuovo warning sui file B7.
Screenshot UI: `/settings/casa`, `/intelligence/question/heating_type`, `/intelligence/question/outdoor_spaces`, `/intelligence/question/winter_target_temp` tutti renderizzano correttamente con copy IT.

## Scope freeze 1.1 (come richiesto)

B7 chiude Phase 2 del release pack 1.1. Nessuna nuova feature verrà proposta per questa release salvo bug fix o regression.

## Guardrail invariati (tutti rispettati)

- Zero publish, deploy, build, submission, push reale.
- Zero RevenueCat / pricing / AI model / provider / SIWA / JWT changes.
- Zero destructive migration (nuova collection creata, nessun backfill di dati esistenti).
- Zero chiamate AI nel codice B7.
- Tutte le stringhe pre-localizzate server-side (stessa disciplina di Pass 3 A2/A3).
- Tutti gli write tenant-scoped (`home_id` match).
