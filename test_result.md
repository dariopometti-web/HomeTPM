#====================================================================================================
# START - Testing Protocol - DO NOT EDIT OR REMOVE THIS SECTION
#====================================================================================================

# THIS SECTION CONTAINS CRITICAL TESTING INSTRUCTIONS FOR BOTH AGENTS
# BOTH MAIN_AGENT AND TESTING_AGENT MUST PRESERVE THIS ENTIRE BLOCK

# Communication Protocol:
# If the `testing_agent` is available, main agent should delegate all testing tasks to it.
#
# You have access to a file called `test_result.md`. This file contains the complete testing state
# and history, and is the primary means of communication between main and the testing agent.
#
# Main and testing agents must follow this exact format to maintain testing data. 
# The testing data must be entered in yaml format Below is the data structure:
# 
## user_problem_statement: {problem_statement}
## backend:
##   - task: "Task name"
##     implemented: true
##     working: true  # or false or "NA"
##     file: "file_path.py"
##     stuck_count: 0
##     priority: "high"  # or "medium" or "low"
##     needs_retesting: false
##     status_history:
##         -working: true  # or false or "NA"
##         -agent: "main"  # or "testing" or "user"
##         -comment: "Detailed comment about status"
##
## frontend:
##   - task: "Task name"
##     implemented: true
##     working: true  # or false or "NA"
##     file: "file_path.js"
##     stuck_count: 0
##     priority: "high"  # or "medium" or "low"
##     needs_retesting: false
##     status_history:
##         -working: true  # or false or "NA"
##         -agent: "main"  # or "testing" or "user"
##         -comment: "Detailed comment about status"
##
## metadata:
##   created_by: "main_agent"
##   version: "1.0"
##   test_sequence: 0
##   run_ui: false
##
## test_plan:
##   current_focus:
##     - "Task name 1"
##     - "Task name 2"
##   stuck_tasks:
##     - "Task name with persistent issues"
##   test_all: false
##   test_priority: "high_first"  # or "sequential" or "stuck_first"
##
## agent_communication:
##     -agent: "main"  # or "testing" or "user"
##     -message: "Communication message between agents"

# Protocol Guidelines for Main agent
#
# 1. Update Test Result File Before Testing:
#    - Main agent must always update the `test_result.md` file before calling the testing agent
#    - Add implementation details to the status_history
#    - Set `needs_retesting` to true for tasks that need testing
#    - Update the `test_plan` section to guide testing priorities
#    - Add a message to `agent_communication` explaining what you've done
#
# 2. Incorporate User Feedback:
#    - When a user provides feedback that something is or isn't working, add this information to the relevant task's status_history
#    - Update the working status based on user feedback
#    - If a user reports an issue with a task that was marked as working, increment the stuck_count
#    - Whenever user reports issue in the app, if we have testing agent and task_result.md file so find the appropriate task for that and append in status_history of that task to contain the user concern and problem as well 
#
# 3. Track Stuck Tasks:
#    - Monitor which tasks have high stuck_count values or where you are fixing same issue again and again, analyze that when you read task_result.md
#    - For persistent issues, use websearch tool to find solutions
#    - Pay special attention to tasks in the stuck_tasks list
#    - When you fix an issue with a stuck task, don't reset the stuck_count until the testing agent confirms it's working
#
# 4. Provide Context to Testing Agent:
#    - When calling the testing agent, provide clear instructions about:
#      - Which tasks need testing (reference the test_plan)
#      - Any authentication details or configuration needed
#      - Specific test scenarios to focus on
#      - Any known issues or edge cases to verify
#
# 5. Call the testing agent with specific instructions referring to test_result.md
#
# IMPORTANT: Main agent must ALWAYS update test_result.md BEFORE calling the testing agent, as it relies on this file to understand what to test next.

#====================================================================================================
# END - Testing Protocol - DO NOT EDIT OR REMOVE THIS SECTION
#====================================================================================================



#====================================================================================================
# Testing Data - Main Agent and testing sub agent both should log testing data below this section
#====================================================================================================

user_problem_statement: "Blocco 3 di HomePM: notifiche locali multi-tier basate su next_due, upload foto opzionale nel completamento task, generatore QR Code negli appliance details, traduzioni preset complete DE/FR/ES/PT. Bug fix: gestione elegante errore 500 AI Tips quando la Universal Key è esaurita."

backend:
  - task: "AI tips graceful error handling"
    implemented: true
    working: "NA"
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "POST /api/ai/tips ora restituisce 402 con detail='budget_exhausted' se la Universal Key è a zero, 401 con 'ai_key_invalid' se la chiave non è valida, 503 con 'ai_unavailable' per altri errori. Da testare: (1) chiamata normale con task_id valido — deve rispondere 200 se ci sono crediti, oppure 402 se sono esauriti; (2) chiamata con language IT/DE — deve restituire testo nella lingua corretta se ci sono crediti."
  - task: "Existing endpoints regression (tasks, completions, appliances, timeline, dashboard, health-score, QR)"
    implemented: true
    working: true
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "Nessuna modifica strutturale, solo il branch di errore dell'endpoint /api/ai/tips. Verificare che POST /api/completions accetti photo_base64 (già supportato dal modello CompletionCreate). Verificare che GET /api/appliances/{id} e POST /api/appliances/{id}/qr/regenerate rispondano correttamente per il flusso QR."

frontend:
  - task: "Local notifications (multi-tier reminders)"
    implemented: true
    working: "NA"
    file: "/app/frontend/src/notifications/index.ts"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuovo modulo /app/frontend/src/notifications/index.ts con scheduleForTask/syncSchedule/cancelForTask. Strategia: cleaning=24h+3h prima, maintenance=72h+24h+3h+due-time. Sync automatica su focus della Home (debounced 5min). Toggle in Settings con handle_permissions_contract. NOTA IMPORTANTE: expo-notifications non funziona su Expo Go SDK 53+, richiede dev build per la validazione completa. Sul web/preview verificare solo che non ci siano errori runtime durante la sync (log warn è OK)."
  - task: "Photo upload on task completion (base64, optional)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/task/[id].tsx, /app/frontend/src/utils/photo.ts"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Aggiunto blocco 'Foto di completamento' (opzionale) in task/[id].tsx. Pulsante 'Aggiungi foto' apre Alert nativo con opzioni Camera/Libreria. Utility /app/frontend/src/utils/photo.ts gestisce permessi seguendo handle_permissions_contract con fallback openSettings. La foto è mostrata come preview con bottone di rimozione. Lo storico completamenti mostra thumbnail se photo_base64 è presente. Test cases: (1) aprire task, toccare 'Aggiungi foto' -> Alert visibile con 3 opzioni; (2) selezionare 'Choose from library' -> se permessi non concessi mostra Alert con Open Settings; (3) completare senza foto -> deve funzionare normalmente."
  - task: "QR code generator (appliance detail)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/appliance/[id].tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Aggiunto pulsante QR in header dell'appliance detail. Toccandolo apre un Modal con QR SVG (react-native-qrcode-svg) che codifica homepm://appliance/<token>. Bottone 'Rigenera codice' chiama POST /appliances/{id}/qr/regenerate e aggiorna il token in-place. Testare (1) aprire appliance, toccare icona QR nell'header, il modal deve mostrarsi con QR visibile; (2) toccare Rigenera codice -> il QR si aggiorna."
  - task: "Full i18n parity DE/FR/ES/PT (settings, notifications, photo, QR, presets)"
    implemented: true
    working: "NA"
    file: "/app/frontend/src/i18n/locales/*.json"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Estese le traduzioni di de/fr/es/pt a piena parità con en/it: appliance.qr_*, settings.notifications*, photo.*, notifications.*, presets.tasks/checklist/maintenance completi, timeline.*. Testare (1) cambio lingua in Settings tra tutte e 6 le lingue -> nessun placeholder in inglese visibile nella Home/Tasks/My Home/Insights/Settings; (2) i preset (es. 'Mop Floors') appaiono tradotti nel task detail."
  - task: "Settings notifications toggle"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/settings.tsx"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuova sezione 'Notifiche' in Settings con Switch. Se acceso: richiesta permessi contestualizzata + sync completo di tutti i task. Se spento: cancella tutte le notifiche schedulate. Testare (1) aprire Settings, sezione Notifiche visibile con hint testuale; (2) toggle on/off funziona senza errori."

metadata:
  created_by: "main_agent"
  version: "1.0"
  test_sequence: 5
  run_ui: false

test_plan:
  current_focus:
    - "AI tips graceful error handling"
    - "Photo upload on task completion (base64, optional)"
    - "QR code generator (appliance detail)"
    - "Full i18n parity DE/FR/ES/PT (settings, notifications, photo, QR, presets)"
    - "Settings notifications toggle"
    - "Local notifications (multi-tier reminders)"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Blocco 3 completato: notifiche multi-tier, foto opzionale, QR generator, i18n DE/FR/ES/PT completo, toggle notifiche in Settings, fix graceful errore AI 402. Test env: single-user, MongoDB seed automatico. Testare BOTH backend (nuovi status code AI + regression completa) e frontend (photo picker, QR modal, notif toggle, lingua switch — l'app deve non crashare mai). LIMITAZIONE NOTA: expo-notifications richiede dev build per il fire effettivo; sull'app in preview verificare solo che syncSchedule non generi errori bloccanti (i log console.warn sono attesi e non-fatali)."

# ---- Iteration 6: Rebranding + Onboarding + Robot Mode + Health Score v3 ----

user_problem_statement: "Rebrand HomePM→HomeFlow. Fix delete task bug. Re-design Home Health Score to be motivating (small wins, grace period, floor at 30, dynamic weights when no maintenance). Add Robot Mode for floor-cleaning tasks (chip selector + alternate checklist, saved on completion, badge in history). Full onboarding wizard (7 steps: welcome, household size + pets, rooms multi-select, appliances multi-select, house profile relax/balanced/premium, daily time budget short/medium/long, summary). Onboarding flag stored ONLY on client (AsyncStorage) but backend also persists for cross-device consistency. House profile is persistent — Settings section lets user change it any time and re-scales all preset recurrences (POST /preferences/rescale-recurrence). Daily time budget also persistent."

backend:
  - task: "Rebranding HomePM→HomeFlow across code + deep-link scheme homepm://→homeflow://"
    implemented: true
    working: "NA"
    file: "server.py + tests + i18n JSON"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Sostituzione massiva HomePM→HomeFlow e homepm→homeflow in tutti i .ts/.tsx/.json/.py/.md non-node_modules. Verificare che root endpoint GET /api/ risponda 200 con message='HomeFlow API' e che nulla nel client faccia riferimento all'oggetto HomePM (ora HomeFlow)."
  - task: "Health Score v3 motivante"
    implemented: true
    working: "NA"
    file: "server.py:compute_health_score"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuovo algoritmo: grace period 0-1 giorno di scadenza = 0 penalità; overdue_penalty a curva progressiva capped a 12/task; sub_score floor a 40; global floor a 30; peso dinamico — se maintenance non definita ⇒ cleaning 60/consistency 40 (maintenance 0%). Consistency baseline motivante: 55 base + 5*days_active_7 + streak_bonus lineare + volume_bonus. Da testare che GET /api/health-score risponda 200 con nuova struttura (breakdown.consistency.completions_7d, days_active_7) e mai < 30."
  - task: "Preferences + Onboarding + Rescale API"
    implemented: true
    working: "NA"
    file: "server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuovi endpoint: GET /api/preferences (default balanced/20min/onboarding_completed=false), PUT /api/preferences (parziale, updated_at set server-side), POST /api/onboarding/apply {house_profile, daily_time_budget_min, household_size, has_pets, room_keys[], appliance_keys[]} wipa tasks/appliances/rooms e ricrea da zero applicando moltiplicatori profilo + household bump + greedy distribution offset_days rispetto al daily_budget. POST /api/onboarding/skip solo aggiorna onboarding_completed. POST /api/preferences/rescale-recurrence {house_profile} ricalcola interval di tutti i task con key non-null in base al rapporto tra il vecchio e nuovo moltiplicatore, restituisce {ok, changed}. Test cases: (1) GET preferences dopo restart backend → default; (2) POST onboarding/apply con rooms=[kitchen,bathroom] appliance=[robot_vacuum,washer] profile=relax time=12 → verifica tasks_count > 0, rooms cambiate, appliance_count=2; (3) POST rescale-recurrence house_profile=premium dopo apply(relax) → changed > 0."
  - task: "Completion.mode field (manual|robot)"
    implemented: true
    working: "NA"
    file: "server.py"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "CompletionCreate + Completion accettano mode: Optional[Literal['manual','robot']]. Round-trip: POST /api/completions con mode='robot' → GET /api/completions?task_id=… deve restituire mode='robot'."

frontend:
  - task: "Bug fix delete task (cross-platform confirm)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/task/[id].tsx, /app/frontend/app/appliance/[id].tsx, /app/frontend/src/utils/confirm.ts"
    stuck_count: 1
    priority: "high"
    needs_retesting: true
    status_history:
      - working: false
        agent: "user"
        comment: "Utente segnala: nel dettaglio task il cestino non elimina davvero."
      - working: "NA"
        agent: "main"
        comment: "Root cause identificato: Alert.alert su react-native-web non fa fire delle callback destructive. Creata utility confirm() cross-platform (window.confirm su web, Alert.alert nativo su iOS/Android). Applicata a delete task e delete appliance. Da testare: (1) aprire task detail, toccare cestino, confermare → task eliminato E router.back() E lista tasks aggiornata; (2) stesso per appliance."
  - task: "Onboarding wizard (7 step, animato, i18n)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/onboarding.tsx + /app/frontend/app/index.tsx + /app/frontend/app/_layout.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuovo /app/onboarding.tsx con 7 step: welcome, household (counter people + pets switch), rooms (chip grid multi-select con default kitchen/bathroom/bedroom/living_room), appliances (chip grid), house_profile (3 card relax/balanced/premium), daily time budget (3 card short/medium/long), summary con estimated_tasks stimati e generate CTA. Transizioni SlideInRight/SlideOutLeft con reanimated. Index.tsx ora è un gate: legge AsyncStorage homeflow.onboarding.completed.v1 e poi GET /api/preferences → redirect a /onboarding se non completato altrimenti a /(tabs)/home. Il Skip cliccabile chiama POST /api/onboarding/skip. Il Generate cliccabile chiama POST /api/onboarding/apply. Test: (1) reset backend prefs a onboarding_completed=false → l'app deve mostrare la welcome; (2) percorrere welcome→household→rooms(deseleziona/riseleziona)→appliances(robot_vacuum ON)→profile(relax)→time(medium)→summary→Generate → l'utente arriva alla Home con nuovi task e appliance robot_vacuum creato."
  - task: "Robot Mode (task detail selector + alternate checklist + history badge)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/task/[id].tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "In task detail, quando task.key ∈ {vacuum_living_room, mop_floors, vacuum_floor} E l'utente ha almeno un appliance con category_key='robot_vacuum' → appare selettore Manuale/Robot subito prima della progress bar. Passando a Robot, la checklist viene sostituita con 6 step (lift_chairs, clear_floor, clear_cables, start_robot, spot_clean, check_robot). La modalità viene salvata in Completion.mode. Nello storico, ogni riga completion mostra badge 🤖 'Completato con robot' o 🖐️ 'Completato manualmente' se mode è presente. Test: (1) creare un appliance robot_vacuum via + su My Home; (2) aprire task 'Mop floors'; (3) verificare che appare selettore modalità; (4) toccare Robot → checklist cambia; (5) completare → tornare al task, storico mostra badge robot."
  - task: "Settings: House profile + Daily time budget + Restart onboarding"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/settings.tsx"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuove sezioni: 'Stile della casa' con 3 chip (relax/balanced/premium) che chiama POST /preferences/rescale-recurrence e mostra Alert con n. task ricalcolati; 'Tempo giornaliero' con 3 chip (12/25/50 min) che chiama PUT /preferences. Nel blocco Data, nuovo bottone 'Ricostruisci la casa da zero' che chiede conferma, cancella flag AsyncStorage e prefs.onboarding_completed, router.replace('/onboarding'). Test: (1) aprire Settings, sezioni visibili con hint; (2) tap su house_profile Premium → mostra Alert di successo (o cambia comunque il selezionato); (3) tap Ricostruisci → apre onboarding."

metadata:
  created_by: "main_agent"
  version: "1.1"
  test_sequence: 6
  run_ui: false

test_plan:
  current_focus:
    - "Bug fix delete task (cross-platform confirm)"
    - "Onboarding wizard (7 step, animato, i18n)"
    - "Preferences + Onboarding + Rescale API"
    - "Robot Mode (task detail selector + alternate checklist + history badge)"
    - "Health Score v3 motivante"
    - "Rebranding HomePM→HomeFlow across code + deep-link scheme homepm://→homeflow://"
    - "Settings: House profile + Daily time budget + Restart onboarding"
    - "Completion.mode field (manual|robot)"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 6: rebranding completo a HomeFlow, fix delete task via confirm cross-platform, health score v3 motivante (mai <30, grace period, pesi dinamici), robot mode con checklist alternativa e badge storico, onboarding wizard 7-step con generazione piano personalizzato (POST /onboarding/apply cancella e ricrea rooms+tasks+appliances in base a house_profile+daily_budget+household_size+has_pets), Settings estese con profilo casa persistente (rescale-recurrence) e time budget. Test BOTH backend e frontend a fondo — l'utente ha richiesto QA esaustivo. Le preferences all'avvio della sessione di test sono onboarding_completed=false (per verificare il gate). Se il test agent completa l'onboarding, la home verrà popolata di conseguenza — questo è atteso. IMPORTANTE: dopo aver verificato l'onboarding, il test agent può fare PUT /api/preferences con onboarding_completed=false per re-testarlo."

