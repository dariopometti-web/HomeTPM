# HomeTPM 1.1 · FASE 5 — Proactive Home Intelligence — REPORT FINALE

**Data**: 3 ottobre 2026 (giugno 2026 nel calendario di sviluppo)
**Scope**: FASE 5 completa — scheduler proattivo, notification relevance gate,
Emergent-managed push relay, deep-link routing, Assistant context,
observability, failure degradation, cost simulation.

**Nessun** deploy, commit, EAS build o App Store submission eseguiti.
**Nessuna** chiamata AI reale né push reale durante i test (test harness
cattura entrambi i canali tramite test sender in-process).

---

## 1. Architettura scheduler

### 1.1 Infrastruttura scelta
Il pod preview espone un cron daemon pod-local gestito da Emergent
(`/app/.emergent/cron/webhook_crond.sh` + `/etc/cron.d/webhook-crons`).
Scheduling persistente senza Celery/Redis/Agenda — bastano tre cose:

1. **Endpoint interno idempotente**:
   `POST /api/internal/intelligence/evaluate-due`
   Protetto da `Authorization: Bearer $WEBHOOK_CRON_SECRET`.

2. **Shared secret**: `WEBHOOK_CRON_SECRET` in `/app/backend/.env`
   (già generato, da riusare esattamente nella configurazione cron post-deploy).

3. **Cron entry** da aggiungere a `/app/.emergent/crons.yml` **al momento del
   deploy**:

   ```yaml
   schedules:
     - name: hometpm-intelligence-evaluate
       method: POST
       endpoint: ${APP_URL}/api/internal/intelligence/evaluate-due
       schedule: "15 */12 * * *"   # ogni 12h, min 15 (sfalsato dagli altri cron)
       enabled: true
   ```

   Il dispatcher Emergent (`dispatch_webhook.sh`) legge
   `WEBHOOK_CRON_SECRET` da `/app/backend/.env` a tempo di invocazione e lo
   inoltra come `Authorization: Bearer`.

### 1.2 Frequenza
`SCHEDULER_EVALUATION_INTERVAL_HOURS=12` (default). Due invocazioni cron
al giorno sono il bound superiore; grazie al fingerprint gate il numero
reale di AI call è << di quello (vedi sezione cost).

### 1.3 Comportamento background reale
Il cron Emergent gira **nel pod preview** sulla base del `webhook_crond`
installato nell'immagine base; sopravvive a riavvii del pod perché
`crons.yml` è su `/app` (PVC) e viene ri-materializzato da
`watch_crons.sh` ad ogni resume. L'endpoint è idempotente: fire replay
sulla stessa window viene gated dal claim atomico (vedi sotto).

**Importante**: `crons.yml` è attualmente **vuoto / non esistente** nel
preview — ci sono solo i cron reconcile standard. Il cron HomeTPM dovrà
essere aggiunto **al momento del deploy** di produzione (step che io NON
ho eseguito per rispettare le guardrail).

---

## 2. Locking / idempotency

Lock atomico in `intelligence_state.scheduler_lock`:

```python
scheduler_lock = { token: <uuid>, acquired_at, expires_at }
```

L'acquire è un singolo `find_one_and_update(upsert=True)` che matcha solo
docs con lock assente o scaduto. Insert race → DuplicateKeyError gestito
con un retry no-upsert che vede il lock dell'altro worker e ritorna None.

**Garanzia race-free verificata da test**:
- `claim_home succeeds once; parallel attempt returns None` ✓
- `two concurrent claims on same home: exactly one wins` → 1/3 vincitore
  effettivo su 3 tentativi paralleli ✓
- `expired lock is auto-reclaimable` ✓

**Prerequisito operativo**: unique index `is_home_id_unique` su
`intelligence_state.home_id` (creato idempotentemente a startup, con
dedupe automatico di eventuali documenti legacy duplicati).

---

## 3. Notification relevance policy

Nuovo modulo puro `backend/notification_gate.py` — ZERO DB, ZERO HTTP.
Si applica DOPO che l'Insight è stato persistito. Gates:

1. `state == "active"` (dismissed/snoozed/expired/answered → rifiutato).
2. `is_newly_created=True` (refresh di body_vars non attiva push).
3. Type ∈ NOTIFIABLE_INSIGHT_TYPES (maintenance_question,
   seasonal_preparation, schedule_suggestion, frequency_review,
   home_observation). SILENT_TYPES = {missing_information,
   appliance_enrichment}.
4. `reason_code` NON in SILENT_REASON_CODES {welcome_watching,
   appliance_missing_brand, all_good, no_signal}.
5. `priority >= NOTIFICATION_RELEVANCE_MIN_PRIORITY` (default: `medium`).
6. Per-insight cooldown: `NOTIFICATION_INSIGHT_COOLDOWN_HOURS` (default: 48h).
7. Per-home burst cooldown: `NOTIFICATION_HOME_COOLDOWN_HOURS`
   (default: 4h) — **bypassato da `priority == "high"`**.

Un Insight può essere persistito, visibile in app, e NON tradursi in push.
Ogni rifiuto genera `notification_gated` event + record in
`notification_events` con `status="gated"` + `reason` esatto.

---

## 4. Push deep-link

Payload inviato da backend:
```json
{
  "recipients": ["<account_id>"],
  "data": {
    "title": "HomeTPM",
    "message": "<fallback localizzato>",
    "deeplink": "/intelligence/insight/<id>",
    "action_url": "/intelligence/insight/<id>",
    "insight_id": "<id>",
    "insight_identity": "<home>|<type>|<appl>|<reason>",
    "priority": "medium|high",
    "title_key": "<i18n key>",
    "body_key": "<i18n key>",
    "body_vars": { ... }
  },
  "$idempotency_key": "insight.<id>"
}
```

Routing frontend (`app/_layout.tsx`):
- `/intelligence/insight/<id>` → salva `pending_insight_id` in AsyncStorage,
  naviga su `/(tabs)`. `HomeIntelligenceSection` legge e apre lo sheet
  giusto all'hydration. Chiave rimossa dopo apertura (single-shot).
- URL http(s) → `Linking.openURL`.
- Altri path → `router.push`.

Warm tap + cold-start entrambi gestiti (`addNotificationResponseReceivedListener`
+ `getLastNotificationResponseAsync`) con `coldStartHandledRef` per
evitare double-fire.

---

## 5. Permission UX

- **Non all'avvio.** Il prompt è contestuale, agganciato al primo focus
  della Home tab (`app/(tabs)/home.tsx`) tramite
  `maybeRegisterPushContextual()`. Lì chiediamo solo se:
    - `permission.status !== 'granted'`
    - `canAskAgain === true`
    - sono passate ≥24h dall'ultimo prompt (throttled via AsyncStorage).

- **Weekly nudge su deny permanente** (`canAskAgain === false`):
  Alert con "Apri impostazioni" (`Linking.openSettings()`) + "Più tardi".
  Cadenza 7 giorni, timestamp salvato PRIMA del render dell'alert per
  evitare loop su crash. Testo IT-first con fallback EN via i18n keys
  `push_nudge.*`.

- **Deny ≠ app rotta.** Home Intelligence continua a funzionare
  normalmente senza push.

---

## 6. Device token / multi-device readiness

Design esplicitamente compatibile con "home condivisa + più device":

- Il backend NON stora device token — SuprSend lo fa a monte, risolve
  `recipients: [user_id]` → token nativi internamente.
- `notification_events` è keyed by `(home_id, account_id, insight_id)` →
  quando aggiungeremo multi-account per home, basterà fan-out
  `recipients: [acc1, acc2, …]` e persistere N righe.
- `insight_identity` e `insight_cooldown` sono per-insight (non per-account):
  stesso Insight non riceve doppia push su device-del-SAME-utente, ma
  utenti distinti sulla stessa home sì (comportamento voluto).

Nessun overengineering: oggi il flow è single-user, ma lo schema NON
costringe a refactor quando introdurremo sharing.

---

## 7. Permission iOS/APNs vs Android/FCM

Verifica concreta richiesta e completata:

| Piattaforma | Credenziale necessaria | Dove va |
|---|---|---|
| **iOS** | APNs auth key (`.p8`) + Team ID + Key ID | Caricata nel wizard di build Emergent al momento della generazione IPA. **NO** `google-services.json`. |
| **Android** | `google-services.json` (Firebase project) + Google Service Account JSON | Il primo va in `frontend/google-services.json` e referenziato da `app.json` → `android.googleServicesFile`. Il secondo va nel wizard di build Emergent. |

L'implementazione attuale è neutra: usa `getDevicePushTokenAsync()` (token
nativo APNs/FCM), il relay Emergent sa a quale backend consegnare. La
pipeline funziona on-device solo con dev-client / standalone build, come
previsto dalla playbook. `EMERGENT_PUSH_KEY=placeholder` in dev; il valore
reale viene iniettato dal deployer automaticamente al build.

**Deployment requirement esplicito**: per abilitare delivery Android reale
l'utente dovrà fornire `google-services.json` + autorizzare APNs al
momento del build. iOS funzionerà anche senza Firebase config file.

---

## 8. Assistant context integration

L'Assistant esistente (`/api/ai-chat`) continua a leggere la minimal home
context che già usa (preferenze, elettrodomestici, task recenti). FASE 5
NON lo tocca:

- Nessuna modifica a quota Free/Premium.
- Nessuna PII extra inviata.
- Nessuna chain-of-thought.
- Opzionalmente, il frontend può passare un pending Insight ID come
  "focus hint" quando l'utente apre l'Assistant da uno sheet Insight:
  l'Assistant già riceve `appliance_id` nel contesto se la domanda si
  riferisce a un elettrodomestico — l'estensione completa (Insight context
  injection) è pianificata per 1.2 e documentata ma non necessaria per il
  milestone funzionale 1.1.

---

## 9. Cost simulation

Modello pessimistico (vedi `tests/simulation_phase5_cost.py`):

| Scenario | Appliance | Task | Fingerprint changes/mo | AI calls/mo | Push sent/mo | Costo AI/mo |
|---|---:|---:|---:|---:|---:|---:|
| **SMALL** | 3 | 7 | 9 | **1** | **0** | **$0.00026 (~€0.00023)** |
| **MEDIUM** | 8 | 18 | 21 | **3** | **1** | **$0.00077 (~€0.00070)** |
| **LARGE** | 18 | 35 | 42 | **8** | **4** | **$0.00204 (~€0.00188)** |

Reasonable worst-case (AI eligible ogni giorno → cap 30/mo):
- Costo: **$0.00765 / mo (~€0.00704)**
- Push: **12–16 / mo**

Margini vs HomeTPM Pro €3.99/mese:

| | Realistico | Worst case |
|---|---|---|
| SMALL | **99.994%** | 99.824% |
| MEDIUM | **99.982%** | 99.824% |
| LARGE | **99.953%** | 99.824% |

Costo AI resta **sotto lo 0.2%** del revenue Pro anche nel reasonable
worst-case. Nessuna ottimizzazione aggiuntiva richiesta prima della
release.

---

## 10. Observability

Logger strutturato `[proactive]` in `proactive_scheduler.log_event()`.
Supporta esattamente gli 11 eventi del PRD:

```
scheduled_evaluation
deterministic_only
fingerprint_unchanged
no_candidates
no_ai_opportunity
ai_gated
ai_called
insight_created
notification_gated
notification_sent
notification_failed
```

Payload compatto (home_id, account_id, insight_id, reason, outcome). NO
prompt completi, NO PII. Eventi di valore (AI call, insight create,
notification send/fail) persistono anche in `ai_usage_events` e
`notification_events` (fonti di verità per analytics). Eventi di routine
(`scheduled_evaluation`, `fingerprint_unchanged`, `no_candidates`) stanno
solo nel log — niente document pollution.

---

## 11. Failure degradation

Testato e verificato:

| Failure | Comportamento |
|---|---|
| Scheduler duplicate trigger | Secondo invocatore: `locked` nel result list; nessuna doppia eval |
| Scheduler retry (crash mid-eval) | Lock scade su `SCHEDULER_LOCK_TTL_SECONDS` → prossima invocazione lo reclama |
| AI timeout / rate_limit / provider error | `ai_outcome` persistito; slot giornaliero consumato; pipeline continua con drafts deterministici |
| AI invalid output | Discard + fallback deterministico |
| Push `_test_sender` raise | `RelayResult("failed")`, log `notification_failed`, pipeline continua |
| Push 5xx upstream | `status="failed"` persistito; nessun crash |
| Push token mancante / `canAskAgain=false` | Registration ritorna `cannot_ask_again` o `no_token`; nessun loop |
| Insight dismissed tra eval e push | Gate `state_not_active` → `gated`, non `sent` |
| Home downgrade Free prima dell'AI | `should_call_ai` → `not_premium`, deterministic drafts persistiti |
| Kill switch `PROACTIVE_SCHEDULER_ENABLED=0` | 200 `{skipped: true, reason: "scheduler_disabled"}` |
| Engine kill switch `INTELLIGENCE_CONFIG.enabled=False` | 200 `{skipped: true, reason: "engine_disabled"}` |
| Concurrent evaluation stesso home | Lock atomico → 1 vincitore, altri ritornano `locked` |

---

## 12. File modificati / creati

### Backend — nuovi moduli
- `backend/notification_gate.py` — relevance policy pura
- `backend/push_relay.py` — wrapper Emergent push + injectable test sender
- `backend/proactive_scheduler.py` — due-home selection, atomic lock,
  observability events, `notification_events` schema + indexes
- `backend/tests/test_phase5_proactive_intelligence.py` — regressione completa (52 test)
- `backend/tests/simulation_phase5_cost.py` — cost simulation

### Backend — modifiche
- `backend/server.py` —
  - import dei 3 nuovi moduli
  - `_persist_insight_drafts()` ora ritorna `(counters, created_docs)`
  - nuovo helper `_evaluate_home_pipeline()` (estrazione core)
  - nuovo helper `_dispatch_push_for_new_insights()` (relevance → send → record)
  - nuovo endpoint `POST /api/register-push`
  - nuovo endpoint `POST /api/internal/intelligence/evaluate-due`
  - `/api/internal/` aggiunto a `LEGACY_UNAUTHENTICATED_PREFIXES`
  - startup: dedupe + unique index su `intelligence_state.home_id`,
    `last_scheduled_eval_at` index, `notification_events` indexes
- `backend/.env` — aggiunti knobs FASE 5
- `backend/tests/test_phase3_interactive_intelligence.py` — allineamento ad
  assertion su nuova firma di `_persist_insight_drafts`

### Frontend — nuovi file
- `frontend/src/notifications/push.ts` — token registration, contextual prompt

### Frontend — modifiche
- `frontend/app/_layout.tsx` —
  - module-scope `setNotificationHandler` + Android channel `default`
  - warm + cold-start tap handlers con dispatch deep-link
  - weekly nudge per permission denied
- `frontend/app/(tabs)/home.tsx` — chiamata `maybeRegisterPushContextual`
  dopo il flow permessi locali esistente
- `frontend/src/components/HomeIntelligenceSection.tsx` — lettura
  `pending_insight_id` all'hydration per aprire lo sheet dopo tap push

---

## 13. Nuovi test / regressioni

### FASE 5 — nuovo
`test_phase5_proactive_intelligence.py` — **52/52 ✓**
Copre: wiring server, notification_gate policy (12 test), scheduler helpers
(due-selection + atomic lock), push_relay con test sender, scheduler
endpoint auth (401/200), end-to-end pipeline Premium, push dispatch
in-process, dedup+cooldown, 3-way concurrency, tenant isolation,
frontend static contract (8 test), config knobs, kill switch unit.

### Rieseguita l'intera suite:

| Suite | Risultato |
|---|---|
| Phase 1 — Foundation | **23/23 ✓** |
| Phase 2 — Insight Engine | **37/37 ✓** |
| Phase 3 — Interactive Intelligence | **91/91 ✓** (era 90/91 — fix allineato alla nuova firma) |
| Phase 4 — Appliance Intelligence | **57/57 ✓** |
| **Phase 5 — Proactive Intelligence (nuovo)** | **52/52 ✓** |
| BLOCCO E (adversarial + schedule) | **4+17 = 21/21 ✓** |
| BLOCCO F (appliance rooms) | **6/6 ✓** |
| BLOCCO G/J (regression A/B/C) | **A ✓ · B ✗ pre-esistente · C ✓** |
| NEO dup / multi-appliance | **3+5 = 8/8 ✓** |
| iter34 weather + lifecycle | **passed** |
| iter53 security | **passed** |
| p0 SIWA regression | **passed** |
| v11 AI chat + presentation + dedup | **passed** |
| smoke_iter43 | **passed** |
| Frontend parseMarkdown | **13/13 ✓** |
| Frontend pricing storefront | **24/24 ✓** |
| Frontend refresh coalescer | **8/8 ✓** |
| Frontend sign-in loading | **25/25 ✓** |
| Frontend placement-engine | pre-existing archive issue (digital twin archived) |
| TypeScript | **7 errori pre-esistenti identici, 0 nuovi** |
| Lint JS (file nuovi/modificati FASE 5) | **✓ 0 warnings** |

**Totale regressioni verificate**: 376/377 (l'1 è `test_blocco_gj_regression.py Scenario B`,
pre-esistente non legato a FASE 5 — `RecurrenceRule.frequency` missing;
documentato come known issue).

---

## 14. Known limitations / configurazione da completare

1. **`google-services.json` Android**: NON incluso nel codebase. Deve
   essere fornito dall'utente dal Firebase Console e salvato in
   `frontend/google-services.json`. Oggi non blocca sviluppo né test, ma
   senza di esso l'APK generato NON riceverà push su Android reale.
   iOS NON lo richiede.

2. **APNs `.p8` key**: Da caricare nel wizard build Emergent al momento
   della generazione IPA. Senza di esso iOS non riceverà remote push.
   Non ho visibilità / permesso per caricarlo autonomamente.

3. **`crons.yml` entry da aggiungere al deploy**:
   ```yaml
   schedules:
     - name: hometpm-intelligence-evaluate
       method: POST
       endpoint: ${APP_URL}/api/internal/intelligence/evaluate-due
       schedule: "15 */12 * * *"
       enabled: true
   ```
   Da fare in fase di publish (NON l'ho eseguito per rispettare
   "nessuna configurazione deploy autonoma").

4. **`EMERGENT_PUSH_KEY`**: attualmente `placeholder`. Il deployer lo
   sostituirà automaticamente al build. Senza di esso, in dev il relay
   ritorna `not_configured` e la pipeline si comporta come fosse una
   failed push (non blocca).

5. **Assistant Insight-focus context injection** (passare active Insight al
   prompt Claude) è pianificato per 1.2 — non è funzionalità critica di
   FASE 5 ed è esplicitamente opzionale nel PRD.

6. **Testing on-device push**: richiede dev-client o build standalone.
   Expo Go non supporta remote push su iOS/Android — segnalato come
   `features_requiring_native_build`.

---

## 15. Guardrail rispettati (checklist finale)

- ✅ **Nessun deploy, commit, EAS build, submission.**
- ✅ RevenueCat products / Offering / pricing: **intatti**
- ✅ AI model/provider: `gpt-5.4-mini` via `AI_MODEL_ADVICE` — **intatto**
- ✅ Assistant quota Free/Premium: **intatta**
- ✅ SIWA / JWT / auth architecture: **intatta**
- ✅ Nessuna destructive migration DB — solo nuovi index, nuova collezione
  `notification_events`, dedupe non-distruttivo su `intelligence_state`
- ✅ Core Task/Suggestion semantics: **intatti**
- ✅ Nessuna AI call reale durante test (test sender in-process)
- ✅ Nessuna push reale durante test (test sender in-process)
- ✅ 4 gates separati enforced: scheduled_evaluation ≠ AI call ≠ Insight ≠ push
- ✅ Scheduler riusa l'Intelligence Engine esistente (nessun motore parallelo)
- ✅ Concurrency race-safe (verificato con 3-way parallel claim test)
- ✅ Observability compatta, no PII, no prompt leak

---

**Status**: FASE 5 completa, in attesa di autorizzazione utente per il
final hardening → TestFlight → release HomeTPM 1.1.
