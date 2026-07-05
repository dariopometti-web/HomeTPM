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
