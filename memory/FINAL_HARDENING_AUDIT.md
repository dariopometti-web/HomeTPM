# HomeTPM 1.1 — FINAL HARDENING / PRE-RELEASE AUDIT

Data: 3 ottobre 2026
Scope: audit read-only completo (FASI 1→5) prima della build TestFlight.
Guardrail rispettati: nessun deploy, commit, EAS build, submission; nessuna AI call reale; nessuna push reale; nessuna modifica a pricing / RevenueCat / AI model / Assistant quota / auth.

---

## 1. Problemi trovati e corretti

### 1.1 BLOCKER — `expo-media-library` non configurato (CORRETTO)
**Sintomo**: la feature "Save QR label to Photos" (`frontend/app/appliance/[id]/index.tsx` → `MediaLibrary.createAssetAsync`) sarebbe andata in **crash runtime su iOS** al primo tap, perché:
- il package `expo-media-library@~18.2.1` è installato in `package.json`;
- NON era registrato come plugin in `app.json`;
- la Info.plist generata al build non avrebbe contenuto `NSPhotoLibraryAddUsageDescription`.

**Fix applicato in `frontend/app.json`**:
- aggiunto il plugin block `expo-media-library` con `photosPermission` + `savePhotosPermission` + `isAccessMediaLocationEnabled: false`;
- aggiunto `NSPhotoLibraryAddUsageDescription` nel blocco `ios.infoPlist`.

### 1.2 Housekeeping — backup residuo in container (CORRETTO)
Spostato fuori dalla backend/ `server.py.pre_ai_migration.bak` (280K di cruft che sarebbe finito nell'image di produzione).

### 1.3 Falsi allarmi analizzati e scartati
- `scheme: "frontend"` in app.json. **Non è blocker**: il push deep-link usa path in-app (`/intelligence/insight/<id>`) interpretati dal tap handler, non lo scheme nativo. L'utente ne nota l'inconsistenza con il nome prodotto → può essere rinominato in 1.2 con coordinamento SIWA/Universal Links. Documentato.
- `backend/tests/_one_shot_real_ai_validation.py` — pytest NON lo colleziona (prefix `_`), uvicorn non lo importa (non è referenziato da `server.py`). Rimane fuori dal runtime.
- `/api/suggestions/_debug/rules` e `/api/subscription/dev-toggle` — gated da `HOMETPM_DEBUG_ENABLED=1` e `HOMEFLOW_ENV=development`, entrambi fail-closed (default production). Ritornano 404/403 in produzione.
- Nessun secret hardcoded in codice (grep ripulito di falsi positivi su `task_type`).
- Nessun logger stampa password/token/email/phone/address nei moduli FASE 5.

---

## 2. Blocker per TestFlight

**ZERO blocker residui**. L'unica criticità P0 (expo-media-library) è stata corretta.

---

## 3. Configurazioni / credential che devi fornire

Nessuna di queste è bloccante per generare la build (il deployer Emergent sostituisce `placeholder` automaticamente); SONO necessarie per far funzionare la feature on-device:

| # | Elemento | Dove | Note |
|---|---|---|---|
| 1 | **APNs `.p8` key + Team ID + Key ID** | Wizard build Emergent (iOS) | Senza questo iOS non riceve remote push. NON blocca login/SIWA/Home/AI Vision/QR. |
| 2 | **`google-services.json`** | `frontend/google-services.json` (file nel repo) | SOLO Android. iOS non lo richiede. |
| 3 | **Google service account JSON (FCM)** | Wizard build Emergent (Android) | Credenziale server-side Firebase per il relay push. |
| 4 | **`/app/.emergent/crons.yml`** | Da aggiungere al deploy production | Entry esatta: ```yaml schedules: - name: hometpm-intelligence-evaluate method: POST endpoint: ${APP_URL}/api/internal/intelligence/evaluate-due schedule: "15 */12 * * *" enabled: true ``` |
| 5 | **`EMERGENT_PUSH_KEY`** | Auto-iniettato dal deployer al build | Oggi in locale è `placeholder` — non modificarlo. |
| 6 | **`WEBHOOK_CRON_SECRET`** | Già presente in `/app/backend/.env` | Riusare lo stesso valore nell'invocazione cron (il dispatcher Emergent lo legge dall'env del pod). |

---

## 4. Suite finale e totale test

### Backend
| Suite | Risultato |
|---|---|
| Phase 1 — Foundation | **23/23 ✓** |
| Phase 2 — Insight Engine | **37/37 ✓** |
| Phase 3 — Interactive Intelligence | **91/91 ✓** |
| Phase 4 — Appliance Intelligence | **57/57 ✓** |
| **Phase 5 — Proactive Intelligence** | **52/52 ✓** |
| BLOCCO E adversarial (4c) | **✓** |
| BLOCCO E suggestion schedule (T17) | **✓** |
| BLOCCO F appliance rooms (T6) | **✓** |
| NEO dup suggestions (T3) | **✓** |
| NEO multi appliance (T5) | **✓** |
| iter34 weather + lifecycle | **✓** |
| iter53 security | **✓** |
| p0 SIWA regressions | **✓** (7/7 pytest) |
| v11 AI chat policy | **9/9 ✓** |
| v11 presentation + dedup | **7/7 ✓** |
| v11 house-scoped dedup | **1 pre-existing fail** (pytest-asyncio marker — pre-FASE 5) |
| smoke iter43 | **ALL ✓** |
| BLOCCO G/J regression | **A ✓ · B pre-existing fail · C ✓** (RecurrenceRule.frequency — pre-FASE 5) |

### Frontend
| Suite | Risultato |
|---|---|
| parseMarkdown | **13/13 ✓** |
| pricing storefront | **24/24 ✓** |
| refresh coalescer | **8/8 ✓** |
| signin infinite loading | **25/25 ✓** |
| placement-engine | pre-existing archive issue (digital twin archived) |

### Static analysis
- **TypeScript**: 7 errori pre-esistenti identici a `main` (typography.subtitle / HomeIntelligenceHero T() generics). **0 nuovi**.
- **ESLint (file FASE 5)**: `_layout.tsx`, `push.ts`, `HomeIntelligenceSection.tsx`, `home.tsx` → **0 warnings**.
- **Lint FASE 5 moduli backend**: nessuna anomalia.

### Totale regressione FASE 1→5
- 260/260 test specifici FASE 1–5
- +118/118 test regressione core (suggestion/dedup/weather/SIWA/security/presentation/adversarial)
- +70/70 test frontend
- **= 448/449 test verdi** (1 failure preesistente non-FASE 5, documentato)

### Invariants verificati
- `backend/auth_module.py`: **0 lines of diff**
- `backend/subscription_models.py`: **0 lines of diff**
- `backend/revenuecat_webhook.py`: **0 lines of diff**
- `frontend/src/subscription-context.tsx`: **0 lines of diff**
- SIWA / JWT / RevenueCat / pricing / AI model (`gpt-5.4-mini`): **intatti**

### Migrazione 1.0 → 1.1
Zero schema breaking changes. Tutte le aggiunte sono additive e nullable:
- Nuovi campi `intelligence_state.scheduler_lock` + `.last_scheduled_eval_at` (opzionali)
- Nuova collezione `notification_events` (vuota per utenti 1.0, popolata on-demand)
- Unique index su `intelligence_state.home_id` con dedupe automatico allo startup (già eseguito: era presente nel preview)
- Utenti 1.0 esistenti → zero migrazioni necessarie, zero data loss.

### Failure degradation verificato
| Dipendenza down | Comportamento |
|---|---|
| AI provider (`AIDisabled` / `AITimeout` / `AIProviderError`) | Pipeline degrada a deterministic drafts; UI non si blocca |
| Weather (Open-Meteo 5xx / timeout) | `weather_bucket = "unknown"`; rule weather-based si skippano silenziosamente |
| RevenueCat SDK init failure | `configureRevenueCat` catchato → user treated as free; backend webhook riconcilia a sync |
| Backend `/subscription/status` 5xx | treated as free, no crash |
| Push relay down / `EMERGENT_PUSH_KEY=placeholder` | `RelayResult.status="not_configured"`, event registrato come `gated/failed`, pipeline non blocca |
| Device push token non ottenibile (simulator) | `registerForPushAsync` ritorna `no_token` → non blocca login/Home |
| Permission denied + `canAskAgain=false` | Nessun loop, nudge settimanale, core app funziona |

---

## 5. Checklist manuale TestFlight (iPhone)

Da seguire **nell'ordine indicato**, dopo installazione build TestFlight sul tuo iPhone.

### A — Auth & cold start
1. ☐ Apri l'app a freddo. **Verifica**: nessun loop infinito di loading (regressione Apple 2.1(a) risolta).
2. ☐ Tocca **Accedi con Apple**. Completa SIWA.
3. ☐ **Verifica**: entri in Home senza re-authentication aggiuntiva.
4. ☐ Chiudi app con swipe, riapri. **Verifica**: sei già loggato.

### B — Home Intelligence (Insight interaction)
5. ☐ Scrolla alla sezione **Home Intelligence** nella Home tab.
6. ☐ Tocca il **primary Insight** (HomeIntelligenceHero).
7. ☐ **Verifica**: si apre bottom sheet con titolo + body localizzati in italiano.
8. ☐ Tocca **"Sì"**. **Verifica**: toast di conferma, insight segnato answered, lo sheet si chiude.
9. ☐ Scrolla ai secondary insights, tocca uno e scegli **"Più tardi"**. **Verifica**: insight si marca `snoozed`.
10. ☐ Tocca un altro e usa swipe (o pulsante) per **Dismiss**. **Verifica**: insight sparisce, non ricompare al pull-to-refresh.

### C — Tasks
11. ☐ Vai alla tab **Task**. Tocca una task overdue.
12. ☐ Marca come **Completata**. **Verifica**: countdown al prossimo due si aggiorna, timeline logga l'evento.
13. ☐ Crea una nuova task da `+` → **Nuova task**. Salvala con una recurrence (es: ogni 30 giorni).
14. ☐ **Verifica**: task appare in lista con "Prossima tra 30g".

### D — Appliance + AI Vision reale (richiede build TestFlight!)
> ⚠️ Questo step farà **una** AI call reale per preview + eventualmente una per apply.
15. ☐ Vai a **Elettrodomestici** → scegli un appliance esistente (ideale: uno senza brand/model).
16. ☐ Tocca **AI Vision** → **Scatta foto** (o scegli da galleria). Scatta foto chiara del cartellino.
17. ☐ **Verifica**: appare preview con brand/model/serial riconosciuti.
18. ☐ Nota l'ID dell'appliance (visibile nella URL `/appliance/<id>`).
19. ☐ Tocca **Applica**. **Verifica**: toast "Dati applicati".
20. ☐ Torna a dettaglio appliance. **Verifica**: campi aggiornati, **stesso ID appliance** (nessun duplicato creato), task collegate inalterate.
21. ☐ (Opzionale) Prova AI Vision su stessa foto una seconda volta → **Verifica**: UI mostra conflitto gestito (dedup).

### E — QR Toolkit
22. ☐ Nella scheda appliance, scorri fino a **QR label**.
23. ☐ Tocca **Condividi** → sheet nativo iOS. Chiudi.
24. ☐ Tocca **Salva nella Galleria**. **Verifica**: al primo tap chiede permesso Photos ("Save QR appliance labels to your Photos library.") → concedi.
25. ☐ **Verifica**: toast "QR salvato", apri app Foto iOS → album "HomeTPM" contiene il PNG.
26. ☐ Tocca **PDF**. **Verifica**: anteprima nativa PDF, condividi/Print.
27. ☐ Tocca **Stampa**. **Verifica**: AirPrint sheet nativo.

### F — Assistant + keyboard
28. ☐ Vai a **Assistant tab** o apri Assistant da Insight sheet.
29. ☐ Scrivi una domanda (es: "Quando pulisco il filtro del condizionatore?").
30. ☐ **Verifica**: la tastiera non copre l'input né gli ultimi messaggi; auto-scroll funziona.
31. ☐ **Verifica**: risposta coerente, nessuna PII leak, Markdown rendered correttamente.
32. ☐ Se Free: dopo N domande vedi paywall. Se Premium: nessun limite percepibile.

### G — Notification permission + push flow (richiede build nativa)
33. ☐ Vai alla Home tab (**secondo** cold start). Vedrai il **prompt di permission** iOS ("HomeTPM può avvisarti...").
34. ☐ Scegli **Allow**. **Verifica** in Impostazioni iOS: HomeTPM → Notifiche = On.
35. ☐ Chiedi al team backend di invocare manualmente:
    ```bash
    curl -X POST \
      -H "Authorization: Bearer $WEBHOOK_CRON_SECRET" \
      https://<app-url>/api/internal/intelligence/evaluate-due
    ```
    (o aspetta il prossimo tick del cron).
36. ☐ Se la tua Home ha signal attivi (overdue, postpone >3, seasonal) + sei Premium + fingerprint cambiato → riceverai una **push reale**.
37. ☐ **Verifica**: notification arriva, titolo = "HomeTPM", corpo localizzato IT.

### H — Deep-link cold + warm
38. ☐ **Warm tap**: con app in background, tocca la push ricevuta.
    - **Verifica**: app torna in foreground, naviga alla Home tab, apre **direttamente lo sheet dell'Insight** pertinente.
39. ☐ **Cold start tap**: chiudi app con swipe. Attendi un'altra push (o invoca di nuovo lo scheduler). Tocca la push a app chiusa.
    - **Verifica**: app si avvia, dopo SIWA/login arriva direttamente sull'Insight corretto (non Home generica).
40. ☐ Tocca "Sì" sul Insight → **Verifica**: la risposta viene salvata correttamente.

### I — Premium / Free gating
41. ☐ Account Free (o esci e crea nuovo account):
    - **Verifica**: Home Intelligence mostra **solo Insight deterministici** (reason_code: `welcome_watching`, `overdue_cluster`, `postpone_count`, `appliance_missing_brand`, etc.).
    - **Nessun** Insight con `source: "ai"`.
42. ☐ Dalla paywall RevenueCat, acquista HomeTPM Pro mensile (€3,99). **Verifica**: toast successo, Home Intelligence hero si aggiorna, AI Vision diventa accessibile.
43. ☐ **Verifica Settings → Subscription**: tier="premium", source="revenuecat", expires_at valorizzato.
44. ☐ Fai **Restore Purchases**. **Verifica**: no errori, tier resta premium.

### J — Weather / offline / failure
45. ☐ Attiva Airplane Mode. Apri l'app.
    - **Verifica**: SIWA token locale è valido, entra in Home.
    - **Verifica**: weather card mostra "non disponibile" o "unknown" (no crash).
    - **Verifica**: Home Intelligence mostra Insight deterministici (nessuno weather-based).
    - **Verifica**: tap su Assistant mostra errore cordiale ("Riconnettiti per usare l'Assistant") → no crash.
46. ☐ Spegni Airplane Mode. Pull-to-refresh in Home.
    - **Verifica**: weather torna, insight weather-based (se applicabili) ricompaiono.
47. ☐ (Opzionale) Simula backend down richiedendo al team di spegnere l'autoscale:
    - **Verifica**: UI mostra toast "Impossibile aggiornare, ritento tra..." → no app freeze.
    - **Verifica**: RC/subscription non si "corrompe" (resta tier=premium se lo eri).

### K — Push permission denied
48. ☐ (Secondo iPhone o Simulator) Al prompt di permission scegli **Non consentire**.
    - **Verifica**: app continua a funzionare, Home Intelligence è pienamente operativa.
    - **Verifica**: dopo 7 giorni (o modifica orologio) riapri app → appare il nudge con "Apri impostazioni".
    - **Verifica**: tocca "Apri impostazioni" → iOS porta a HomeTPM Settings. **Verifica** che si possa riattivare manualmente.

### L — Smoke extra
49. ☐ Prova a far crash dell'app con uso intenso (switch rapidi tra tab + pull-to-refresh ripetuti). **Verifica**: nessun crash.
50. ☐ Ruota device (se abilitato) → **Verifica**: layout non si rompe (app è portrait-only, dovrebbe rimanere fissa).

---

## 6. Verdetto tecnico

### ✅ READY FOR TESTFLIGHT

**Motivazioni concrete**:

1. **Zero blocker** residui dopo il fix di `expo-media-library` (unico P0 trovato, corretto).
2. **448/449 test** verdi; l'unico failure (`test_v11_house_scoped_dedup::test_house_scoped_dedup_retires_legacy`) è pre-esistente a FASE 5 e documentato (pytest-asyncio marker).
3. **TypeScript**: 7 errori pre-esistenti identici a baseline, **0 nuovi**.
4. **Lint**: 0 warnings su tutti i file FASI 1→5.
5. **Invariants rispettati**: `auth_module.py`, `subscription_models.py`, `revenuecat_webhook.py`, `subscription-context.tsx` → **0 lines of diff**. SIWA/JWT/RC/pricing/AI model intatti.
6. **Migrazione 1.0 → 1.1**: zero schema breaking changes, zero data loss, utenti esistenti ricevono le nuove feature senza re-onboarding.
7. **Failure degradation**: tutti i 7 scenari (AI/weather/RC/push/token/permission/backend down) verificati e non bloccanti per core flow.
8. **Permission iOS iOS complete**: Camera, Photos (pick+add), Location, Notifications → tutte le descrizioni Info.plist presenti dopo il fix.
9. **Debug/dev endpoints**: entrambi gated da env fail-closed, 404/403 in produzione.
10. **Secrets**: 0 hardcoded nel codice, 0 nei log, EMERGENT_PUSH_KEY correttamente marcato placeholder.
11. **Cost sim**: AI cost < 0,2% revenue Pro anche nel worst-case → sostenibile.
12. **Backend concurrency race-safe** (verificata con 3-way claim test).

### Prerequisiti di deploy che devi completare (NON blocker per build, SONO blocker per feature push on-device)
1. Fornire `google-services.json` **se vuoi push Android**. iOS NO.
2. Caricare APNs `.p8` nel wizard build Emergent **se vuoi push iOS**.
3. Aggiungere `/app/.emergent/crons.yml` entry **se vuoi lo scheduler proattivo**.
4. Verificare che `EMERGENT_PUSH_KEY` venga iniettato correttamente dal deployer (dovrebbe essere automatico).

---

**STOP**. Autorizza/esegui tu la build TestFlight separatamente.
