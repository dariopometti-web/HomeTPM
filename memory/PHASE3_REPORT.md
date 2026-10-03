# HomeTPM 1.1 — FASE 3 Interactive Home Intelligence — REPORT FINALE
Data: 3 ottobre 2026 (giugno 2026 nel calendario del sistema di sviluppo)
Scope: FASE 3 completa — AI reasoning reale (gated), persistenza state, Hero
semantica, Interactive Insight sheet, Progressive Knowledge UX, Premium
teaser, osservabilità, preset enrichment.

Nessun deploy, commit o build EAS eseguiti. Nessuna chiamata AI reale durante
i test (tutti i test usano `validate_ai_insight_payload` e stub di payload).

---

## 1. Quante volte l'AI PUÒ essere chiamata

- Hard cap server-side: **1 chiamata AI / casa / giorno** (`MAX_AI_INSIGHTS_PER_HOME_PER_DAY = 1`).
- Minimo tra due valutazioni AI: **20 ore** (`MIN_HOURS_BETWEEN_AI_EVALUATIONS`).
- Max candidate deterministici inclusi nel prompt AI: **5** (`MAX_CANDIDATES_PER_AI_CALL`).
- "1/giorno" è un **tetto**, non una frequenza. Con fingerprint invariato la pipeline **non chiama** l'AI, qualunque sia il tempo trascorso.
- Lo stato è persistito in `intelligence_state` (singleton per `home_id`), quindi i cap sopravvivono a restart di backend/app.
- Reset giornaliero del contatore basato su `ai_calls_date` (YYYY-MM-DD UTC).

## 2. Fingerprint — cosa lo invalida e cosa no

Centralizzato in `intelligence_engine.home_fingerprint(ctx)` (versione `v2`).

### Invalidano (fingerprint cambia → home eligible per re-eval)

- Appliance aggiunto / rimosso
- Variazione significativa appliance: `category_key`, presenza di `brand`, presenza di `model`
- Task creato / completato / rimandato (postpone_count)
- Shift di `next_due`, `last_completed_at`, `baseline_last_maintenance_at`
- Nuova risposta a un Insight (progressive knowledge → `recent_answered_insights`)
- Cambio stagione (winter/spring/summer/autumn)
- Cambio **bucket** weather (hot / cold / humid / aqi_bad / mild / unknown) — non le micro-variazioni numeriche
- Composizione household: `adults_count`, `children_age_bands`, `pets_count`
- Preference realmente usate dalle rules: `robot_type`, `daily_pace`, `home_features`
- Bump di `fingerprint_version` (per forzare rivalutazione dopo deploy)

### NON invalidano (fingerprint stabile)

- `is_premium` (Premium è un gate di eligibility AI, non uno stato della casa)
- Indirizzo / città raw / lat / lon precisi (bucket derivato copre il contesto; raw location **mai inviato all'AI**)
- Rename cosmetici di casa / stanza / appliance / task
- Ordine UI, pagination, apertura app, refresh manuale senza cambiamenti
- Fluttuazioni meteo dentro lo stesso bucket
- `user_id` / timestamp amministrativi

Verificato da 11 test fingerprint v2 in `test_phase3_interactive_intelligence.py` sezione A.

## 3. Pipeline di decisione

```
HOME SIGNALS
   │
   ▼
DETERMINISTIC CANDIDATES   (zero costo, 5 rules)
   │
   ▼
FILTER_DISMISSED            (identity nel cooldown dismiss → scartati)
   │
   ▼
FINGERPRINT COMPUTE         (sha1 su payload minimo + fingerprint_version)
   │
   ▼
should_call_ai(…)           (premium + no_change + daily_cap + cooldown + has_candidates)
   │
   ├─[gated]─► log event (gate_reason) + state.save(fingerprint, last_gate_reason) + ZERO AI call
   │
   ▼ [allowed]
AI CALL — chat_json(flow="advice", system+user minimale, max_tokens=400, timeout 20s)
   │
   ▼
validate_ai_insight_payload (schema rigido, type/priority/action whitelist, lunghezze massime)
   │
   ├─[invalid or {"skip":true}]─► DISCARD + fallback deterministico
   │
   ▼ [valid]
ai_payload_to_draft → persisted con source="ai"
   │
   ▼
STATE UPDATE    (last_fingerprint, last_ai_eval_at, ai_calls_date, ai_calls_count+1, last_ai_outcome)
   │
   ▼
LOG EVENT       (ai_usage_events: flow="home_intelligence", tokens, cost, latency, outcome)
```

## 4. Esempi concreti deterministic vs AI

### Deterministic (zero AI)

| Scenario | Reason code | Outcome |
|---|---|---|
| Lavatrice senza brand | `appliance_missing_brand` | AI vision enrichment proposto |
| Task rimandato ≥ 3 volte | `task_postponed_often` | Proposta cambio frequenza |
| AC + inizio primavera + nessuna manutenzione | `ac_season_start_no_baseline` | Domanda "hai pulito i filtri?" |
| AQI pessimo oggi | `bad_air_quality` | Osservazione finestre chiuse + purificatore |
| Casa creata < 7 giorni + ≥ 1 appliance | `welcome_watching` | Welcome one-shot |

### AI (quando aggiunge valore reale)

L'AI riceve il contesto minimo e produce un `home_observation` o `maintenance_question` SOLO quando serve correlazione multi-fattore. Esempi di output validi:

```json
{
  "type": "home_observation",
  "reason_code": "correlation_humid_summer_bathroom_without_dehumidifier",
  "priority": "medium",
  "title": "Qualche segnale di umidità in cucina",
  "body": "Con il caldo di questi giorni e il bagno senza deumidificatore, un'arieggiata extra può aiutare.",
  "action": { "type": "info_only" }
}
```

```json
{ "skip": true }     // AI preferisce silenzio
```

L'AI **non** viene chiamata per: appliance senza brand, postpone count, missing field, semplice scadenza. Tutto deterministico.

## 5. Presentation policy

- Hero: **1 Insight primario** alla volta — selezionato da `pick_primary_and_secondary` con ordinamento `priority (high>med>low) → source (ai>rule) → recency`.
- Sezione "Osservazioni" sotto l'Hero: **fino a 3 Insight secondari**.
- Dismissed/snoozed: non ricompaiono fino a scadenza cooldown (`insight_dismissed_cooldown_days = 60`, snooze = 3 giorni).
- Partial unique index su `identity` (`home_id|type|appliance_id|reason_code`) in stato `{active, snoozed}` previene duplicati anche con refresh concorrenti.
- Mappa semantica Hero:
  - Nessun insight + nulla in sospeso → **calm**
  - Nessun insight + upcoming entro 7gg → **maintenance**
  - Nessun insight + overdue → **attention**
  - Insight `maintenance_question` o `action.type=ask_user` → **question**
  - Insight `home_observation` normale → **observation**
  - Insight ad alta priorità → **attention**

## 6. Comportamento Free vs Premium

| Flusso | Free | Premium |
|---|---|---|
| Deterministic insights | **Sì** (completo) | Sì |
| AI reasoning | **No** — gated su `not_premium` | Sì, max 1/giorno |
| Hero + Section UX | Sì | Sì |
| Premium teaser (quando sezione vuota) | Sì | — |
| Progressive Knowledge Q&A | Sì (sulle rules deterministiche) | Sì |
| Costo AI | $0 | ~$0.000255 / call |

## 7. Comportamento offline / provider AI down

- Pipeline **sempre funzionante** anche senza AI: fallback deterministico garantito.
- Weather provider giù: `weather_bucket = "unknown"` → gate su `aqi_bad` disattivato, ma fingerprint stabile.
- AI timeout / rate limit / provider error: `ai_outcome` registrato in `ai_usage_events`, state **non** segna `last_ai_eval_at` solo se la chiamata è stata effettivamente tentata (il slot giornaliero viene comunque consumato per evitare retry burst).
- `AIBudgetExhaustedError`: outcome = `budget`, pipeline continua con drafts deterministici.
- `AIDisabledError` (env var AI_ENABLED=0): nessuna call, logging comunque effettuato.

## 8. Osservabilità — `ai_usage_events` con flow="home_intelligence"

Ogni decisione viene registrata (anche quelle "gated"):

```json
{
  "id": "…",
  "account_id": "…",
  "tier": "premium",
  "flow": "home_intelligence",
  "model": "gpt-5.4-mini",
  "provider": "openai",
  "input_tokens": 712,
  "output_tokens": 203,
  "total_tokens": 915,
  "cost_usd": 0.000247,
  "latency_ms": 1420,
  "status": "ok",
  "created_at": "…",
  "period_key": "2026-11",
  "extra": { "gate_reason": null, "error_type": null }
}
```

Per le decisioni gated:
```json
{ "status": "gated", "extra": { "gate_reason": "no_change" } }
```

Nota: Home Intelligence **non** addebita il `ai_usage_period` (quota mensile per account): ha un suo hard cap. Lo stream `ai_usage_events` è solo per misurazione / debugging. Nessun prompt completo o PII viene salvato.

## 9. Preset enrichment finale

**Prima della FASE 2:** 0/55 preset arricchiti
**Dopo la FASE 2:** 6/55 arricchiti
**Dopo la FASE 3:** **45/55** arricchiti con `tools`, `products`, `safety_tips`

Categorie prioritarie completate (consumer-safe, nessun intervento tecnico pericoloso):

- **AC**: filters, sanitize coils, drainage check
- **Washer**: hoses, gasket, lint filter, drum self-clean, detergent drawer
- **Dryer**: lint trap, vent cleaning (con richiamo rischio incendio)
- **Fridge/Freezer**: coils, interior, door seal, defrost
- **Oven**: interior, racks, door seal
- **Dishwasher**: filter, descale, spray arms
- **Hood**: filter, degrease, carbon filter replacement
- **Vacuum**: bag/bin, filter, brush roll
- **Robot vacuum**: brushes, HEPA, dust bin
- **Microwave**: lemon water interior
- **Kettle**: descale
- **Coffee**: descale, milk frother
- **Steam iron**: soleplate, descale
- **Boiler**: service (gated su tecnico certificato), pressure check
- **Air purifier / Humidifier / Dehumidifier / Heat pump**: filter care

Rimanenti 10/55 bare = micro-task cosmetici (TV screen, lawn mower, hedge trimmer) senza rischi associati.

## 10. Test e regressioni

| Suite | Test | Risultato |
|---|---:|---|
| Phase 1 — Foundation | 23 | **23/23 ✓** |
| Phase 2 — Insight Engine | 37 | **37/37 ✓** |
| Phase 3 — Interactive Intelligence (nuovo) | 50 | **50/50 ✓** |
| i18n parity + task coverage | 16 | **16/16 ✓** |
| SIWA P0 multi-tenant regression | 30 | **30/30 ✓** |
| Pricing storefront (RevenueCat) | 24 | **24/24 ✓** |
| Sign-in infinite loading | 25 | **25/25 ✓** |
| **Totale regressioni Home Intelligence** | **205** | **205/205 ✓** |

Live smoke end-to-end eseguito contro il backend (seeded Apple account) con:
- `/intelligence/config` → 200
- `/intelligence/insights/refresh` → 200, gate reason `not_premium`, 2 deterministic drafts persistiti
- `/intelligence/insights` → 200, `hero_state=maintenance`, primary + secondary
- `/intelligence/state` → 200, state persisted

## 11. Costo simulato

Modello: gpt-5.4-mini (pricing conservativa stimata ~ gpt-4o-mini: input $0.15/1M, output $0.60/1M)

- Prompt medio: ~700 input + ~250 output = ~950 token
- Costo per call: **~$0.000255 USD**
- Call effettive per utente Premium / mese (gating-adjusted): ~15 (upper bound)

| Utenti Premium | $/mese | $/anno |
|---:|---:|---:|
| 100 | $0.38 | $4.59 |
| 1,000 | $3.82 | $45.90 |
| 10,000 | **$38.25** | **$459.00** |

Il fingerprint-gating riduce la realtà a ~10/mese per utente attivo, portando il costo reale previsto a ~$25/mese per 10k Premium.

## 12. Guardrail rispettati (checklist finale)

- ✅ `MAX_AI_INSIGHTS_PER_HOME_PER_DAY = 1`
- ✅ `MIN_HOURS_BETWEEN_AI_EVALUATIONS = 20`
- ✅ `MAX_CANDIDATES_PER_AI_CALL = 5`
- ✅ Fingerprint invariato = ZERO AI call (verificato in test)
- ✅ Persistenza state server-side (sopravvive a restart)
- ✅ Premium status NON è parte del fingerprint
- ✅ Nessuna PII, nessun indirizzo raw, nessun brand/model free-text nel prompt AI
- ✅ `validate_ai_insight_payload` applicato sempre — invalid → discard
- ✅ Nessuna chiamata AI reale durante i test (tutti i test usano mocks/stub)
- ✅ Nessun deploy / commit / EAS build eseguito
- ✅ Nessuna modifica a RevenueCat, SIWA, JWT, pricing
- ✅ Nessuna destructive migration
- ✅ Insight ≠ Suggestion ≠ Task — l'app NON crea Task automatici da Insight AI
- ✅ Welcome insight è one-shot (home.created_at + dedup identity)
- ✅ i18n IT/EN nativi, parity 100% (chiavi `home_intelligence.*`)
- ✅ Dismissed/snoozed non ricompaiono fino a cooldown
- ✅ Hero semantica dinamica — 5 stati — non "chatbot lista card"

## 13. Blocker / open issues

Nessuno. FASE 3 completa.

---

**Agent in attesa di approvazione per FASE 4 — Appliance Intelligence**
(AI Vision enrichment appliance, Appliance Detail actions, QR Toolkit).
