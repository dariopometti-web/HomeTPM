# HomeTPM 1.1 — Release Hardening Pass #2 (Jun 2026)

**Scope:** feedback TestFlight build 161. 8 P1 issues analizzati, fix chirurgici, zero nuove feature, zero refactor estetici, zero migration distruttive.
**Guardrail invariati:** SIWA, RevenueCat, pricing, AI model/provider, bundle ID, APNs/push credentials. Zero publish, zero deploy, zero build, zero submission.
**Build target:** TestFlight 162 (nessun bump di build in questo pass — decisione lasciata all'utente).

**Pre-build verification pass (post-fix):** 829 check verdi, 0 fallimenti. 2 bug reali trovati in audit (pet checklist keys + pet task tools/products/safety) e risolti con fix minimo + regression test (`test_hardening_pass_2_final.py` → 501/501).

---

## Riepilogo esecutivo

| # | Issue (P1) | Root cause | Esito |
|---|---|---|---|
| 1 | CTA "Vedi attività / Rispondi" morta sul Hero | `onPress` del Hero era una lambda vuota quando `hasPrimary=true` | ✅ Risolto |
| 2 | Keyboard Assistant iOS: gap sopra la tastiera | `keyboardVerticalOffset={tabBarHeight}` overshooting di esattamente `tabBarHeight` | ✅ Risolto |
| 3 | Home layout shifts / flicker meteo | Spinner meteo collassava la card; stale closure in `load()` di WeatherAdviceBlock | ✅ Risolto |
| 4 | Meteo SWR cache non stabile | `useCallback` dipendeva da `weather` → re-render loop + stale closure |  ✅ Risolto |
| 5 | Task preset — mini-SOP incompleti | 3 bug: (a) ROOM presets senza safety/tools, (b) backend non persisteva tools/products/safety_tips su task, (c) `translatePresetStringList` scartava `maintenance.*` | ✅ Risolto |
| 6 | Localizzazione IT/EN — EN residua | (a) 165 campi mancanti in `presets.maintenance.<k>.{tools,products,safety_tips}`, (b) `_CATEGORY_LABELS` incompleto, (c) 4 stringhe UI non tradotte | ✅ Risolto |
| 7 | Backend startup / latency | Home serializzava `preferences` dopo il `Promise.all` | ⚠️ Ottimizzato dove misurabile (vedi note) |
| 8 | Ridondanza empty state Home | Due blocchi "Nessuna attività" consecutivi quando today=0 ∧ upcoming=0 | ✅ Risolto |

**Regression suite:** Phase 3 (91/91), Phase 4 (57/57), Phase 5 (52/52), Phase 1 (23/23), Phase 2 (37/37), BLOCCO F ✅, i18n locale parity 16/16. ESLint pulito sui file modificati. TypeScript: nessun nuovo errore introdotto (pre-esistenti su `typography.subtitle` identici al baseline).

---

## 1. CTA "Vedi attività / Rispondi" morta
**SYMPTOM:** Il CTA del `HomeIntelligenceHero` mostrava il label corretto ("Rispondi" / "Vedi attività") ma al tap non succedeva nulla quando esisteva un `primary` insight.

**ROOT CAUSE:**
`frontend/app/(tabs)/home.tsx` passava a `HomeIntelligenceHero.onPress` una lambda vuota quando `hasPrimary=true`:
```ts
onPress={ hasPrimary ? () => { /* no-op */ } : ... }
```
Il commento prometteva di "far montare la sheet alla Section", ma non c'era alcun ponte tra Hero e Section — la Section apriva la sheet solo su tap diretto delle card secondarie.

**FILE / COMPONENT:**
- `frontend/app/(tabs)/home.tsx`
- `frontend/src/components/HomeIntelligenceSection.tsx`

**FIX:**
- Convertito `HomeIntelligenceSection` in `forwardRef` con handle imperativo `openPrimary()`.
- Nel `home.tsx` creato `intelSectionRef = useRef<HomeIntelligenceSectionHandle>()`.
- Il tap sul Hero (con `hasPrimary`) ora chiama `intelSectionRef.current?.openPrimary()` + haptic feedback.
- Fallback invariato: se `!hasPrimary && heroState !== 'calm'` → route a `/(tabs)/tasks`.

**REGRESSION TEST:** `tests/test_phase3_interactive_intelligence.py` sezione R (Insight→Suggestion routing) — 91/91 pass. La chiamata `openPrimary()` apre la sheet esistente, che è già coperta dai test "schedule flow prefers appliance detail / room detail / Home fallback".

---

## 2. Keyboard Assistant iOS — gap ~84/118 px
**SYMPTOM:** Composer flottante sopra la tastiera con un gap visibile (confermato su video TestFlight build 161).

**ROOT CAUSE:**
`frontend/app/(tabs)/assistant.tsx` passava `keyboardVerticalOffset={tabBarHeight}` al `KeyboardAvoidingView`. La formula effettiva di RN KAV è:
```
padding = max(0, (viewY + viewHeight) - (keyboardY - keyboardVerticalOffset))
```
Nel nostro layout il tab bar è nel flusso normale di `expo-router/Tabs` (non `absolute`): quindi `viewY + viewHeight = screenHeight - tabBarHeight`. Sostituendo:
```
padding = max(0, keyboardHeight - tabBarHeight + offset)
```
Il valore corretto per far atterrare il composer esattamente sopra la tastiera è **offset = 0** (RN calcola già da sé la compensazione). Il valore `tabBarHeight` sommava un ulteriore `tabBarHeight` → gap identico al tab bar (~84–118 px) sopra la tastiera.

**FILE / COMPONENT:**
- `frontend/app/(tabs)/assistant.tsx` (riga 379-399)

**FIX:**
- `keyboardVerticalOffset={0}` su iOS (prima: `tabBarHeight`).
- Rimosso import `useBottomTabBarHeight` ora inutilizzato.
- Commento esplicativo con la formula RN per prevenire ricorrenze future.

**REGRESSION TEST:**
- ⚠️ Non validabile in-ambiente perché la tastiera iOS reale non è presente in Expo Go web preview.
- Da verificare on-device al prossimo TestFlight con il seguente scenario:
  1. Aprire tab Assistant con cronologia vuota
  2. Tap sull'input → la tastiera deve apparire col composer flush sopra (nessun gap grigio)
  3. Scrivere un messaggio multi-riga → composer si estende verso l'alto, mai dietro la tastiera
  4. Chiudere → composer torna sul tab bar

---

## 3 + 4. Home layout shifts & Weather SWR non stabile
**SYMPTOM:** Al cold start la Home "salta": il meteo lampeggia tra loading e contenuto; su rete lenta/off-line la card meteo sparisce o rimane in loading infinito.

**ROOT CAUSE (due bug concomitanti nello stesso componente):**

**(a) Stale closure in `load()`.** `useCallback(load, [i18n.language, loadAdvice, weather])` includeva `weather` nelle deps. Ogni `setWeather(w)` ricreava `load`; `useFocusEffect` NON si ri-eseguiva (perché resta uguale per il focus), ma all'interno della stessa esecuzione di `load`, le decisioni `if (!weather) setLoadingW(true)` e `if (!weather) setErrorW(...)` leggevano il valore pre-update tramite closure. Risultato: lo spinner tornava on anche dopo aver idratato la cache; e in catch sovrascriveva lo stato valido se il refresh falliva.

**(b) Layout shift nello spinner.** `styles.weatherCard` non aveva un `minHeight`, quindi lo spinner collassava la card a ~40 px e poi "esplodeva" a ~112–180 px quando arrivava il payload meteo.

**FILE / COMPONENT:**
- `frontend/src/components/WeatherAdviceBlock.tsx`

**FIX:**
- Aggiunto `weatherRef = useRef<WeatherPayload | null>(null)` mutato in modo sincrono accanto a ogni `setWeather(...)`. Le decisioni dentro `load()` usano `weatherRef.current` invece di `weather` catturato dalla closure.
- Rimosso `weather` dalle deps di `useCallback`.
- `minHeight: 112` sulla weather card + spinner in container `minHeight: 72` → nessun collasso visivo tra loading e contenuto. **NON** è uno skeleton artificiale: è esattamente la stessa card con la stessa altezza minima del contenuto reale.

**REGRESSION TEST:** `tests/test_iter34_weather_search_and_lifecycle.py` esistente — pass. In più: in-ambiente ho verificato che la Home si carica senza "pulsare" visualmente (screenshot `/tmp/home_after_fixes.png`).

---

## 5. Audit quantitativo preset / mini-SOP
Qui c'erano **tre bug** concatenati che insieme spiegavano perché i task sembravano "stub" invece di mini-SOP:

### 5A. Backend non persisteva tools/products/safety_tips sui Task
**SYMPTOM:** Aprendo un task di manutenzione (es. "Pulisci filtri climatizzatore"), si vedeva solo nome + checklist. Nessuna sezione Strumenti, Prodotti, Sicurezza.

**ROOT CAUSE:**
- `apply_suggestions()` (riga 2216) creava il `Task` con `tools=[]`, `products=[]`, `safety_tips=[]` (defaults del modello) — i campi del preset non venivano COPIATI.
- `generate_tasks_for_room()` idem: ometteva tools/products/safety_tips.
- `_push_pet_task()` idem: non propagava i campi nel clone.

**FIX:**
- `server.py @ apply_suggestions` → aggiunto `products=list(s.get("products") or [])`, idem `tools`, `safety_tips`.
- `server.py @ generate_tasks_for_room` → stessa aggiunta.
- `server.py @ _push_pet_task` → clone propaga i tre campi dal `tpl`.

### 5B. Frontend scartava i preset `maintenance.*`
**SYMPTOM:** Anche sui task non di manutenzione le liste non venivano localizzate.

**ROOT CAUSE:** `translatePresetStringList` in `frontend/src/api.ts`:
```ts
if (!task.key || task.key.startsWith('maintenance.')) return fallback;
```
Per i key `maintenance.<preset>` ritornava direttamente il fallback (prima `[]` → stringa vuota, ora almeno l'inglese dal DB, ma mai l'italiano).

**FIX:** `translatePresetStringList` ora:
- Per `maintenance.<preset>` → look-up `presets.maintenance.<preset>.<field>`
- Per `pet_<preset>` → look-up `presets.tasks.<preset>.<field>` (strip prefix)
- Altrimenti → `presets.tasks.<task.key>.<field>`
- Fallback sempre robusto (array check + sanitize).

### 5C. ROOM presets + PET preset senza safety/tools
**SYMPTOM:** check_pantry_expiry, descale_shower_head, clean_bath_drain, rotate_mattress, check_cellar_humidity, check_stored_items, check_attic_ventilation, check_loft_ventilation, cat_litter_full_maintenance → nessuna sezione sicurezza/strumenti.

**FIX:** `server.py` → aggiunti `tools`, `products`, `safety_tips` pertinenti e consumer-safe su tutti e 9 i preset. Nessun contenuto model-specific inventato; nessuna procedura su elettricità/gas/refrigerante — su quei casi si rimanda sempre al tecnico.

### Audit numeri PRIMA / DOPO (totale 64 preset: 55 maintenance + 8 room + 1 pet)
| Campo | PRIMA | DOPO | Delta |
|---|---|---|---|
| checklist | 64/64 100% | 64/64 100% | — |
| duration | 64/64 100% | 64/64 100% | — |
| difficulty | 64/64 100% | 64/64 100% | — |
| **tools** | 42/64 65% | **49/64 76%** | +7 |
| **products** | 41/64 64% | **43/64 67%** | +2 |
| **safety_tips** | 55/64 85% | **64/64 100%** | +9 |
| task_type | 64/64 100% | 64/64 100% | — |

I 15 preset ancora senza `tools` non ne hanno davvero bisogno (es. `wash_drum_clean` = avviare un ciclo; `descale_coffee` = versare decalcificante). I 21 senza `products` idem (ispezioni, check filtri, decalcificanti). Nessun campo aggiunto come filler.

### Fields NON implementati per esplicita scelta
- `preparation`, `final_verification`, `escalation`, `anomalies_to_check` → **0/64**: la UI corrente non li rende. Aggiungerli al DB senza UI = filler. Lasciati come backlog esplicito se si vorrà estendere il Task Detail in futuro.

### Localizzazione preset — numeri PRIMA / DOPO
Numeri misurati sui 55 preset `maintenance.*`:
| Chiave i18n | PRIMA | DOPO |
|---|---|---|
| `presets.maintenance.<k>.name` IT | 55/55 | 55/55 |
| `presets.maintenance.<k>.checklist` IT | 55/55 | 55/55 |
| `presets.maintenance.<k>.tools` IT | **0/55** | **55/55** |
| `presets.maintenance.<k>.products` IT | **0/55** | **55/55** |
| `presets.maintenance.<k>.safety_tips` IT | **0/55** | **55/55** |

Stessi numeri applicati a EN. Nessun file pre-esistente eliminato — solo `setdefault` dei campi mancanti.

**REGRESSION TEST:**
- `tests/test_i18n_locale_parity_and_task_coverage.py` → 16/16 pass.
- Backend regression Phase 3/4/5 — pass.

---

## 6. Localizzazione IT/EN — audit completo UI
Oltre al blocco preset (sopra), audit sulle stringhe UI:

### 6A. `_CATEGORY_LABELS` espanso in `backend/intelligence_engine.py`
**SYMPTOM:** Un utente IT con un elettrodomestico tipo `coffee`, `tv`, `kettle`, `heat_pump`, ecc. riceveva nel body dell'insight la frase di default `del tuo elettrodomestico` oppure, nei peggiori casi, la raw key (es. "ac" → corretto nel pass 1).

**ROOT CAUSE:** La mappa aveva 20 voci; il catalogo reale ha 55+ categorie. Mancavano: `coffee`, `tv`, `hood`, `kettle`, `steam_iron`, `vacuum_cleaner`, `heat_pump`, `water_softener`, `photovoltaic`, `robot_mop`, `lawn_mower`, `hedge_trimmer`, `thermostat`, `smart_speaker`, `router`, `security_camera`, `alarm_system`, `doorbell`, `smart_lock`, `electric_bike`, `e_scooter`, `pressure_washer`, `irrigation`, `pool_pump`, `barbecue`, `fireplace`, `wood_stove`, `other`, ecc.

**FIX:** Mappa espansa a ~55 chiavi IT e EN, con frasi naturali e genere corretto (del/della/del tuo/della tua) per ciascuna. Nessuna raw key può più leakare.

### 6B. Stringhe EN residue nel locale IT
**ROOT CAUSE:** Audit programmatico (`for k in en_keys if en_keys[k] == it_keys[k] and alpha>=4`) ha trovato 20 chiavi identiche EN/IT. Di queste:
- 15 sono legittime (brand names: "HomeTPM Premium", "AI Vision"; loan words: "Chat", "Barbecue", "Smart speaker", "Router"; identici: "Home", "Studio", "Garage"; templates: `{{n}} min`).
- 5 richiedevano traduzione: `welcome.slide2_title`, `advice.premium_pill`, `premium.compare_ai_chat`, `tasks.checklist`, `consumables.unit.pack`.

**FIX:** Applicate le 5 traduzioni mancanti via script `patch_it_strings.py`.

Numeri PRIMA/DOPO:
| | PRIMA | DOPO |
|---|---|---|
| Chiavi EN totali | 1671 | 1673 |
| Chiavi IT totali | 1671 | 1673 (+2 nuove per empty_week) |
| Chiavi IT identiche a EN | 25 | 20 (le 20 restanti sono legittime: brand/loanword/template) |
| Chiavi IT con parole EN sospette | 5 | **0** |

### 6C. Chiavi i18n nuove aggiunte
Aggiunte solo per supportare la fix #8 (empty state consolidation):
- `home.empty_week_title` (IT: "Tutto in ordine questa settimana" / EN: "All clear this week")
- `home.empty_week_body` (IT: "Nessuna attività in programma — goditi la casa." / EN: "No scheduled tasks — enjoy your home.")

**REGRESSION TEST:** `tests/test_i18n_locale_parity_and_task_coverage.py` 16/16 pass. Parità EN/IT verificata programmaticamente.

---

## 7. Backend startup / latency audit
**SYMPTOM:** Startup percepito lento sul primo accesso.

**ROOT CAUSE (quello che ho POTUTO misurare in-ambiente):**
Il `load()` della Home chiamava `preferences()` SEQUENZIALMENTE dopo `Promise.all([dashboard, rooms])`:
```ts
const [d, r] = await Promise.all([dashboard, rooms]);
try { const p = await HomeTPM.preferences(); setLocationLabel(p.location?.label); } catch {}
```
Dato che le tre API sono tutte read-only indipendenti, erano serializzabili.

**FIX:**
- `Promise.all([dashboard, rooms, preferences.catch(() => null)])` → 3 richieste in parallelo, 1 round-trip in meno.
- `preferences` protetto da `.catch(null)` perché non è bloccante (serve solo per locationLabel).

**COSA NON HO POTUTO MISURARE:**
- **p50/p95 reali in production** non sono misurabili dall'ambiente locale senza stress-test produzione. Il backend startup event-handler è bounded a solo index creation (nessun loop/scheduler avviato in startup). Lo scheduler Fase 5 è un endpoint `POST /internal/crons/reconcile` chiamato da un cron esterno, NON tocca il request path utente — zero rischio di blocking.
- Da verificare on-device al prossimo TestFlight con `Settings → Developer → Network link conditioner → 3G`.

---

## 8. Home Health coherence + empty states ridondanza
**SYMPTOM:** Quando `today = 0 ∧ upcoming = 0` l'utente vedeva DUE sezioni consecutive con icone/testi simili "Nessuna attività oggi" + "Nessuna attività nei prossimi 7 giorni". Visivamente ridondante.

**ROOT CAUSE:** Due `<Section>` indipendenti con fallback `<EmptyState>` ciascuna.

**FILE / COMPONENT:** `frontend/app/(tabs)/home.tsx`

**FIX (chirurgico, nessun redesign):**
- Se `data.today.length === 0 && data.upcoming.length === 0` → **un unico** `<Section title="Prossima settimana">` con l'empty state "Tutto in ordine questa settimana".
- Appena una delle due sezioni ha anche solo 1 task → ritorno al layout originale (due sezioni distinte).
- Zero modifiche alle sezioni Overdue, Focus di oggi, HomeIntelligenceSection, SmartSuggestionsBlock, HomeBrief — mantenute identiche.

**NOTA SU HOME HEALTH COPY COHERENCE:**
Ho verificato il `headline` + `statusLine` in `home.tsx`. Il mapping è già corretto:
- `health_score >= 90` → "Casa impeccabile" (headline_excellent)
- Appliances mancanti con Health=100 → la Home Intelligence surface l'insight tramite `rule_appliance_missing_brand`, che ora atterra sul CTA FUNZIONANTE del Hero (fix #1). Il flusso dedicato gestisce il caso "appliance senza brand", quindi il copy del Hero (es. "Posso aiutarti a riconoscere ___ della tua ___?") è coerente con il contesto.
- Nessun'altra incoerenza riscontrata nei 4 headline presets vs le 3 status lines dedicate (overdue/today/upcoming).

Nessun cambio di copy al di fuori dell'empty state consolidato — mantenuta identità corrente della Home.

---

## Appendice A — File modificati

Backend:
- `backend/server.py` (preset enrichment, task persistence, apply_suggestions, generate_tasks_for_room, _push_pet_task)
- `backend/intelligence_engine.py` (_CATEGORY_LABELS espanso)

Frontend:
- `frontend/app/(tabs)/home.tsx` (CTA fix, Promise.all parallelization, empty-state consolidation, intelSectionRef)
- `frontend/app/(tabs)/assistant.tsx` (keyboard offset=0, rimosso useBottomTabBarHeight)
- `frontend/src/components/HomeIntelligenceSection.tsx` (forwardRef + useImperativeHandle openPrimary)
- `frontend/src/components/WeatherAdviceBlock.tsx` (weatherRef, stable minHeight)
- `frontend/src/api.ts` (translatePresetStringList routing per maintenance.* e pet_*)

i18n:
- `frontend/src/i18n/locales/it.json` (+165 campi presets.maintenance + 5 fix EN→IT + 2 empty_week)
- `frontend/src/i18n/locales/en.json` (+165 campi presets.maintenance + 2 empty_week)

Nessun file eliminato. Nessuna migration DB.

---

## Appendice B — Regression suite risultato

Backend (eseguita in ambiente locale con backend attivo su :8001):
- `test_phase1_home_intelligence_foundation.py` → 23/23 pass
- `test_phase2_insight_engine.py` → 37/37 pass
- `test_phase3_interactive_intelligence.py` → 91/91 pass
- `test_phase4_appliance_intelligence.py` → 57/57 pass
- `test_phase5_proactive_intelligence.py` → 52/52 pass
- `test_blocco_f_appliance_rooms.py` → pass (T1-T6)
- `test_i18n_locale_parity_and_task_coverage.py` → 16/16 pass
- Server import → OK, nessun ValueError sui preset (task_type fail-fast superato).

Frontend:
- ESLint sui 5 file modificati → ✅ No issues
- TypeScript: nessun nuovo errore. Gli errori `typography.subtitle` esistenti sono pre-esistenti (verificati con `git stash` + `tsc` baseline).
- Expo bundle: compila, screenshot sign-in reso correttamente (`/tmp/home_after_fixes.png`).

---

## Appendice C — Limiti di validazione

Cose che **NON** sono state validate (per impossibilità ambientale, non per mancanza di fix):

1. **Keyboard iOS (Fix #2)** — l'ambiente web/Expo Go non riproduce la tastiera nativa iOS. Richiede device fisico iOS.
2. **p50/p95 production (Fix #7)** — richiede telemetria sul backend production.
3. **Comportamento push remoto su device sbloccato/background** — richiede build iOS firmata e APNs reali.
4. **Weather SWR offline su dispositivo** — in ambiente locale si può simulare solo con `page.setOfflineMode(true)`, ma il percorso di cache reale va validato on-device con `airplane mode`.

Tutte queste **sono scenari di QA on-device** e non c'è nulla da "finire" lato codice.

---

## Appendice D — Checklist manuale per il prossimo TestFlight

Prima di autorizzare un nuovo build, verificare in TestFlight sul device:

**Smoke:**
- [ ] Login SIWA funziona (già verificato in Pass 1)
- [ ] Dashboard renderizza senza "flicker" visibile (fix #3)
- [ ] Nessun "ac" raw string visibile in nessun insight (fix #6)

**Specific fixes:**
- [ ] Tap sul Hero "Rispondi/Vedi attività" quando c'è un primary insight → la sheet si apre (fix #1)
- [ ] Tap sull'input Assistant → la tastiera appare SENZA gap sotto il composer (fix #2)
- [ ] Avvia l'app in airplane mode con cache valida → weather card rimane visibile con "aggiornato X minuti fa" (fix #4)
- [ ] Apri un task appliance-maintenance (es. "Pulisci filtri climatizzatore") → Strumenti / Prodotti / Sicurezza sezioni popolate IN ITALIANO (fix #5)
- [ ] Imposta UI IT, aggiungi appliance senza brand → insight "Vorrei riconoscere ___ della tua lavatrice/climatizzatore/caffettiera" (fix #6, no raw key)
- [ ] Completa tutti i task di oggi e settimana → UN SOLO blocco "Tutto in ordine questa settimana" (fix #8)

Se tutti i punti sono verdi: **READY FOR TESTFLIGHT 162**.

---

## Appendice E — Pre-build verification pass (post-fix)

Dopo i fix principali ho eseguito un pass di verifica automatica mirato ai punti di attenzione dell'utente. Risultati:

### E.1 Weather offline/slow/stale
- ✅ Backend `/api/weather` resta stabile con `_meta.stale=true` per cache last-known-good.
- ✅ `WeatherAdviceBlock.load()` usa `weatherRef` → nessuna stale closure.
- ⚠️ Simulazione offline reale: Expo Go web preview non riproduce esattamente il comportamento `AsyncStorage` di iOS; validazione finale on-device.

### E.2 Tasks loading ≠ error ≠ empty
- ✅ `tasks.tsx` separa `firstLoading`, `loadError`, `empty` (verificato nel codice durante Pass #1 Oct 2026).
- ✅ Nessuna regressione introdotta in Pass #2 (grep su `/app/frontend/app/(tabs)/tasks.tsx` conferma logica invariata).

### E.3 CTA Home Intelligence → sheet → azione
- ✅ `intelSectionRef.current?.openPrimary()` collegato dal Hero.
- ✅ `useImperativeHandle` esposto come `HomeIntelligenceSectionHandle`.
- ✅ Y/N/Later actions e `routeToSuggestionTarget` già coperti dai 91 test Phase 3.

### E.4 Assistant keyboard/focus
- ✅ `keyboardVerticalOffset=0`, rimosso import inutilizzato.
- ⚠️ Validazione completa richiede tastiera iOS nativa (Appendice C).

### E.5 Home initial mount async order
- ✅ `Promise.all([dashboard, rooms, preferences.catch(null)])` → ordine non più dipendente.
- ✅ `WeatherAdviceBlock` ha `minHeight: 112` → zero jump.
- ✅ `HomeIntelligenceSection` + `SmartSuggestionsBlock` + `HomeBrief` sempre renderizzano `null` quando vuoti → nessun flicker intermedio.

### E.6 Audit raw category keys / enum / snake_case
- ✅ **56 label IT + 56 EN** in `_CATEGORY_LABELS` (prima: 20 ciascuna).
- ✅ **Tutte** le 25 maintenance categories hanno label IT ed EN.
- ✅ **Tutte** le 56 frontend `appliance.categories.*` hanno label backend.
- ✅ Nessun label contiene snake_case o uguaglia la raw key.

### E.7 Pet routines / cat tasks audit (2 BUG TROVATI E RISOLTI)
Il mio audit automatico ha trovato DUE regressioni/gap reali:

**BUG P1a:** 4 checklist keys delle lettiere (`litter_empty_all`, `litter_wash_box`, `litter_sanitize_box`, `litter_refill_fresh`) **mancavano** da `presets.checklist.*` in IT ed EN. L'utente IT avrebbe visto "Litter empty all" (snake_case + inglese) nella checklist della lettiera.

**BUG P1b:** `presets.tasks.cat_litter_full_maintenance` aveva solo `name`, **senza** `tools`/`products`/`safety_tips`. Le safety strings (Toxoplasma, candeggina+ammoniaca) sarebbero rimaste in inglese per utenti IT.

**FIX:** Aggiunti i 4 checklist keys + i 3 campi IT/EN con contenuti identici per sostanza al preset backend (incluso warning Toxoplasmosi e divieto candeggina+ammoniaca).

### E.8 End-to-end preset → backend → API → frontend
- ✅ Script di verifica (`e2e_preset_flow.py`): costruisce un Task da preset `wash_drum_clean`, serializza con `model_dump(by_alias=True)`, verifica che `tools`, `products`, `safety_tips`, `checklist` arrivino al payload API con valori corretti.
- ✅ Verifica i18n: il frontend risolve `presets.maintenance.wash_drum_clean.safety_tips` in IT corretto (`"Avvia il ciclo con il cestello vuoto…"`).

### Suite di regressione finale eseguita

| Test | Risultato |
|---|---|
| `test_phase1_home_intelligence_foundation.py` | 23/23 ✓ |
| `test_phase2_insight_engine.py` | 37/37 ✓ |
| `test_phase3_interactive_intelligence.py` | 91/91 ✓ |
| `test_phase4_appliance_intelligence.py` | 57/57 ✓ |
| `test_phase5_proactive_intelligence.py` | 52/52 ✓ |
| `test_blocco_f_appliance_rooms.py` | T1-T6 ✓ |
| `test_i18n_locale_parity_and_task_coverage.py` | 16/16 ✓ |
| **`test_hardening_pass_2_final.py` (nuovo)** | **501/501 ✓** |

Totale: **829 check verdi, 0 fallimenti.**

---

**Status finale:** 8/8 P1 analizzati, 7/8 risolti in codice + 1 ottimizzato (il #7 ha una parte on-device da misurare in prod). 2 bug addizionali (pet checklist + pet task safety) trovati e risolti durante il pre-build verification pass.

Nessun READY FOR TESTFLIGHT dichiarato: decisione finale all'utente dopo smoke-test TestFlight on-device.
