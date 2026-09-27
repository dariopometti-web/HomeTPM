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

# ---- Iteration 8: Full IT translations + Premium Design Overhaul ----

backend:
  - task: "Fix pet checklist item keys (use base keys)"
    implemented: true
    working: "NA"
    file: "server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Backend salva ChecklistItem.key = ck (es. 'scoop_waste') invece del prefisso pet_<task>_<ck>. Il frontend usa già presets.checklist.<key> per tradurre. Test: POST /api/onboarding/apply con pet_counts.cats>0 → GET /api/tasks?key=pet_clean_litter_box mostra checklist keys ['scoop_waste','replace_liner','wipe_edges']."

frontend:
  - task: "Premium design system + warm off-white background"
    implemented: true
    working: "NA"
    file: "/app/frontend/src/theme.ts"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuovo tema warm minimal: surface #FAF7F2 (light) / #0E1310 (dark), cards pure white con elevation.card shadow verde-warm morbida (0 4px 12px @6%), radii 8/16/22, spacing xl=24 xxl=36 xxxl=56. Aggiunte roomAccents (8 accenti per stanza) + accentForRoom() helper + categoryColors per per-category coloring. Home ridisegnata: hero senza foto, health ring 200px al centro con messaggio motivazionale dinamico (msg_excellent/great/good/catch_up/keep_going) basato su score e overdue count. Card stats con shadow. Rooms in My Home ora usano l'accent color per icon+bar."
  - task: "Homepage motivational messages i18n"
    implemented: true
    working: "NA"
    file: "en.json + it.json (home.msg_*)"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "5 messaggi motivazionali sul home ring in EN + IT. Fallback EN per DE/FR/ES/PT."

metadata:
  test_sequence: 8
  version: "1.3"

test_plan:
  current_focus:
    - "Fix pet checklist item keys (use base keys)"
    - "Premium design system + warm off-white background"
    - "Homepage motivational messages i18n"
  stuck_tasks: []
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 8: fix bug traduzione checklist pet + design overhaul completo (warm minimal, sage green, card bianche, shadow soft, room accents, messaggi motivazionali dinamici). Design non stravolto, mantenuto pulito e minimal. Test: (1) verifica che la nuova home renderizzi senza crash su lingua IT; (2) task pet_clean_litter_box → checklist step tradotti in italiano ('Rimuovi i rifiuti dalla lettiera' invece di 'Scoop waste'); (3) card stanze usano accent colors diversi (kitchen ambra, bathroom blu, bedroom viola, living_room verde)."


# ---- Iteration 7: Multi-room onboarding + Pet-aware tasks + Room mgmt + Appliance edit ----

user_problem_statement: "Onboarding più flessibile: counter per stanza (2 bagni, 3 camere, ecc.) e counter per animali (gatti/cani con quantità). Gestione casa post-onboarding: aggiungi/rinomina/elimina stanze da My Home. Traduzioni checklist: tutti gli step di manutenzione devono essere tradotti. Selettore lingua nei nomi nativi (English, Italiano, Deutsch, Français, Español, Português). Appliance con nome intelligente (brand+model se disponibili, altrimenti categoria localizzata) e schermata Edit per modificare tutti i campi."

backend:
  - task: "Onboarding multi-room + pet-aware tasks"
    implemented: true
    working: "NA"
    file: "server.py:onboarding_apply + PET_TASKS"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "OnboardingApply ora accetta room_counts (dict k→n) e pet_counts {cats,dogs}. onboarding_apply crea N stanze per categoria (Bedroom, Bedroom 2, Bedroom 3), 1 task per (preset × room_instance) per i cleaning preset room-specific, e pet-tasks (clean_litter_box scalato per numero gatti, clean_dog_bed per cani, wash_pet_bowls condiviso). Interval di vacuum/mop ridotto proporzionalmente se ci sono pet. Test: POST /api/onboarding/apply {room_counts:{kitchen:1,bathroom:2,bedroom:3,living_room:1}, pet_counts:{cats:2,dogs:1}, appliance_keys:['robot_vacuum','washer']} → tasks_count > default con task pet_clean_litter_box, appliances_count=2, rooms=7."
  - task: "Room CRUD: PATCH /rooms/{id}"
    implemented: true
    working: "NA"
    file: "server.py"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuovo endpoint PATCH /api/rooms/{id} accetta {name, icon, color}. Quando il name viene aggiornato, il campo key viene resettato a null (la stanza non è più 'default', evitando che translateRoomName sovrascriva il nome utente)."
  - task: "Preferences persistono pet_counts, room_counts"
    implemented: true
    working: "NA"
    file: "server.py"
    stuck_count: 0
    priority: "low"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Onboarding scrive pet_counts e room_counts nelle preferences (single doc). Test: GET /api/preferences dopo onboarding_apply → include pet_counts.cats/dogs e room_counts.kitchen/bedroom ecc."

frontend:
  - task: "Onboarding: counter per stanza + counter per pet (gatti/cani)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/onboarding.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Step 1 Household ora ha 3 counter (persone, gatti 🐈, cani 🐕) via componente PetCounter. Step 2 Rooms ora è una lista di righe {icon, label, - N +} per ogni categoria di stanza (kitchen, bathroom, bedroom, living_room preselezionati a 1; laundry, garage, garden, balcony a 0). Max 9 per categoria. Il totale stanze è validato > 0 per procedere. Il payload usa room_counts e pet_counts (mantiene backward compat). Summary aggiornato: mostra people, pets (🐈 X · 🐕 Y) se >0, appliances, profilo, tempo, task stimati."
  - task: "Room management: add/rename/delete da My Home"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/(tabs)/my-home.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nella segment 'Rooms' di My Home: (a) card 'Aggiungi stanza' con Ionicons add-circle-outline apre modal con TextInput per il nome; (b) long-press su una room card apre Alert con opzioni Rinomina/Elimina; (c) rename apre stesso modal in mode 'rename' con nome pre-compilato; (d) delete usa confirm() cross-platform e chiama DELETE /api/rooms/{id}. Il modal ha testID 'room-name-input' e 'room-save-btn'."
  - task: "Appliance Edit page /appliance/[id]/edit"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/appliance/[id]/edit.tsx (nuova), appliance/[id]/index.tsx (spostato da [id].tsx)"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuova pagina full-screen per modificare tutti i campi appliance: nome custom, brand, model, serial, room (chip), purchase_date, warranty_expiry, notes, foto (con photo picker). Category è read-only mostrata tradotta. Il bottone Edit (create-outline) è stato aggiunto in appliance/[id]/index.tsx nell'header. Nome vuoto → fallback su category_key per il display. Test: aprire appliance, toccare 'create-outline', modificare nome+brand+model, tap Salva → ritorno al detail con nuovo titolo Brand Model, sottotitolo Categoria localizzata."
  - task: "Appliance display name intelligente"
    implemented: true
    working: "NA"
    file: "/app/frontend/src/api.ts:getApplianceDisplayName + translateApplianceCategory"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Nuove funzioni helper: getApplianceDisplayName(a) restituisce 'Brand Model' se entrambi presenti, altrimenti il nome custom, altrimenti la categoria localizzata; translateApplianceCategory(cat_key) mappa robot_vacuum → 'Robot aspirapolvere' (o corrispettivo lingua). Applicate in my-home cards e appliance detail. I 3 appliance auto-generati dall'onboarding con name=category_key vengono ora localizzati automaticamente."
  - task: "Language selector nei nomi nativi"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/settings.tsx"
    stuck_count: 0
    priority: "low"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Mappa NATIVE_LANG_NAMES = { en: 'English', it: 'Italiano', de: 'Deutsch', fr: 'Français', es: 'Español', pt: 'Português' }. Il chip 'System' resta tradotto perché è più informativo. Test: cambiare la lingua in DE, tornare in Settings → i chip mostrano ancora 'English', 'Italiano' ecc., NON 'Englisch', 'Italienisch'."
  - task: "i18n: pet preset tasks + checklist + appliance edit strings"
    implemented: true
    working: "NA"
    file: "/app/frontend/src/i18n/locales/en.json + it.json"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Aggiunte: onboarding.household.cats/dogs, onboarding.summary.people_count/pets_line, appliance.edit/edit_title/save/custom_name_placeholder/hint/brand_placeholder/model_placeholder/serial_placeholder/notes_placeholder/no_room, my_home.add_room/new_room_title/rename_room/delete_room_*, presets.tasks.pet_clean_litter_box/pet_clean_dog_bed/pet_wash_pet_bowls, presets.checklist.{scoop_waste,replace_liner,wipe_edges,empty_bowls,wash_soap,dry_replace,remove_cover,wash_cover,vacuum_pad,put_back}. DE/FR/ES/PT usano fallback a EN (accettabile per MVP)."

metadata:
  created_by: "main_agent"
  version: "1.2"
  test_sequence: 7
  run_ui: false

test_plan:
  current_focus:
    - "Onboarding multi-room + pet-aware tasks"
    - "Onboarding: counter per stanza + counter per pet (gatti/cani)"
    - "Room management: add/rename/delete da My Home"
    - "Appliance Edit page /appliance/[id]/edit"
    - "Appliance display name intelligente"
    - "Room CRUD: PATCH /rooms/{id}"
    - "Language selector nei nomi nativi"
    - "i18n: pet preset tasks + checklist + appliance edit strings"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 7: onboarding con multi-room counter + pet counter, gestione stanze CRUD post-onboarding, appliance edit page completa con photo picker, appliance display name intelligente. IMPORTANTE: prima dei test frontend, resettare preferences con PUT /api/preferences {onboarding_completed:false} per triggerare il wizard aggiornato. La casa demo di default (senza onboarding) potrebbe non avere robot_vacuum, quindi per il test Robot Mode nel task detail eseguire prima onboarding con appliance_keys:['robot_vacuum']. LIMITAZIONE NOTA: le altre 4 lingue (DE/FR/ES/PT) usano fallback EN per le stringhe onboarding-nuove e per pet_* task — è intenzionale e accettabile per MVP."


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
    - "Premium Gating: subscription status endpoints"
    - "Premium Gating: AI chat/advice require_premium guard"
    - "Premium Gating: /premium paywall page UX"
    - "Premium Gating: Assistant tab paywall when free"
    - "Premium Gating: Dev toggle in Settings (__DEV__ only)"
    - "Premium Gating: Home dashboard WeatherAdviceBlock paywall/teaser"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 13 (Verifica Premium): Ultimo item completato è il gating Premium delle feature AI. Verifica richiesta dall'utente prima di procedere a integrazione RevenueCat reale. Test da eseguire: (1) BACKEND — GET /api/subscription/status ritorna is_premium, plan, allowed_features; POST /api/subscription/dev-toggle {on:true} flippa lo stato; POST /api/ai/chat e GET /api/ai/daily-advice restituiscono 402/403 quando non premium e 200 quando premium; GET /api/weather funziona per tutti (non gated). (2) FRONTEND — tab Assistant mostra paywall con bottone 'Sblocca Premium' quando non premium; tap apre /premium; pagina /premium mostra hero, feature grid, tabella confronto Free vs Premium, 2 piani (monthly €3,99 / yearly €29,99), CTA Abbonati mostra alert 'coming soon' (IAP non ancora integrato); Settings ha toggle __DEV__ per attivare Premium; dopo toggle ON → assistant sblocca la chat e mostra il messaggio di benvenuto/suggerimenti; home dashboard WeatherAdviceBlock: se non premium mostra teaser paywall, se premium mostra i consigli reali. IMPORTANTE: le testID chiave sono `assistant-paywall`, `assistant-screen`, `unlock-premium-btn`, `premium-screen`, `close-premium`, `plan-monthly`, `plan-yearly`, `subscribe-btn`, `restore-btn`, `manage-btn`. Il dev-toggle è disponibile solo quando l'app gira in DEV — nel preview Kubernetes __DEV__ è true. Nessun bug atteso, si tratta di verifica end-to-end."



# =====================================================================
# Iteration 22 — Twin Editor v1 POC (June 2026)
# =====================================================================
user_problem_statement: "Twin Editor v1 POC. Users can drag & drop existing rooms to compose their 2.5D Digital Twin. rooms collection = source of truth for what rooms exist; house_layout stores only position/dimension/rotation. HouseTwin on Home and Twin Editor must render the same schema."

backend:
  - task: "GET/PUT /api/house-layout"
    implemented: true
    working: true
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: true
        agent: "testing"
        comment: "Iteration 22 backend test: 10/10 passed. Fresh account returns empty placements + zero bbox; PUT persists correctly; unknown room_ids are silently dropped (both write and read); duplicate room_ids collapse; w/h clamped [1,6]; rotation normalized mod 360; deleting a room removes its placement on next GET; bbox computed correctly with negative coords; GET /api/preferences still works with new house_layout field."

frontend:
  - task: "Twin Editor screen (drag/drop composer)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/twin-editor.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Editor screen created. Loads rooms + saved layout, seeds with autoLayout if empty. Drag from palette to canvas (activateAfterLongPress 180ms). Drag placed room around, or drop outside to remove. Sage diamond grid appears ONLY during active drag (rule 1A). Footprints per canonical room: 1x1 small / 2x2 medium / 3x3 large — all square so raster assets never deform (rule 2B). Reachable from onboarding final overlay (query 'from=onboarding') with skip button + from My Home rooms tab (rule 3C). Save button PUTs /api/house-layout then navigates back or to home. Web preview cannot simulate long-press+drag reliably; needs device/manual QA."
  - task: "HouseTwin reads shared layout"
    implemented: true
    working: "NA"
    file: "/app/frontend/src/components/premium/HouseTwin.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "HouseTwin v3 accepts optional layout prop. reconcileLayout keeps stored placements and appends any new room to the right so newly created rooms appear on Home without editor re-open. Screenshot verified visual continuity between Editor and Home."

metadata:
  created_by: "main_agent"
  version: "1.2"
  test_sequence: 22
  run_ui: false

test_plan:
  current_focus:
    - "Twin Editor drag/drop UX (needs manual device QA)"
    - "Layout persistence across app restart"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 22 (Twin Editor v1 POC): backend endpoints implemented + 10/10 pytest cases green. Frontend Twin Editor screen at /twin-editor. Entry points: My Home rooms tab (button 'Compose your home') + optional final step of onboarding (from=onboarding). HouseTwin on Home reads the same schema so composition is identical. Footprint mapping: living_room/kitchen/garage=3x3, bedroom/office/garden=2x2, bathroom/laundry/balcony=1x1 (all square — no asset deformation). Auto-layout is seeded when no user layout exists. Rooms deleted from My Home are auto-removed from GET /api/house-layout thanks to server-side filter. Manual QA needed for drag/drop on real device — web preview cannot exercise long-press gestures."


# =====================================================================
# Iteration 23 — Twin Editor v1.2 (Isometric compositor + normalized scale)
# =====================================================================
user_problem_statement: "Correction pass on the Twin renderer. Compose rooms in ConnectLife style: adjacent rooms must visually merge (floors/walls contiguous). No background/checkerboard visible. Do NOT regenerate any asset. Also normalize scale across rooms via explicit worldScale, decoupling visual size from crop dimensions."

backend:
  - task: "GET/PUT /api/house-layout (unchanged from iter 22)"
    implemented: true
    working: true
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: false

frontend:
  - task: "ISO asset preprocessing (alpha strip + tight crop)"
    implemented: true
    working: true
    file: "/app/frontend/assets/rooms_iso/*.webp"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: true
        agent: "main"
        comment: "All 9 nano-banana WebPs processed: chroma-based bg detection (bg = desaturated pixels connected to perimeter) with dark-bg fallback for office. 2-px feather. Losslessly cropped to opaque bbox. ZERO artistic regeneration — same room content, just alpha extracted. Screenshots on ivory bg confirm clean silhouettes with no visible rectangular boundaries."
  - task: "Isometric compositor (roomIsoAssets.ts v2)"
    implemented: true
    working: true
    file: "/app/frontend/src/assets/roomIsoAssets.ts"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: true
        agent: "main"
        comment: "isoProject / isoRenderRect implement 30° isometric projection where adjacent grid cells share DIAMOND EDGES (not just corners). Geometry unified across all rooms (floor_center=0.66, half_h=0.33) so scale is independent of crop dimensions. worldScale per canonical room controls intentional visual size (1.0 large / 0.85 medium / 0.70 compact). Z-index by (gy+gx) for correct depth. Verified with 4-room scale test (Living+Kitchen+Bedroom+Bathroom) — coherent architectural scale confirmed."
  - task: "HouseTwin v4 (Home) — isometric renderer"
    implemented: true
    working: true
    file: "/app/frontend/src/components/premium/HouseTwin.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: true
        agent: "main"
        comment: "Rewrites Home twin using isoRenderRect. Adaptive cellW auto-fits any bbox to the canvas. Pinch/pan/double-tap preserved from v3. Home screenshot shows continuous 2.5D house diorama with no rectangular boundaries."
  - task: "Twin Editor v2 — iso compositor + ghost preview"
    implemented: true
    working: true
    file: "/app/frontend/app/twin-editor.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: true
        agent: "main"
        comment: "Full grid overlay REMOVED. During drag a discrete sage GHOST rhombus is drawn at the snap-target cells (dashed border + 10% fill). onDragMove wires the finger position → fingerToCell → ghost state. Same isoRenderRect renderer as HouseTwin so Editor↔Home compositions are pixel-identical. All prior gestures (long-press + drag, drag to remove, palette scroll) preserved."

metadata:
  created_by: "main_agent"
  version: "1.3"
  test_sequence: 23
  run_ui: false

test_plan:
  current_focus:
    - "Manual QA on device: long-press + drag + snap + save"
    - "Verify ghost preview shows only during drag (not at rest)"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 23 (Twin Editor v1.2 correction pass): Assets preprocessed WITHOUT regeneration — background chroma-stripped + lossless crop. New roomIsoAssets.ts v2 module with normalized geometry + per-room worldScale (large/medium/compact) so architectural scale is INTENTIONAL, not derived from crop dimensions. isoProject/isoRenderRect implement 30° iso projection making adjacent floor diamonds share edges (ConnectLife-style merged silhouette). HouseTwin v4 (Home) and Twin Editor v2 both consume the same isoRenderRect. Editor's full grid replaced with discrete GHOST PREVIEW (sage dashed rhombus) visible only during active drag. All prior functional work (house_layout API, reconcileLayout, palette dynamic from rooms, entry points from onboarding+My Home) preserved. Web preview screenshots verified: Home + Editor render the exact same layout with no visible bounding boxes / no checkerboard / no rectangular asset boundaries. Manual device QA still needed for drag gesture verification (playwright cannot simulate long-press+touch on RN Web reliably)."

# =====================================================================
# Iteration 24 — Twin Editor v1.3 (uniform modular scale)
# =====================================================================
user_problem_statement: "Rimuovi le worldScale differenziate per tipologia. Tutte le stanze devono renderizzare come stesso modulo architettonico. La differenza tra rooms deriva dal contenuto dell'asset, non da un multiplier. Footprint ≠ scale — il footprint decide lo spazio logico grid, la scala visuale rimane uguale per tutte."

frontend:
  - task: "Uniform world scale — remove per-room multipliers"
    implemented: true
    working: true
    file: "/app/frontend/src/assets/roomIsoAssets.ts"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: true
        agent: "main"
        comment: "WORLD_SCALE set to 1.0 for all 9 canonical rooms. Every module renders identically — differences between rooms now derive purely from asset content (furniture density) as the user requested, not from a scale multiplier."
  - task: "Uniform footprint (2×2) for all room types"
    implemented: true
    working: true
    file: "/app/frontend/src/houseLayout.ts"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: true
        agent: "main"
        comment: "FOOTPRINTS map normalized to 2×2 for every canonical room. reconcileLayout now FORCES uniform footprint on read, so any layout saved with legacy 1×1 or 3×3 values also renders at the new module scale. Auto-fit remains adaptive at the whole-house level (cellW), so if the composition doesn't fit the viewport we shrink the global scale, not individual room sizes."

metadata:
  created_by: "main_agent"
  version: "1.4"
  test_sequence: 24
  run_ui: false

test_plan:
  current_focus:
    - "Manual QA drag/drop on device"
    - "Fine-tune wall-bias offset if certain rooms need more vertical breathing room"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 24 — Uniform modular scale correction. Removed all per-room worldScale variations (was 1.0 / 0.85-0.90 / 0.70 per size class). Every room = 1.0 now. Also normalized footprints to 2×2 for all canonical rooms so grid logic matches visual uniformity. reconcileLayout forces 2×2 on legacy layouts so users with saved houses transition smoothly. Home + Editor screenshots verify: bathroom, bedroom, kitchen, living_room all render as the SAME architectural module. Differences visible only via asset content (bathroom looks emptier because it has fewer furniture pieces — as intended by the user). Global cellW auto-fits the whole composition to viewport."


# =====================================================================
# Iteration 25 — FASE 1: Day 0 & new scheduling (June 2026)
# =====================================================================
user_problem_statement: "Day 0 rule — a new user must NOT open the app to a wall of overdue tasks. The first occurrence of every recurring task should be scheduled a full recurrence interval ahead of `now` (e.g. monthly = 30 days from today, not 2). Any staggering across tasks should only push forward, never backward. BACKWARD COMPATIBILITY: do NOT touch tasks/completions for users with data already; changes only apply to *creation* flows (seed on empty DB, onboarding apply, add-preset-to-room, add-room)."

backend:
  - task: "initial_next_due_offset() helper + recurrence-based Day 0 scheduling"
    implemented: true
    working: true
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Added helper `_recurrence_interval_days(rule)` and `initial_next_due_offset(rule)` in server.py. Applied at all task-creation sites."
      - working: false
        agent: "testing"
        comment: "11/12 pytest passed; 1 legit bug: the `today = now_utc().replace(hour=9,...)` anchor produced sub-24h offsets when onboarding runs after 09:00 UTC. Daily wipe_kitchen_counters landed +0.41d instead of +1d."
      - working: true
        agent: "main"
        comment: "Introduced `_schedule_anchor()` helper that rolls to tomorrow 09:00 UTC if today's 09:00 is already past. Applied at 3 sites (seed_if_empty, generate_tasks_for_room, onboarding_apply). Also patched create_completion to advance from max(now, prev_next_due) so completing early no longer shifts rhythm backward. All 12 pytest cases now green."

metadata:
  created_by: "main_agent"
  version: "1.5"
  test_sequence: 25
  run_ui: false

test_plan:
  current_focus:
    - "initial_next_due_offset() helper + recurrence-based Day 0 scheduling"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 25 — Phase 1 of the 5-Phase stabilization plan. Only backend seeding/scheduling logic was touched. All existing tasks/completions in the DB stay untouched. Please test the onboarding_apply flow end-to-end and verify no task has next_due in the past or today (should always be >= now + 1 day for daily, up to now + interval_days for higher frequencies). Also verify _distribute_next_due still respects daily_time_budget when pushing forward across budget conflicts."


# =====================================================================
# Iteration 26 — FASE 2: Postpone / Reschedule (June 2026)
# =====================================================================
user_problem_statement: "Users must be able to postpone a task easily (Tomorrow / +3 days / +1 week) without creating a completion or hurting the health score. Backend endpoint + Task Detail UI. Track postpone_count on the task for future analytics."

backend:
  - task: "POST /api/tasks/{id}/postpone endpoint"
    implemented: true
    working: true
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: "NA"
        agent: "main"
        comment: "New endpoint. Task.postpone_count + last_postponed_at added (backward compatible)."
      - working: true
        agent: "testing"
        comment: "All 7 cases pass (days=3, days=7, until=future, until=past→400, empty body→400, unknown id→404, completion-after-postpone advances forward)."

frontend:
  - task: "Postpone UI in Task Detail (row with next_due + chip + Alert menu)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/task/[id].tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "New row under subtitle: left shows 'Next due: <formatted date>', right has 'Postpone' chip (testID `postpone-btn`). Tapping opens native Alert with 3 quick options: Tomorrow / In 3 days / In 1 week (i18n: tasks.postpone_tomorrow/3_days/1_week). Successful postpone updates task in-place, reschedules notifications (best-effort), triggers success haptic. i18n keys added to en.json and it.json (DE/FR/ES/PT fall back to EN). Screenshot on web preview confirms clean layout with sage 'Postpone' pill next to date. NOTE: iOS/Android native Alert menu can only be validated on-device — web renders it as browser confirm."

metadata:
  test_sequence: 26

test_plan:
  current_focus:
    - "POST /api/tasks/{id}/postpone endpoint"
    - "Postpone UI in Task Detail (row with next_due + chip + Alert menu)"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 26 — Phase 2 done. Backend endpoint tested via curl (postpone 8/14 → 8/17, count=1, last_postponed_at set). Frontend UI verified via screenshot (clean pill + date row above mode selector). Please backend-test the postpone endpoint with the 8 cases in the task status_history above. FRONTEND: only verify the button renders and the correct Alert options are triggered on tap (options shown = Tomorrow/3 days/1 week + Cancel). Do NOT test on-device native Alert dispatch (web-only limit)."


# =====================================================================
# Iteration 27 — FASE 3 + FASE 4 (June 2026)
# =====================================================================
user_problem_statement: "FASE 3 — When adding an appliance, ask the user for the last maintenance date. If 'unknown', the created maintenance tasks are flagged is_suggestion=true so they DO NOT hurt the Health score. Tasks show a 'Plan it' CTA in Task Detail to convert them to real tasks. FASE 4 — Below any checklist with 2+ items, show a secondary CTA 'Check all remaining (N)' that ticks all currently-unchecked items in a single tap. User still confirms the completion with the primary CTA."

backend:
  - task: "Task.is_suggestion field + apply-suggestions last_done map + Health Score exclusion"
    implemented: true
    working: "NA"
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Added optional Task.is_suggestion (default False) — backward compatible. `ApplySuggestionsPayload` now accepts optional `last_done: {index: ISO_datetime | null}` map. Per-index behaviour: (a) if last_done provided → next_due = advance(last_done + interval), is_suggestion=False, last_completed_at populated; (b) if omitted/null → next_due = now + interval, is_suggestion=True, last_completed_at=None. compute_health_score filters out is_suggestion=True tasks so brand-new appliances with unknown history don't dent the score. TaskUpdate accepts is_suggestion so PATCH /api/tasks/{id} with {is_suggestion: false} promotes a suggestion into a live task. TESTS: (a) POST /apply-suggestions with last_done={'0': <3d_ago_ISO>, '2': <90d_ago_ISO>}, indices=[0,1,2] → task[0] and task[2] have is_suggestion=False and last_completed_at set; task[1] has is_suggestion=True and last_completed_at=None; (b) health-score BEFORE any suggestions == health-score AFTER creating 5 suggestion-tasks; (c) PATCH /tasks/{id} {is_suggestion:false} → task now counted in health-score."

frontend:
  - task: "Add-appliance modal: last_service_option chips"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/new-appliance.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Suggestions modal now shows a title 'When was this last serviced?' + 4 chip options: I'm not sure (default) / Recently / Weeks ago / Months ago (testID last-service-<opt>). Selection maps to a concrete ISO date (or null for 'unknown') that is passed to applySuggestions via the new optional `last_done` map. Hint text explains what 'unknown' means for the health score. i18n keys added to en/it (fallback EN for DE/FR/ES/PT)."

  - task: "Task Detail: Suggestion banner + Plan it CTA"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/task/[id].tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "New banner (testID plan-it-btn) visible only when task.is_suggestion === true. Sage/brand background, 'Suggested' badge + short body + primary 'Plan it' button. Tapping calls PATCH /tasks/{id} {is_suggestion:false}, updates task in-place, and the banner disappears. Positioned between subtitle and postpone row."

  - task: "Task Detail: Complete All shortcut below checklist"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/task/[id].tsx"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Dashed pill button 'Check all remaining (N)' (testID check-all-btn) appears below the checklist only when activeChecklist.length >= 2 AND checked.size < activeChecklist.length. Tapping fills the entire checked Set in one go so the user can complete the task with a single primary CTA tap. Selection haptic on tap. Verified visually via screenshot (button visible below the 4-item checklist)."

metadata:
  test_sequence: 27

test_plan:
  current_focus:
    - "Task.is_suggestion field + apply-suggestions last_done map + Health Score exclusion"
    - "Add-appliance modal: last_service_option chips"
    - "Task Detail: Suggestion banner + Plan it CTA"
    - "Task Detail: Complete All shortcut below checklist"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 27 — Phases 3 and 4 done. Backend smoke-tested via curl (unknown → is_suggestion=True, health=94 unchanged; known → is_suggestion=False + last_completed_at set + next_due = last_done + interval). Frontend UI verified via screenshot (Complete All button visible, Postpone chip visible). Please test the whole apply-suggestions + PATCH flow end-to-end per the status_history detail. Also verify existing endpoints regression (POST /api/completions unaffected, POST /api/onboarding/apply still works). Do NOT frontend-test the Alert-dispatch of the postpone action (web-only limit already documented in iteration 26)."


# =====================================================================
# Iteration 28 — FASE 5: SuperMat 2× alpha cleanup on ALL room assets
# =====================================================================
user_problem_statement: "Legacy iso room WebP files carried an off-white halo baked into the transparent + semi-transparent pixels (~242,239,231 residue from a rendered checkerboard bg). Nano-Banana source PNG/WebP files exist in /app/frontend/assets/rooms/*_micro.{png,webp} with the checker still visible; extract a clean alpha from those instead of trying to salvage the corrupt live files. Priorities: 1) NO white/cream halo, 2) natural anti-aliased edge (not a hard cut), 3) walls/floor/details fully preserved, 4) silhouette coherent on the app's real dark bg."
frontend:
  - task: "Room iso asset alpha cleanup — SuperMat 2× batch"
    implemented: true
    working: true
    file: "/app/frontend/scripts/supermat_v2.py + supermat_batch.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
      - working: false
        agent: "main"
        comment: "First attempt (edge_cleanup_v3) worked on the already-corrupted WebP files and produced release-blocking jagged edges in dark mode. Rolled back."
      - working: true
        agent: "main"
        comment: "Second attempt (SuperMat) works on the Nano-Banana source files (/assets/rooms/*_micro.{png,webp}) which have the raw transparency checker (205 ↔ 254 alternating cells) baked in. Pipeline: (1) 2× Lanczos upscale, (2) sample two checker modes from 4 corner patches with median-split on luminance, (3) candidate mask = strictly grayscale (|R-G|<3 & |G-B|<3) within checker luminance envelope — this permits the 3-px transition band between cells but rejects cream walls (walls have subtle warm colour cast, R/G/B differ), (4) 8-connectivity corner-seeded flood-fill picks only the true outer bg, (5) 2-iteration adjacency expansion catches remaining aliased edge pixels, (6) build_alpha_v2 uses σ=1.5 Gaussian for a natural 2-3 px anti-aliased skirt, (7) connectivity-based residue cleanup zeros ALL disconnected opaque islands smaller than the main room blob (killed 387 stray checker components on living_room), (8) defringe recovers foreground colour on semi-transparent pixels using mean of the two checker modes, (9) 2× Lanczos downscale on RGBA. Applied to all 9 assets: balcony/bathroom/bedroom/garage/garden/kitchen/laundry/living_room/office. Verified in-app: HouseTwin composed on dark background renders coherently with all-9 rooms, no halo, no jagged teeth. Backup of pre-batch state in /app/frontend/assets/rooms_iso/_previews/originals/. Total size 946KB → 1293KB (+37%, acceptable for the alpha quality gain)."

metadata:
  test_sequence: 28

test_plan:
  current_focus: []
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 28 — Phase 5 (SuperMat 2× batch). User approved living_room test result and Option A (apply to all). Batch complete. In-app dark-mode screenshot confirms coherent silhouette across all 9 rooms with no halo. App is now feature-complete for the pre-release 5-phase plan."



# =====================================================================
# Iteration 31 — Context-aware task generation + Health Score v4
# =====================================================================
user_problem_statement: "Fix task generation so rooms/features/appliances the user didn't declare (plants, hedges, garden, garage extras, outdoor furniture, curtains…) don't produce tasks. Add feature flags (plants, garden, hedges, outdoor_furniture, car, fireplace, barbecue, pool). Distinguish core vs optional tasks. Rebalance Health Score so a user with no true delays is 100 (not 93). Fix i18n leaks (Bathroom→Bagno, 'Ogni X giorni'). Preserve manual tasks + completion history on regenerate."

backend:
  - task: "Feature-gated task generation (requires + impact)"
    implemented: true
    working: true
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "Added home_features:List[str] to Preferences + OnboardingApply + PreferencesUpdate. Tagged ROOM_TASK_PRESETS entries (water_plants_terrace, water_plants_balcony, water_garden, trim_hedges, clean_terrace_furniture, check_car_tools, wash_curtains, wash_sofa_covers, clean_lampshades) with 'requires' + 'impact'. Added helpers compute_effective_features + preset_is_active. Onboarding_apply and /plan/regenerate now filter presets by feature+appliance-implied features. Task model got 'impact: core|optional' and 'requires: List[str]'. Verified via curl: with empty home_features and rooms {kitchen,bathroom,bedroom,living_room,balcony,garden,garage,terrace} → 0 plant/garden/hedge/car/outdoor_furniture tasks. With home_features=['plants','hedges','car','outdoor_furniture'] → 7 optional tasks created, correctly gated. APPLIANCE_TO_FEATURE map ensures registered appliances (e.g. barbecue) imply their feature."
  - task: "Health Score v4"
    implemented: true
    working: true
    file: "/app/backend/server.py compute_health_score"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "Rewrote score: no baseline penalty for history, optional tasks weight 0, per-task grace curve (1d→0.5, 3d→1.5, 7d→4.5, plateau 8pt), consistency is +0..+5 bonus only, floor 40. Verified: home with 5 optional tasks 15d overdue → 100 (excluded). 1 core 1d → 100. 2 core 3d → 99. 5 core 7d + 3 more overdue → 80. Previous v3 gave 93 for an active user with no overdue; v4 correctly gives 100."
  - task: "Loft (Solaio) room key + Attic Italian → Mansarda"
    implemented: true
    working: true
    file: "/app/backend/server.py + /app/frontend/src/i18n/locales/{it,en}.json"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "Added loft to DEFAULT_ROOMS + ROOM_TASK_PRESETS (sparser than attic). Renamed IT rooms.attic 'Solaio'→'Mansarda' and added rooms.loft='Solaio'. Added to onboarding ROOM_OPTIONS."
  - task: "Room rename preserves i18n key + custom_name"
    implemented: true
    working: true
    file: "/app/backend/server.py update_room + /app/frontend/src/api.ts translateRoomName"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "Previously PATCH /rooms dropped 'key' on rename, leaking English preset names in IT UI. Now stores user-authored name in Room.custom_name and PRESERVES key. Frontend translateRoomName prioritizes custom_name > localized(key) > raw name."

frontend:
  - task: "Onboarding step 7 — Home features (Racconta la tua casa)"
    implemented: true
    working: true
    file: "/app/frontend/app/onboarding.tsx + locales"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "Added new skippable step at index 7 (Location→8, Summary→9). Contextual toggles: plants, garden, hedges, outdoor_furniture, car, fireplace, barbecue, pool. Toggles requiring specific rooms only visible when relevant rooms selected. Visual style consistent with existing PremiumCard/SelectableCard system, no emoji, Ionicons-only. FEATURE_OPTIONS state + toggleFeature + payload propagation to /api/onboarding/apply."
  - task: "Rooms step — Studio, Cellar, Attic, Loft added"
    implemented: true
    working: true
    file: "/app/frontend/app/onboarding.tsx ROOM_OPTIONS"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "Expanded ROOM_OPTIONS from 8 to 16 rooms: added dining, studio, entryway, storage, cellar, attic (Mansarda), loft (Solaio), terrace. Existing 8 preserved."
  - task: "Appliances hint (extendable catalog)"
    implemented: true
    working: true
    file: "/app/frontend/app/onboarding.tsx"
    stuck_count: 0
    priority: "low"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "Added discreet hint below the appliance grid: 'Non trovi qualcosa? Potrai aggiungere altri elettrodomestici e dispositivi in qualsiasi momento dalla tua casa.' with proper localization in all 6 languages."
  - task: "Settings → Home Features editor + controlled regenerate"
    implemented: true
    working: true
    file: "/app/frontend/app/settings.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "New HomeFeaturesEditor component with per-feature Switch. Save triggers PUT /api/preferences with home_features, then prompts user to regenerate plan (opt-in, not forced). regeneratePlan preserves manual tasks + completion history."
  - task: "i18n fix — custom_days interval=1 → 'Giornaliera'"
    implemented: true
    working: true
    file: "/app/frontend/src/api.ts localizedFrequencyLabel + /app/frontend/app/new-task.tsx freqLabel"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "Fixed the 'Ogni X giorni' template leak. When frequency='custom_days' AND interval=1, both localizedFrequencyLabel (helper used everywhere) and new-task freqLabel now return tasks.freq.daily → 'Giornaliera'."

metadata:
  test_sequence: 31

test_plan:
  current_focus:
    - "Feature-gated task generation (requires + impact)"
    - "Health Score v4"
    - "Onboarding step 7 — Home features"
    - "Settings → Home Features editor"
    - "i18n fix — custom_days interval=1"
    - "Room rename preserves i18n key + custom_name"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 31 — Major refactor per user spec. Please test the following end-to-end scenarios: (1) Fresh onboarding with only standard rooms → NO plant/hedge/garage/car tasks appear. (2) Onboarding with balcony but no plants feature → no water_plants_balcony task. (3) Onboarding with balcony + plants → water_plants_balcony present. (4) Onboarding with garden without hedges → no trim_hedges. (5) Onboarding with garden + hedges → trim_hedges present. (6) Garage without car → no check_car_tools. (7) Garage + car → check_car_tools present. (8) Feature added later via Settings → Home Features editor → user prompted to regenerate → new tasks appear, manual tasks + completions preserved. (9) Feature removed via Settings → user prompted to regenerate → obsolete tasks removed. (10) Health Score v4 for fresh user w/ no overdue → 100 (previously 93). (11) Health Score with only optional tasks overdue → unchanged (100). (12) Health Score with 1 core task 1d overdue → 100 or 99. (13) Health Score with 5 core 7d overdue → ~78-82. (14) i18n: no 'Bathroom'/'Kitchen'/'Ogni X giorni' leaks anywhere in Italian UI (tasks screen, home, my-home, insights, twin editor, AI chat context). Backend already smoke-tested via curl (feature gates work, score v4 numeric targets met). Priority is FRONTEND E2E testing since backend is validated. Skip Digital Twin asset checks. Test credentials: existing app state (no auth). Verify with LANG=it."


# =====================================================================
# Iteration 33 — P0 SIWA multi-tenant regressions (Jun 2026)
# =====================================================================
user_problem_statement: "After transitioning to a multi-tenant backend architecture with Sign In With Apple (SIWA), the app has P0 critical regressions: (1) session persistence fails after killing/reopening the app (returns to SIWA prompt), (2) newly onboarded data is not persisted, (3) 403 Forbidden errors when creating rooms or appliances on the user's own Home, (4) location/weather saving is broken. DO NOT execute the legacy data migration until fully fixed."

backend:
  - task: "Auth refresh datetime tz-mismatch fix (P0 root cause)"
    implemented: true
    working: true
    file: "/app/backend/auth_module.py + /app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: false
        agent: "main"
        comment: "ROOT CAUSE FOUND: POST /api/auth/refresh crashed with 500 'TypeError: can't compare offset-naive and offset-aware datetimes' at auth_module.py:333. Motor returned expires_at as naive datetime, now_utc() is UTC-aware. This single bug cascaded: session persistence failure (refresh fails on cold start → clearSession → sign-in), 403s on CRUD (access token expires after 15 min → interceptor tries refresh → 500 → session cleared), onboarding data loss (session dies mid-flow), location/weather (prefs saved but session then dies)."
      - working: true
        agent: "main"
        comment: "Fix 1: auth_module refresh_session now safely normalises tzinfo before comparison. Fix 2: Motor client configured with tz_aware=True, tzinfo=UTC in server.py — prevents this class of bug in all future datetime reads. Verified via /app/backend/tests/diag_siwa_flow.py: 26/26 checks PASS. Includes: multiple refresh rotations (3 consecutive OK; previous RTs invalidated), cold-start with expired AT + valid RT recovers session with same account_id/home_id, logout revokes RT (subsequent refresh → 401), delete-account wipes home data + revokes sessions (refresh → 401, /me → 401), cross-tenant isolation (B with X-Home-Id of A → 403), B tier=free (no Premium leak)."
  - task: "SubscriptionProvider auth-aware refresh (prevents 401 storm at cold start)"
    implemented: true
    working: true
    file: "/app/frontend/src/subscription-context.tsx"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: "SubscriptionProvider now subscribes to the auth store. It only calls subscriptionStatus() when both account_id + home_id are hydrated, and it clears cached tier/entitlement on logout (prevents Account A's Premium leaking to Account B). Loading spinner ends when auth hydration finishes."
  - task: "Diagnostic auth logging (HOMETPM_AUTH_DEBUG flag)"
    implemented: true
    working: true
    file: "/app/backend/auth_module.py + /app/backend/server.py + /app/frontend/src/auth/store.ts"
    stuck_count: 0
    priority: "low"
    needs_retesting: false
    status_history:
      - working: true
        agent: "main"
        comment: "Added verbose auth tracing: backend logs require_home_scope input/decision, apple_login, create_home_for_account, refresh_session, scope_middleware requests+rejections. Frontend logs initAuth, signInWithApple, ensureHome, refreshSession. Backend controlled by HOMETPM_AUTH_DEBUG=1 env (currently ON in /app/backend/.env). Frontend controlled by AUTH_DEBUG constant in store.ts (currently ON). Both will be disabled AFTER E2E validation."

frontend:
  - task: "SIWA session lifecycle (cold-start restore)"
    implemented: true
    working: "NA"
    file: "/app/frontend/src/auth/store.ts + /app/frontend/app/index.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Backend refresh is now stable. Client logic already reads SecureStore + calls refreshSession() at boot in NativeGate. Needs verification: after signIn + full app kill, reopen must NOT show /sign-in (goes straight to /(tabs)/home). This is currently untested from the frontend testing angle."

metadata:
  test_sequence: 33

test_plan:
  current_focus:
    - "Auth refresh datetime tz-mismatch fix (P0 root cause)"
    - "SubscriptionProvider auth-aware refresh"
    - "SIWA session lifecycle (cold-start restore)"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 33 — P0 SIWA regressions. Root cause identified + fixed: /api/auth/refresh was crashing 500 on 'can't compare offset-naive and offset-aware datetimes'. This single bug caused all 4 regressions cascade (session loss, 403 CRUD, onboarding wipe, location/weather). Backend verified via /app/backend/tests/diag_siwa_flow.py (26/26 PASS). Please test BACKEND with focus on: (1) SIWA lifecycle — create fake account+session via seed helpers (see /app/memory/test_credentials.md), verify /api/auth/refresh returns 200 consistently, verify rotated refresh tokens invalidate old ones. (2) Multi-tenant isolation — create Account A + Account B, verify B cannot read A's rooms/preferences/subscription (X-Home-Id spoofing → 403). (3) Onboarding lifecycle — new account, no home → GET /api/rooms 403; POST /api/auth/homes → 200 + rotated AT; POST /api/onboarding/apply with new AT → 200; GET /api/preferences returns location; POST /api/rooms creates room. (4) Delete-account — DELETE /api/auth/account wipes home data (rooms.count==0, preferences.count==0), sessions revoked. FRONTEND testing not possible in web preview (Apple SIWA requires real iOS device); frontend layer relies on the fixed backend + auth store logic that's already in place. Focus testing agent efforts on BACKEND side. DO NOT run migrate-legacy-singleton. Diagnostic logging active via HOMETPM_AUTH_DEBUG=1 — will be disabled after test passes."


# =====================================================================
# Iteration 34 — P0 SIWA regressions found in REAL TestFlight (Jun 2026)
# =====================================================================
user_problem_statement: "Iteration 33 backend E2E passed 56/56 but real iPhone TestFlight testing revealed the P0 is still open: (a) location search 'Cornaredo' returns NO results — user cannot pick a city; (b) after kill/reopen the app skips signin (session works) but sends the user BACK TO ONBOARDING from scratch — data not recognized/persisted; (c) sign-in screen shows the wrong Emergent placeholder logo. Fix all three in a single intervention."

backend:
  - task: "Weather/search public endpoint (unblocks location picker at onboarding)"
    implemented: true
    working: true
    file: "/app/backend/server.py LEGACY_UNAUTHENTICATED_PREFIXES"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: false
        agent: "main"
        comment: "ROOT CAUSE #2: /api/weather/search was gated by scope_middleware → require_home_scope. During onboarding step 8 (location picker), the user has JUST signed in but hasn't reached the 'apply' page yet (which is what calls ensureHome). So their JWT has home_id=null → 403 → search returned empty results → user could not select 'Cornaredo' or any city → couldn't proceed. This is the search-bug the user reported."
      - working: true
        agent: "main"
        comment: "Fix: added /api/weather/search to LEGACY_UNAUTHENTICATED_PREFIXES. The endpoint is a pure Open-Meteo geocoding proxy with NO user data — it takes ?q=CityName and returns candidates. Verified via diag_siwa_flow: GET /api/weather/search?q=Cornaredo returns 200 with 1 result WITHOUT bearer AND WITH bearer but no home membership. Not affected: /api/weather (current weather) still requires home context because it reads preferences.location as fallback."

frontend:
  - task: "Skip() must call ensureHome (prevent cold-boot onboarding loop)"
    implemented: true
    working: true
    file: "/app/frontend/app/onboarding.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: false
        agent: "main"
        comment: "ROOT CAUSE #3 (cold-boot onboarding loop): The onboarding 'Skip' button (visible from step 1 in the header) only called HomeTPM.skipOnboarding() which just marks preferences.onboarding_completed=true. It did NOT call ensureHome. So a user who skipped had: state.homeId = null (never set) → SecureStore KEY_HOME = null → on cold boot, initAuth reads null homeId → refreshSession backend returns null home_id (no membership exists) → app-gate: 'no homeId → onboarding' → INFINITE LOOP. This is the bug the user hit when they couldn't proceed past step 8 (location search broken) and hit Skip."
      - working: true
        agent: "main"
        comment: "Fix: skip() now dynamically imports ensureHome and calls it FIRST (idempotent — returns existing home if any), then skipOnboarding. This guarantees the account has a Home + membership after any successful skip path. Combined with the weather/search fix, users can now either (a) complete onboarding proper OR (b) hit Skip — both paths create a home and prevent the cold-boot loop."
  - task: "HomeTPM branded logo (replaces Emergent placeholder)"
    implemented: true
    working: true
    file: "/app/frontend/assets/images/{icon,adaptive-icon,favicon,splash-image,app-image}.png + /app/frontend/scripts/gen_hometpm_logo.py"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: false
        agent: "main"
        comment: "The default Emergent 'e' placeholder was still baked into all icon slots (icon.png, adaptive-icon.png, favicon.png, splash-image.png, app-image.png). Sign-in screen showed the blue-e placeholder inside a subtle brand-tinted ring."
      - working: true
        agent: "main"
        comment: "Fix: added /app/frontend/scripts/gen_hometpm_logo.py — Pillow-based generator that produces all 5 assets from a single palette (brand green gradient + white house silhouette + door cutout + baseline underline). Regenerated every icon. Updated sign-in.tsx logo ring to solid brand primary (was tinted) and enlarged the logoImg to 96×96. Assets are LOCAL — no remote URL, no preview dependency. Screenshot confirms clean composition on the sign-in screen."

metadata:
  test_sequence: 34

test_plan:
  current_focus:
    - "Weather/search public endpoint"
    - "Skip() must call ensureHome"
    - "HomeTPM branded logo"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "Iteration 34 — Real TestFlight P0 fix. Three fixes, one intervention. (1) /api/weather/search added to LEGACY_UNAUTHENTICATED_PREFIXES — location picker now works during onboarding when user has no home yet. Verified via diag_siwa_flow: GET /api/weather/search?q=Cornaredo returns 200 + 1 result, with AND without bearer. (2) onboarding.tsx skip() now calls ensureHome() before skipOnboarding. This prevents the cold-boot onboarding loop that hit real users: they couldn't pick a city → hit Skip → no home created → homeId=null → cold-boot gate sends them back to onboarding forever. (3) HomeTPM app icon + splash + sign-in logo regenerated from scratch (script committed at /app/frontend/scripts/gen_hometpm_logo.py). All assets LOCAL (no Emergent placeholder, no remote URL). Please test BACKEND with focus on the weather search endpoint accessibility (with/without bearer, with/without home), plus a full lifecycle simulation: seed account with NO home → GET /api/weather/search must succeed → POST /api/auth/homes → GET /api/preferences empty → POST /api/onboarding/apply with location → GET /api/preferences.location populated → kill/reopen simulated via refresh_session → home_id round-trips correctly. Full existing 30-test suite in /app/backend/tests/test_p0_siwa_regressions.py must ALSO still pass. Diagnostic logging left OFF by default. Migrate-legacy-singleton STILL BLOCKED."


# =====================================================================
# Iteration 35 — Refresh token race condition after inactivity (Aug 2026)
# =====================================================================
user_problem_statement: "TestFlight regression: after ~1h of inactivity, reopening the app skipped SIWA (session appears alive), Digital Twin loaded, but weather/location/AI advice + subsequent CRUD calls silently failed. A SECOND kill/reopen forced SIWA again — after re-login all data was intact. Data is not being lost — the CLIENT is losing the session mid-lifecycle. User asked for an audit of initAuth/refreshSession/interceptor with a single-flight guarantee for /auth/refresh."

frontend:
  - task: "Module-level single-flight refresh (auth/store.ts)"
    implemented: true
    working: true
    file: "/app/frontend/src/auth/store.ts + /app/frontend/src/api.ts"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: false
        agent: "main"
        comment: "ROOT CAUSE #4: refreshSession() was previously NOT single-flight at the module level. The axios interceptor had its own local `refreshingPromise` but NativeGate.refreshSession() (called at cold-boot for session validation) went AROUND it. If NativeGate + interceptor both fired near-simultaneously, they each sent the SAME refresh_token to /api/auth/refresh. Backend rotates atomically → the first request succeeds, the second arrives invalidated → 401 → the client's catch block called clearSession() → tokens wiped even though the FIRST refresh had just succeeded and persisted new ones. All subsequent API calls then failed with 401 (no bearer) → app appeared 'stuck' until user killed and reopened, at which point the tokens were missing so a fresh SIWA was requested."
      - working: true
        agent: "main"
        comment: "Fix (minimal): promoted refreshSession() to a module-scoped single-flight promise. Every caller (NativeGate, axios interceptor, any future code path) coalesces onto the same `_refreshInFlight` reference. Backend receives EXACTLY ONE /api/auth/refresh call per token expiry, regardless of how many concurrent 401s arrive on the client. Also hardened the catch block: only 401/410 responses call clearSession() — network errors, 5xx, timeouts now leave the session intact (user can recover on next attempt instead of being forced into re-SIWA). Removed the now-redundant local `refreshingPromise` in api.ts interceptor. Backend-side validation: /app/backend/tests/diag_siwa_flow.py includes new checks — 10 concurrent /auth/refresh with same RT → exactly 1 OK + 9 rejected (atomicity confirmed); 3 consecutive refresh cycles preserve account_id + home_id; /auth/me after 3 cycles returns 200 (chain intact). Total 39/39 checks green."

metadata:
  test_sequence: 36

test_plan:
  current_focus:
    - "Digital Twin V2 Session 3 — Backend persistence /api/twin/home"
    - "Digital Twin V2 Session 3 — Frontend sync layer + Editor binding"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: "BLOCCO E · Suggestion → Task scheduling. Implemented POST /api/suggestions/{id}/schedule with STRONG atomicity guarantees. Two P0 bugs found and fixed while writing the integration suite: (1) SuggestionScheduleRequest defaulted task_type='routine' / impact='optional' → the endpoint fallback `payload.task_type or doc.suggested_task_type or …` always short-circuited on the pseudo-default, silently downgrading every maintenance / inspection suggestion to a routine Task. Fix: defaults switched to None so per-rule suggested_task_type wins. (2) Non-atomic transition (insert Task → update Suggestion) allowed double-tap / retry to create duplicate Tasks. Fix: atomic `find_one_and_update` claim (active → scheduled) with pre-generated task.id BEFORE inserting the Task; on task-insert failure the claim is rolled back so the Suggestion stays active. Added rollback on `pymongo` errors. New integration test suite `/app/backend/tests/test_blocco_e_suggestion_schedule.py` covers 14 scenarios: happy paths per task_type, room/appliance propagation, user overrides, sequential idempotency, 5-way concurrent double-tap, semantic dedup against pre-existing Task, dismissed → 400, unknown id → 404, dashboard isolation, invalid task_type override → 4xx + no state mutation. All 14 green. SIWA diag (36 checks) still green. PLEASE test BACKEND + FRONTEND: (a) backend regression — run /app/backend/tests/test_blocco_e_suggestion_schedule.py and /app/backend/tests/diag_siwa_flow.py; (b) frontend flow — Home screen, tap Schedule on a Smart Suggestion card, ScheduleSuggestionModal opens with the suggestion title, radio-select a frequency, tap Confirm, verify the card disappears from the carousel and the scheduled Task appears in the Tasks list. Test double-tap on Confirm too."
  - task: "BLOCCO E — POST /api/suggestions/{id}/schedule (Suggestion → Task, atomic)"
    implemented: true
    working: "NA"
    file: "/app/backend/server.py (SuggestionScheduleRequest + suggestions_schedule) + /app/backend/tests/test_blocco_e_suggestion_schedule.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: false
        agent: "main"
        comment: "Root cause A: SuggestionScheduleRequest defaulted task_type='routine' / impact='optional'. The endpoint fallback (`payload.task_type or doc.suggested_task_type or 'routine'`) evaluated the string default as truthy and NEVER fell through to the Suggestion's per-rule declaration. Every maintenance/inspection Smart Suggestion was silently downgraded to routine/optional at scheduling time. Root cause B: the endpoint inserted the Task first and updated the Suggestion state second — non-atomic. A double-tap / retry could pass the initial state==active check twice and create duplicate Tasks; a failure between the two writes could leave a Task orphaned by an active Suggestion (allowing the user to schedule again, producing yet another duplicate)."
      - working: true
        agent: "main"
        comment: "Fix A: defaults on SuggestionScheduleRequest.task_type / .impact switched to None so the endpoint fallback correctly resolves user_override > suggestion.suggested_task_type > semantic default. Fix B: two-step write inverted and made atomic. STEP 1 = `find_one_and_update({id, state:'active'}, {$set: {state:'scheduled', scheduled_task_id: pre_id}})` — only one caller can win the claim; every concurrent retry sees no active suggestion and takes the idempotent path returning the pre-linked Task with created=False. STEP 2 = task insert with the pre-generated id; on failure the suggestion state is rolled back to 'active' so the user can retry. Semantic Task dedup path also converted to conditional claim. Added pymongo ReturnDocument import. Verified with /app/backend/tests/test_blocco_e_suggestion_schedule.py (14/14 green): task_type is now correctly routine/maintenance/inspection per Suggestion, room_id/appliance_id propagate, user overrides win, 5-way concurrent scheduling produces exactly 1 Task with exactly 1 `created=True` response, semantic dedup against pre-existing equivalent Task links without duplicating, dismissed → 400, unknown → 404, invalid task_type → 4xx with suggestion left active. SIWA diag (36 checks) still green. Awaiting testing_agent regression."

agent_communication:
  - task: "Digital Twin V2 Session 3 — GET/PUT /api/twin/home backend persistence"
    implemented: true
    working: "NA"
    file: "/app/backend/twin_module.py + /app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Fresh implementation. NEW file twin_module.py with router mounted at /api/twin. GET /home → 200 with config or 404 not_found. PUT /home → creates on first call (revision=1) or updates (bumps revision). baseRevision optional; when provided and stale → 409 with current server doc so client can backup. Server-authoritative updatedAt (ISO-8601 UTC). Uses the scoped-DB proxy for strict per-home isolation. SCOPED_COLLECTIONS updated. Unique index home_id_unique_1 added. Startup ok, health 200, anonymous 401, bad-token 401 all verified via curl. NEEDS_TESTING for: valid-token happy path, PUT create/update, revision conflict 409, cross-user isolation (User A ≠ User B), and DELETE."


agent_communication:
  - agent: "main"
    message: "NEO Verification Pass · Final QA (June 2026). Eseguita verifica finale completa prima del test su device fisico. RISULTATI: (1) Regression backend — 6 suite NEO/BLOCCO tutte verdi (test_blocco_e_suggestion_schedule 17/17, test_blocco_e_adversarial 3/3, test_blocco_f_appliance_rooms 6/6, test_blocco_gj_regression scenari A/B/C, test_neo_dup_suggestions 3/3, test_neo_multi_appliance 5/5); smoke_iter43 verde; 56/56 pytest verdi (iter53 security + iter34 weather + p0 SIWA). (2) Fix TypeScript blocker: onboarding.tsx:335 tipo `Array<Record<string, unknown>>` incompatibile con ApplianceInstance in api.ts → refactor con `type ApplianceInstancePayload` locale allineato. tsc --noEmit ora ✅. (3) Cleanup lint onboarding.tsx: 2 warning risolti (Array<T> → T[]; ApplianceTile dead code rimosso). onboarding.tsx ora 0 warning, 0 errori. (4) Metro bundle 1791 moduli ✅. (5) QA Statistics con dati reali via seed script (16 completions backdated su 60d): 3 periodi (7d/30d/1y) verificati end-to-end; ogni periodo restituisce dati numericamente distinti; screenshot mostra Salute Casa 100, streak 1/3, 9 attività totali, bar chart con date reali, line chart cumulativa, STANZE PIÙ CURATE localizzate correttamente. (6) HomeBrief empty state validato con seed empty-home: 3 pillole deterministiche (`today-clean`, `season fall`, `didyouknow`), zero LLM/API/costi. (7) BLOCCO E in produzione via curl: POST /schedule su cat_litter_scoop crea Task routine, idempotent (stesso task_id + created=false); schedulable=false → 400 correttamente. (8) Multi-appliance NEO in produzione: 3 AC creati con room mapping distinto ✅. (9) Documentation drift trovato: PRD dichiarava Appliance.instance_id + Task.instance_id ma questi campi non esistono nei model Pydantic — l'identità delle istanze è garantita da `Appliance.id` (uuid unique). Funzionalmente identico. PRD aggiornata. (10) Legacy test files (test_i18n_keys, iter21/25/26/31) NON toccati: pre-SIWA, non rappresentano la spec attuale; da archiviare in futuro cleanup. Pass finale VERDE. In attesa di user manual test su iPhone reale."
