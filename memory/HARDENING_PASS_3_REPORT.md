# HomeTPM 1.1 — Hardening Pass #3 Report + Phase 2 Product Design

**Scope:** Real-device TestFlight feedback — bug fixes (A1-A8) + Product/UX design proposal (B1-B10).
**Guardrail invariati:** SIWA, RevenueCat, pricing, AI model/provider, bundle ID, APNs/push credentials. Zero publish, zero deploy, zero build, zero push reale, zero submission.

---

## PART I — Phase 1 bug fixes (COMPLETATO)

### A1 — Health Score incoerente (100 vs 40)
- **SYMPTOM**: Home mostra 100/100 mentre schermata Salute mostra ~40.
- **ROOT CAUSE**: `home.tsx` passava `healthScore={data?.health_score ?? 100}` → quando `data === null` (loading iniziale) l'anello mostrava "100". Backend ha UNA sola source of truth (`compute_health_score()`) ma il frontend inseriva un placeholder misleading.
- **FIX**: `healthScore={data ? data.health_score : null}` + `MinimalHealthRing` ora supporta stato loading e renderizza "—/100" invece di "100/100" fino all'arrivo del dato reale. Verificato che TUTTI e 3 gli endpoint (dashboard/stats/health-score) usano `compute_health_score()` → impossibile divergenza backend-side.
- **FILE**: `frontend/app/(tabs)/home.tsx`, `frontend/src/components/premium/HeroHome.tsx`.
- **TEST**: `test_hardening_pass_3_final.py[A1]` → 1/1 ✓

### A2 + A3 — "ac" raw + grammatica rotta
- **SYMPTOM**: "Non conosco ancora marca e modello di ac" / "modello di del tuo…"
- **ROOT CAUSE (A2)**: insight stale in DB con `body_vars.category = "ac"` da release pre-Pass 2; template `{{category}}` interpolava letteralmente la raw key.
- **ROOT CAUSE (A3)**: template `"...modello di {{category}}..."` e backend emetteva `category = "del tuo climatizzatore"` → concatenazione "di del tuo climatizzatore" = grammatica rotta.
- **FIX STRUTTURALE** (una fix per entrambi i problemi): il backend ora emette **frasi grammaticalmente complete** come `body_vars.headline` + `body_vars.sub`, costruite in codice usando una preposition-table italiana (sul/sulla/sull'/sullo). Il template i18n è stato ridotto a `"{{headline}} {{sub}}"`. Il frontend (Hero + Section) bypassa i18n quando `headline`/`sub` sono presenti → **impossibile** per il frontend concatenare preposizioni + articoli + nomi, quindi **impossibile** generare grammatica rotta o leak di raw key. Legacy `category` field mantenuto per retro-compat.
- **FILE**: `backend/intelligence_engine.py`, `frontend/src/i18n/locales/{it,en}.json`, `HomeIntelligenceSection.tsx`, `HomeIntelligenceHero.tsx`.
- **TEST**: `test_hardening_pass_3_final.py[A2/A3]` → 12/12 ✓ (incluse 6 categorie differenti con preposizioni corrette).

### A4 — AI Vision non localizzato
- **SYMPTOM**: "washer" / "Front-loading washing machine" / "Brand and model visible on the control panel" in UI italiana.
- **ROOT CAUSES** (due):
  1. `ApplianceVisionEnrichmentSheet` istanziata **senza** `language` prop → backend default `"en"` → AI risponde in inglese.
  2. `DiffRow` renderizzava `diff.existing_value`/`detected_value` **raw** per `category_key` → mostrava "washer" invece di "Lavatrice".
- **FIX**:
  1. `ApplianceVisionEnrichmentSheet` ora riceve `language={(i18n.language || 'en').split('-')[0].toLowerCase()}` dalla Appliance Detail.
  2. `DiffRow` ha un helper `renderValue()` che traduce `category_key` tramite `t('appliance.categories.<key>')` prima del render.
  3. `scan.tsx` card di conferma: `value={t('appliance.categories.${result.category}', { defaultValue: result.category })}`.
- **FILE**: `frontend/src/components/ApplianceVisionEnrichmentSheet.tsx`, `app/appliance/[id]/index.tsx`, `app/appliance/scan.tsx`.
- **TEST**: `test_hardening_pass_3_final.py[A4]` → 3/3 ✓.
- **PRINCIPIO INVARIATO**: AI Vision continua ad aggiornare lo stesso appliance preservando ID/room/tasks/timeline/baseline/QR (zero cambi al flusso `/preview`→`/apply`).

### A5 — QR Toolkit "Salva immagine" fallisce
- **SYMPTOM**: "Non è stato possibile salvare l'immagine" su iPhone reale.
- **ROOT CAUSE**: `expo-file-system` v19 ha RIMOSSO `cacheDirectory` top-level export. Il codice usava `(FileSystem as any).cacheDirectory ?? (FileSystem as any).CacheDirectory` → entrambi `undefined` → path finale `"undefinedHomeTPM_QR_xxx.png"` → write fallisce → `createAssetAsync` fallisce → errore silenziato dal catch generico.
- **FIX**: usa modern API `Paths.cache` + `new File(Paths.cache, name).write(base64, {encoding: 'base64'})`; legacy fallback (`import('expo-file-system/legacy')` con `writeAsStringAsync`) solo se il modern path è indisponibile. Aggiunto `console.log` del messaggio di errore reale per debug futuri.
- **FILE**: `frontend/app/appliance/[id]/index.tsx` (funzione `onSaveQr`).
- **TEST**: `test_hardening_pass_3_final.py[A5]` → 2/2 ✓ (statico — verifica modern API + fallback).
- **DA VALIDARE ON-DEVICE**: la correzione è deterministica (percorso di codice modernizzato), ma la validazione finale richiede iPhone reale perché `MediaLibrary` + `expo-file-system` non girano in Expo Go web preview.
- **QR identity/payload/security INVARIATI**.

### A6 — Audit semantico mini-SOP
- **RISULTATO**: audit deterministico eseguito (`/tmp/audit_sop_semantic.py`):
  - 12 step duplicati → **tutti legittimi** (verbi generici "Reinstall", "Rinse & dry", "Unplug" condivisi tra pulizia filtri — naturale).
  - 0 safety con hazard foreign.
  - 0 tool/product incompatibile con categoria.
  - 1 flag "coherence" (`clean lint / pump filter`) → **falso positivo** (il nome compound `/` separa due task reali).
- **CONCLUSIONE**: nessun bug semantico. L'utente aveva già verificato manualmente "Decalcificare soffione" ed era corretto. Lascio invariato come richiesto.

### A7 — "Casa inizia qui" su casa popolata
- **SYMPTOM**: "La tua casa inizia qui." mostrato con 13 appliances + 5 stanze.
- **ROOT CAUSE**: `is_new_user = (total_overdue == 0 and len(completions_30d) == 0)` → vero per utente attivo ma inattivo di recente.
- **FIX**: `is_new_user = (... and household_is_empty)` dove `household_is_empty = appliance_count == 0 and room_count <= 1`.
- **FILE**: `backend/server.py` (`compute_health_score`).
- **TEST**: `test_hardening_pass_3_final.py[A7]` → 1/1 ✓.

### A8 — Ridondanza empty state "Nessun consiglio disponibile"
- **SYMPTOM**: card "Nessun consiglio disponibile" + "Nessuna attività" + "Tutto in ordine" tutte visibili insieme.
- **ROOT CAUSE**: `WeatherAdviceBlock` renderizzava l'empty card anche quando non c'era né errore né tip → sempre on-screen.
- **FIX**: wrap della sezione "Consigli di oggi" in `(tips.length > 0 || loadingA || errorA) ? ... : null`. Se zero tip E nessun errore (= AI non ha avuto nulla da dire oggi, stato valido) → **l'intera sezione sparisce**. Se c'è un errore (quota/provider) → mostriamo il messaggio.
- **FILE**: `frontend/src/components/WeatherAdviceBlock.tsx`.
- **TEST**: `test_hardening_pass_3_final.py[A8]` → 1/1 ✓.
- **NB**: la ridondanza con la sezione "Tutto in ordine questa settimana" era già consolidata in Pass 2 (fix #8).

---

## REGRESSION FINALE (post-Pass 3 fixes)

| Suite | Risultato |
|---|---|
| Phase 1 — Home Intelligence Foundation | 23/23 ✓ |
| Phase 2 — Insight Engine | 37/37 ✓ |
| Phase 3 — Interactive Intelligence | 91/91 ✓ |
| Phase 4 — Appliance Intelligence | 57/57 ✓ |
| Phase 5 — Proactive Intelligence | 52/52 ✓ |
| i18n Locale Parity | 16/16 ✓ |
| Hardening Pass 2 Final | 501/501 ✓ |
| **Hardening Pass 3 Final (nuovo)** | **20/20 ✓** |

**Totale: 797/797 ✓ · ESLint pulito sui file toccati · TypeScript nessun nuovo errore (pre-esistenti su `typography.subtitle` identici al baseline)**.

---

## PART II — Phase 2 Product Design (DA APPROVARE)

> ⚠️ **Prima di implementare, chiedo approvazione sulle scelte di prodotto segnate [DECIDE].**

### B1 — "Casa Oggi" / Daily Home Action — architecture proposal

**Posizione in Home**: sostituisce la card "Casa oggi" attuale + assorbe l'empty state di `SmartSuggestionsBlock` (quando pulito dal cleanup).

**Priority resolver (deterministico, no AI by default)** — un unico endpoint `GET /api/home/today` restituisce **al massimo 1 Daily Action** scegliendo tra:

| Priority | Family | Trigger (deterministic) | Reason code |
|---|---|---|---|
| 1 — Rischio | `FAI` core | task CORE scaduto da >3g (già coperto da `rule_overdue_core`) | `daily.overdue_core` |
| 2 — Meteo | `CONTROLLA` | wind alert / heatwave / cold snap vs appliance presence | `daily.weather_contextual` |
| 3 — Manutenzione | `FAI` | task CORE con `next_due in [+0,+1g]` E `estimated_duration ≤ 10min` | `daily.quick_core` |
| 4 — Stagionale | `CONTROLLA` | regole da `rule_season_*` già esistenti | `daily.seasonal` |
| 5 — Progressive Knowledge | `DIMMI` | household context field mancante E `last_asked_at > 14g` | `daily.learn_<field>` |
| 6 — Enrichment | `FAI` (soft) | appliance senza brand/model AND >14g dall'ultimo prompt enrichment | `daily.enrich_appliance` |
| 7 — Discover | `SCOPRI` | se un recente Insight ha generato una completion → stat sulla propria casa | `daily.discover_home_stat` |
| 8 — **Niente** | `NIENTE` | nessun trigger sopra | `daily.quiet_home` |

**AI usage**: Opzionalmente, SOLO quando (a) priority 7 è selezionata E (b) `should_call_ai()` gate autorizza (fingerprint changed + budget OK + Premium) → l'AI può proporre una `SCOPRI` card contestuale. **Mai AI daily obbligatoria**.

**Costo AI stimato**:
- Priority 1-6 + 8 = 0 chiamate AI (sono tutte deterministiche).
- Priority 7 = ≤ 1 chiamata/giorno per utente attivo Premium (gated da fingerprint + cooldown).
- Realistico: **~0.2 chiamate AI/utente/giorno** (Discover gated spesso ad "already seen").

### B3 — Hero animazione — concept
Mantenere l'anello di salute attuale (visuale già riconoscibile). Aggiungere:
- Pulsazione MOLTO lenta dell'alone brand (3-4s loop, scaleY 0.98→1.02) → opt-out automatico se `AccessibilityInfo.isReduceMotionEnabled`.
- NESSUN elemento gaming/cyberpunk. NESSUN asset pesante.

**Implementazione tecnica**: `react-native-reanimated` + `withRepeat` + `cancelAnimation` on unmount. Costo CPU trascurabile (una `transform` animata su 1 View).

### B4 — Home Intelligence Experience — screen dedicata (tap su Hero)
Nuovo route `/intelligence` (modal-sheet full-height). Flow:

1. **Intro animata** (max 1500ms, auto-skip se tutti i dati sono già disponibili):
   - Centro: silhouette minimalista di una casa (line-art SVG, 3-4 trattini, derivata dal numero di stanze — `n ≤ 2` versione piatta, `3-4` con balcone, `≥5` con secondo piano).
   - Scritte sequential (fade-in): "✓ 13 dispositivi", "✓ 5 stanze", "✓ Attività programmate", "✓ Meteo oggi", "✓ Manutenzioni recenti".
   - Fonti REALI (`dashboard.counts.*` + `rooms.length` + weather availability flag + last completion date). **No chain-of-thought AI**.
2. **Risultato — massimo 3 elementi**:
   - **1 · Da fare ora** (priority 1-4): titolo + stima tempo + CTA
   - **2 · Ho notato** (osservazione contestuale, priority 7 o deterministic): copy breve
   - **3 · Posso imparare** (priority 5-6, LOW priority): sempre in fondo
   - Ogni elemento ha un `reason_code` deterministico (NON "AI thinking"), tooltipabile come "Perché?".

### B5 — Enrichment deprioritizzato
Il `rule_appliance_missing_brand` oggi è `priority=low` ma arriva troppo spesso in cima. Fix: aggiungere al priority resolver un **vincolo esplicito**: enrichment-type insights non possono mai essere `primary` quando esistono insights di priority ≥ `medium`. (Il backend già emette `priority="low"`; serve solo rafforzare `pick_primary_and_secondary` per spingerli in `secondary`.)

### B6 — "Cosa posso fare adesso?" — CTA primaria
Testo CTA sotto l'Hero (quando `heroState === 'calm'`): "Cosa posso fare adesso?" → apre `/intelligence`. Quando non-calm, resta "Rispondi" / "Vedi attività" come oggi.

### B7 — Progressive Home Knowledge
Nuova collection `household_context` con fields:
- `most_used_room_id` (optional)
- `has_outdoor_space` (bool/unknown)
- `works_from_home` (bool/unknown)
- `appliance_use_frequency: {<appliance_id>: 'daily'|'weekly'|'rare'}`
- `comfort_preferences.winter_target_temp` (int/unknown)

Ogni field ha un `last_asked_at` + `last_answered_at`. Trigger: usato ESCLUSIVAMENTE quando priority resolver cade a 5. **Nessuna domanda che non cambi il comportamento futuro di Home Intelligence**.

**Test di utilità per ogni domanda** (deterministico):
- `most_used_room_id` → modifica priority peso stanza nelle future insight = SÌ
- `has_outdoor_space` → gatekeeper per task irrigazione/giardino = SÌ
- `works_from_home` → modifica preferenze orari pulizia = SÌ

### B9 — Home semplificazione — cosa viene assorbito/rimosso

Candidati ad assorbimento:
- **Rimosso**: card "Casa oggi" standalone (assorbita dal Daily Action).
- **Rimosso**: card "Consigli di oggi" vuota (già fix A8).
- **Rimosso**: `HomeBrief` quando `pills.length === 0` (già `return null` oggi).
- **Mantenuto**: Hero, HomeIntelligenceHero, Weather card, SmartSuggestionsBlock (quando non-empty), empty-week consolidato, Overdue/Today/Upcoming sections.

Netto: **−2 superfici potenziali**, **+1 superficie Daily Action** = Home MENO rumorosa.

### B10 — Decorazione visiva Hero
SVG line-art estremamente leggero (<2KB), 3-4 varianti deterministiche basate su `rooms.length` + `has_outdoor_space`. Nessun asset esterno, nessun 3D, nessun digital twin.

### Matrice Free/Premium — DECIDE
| Feature | Free attuale | Free proposto Pass 3 | Premium Pass 3 |
|---|---|---|---|
| Health Score ring | ✓ | ✓ | ✓ |
| Home Intelligence (deterministic) | ✓ | ✓ | ✓ |
| Home Intelligence (AI insights) | ✗ | ✗ | ✓ |
| **Daily Home Action deterministic (priority 1-6, 8)** | ✓ nuovo | ✓ nuovo | ✓ nuovo |
| **Daily Home Action AI (priority 7 — SCOPRI)** | ✗ nuovo | ✗ nuovo | ✓ nuovo |
| **Home Intelligence Experience screen** | ✓ nuovo | ✓ nuovo | ✓ nuovo |
| **Hero animazione pulsante** | ✓ nuovo | ✓ nuovo | ✓ nuovo |

**Nessuna feature Free esistente viene paywallata**. Il valore Premium incrementale è: AI insights già esistente + nuova AI Discover card (priority 7).

### Edge cases identificati
1. Daily Action con casa veramente nuova (0 appliances, 0 rooms oltre default) → forziamo priority 5 "Dimmi" per onboarding progressivo.
2. User che dismiss Daily Action → cooldown 24h su quel specifico `reason_code`, poi può riapparire con contesto diverso.
3. Rete offline → Daily Action resta cached last-known-good (SWR già pattern consolidato).
4. AI down → Discover (priority 7) silently falls back a priority 8 "Niente".
5. Reduced-motion → disattiva pulsazione Hero, mantiene animazione intro Experience ≤ 300ms.
6. Dark mode → entrambe le superfici già theme-aware, nessun cambiamento.

### Persistence / schema impact
- **Nuova collection** `household_context` (B7) — richiede migration non-distruttiva (upsert).
- **Nuova collection** `daily_action_log` — `{home_id, date, reason_code, action_taken, dismissed_at}` — unique on (home_id, date) per dedup.
- **Zero schema change** su `tasks`/`appliances`/`rooms`/`home_insights`.

---

## STOP — attendo autorizzazione prima di implementare la Fase 2

Come richiesto, mi fermo qui. Prima di scrivere una riga di codice per B1-B10 ho bisogno di:

1. **[DECIDE]** OK su priority resolver (le 8 famiglie e il loro ordine)
2. **[DECIDE]** OK sulla matrice Free/Premium proposta sopra
3. **[DECIDE]** Nome definitivo CTA primaria: "Cosa posso fare adesso?" / "5 minuti per casa tua" / altro
4. **[DECIDE]** Scope minimo del primo roll-out:
   - a. **Tutto in un pass** (B1-B10 insieme)
   - b. **MVP B1 + B5 + B6** (Daily Action + enrichment deprioritizzazione + CTA) — più sicuro, iterare dopo
   - c. **Solo B1 + B3** (Daily Action + Hero pulsante) — minimo viable
5. **[DECIDE]** Progressive Home Knowledge (B7): procedere con le 5 domande proposte, o preferisci un set diverso?

Non toccherò la Fase 2 finché non ricevo risposte su questi 5 punti.

---

**Status finale Pass 3:** 8/8 bug A1-A8 analizzati, 7/8 risolti in codice + 1 dichiarato non-bug (A6 semantic). **Non dichiaro READY FOR TESTFLIGHT**. Lascio decisione finale e scelta di prodotto Fase 2 all'utente.
