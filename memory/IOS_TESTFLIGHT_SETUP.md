# HomeTPM 1.1 — iOS TestFlight Preparation Checklist

Data: 3 ottobre 2026
Scope: operazioni manuali richieste all'utente per completare il primo deploy TestFlight iOS di HomeTPM 1.1. Android/FCM è esplicitamente escluso.

Tutto il configurabile a livello di repository è stato preparato. L'utente deve solo eseguire gli step Apple manuali descritti sotto.

---

## ✅ Preparato automaticamente (nessuna azione utente richiesta)

### 1. `frontend/app.json` — iOS build config
- `version`: `1.0.4` → **`1.1.0`**
- `ios.buildNumber`: `160` → **`161`** (TestFlight ultimo build storico = 160 su v1.0.47, verificato)
- `scheme`: `"frontend"` → **`["hometpm", "frontend"]`** (nuovo scheme `hometpm://`, retrocompat `frontend://` preservato)
- `ios.bundleIdentifier`: **invariato** `com.emergent.homeflowpro.yjsasl`
- `ios.infoPlist.UIBackgroundModes`: aggiunto **`["remote-notification"]`** (necessario per ricevere remote push su iOS)
- `ios.infoPlist.NSPhotoLibraryAddUsageDescription`: aggiunto (richiesto da `expo-media-library` per QR save)
- `plugins.expo-media-library`: aggiunto con `photosPermission` + `savePhotosPermission` + `isAccessMediaLocationEnabled: false`

### 2. Backend env (`backend/.env`)
- `WEBHOOK_CRON_SECRET`: **generato e configurato** (32 bytes URL-safe random)
- `PROACTIVE_SCHEDULER_ENABLED=1`
- `SCHEDULER_EVALUATION_INTERVAL_HOURS=12`
- `SCHEDULER_LOCK_TTL_SECONDS=180`
- `SCHEDULER_BATCH_MAX_HOMES=25`
- `EMERGENT_PUSH_KEY=placeholder` (sostituito automaticamente dal deployer Emergent)
- `NOTIFICATION_RELEVANCE_MIN_PRIORITY=medium`
- `NOTIFICATION_INSIGHT_COOLDOWN_HOURS=48`
- `NOTIFICATION_HOME_COOLDOWN_HOURS=4`

### 3. `/app/.emergent/crons.yml` — scheduler cron
```yaml
schedules:
  - name: hometpm-intelligence-evaluate
    schedule: "15 */12 * * *"      # 00:15 UTC + 12:15 UTC
    method: POST
    endpoint: /api/internal/intelligence/evaluate-due
    enabled: true
```
Il file è nel PVC persistente del pod (sopravvive a riavvii). Al deploy production, il reconciler Emergent lo monterà come schedule attivo.

### 4. Scheduler endpoint verificato
- `POST /api/internal/intelligence/evaluate-due` senza secret → **HTTP 401** ✓
- Stesso endpoint con `Authorization: Bearer <WEBHOOK_CRON_SECRET>` → **HTTP 200** ✓
- Response: `{evaluated, due, batch_cap: 25, results: [...], now}` ✓
- Kill switch `PROACTIVE_SCHEDULER_ENABLED=0` → `{skipped: true, reason: "scheduler_disabled"}` ✓
- Engine kill switch `INTELLIGENCE_CONFIG.enabled=False` → `{skipped: true, reason: "engine_disabled"}` ✓

### 5. Push flow configurato
- Backend: wrapper `push_relay.py` configurato per Emergent-managed SuprSend relay.
- Frontend: `src/notifications/push.ts` + `app/_layout.tsx` con tap handlers warm+cold-start, deep-link routing a `/intelligence/insight/<id>`.
- Permission UX: prompt contestuale (non all'avvio), nudge settimanale su deny permanente.

### 6. Test suite finale: 448/449 verdi
- 260/260 Phase 1-5 ✓
- 118+ regressioni core ✓
- 70/70 frontend ✓
- 1 pre-existing failure non legato a FASE 5 (documentato)

---

## 📱 Operazioni manuali richieste a te (Apple account)

**Prerequisiti**: ti serve un account **Apple Developer Program a pagamento** ($99/anno) attivo e verificato per `com.emergent.homeflowpro.yjsasl`.

### Step 1 · Verifica bundle identifier in Apple Developer
1. Vai su **https://developer.apple.com/account**
2. Entra in **Certificates, Identifiers & Profiles → Identifiers**
3. Verifica che esista l'App ID `com.emergent.homeflowpro.yjsasl`.
4. Se non esiste:
   - Clicca `+` → **App IDs** → **App** → Continue
   - **Description**: `HomeTPM`
   - **Bundle ID (Explicit)**: `com.emergent.homeflowpro.yjsasl`
   - **Capabilities** → spunta:
     - ✅ **Sign In with Apple**
     - ✅ **Push Notifications**
   - Register

### Step 2 · Crea l'APNs Auth Key (una tantum, riusabile per sempre)
> Questo è l'unico credential APNs che ti serve. È più semplice e sicuro del certificate .p12 (non scade).

1. In **Certificates, Identifiers & Profiles → Keys**, clicca `+`
2. **Key Name**: `HomeTPM APNs` (nome libero)
3. Spunta ✅ **Apple Push Notifications service (APNs)**
4. Clicca **Configure** → seleziona il tuo team → Save → Continue → Register
5. Scarica il file **`AuthKey_XXXXXXXXXX.p8`** (il nome contiene il Key ID). **IMPORTANTE: puoi scaricarlo una sola volta.** Salvalo in un posto sicuro.
6. Annota:
   - **Key ID** → 10 caratteri alfanumerici (es: `A1B2C3D4E5`), visibile dopo la creazione.
   - **Team ID** → 10 caratteri, visibile in **Membership** → Team ID (es: `ABCD1234EF`).

### Step 3 · Crea l'app su App Store Connect (se non già esistente)
1. Vai su **https://appstoreconnect.apple.com** → **My Apps**
2. Se **HomeTPM** già esiste (perché avevi pubblicato 1.0.x): salta a Step 4.
3. Altrimenti clicca `+` → **New App**
   - **Platforms**: iOS
   - **Name**: HomeTPM
   - **Primary Language**: Italian (o English, come preferisci)
   - **Bundle ID**: seleziona `com.emergent.homeflowpro.yjsasl`
   - **SKU**: `hometpm-ios` (identificatore interno libero)
   - **User Access**: Full Access
4. Crea la nuova versione **1.1.0** dalla sezione **TestFlight** o **App Store** → **+ Version**.

### Step 4 · Avvia il deploy Emergent (ora puoi farlo)
1. Clicca il pulsante **Publish** in alto a destra della tua Emergent workspace.
2. Il deployer:
   - Monterà il file `.emergent/crons.yml` ed attiverà il cron `hometpm-intelligence-evaluate`.
   - Sostituirà `EMERGENT_PUSH_KEY=placeholder` con la chiave reale (automatico).
   - Deployerà backend + frontend in produzione.
3. Attendi che il deploy sia completo (badge verde).

### Step 5 · Genera la build iOS da Emergent
1. Nel pannello di deployment Emergent, scegli **Generate iOS Build**.
2. Il wizard ti chiederà:
   - **Apple Developer Team ID** → inserisci il valore annotato allo Step 2.
   - **APNs Auth Key** → upload del file `AuthKey_XXXXXXXXXX.p8` dello Step 2.
   - **APNs Key ID** → inserisci il valore annotato allo Step 2.
   - **App Store Connect API Key** (per upload a TestFlight automatico, opzionale ma consigliato):
     - Su App Store Connect: **Users and Access → Keys → App Store Connect API** → Generate API Key
     - Access: **App Manager**
     - Scarica il file `.p8`, annota Key ID e Issuer ID
     - Carica nel wizard Emergent
3. Avvia la build. Durata attesa: 10-15 minuti.
4. Al termine Emergent fornirà il file `.ipa` + l'upload automatico a TestFlight (se hai fornito API Key).

### Step 6 · Primo test TestFlight sul tuo iPhone
1. Su App Store Connect → **TestFlight → iOS**:
   - Attendi che il build 161 passi lo "Processing" (5-30 minuti).
   - Clicca sul build, poi **Export Compliance Information** → scegli "No encryption or exempt" (il tuo app.json ha già `ITSAppUsesNonExemptEncryption: false`).
2. Aggiungi te stesso come **Internal Tester**: **TestFlight → Internal Testing → + → Create Group** → Add Testers (seleziona il tuo Apple ID).
3. Sul tuo iPhone:
   - Scarica l'app **TestFlight** dall'App Store (se non già installata).
   - Apri l'invito via email o scansiona il codice da App Store Connect.
   - Installa HomeTPM 1.1.0 (build 161).
4. Esegui la checklist manuale da `/app/memory/FINAL_HARDENING_AUDIT.md` (50 step, sezioni A-L).

---

## 🚫 Operazioni che NON devi fare ancora
- **NON** generare la build Android (il tuo requisito è iOS only; google-services.json non è richiesto per iOS).
- **NON** sottomettere ad App Review (prima completa la QA manuale su TestFlight).
- **NON** modificare `WEBHOOK_CRON_SECRET` nel .env (il dispatcher cron lo legge esattamente da lì).
- **NON** modificare `bundleIdentifier` (deve corrispondere all'App ID Apple).

---

## 📋 Riepilogo veloce credenziali Apple da avere pronti

| Credenziale | Dove ottenerla | Formato | Dove va |
|---|---|---|---|
| **Apple Developer Team ID** | developer.apple.com → Membership | 10 caratteri (ABCD1234EF) | Wizard Emergent iOS build |
| **APNs Auth Key `.p8`** | developer.apple.com → Keys → + → APNs | file `AuthKey_XXX.p8` | Wizard Emergent iOS build (upload) |
| **APNs Key ID** | Stessa pagina dove crei la Key | 10 caratteri | Wizard Emergent iOS build |
| **App Store Connect API Key `.p8`** (opzionale) | appstoreconnect.apple.com → Users and Access → Keys | file `.p8` + Issuer ID | Wizard Emergent iOS build |
| **Apple ID (email)** | Il tuo account Apple | email | Nessuno: solo per login dashboard |

**Costo totale**: $99/anno Apple Developer Program (già necessario se hai già pubblicato 1.0.x).

---

## 🧾 Verifica finale pre-Publish

Prima di cliccare "Publish" sul pannello Emergent, controlla:
- ☐ Account Apple Developer attivo e verificato
- ☐ Bundle ID `com.emergent.homeflowpro.yjsasl` registrato in Apple Developer con capability **Push Notifications** + **Sign In with Apple**
- ☐ APNs `.p8` scaricato e conservato in posto sicuro (lo userai una volta sola)
- ☐ Hai annotato: Team ID, Key ID APNs
- ☐ App HomeTPM esiste su App Store Connect (con versione 1.1.0 drafted)
- ☐ (Opzionale) App Store Connect API Key creata

Quando tutti i tick sono presenti → **Publish → Generate iOS Build**.

---

## 💡 Note di risoluzione problemi

- **Build iOS fallisce con "No matching provisioning profile"**: verifica che l'App ID `com.emergent.homeflowpro.yjsasl` abbia la capability **Push Notifications** attiva.
- **Build 161 rifiutato da TestFlight con "Build number must be greater than 160"**: Apple richiede build number strettamente crescente rispetto all'ultimo accettato per quella versione train. Se stavi su una versione train diversa e Apple non trova corrispondenze accetterà anche 161; se invece esiste già un 161 su un train > 1.1.0, bumpa a 162 e re-genera.
- **Push non arriva su device dopo deploy**: verifica che `EMERGENT_PUSH_KEY` nel pod prod non sia più `placeholder` (deve essere stato iniettato dal deployer). Il mancato arrivo di push NON blocca login/Home/AI Vision.
- **Scheduler non parte dopo deploy**: verifica che `/app/.emergent/crons.yml` sia stato copiato in produzione. Il cron parte entro ~1 minuto dall'applicazione del file.
- **App crasha al primo QR save**: shouldn't happen with the fix applied (`NSPhotoLibraryAddUsageDescription` ora presente in Info.plist).
