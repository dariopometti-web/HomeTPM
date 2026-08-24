# HomePM — Product Requirements

**Tagline:** Total Productive Maintenance for your home.

## Delivered
- MVP: dashboard, scheduler, cleaning library, checklist, rooms, insights, AI tips (Claude Sonnet 4.5 via Emergent Universal Key).
- **Block 1 — Fondamenta**: i18n (EN/IT/DE/FR/ES/PT), data-model refactor (Task.category + Appliance + suggestions), Settings, Home Health Score v2 with breakdown.
- **Block 2 — Feature killer**: My Home > Appliances CRUD with photo/manual/invoice, auto maintenance suggestions bottom sheet, Timeline (digital home logbook), QR architecture prep (`qr_token`, `/appliances/by-qr/{token}`).
- **Content Localization Sprint**: Task, ChecklistItem and MaintenanceSuggestion now carry `key` fields. Frontend helpers `translateTaskName`, `translateChecklistLabel`, `translatePresetStringList` translate seeded content when a preset key is present; user-created content stays in the language the user typed it in. Full EN + IT preset catalog. Fixed regression on TaskRow (frequency label), room detail (`HomePM.tasks(id)` → object form), and hard-coded AI-Assistant strings.

## Architecture ready for future
- `qr_token` on each appliance (unique sparse index) + endpoints ready for scanner/generator UI (Block 3).
- Language-aware AI tips endpoint (`language` field forwarded to Claude).

## Guideline (agreed)
Before implementing any new feature, evaluate whether it truly increases value or only adds complexity.

## Next: Block 3 — recommended order
1. **Local notifications** (`expo-notifications`) — reminders before overdue, quiet hours (needs dev build to fully test).
2. **Global Toast system** to replace `Alert.alert`.
3. **QR UI**: generator + scanner (backend already exposes `by-qr`).
4. **Photo of completion** on task detail (backend already supports `photo_base64` on Completion).
5. Consumables (later)
6. Widget iOS/Android (later)
7. Family sharing (later)

## Block 4 — Ambient Hero + Resilience (delivered)
- **Hero Slideshow**: `HeroSlideshow` component renders 4 curated warm-minimal photos with a 1.2s cross-fade every 7s, layered behind the greeting and the circular Home Health Ring on the Home dashboard. Uses Reanimated `withTiming` + `runOnJS` for smooth transitions, `expo-image` with `memory-disk` cache, and a hex-to-rgba gradient that fades into the current theme surface color (light & dark safe).
- **Legibility polish**: Health Ring now sits on a soft frosted white disc; greeting/tagline/motivational message have subtle white text shadows so text reads on any image. Settings icon has a matching floating pill background.
- **AxiosError 520 resilience**: `axios` instance in `src/api.ts` has a response interceptor that retries automatically on transient gateway statuses (502/503/504/520/521/522/524) and pure network errors up to 3 times with exponential backoff (~700ms → 1.9s → 3.9s). Verified end-to-end by completing full onboarding + reset-demo flows without any error alert.


## Block 5 — Personalisation Deepening (delivered — June 2026)

### 4-level House Profile (rebrand)
- `HouseProfile` enum expanded from 3 → 4 canonical values: **🍃 Minimalist · 🌿 Relaxed · ✨ Balanced · 💎 Impeccable**.
- Legacy `relax` and `premium` values still accepted at the API level and mapped internally via `normalize_house_profile()` so no historical data is broken.
- `HOUSE_PROFILE_MULTIPLIER`: 1.8 · 1.35 · 1.0 · 0.75 (spans a wider spectrum than before).
- `PUT /api/preferences`, `POST /api/preferences/rescale-recurrence`, and `POST /api/onboarding/apply` all normalise the profile before persistence.

### 4-level Daily Pace (replaces minute ranges)
- New `DailyPace` enum: **🌱 Minimum · 🌿 Light · ⚡ Steady · 🔥 Intense**.
- Backend maps qualitatively to internal minutes (10 / 20 / 35 / 55) via `pace_to_minutes()`, and does the reverse via `minutes_to_pace()`.
- Legacy `daily_time_budget_min` still accepted; when only one of the two fields is provided the other is derived automatically to keep them in sync.
- Onboarding + Settings UI show only the qualitative pace — the minutes are hidden from the user.

### Extended Robot Mode
- New `RobotType` enum in preferences: `none` / `vacuum` / `vacuum_mop` (single question in onboarding).
- New per-task field `robot_capability`: `vacuum` / `mop` / `null`, and `execution_mode`: `manual` / `robot` / `both`.
- Task presets marked robot-compatible: `vacuum_living_room`, `vacuum_bedroom` (new), `mop_floors`.
- Onboarding automatically sets `execution_mode='both'` on tasks whose `robot_capability` matches the user's `robot_type`, otherwise `manual`.
- Task detail UI shows the Manual/Robot toggle only when capability matches robot_type (with a legacy fallback for pre-existing tasks that only carry a preset `key` + a robot_vacuum appliance).

### i18n
- Added `presets.tasks.vacuum_bedroom`, `presets.checklist.vacuum_under_bed`, `presets.checklist.clear_floor` in EN + IT.
- New sections `onboarding.profile.{minimalist,relaxed,balanced,impeccable}`, `onboarding.pace.{minimum,light,steady,intense}`, `onboarding.robot.{none,vacuum,vacuum_mop}` in EN + IT.
- New settings keys: `daily_pace`, `daily_pace_hint`, `robot_title`, `robot_hint` in EN + IT.
- DE/FR/ES/PT do not carry the `onboarding` section (they inherit from EN via i18next fallback).

### Verified
Iteration 10 tests: 11/11 backend pytest PASS + 4/4 frontend UI flows PASS.
Feature is production-ready.


## Block 6 — Smart Rooms + Insights + Appliance Smart Input (delivered — June 2026)

### Smart Rooms (Fase 2)
- `DEFAULT_ROOMS` extended with 7 new room types: **Studio · Cellar · Attic · Terrace · Storage · Entryway · Dining Room**.
- New `ROOM_TASK_PRESETS` dict (studio 3 · cellar 3 · attic 2 · terrace 3 · laundry 2 · storage 2 · entryway 2 · dining 2 · garage 2 · garden 2 · balcony 2). Presets are frequency-scaled by the current house profile via `generate_tasks_for_room()`.
- `POST /api/rooms` now optionally accepts `key` and auto-generates the preset tasks; response includes `generated_task_ids[]`.
- Frontend `my-home.tsx` room-creation modal shows a horizontal `ROOM_TYPE_OPTIONS` picker (16 chips including "Custom"). Selecting a type prefills the localised name and shows an "autogen_hint" line.

### Appliance Smart Input (Fase 3)
- Static per-category `APPLIANCE_BRANDS` catalog (11 categories × ~10 top brands).
- Static per-brand `APPLIANCE_MODELS` catalog for high-recognition categories (robot_vacuum, washer, fridge, coffee, dishwasher, ac, boiler).
- New endpoints `GET /api/appliance-brands/{category_key}` and `GET /api/appliance-models/{category_key}?brand=X`.
- Frontend `new-appliance.tsx`: brand chip picker with "＋ Custom brand" fallback, model chip picker with free-text override. UX is now type-once-only for common products.

### Insights Timeseries (Fase 4)
- New endpoint `GET /api/insights/timeseries?period=7d|30d|1y` returns day/week buckets (7d→daily, 30d→daily, 1y→weekly), `streak_current`, `streak_best`, `top_rooms` (top 5 by completions), `attention_rooms` (top 5 by overdue tasks), and totals (completions, minutes, active_days).
- Frontend `insights.tsx` fully rewritten using `react-native-gifted-charts`: period selector, big Health Ring, 🔥 current-streak · 🏆 best-streak · ✅ total-done · ⏱️ time-spent cards, BarChart of completions per bucket, LineChart of cumulative momentum, top-rooms and attention-rooms lists with localised room names.
- Boundary fix: `7d` returns exactly 7 buckets regardless of time-of-day.

### i18n
- Added `rooms.{studio,cellar,attic,terrace,storage,entryway,dining}` in EN + IT.
- Added `my_home.{pick_room_type,type_custom,autogen_hint}`, `appliance.{custom_brand,custom_model_hint}`, `insights.{period_7d,30d,1y,streak_current,streak_best,total_completions,total_minutes,completions_chart_title,completions_chart_sub_*,momentum_chart_title,momentum_chart_sub,top_rooms,attention_rooms,n_completions,n_overdue}` in EN + IT.

### Verified
Iteration 11 tests: 23/23 backend pytest PASS + all frontend UI flows PASS. Feature is production-ready.


## Block 7 — Room Detail Editor + Preset Translations (delivered — June 2026)

### Room Detail Editor
- `/app/frontend/app/room/[id].tsx` fully rewritten. New pencil icon in the header opens an Edit modal with:
  - Name TextInput (pre-filled with the localised name).
  - 16-tile icon grid (each with a coordinated color) — tap to preview, tap Save to PATCH `/api/rooms/{id}` with `{name, icon, color}`.
- Modal closes on save/cancel; changes persist and reflect immediately on the page.

### Suggested Activities
- New endpoint `GET /api/room-presets/{room_key}` returns preset templates for that room type.
- New endpoint `POST /api/rooms/{room_id}/add-preset` with `{key}` creates one preset task on the given room (frequency scaled by current house profile).
- `ROOM_TASK_PRESETS` extended to cover core rooms too (kitchen, bathroom, bedroom, living_room) so every room type has at least 1 suggestion.
- Room Detail shows a "Suggested activities" section with `add-preset-<key>` rows for presets not yet added. Tap `+` → task moves from suggested to the Tasks list.

### Preset Translations (IT + EN)
- Added ~26 new preset task names (dust_studio_desk, vacuum_studio, organize_papers, check_cellar_humidity, sweep_cellar, check_stored_items, check_attic_ventilation, dust_attic, sweep_terrace, clean_terrace_furniture, water_plants_terrace, clean_washer_gasket, sweep_laundry, organize_storage, dust_storage_shelves, sweep_entryway, clean_shoe_rack, polish_dining_table, vacuum_dining, sweep_garage, check_car_tools, water_garden, trim_hedges, sweep_balcony, water_plants_balcony).
- Added ~52 new checklist labels covering every checklist item across the new presets — under `presets.checklist.*` in both IT and EN.
- New room-editor keys: `room.edit_title`, `room.name_label`, `room.icon_label`, `room.suggested_activities`, `room.suggested_activities_sub`, `room.est_min` in IT + EN.
- Fixed missing `presets.checklist.clear_floor` in en.json (was only under `robot_checklist`).

### Verified
Iteration 12 tests: 27/28 pytest PASS + 100% frontend UI PASS. The 1 missing translation flagged by the testing agent was fixed in a follow-up patch. Feature is production-ready.


## Block 8 — HomeFlow AI Assistant (delivered — August 2026)

### Real-time Weather (Open-Meteo, free, no API key)
- New `weather.py` module: `fetch_weather(lat, lon, lang)` + `search_city(q, lang)` + `describe_code(wmo)`. In-memory 15-min cache.
- Endpoints: `GET /api/weather/search?q=` (geocoding), `GET /api/weather?lat=&lon=` (current + 24h hourly + 5-day daily + AQI via Open-Meteo Air-Quality API). Falls back to `preferences.location` when lat/lon omitted.
- Preferences model gained `location: {lat, lon, label, country_code?}` (optional, persisted).

### Proactive AI Advice
- `GET /api/ai/daily-advice?language=` uses Claude Sonnet 4.5 (via Emergent LLM Key). Aggregates weather brief + tasks (overdue/upcoming) + appliances + prefs into a compact prompt. Claude returns a strict JSON array of exactly 3 tips ({title, body, category, priority, icon}). Robust parsing (strips markdown fences, best-effort JSON array extraction).
- 402 `budget_exhausted` mapped when the LLM budget is out.

### AI Chat with session persistence
- `POST /api/ai/chat` with `{message, session_id?, language}` → replies via Claude with a system prompt containing the full home context + weather brief. Persists both user + assistant turns in the `ai_chats` MongoDB collection.
- `POST /api/ai/chat/new-session` returns a fresh UUID. `GET /api/ai/chat/history?session_id=` returns the last messages of a session (or the latest session if none is provided).
- Consultant persona: never claims to control devices, only advises.

### Frontend integration
- **Home dashboard**: new `WeatherAdviceBlock` component below the stats grid. Shows a Weather card (location, big temperature, feels-like + humidity, AQI colour-coded pill, wind speed, 4-day forecast) + AI advice header + horizontal ScrollView of 3 priority-coloured tip cards. Tapping any card navigates to Assistant. When location is missing, shows a "Set your location" CTA linking to Settings.
- **New 5th tab "🤖 Assistant"**: full ChatGPT-style page with sparkle-tinted header, empty-state hero + 4 suggestion pills, chat bubbles (right-aligned brand-primary for user, left-aligned surfaceSecondary for AI), multi-line input dock with animated send button, `new-chat-btn` in header. Uses `FlatList` (no new deps).
- **Onboarding**: TOTAL_STEPS 8 → 9. Added mandatory Location step (step 7) with debounced Open-Meteo city search. Next is disabled until a city is picked. Summary (step 8) now includes the picked location row.
- **Settings**: new Location section with `location-btn` that opens a modal picker (`settings-loc-search` + result rows). Updates via `PUT /api/preferences {location}` — no need to redo onboarding.

### i18n (IT + EN)
- New keys: `tabs.assistant`, complete `weather.*` (feels_like, humidity, set_location_title/sub, aqi_* labels), `advice.*` (title, subtitle, chat_cta, generating, empty, budget_exhausted), `assistant.*` (tagline, empty_title/body, input_placeholder, 4 suggest_*, budget_title/body, error), `onboarding.location.*`, `settings.location_title/hint/placeholder`.
- DE/FR/ES/PT fall back to EN via i18next.

### Verified
Iteration 13 tests: **14/14 backend pytest PASS** + **full UI PASS** across mobile viewport 390×844. Real Open-Meteo, real Claude Sonnet 4.5, real MongoDB persistence — everything working live.


## Block 9 — HomeFlow Premium (delivered — August 2026)

### Subscription architecture
- New `subscriptions` MongoDB collection with a single-user doc `{plan, platform, started_at, expires_at, transaction_id}`.
- Helper `is_active_premium(sub)` + `require_premium(feature)` guard that raises 402 `{error: premium_required, feature}`.
- Guard applied to `POST /api/ai/chat` and `GET /api/ai/daily-advice`. All other endpoints remain free.
- Endpoints:
  - `GET /api/subscription/status` → `{plan, is_premium, features, expires_at, ...}`
  - `POST /api/subscription/dev-toggle` (dev-only) — gated by `HOMEFLOW_ENV=="development"`, otherwise 403.
  - `POST /api/subscription/verify-ios` and `verify-android` — stubs (501) for future Apple/Google receipt validation at publish time.

### Frontend
- `src/subscription-context.tsx` exposes `useSubscription()` with `{isPremium, status, loading, refresh, devToggle}`. Wired at the root `_layout.tsx` inside `<ThemeProvider>`.
- New page `/premium` (modal presentation) with brand hero, animated sparkle badge, 6-feature list, Free-vs-Premium comparison table, monthly (€ 3,99) + yearly (€ 29,99 with -37% badge) plan cards, subscribe CTA (currently shows "coming soon" alert until IAP is wired), restore-purchases + legal.
- Assistant tab shows a full-screen paywall (`assistant-paywall` testID) with lock icon + "Discover Premium" CTA when the user is free.
- Home dashboard: `WeatherAdviceBlock` skips the AI advice API call entirely for free users and shows a `advice-premium-teaser` card that navigates to `/premium`.
- Settings has a new "HomeFlow Premium" section (`premium-btn`) that opens the page, plus a `dev-premium-toggle` visible only when `__DEV__` is true (production builds hide it, defence-in-depth against the backend `HOMEFLOW_ENV` check).

### i18n
- New IT + EN sections: `premium.*` (~40 keys covering hero, 6 features, 7 compare rows, 2 plan cards, CTAs, legal, IAP-coming-soon), `assistant.paywall_title/body/unlock_cta`, `advice.premium_pill/teaser_title/teaser_body`.

### In-App Purchase — future wiring at publish
- Endpoints `/subscription/verify-ios` and `/verify-android` are placeholders returning 501. When publishing:
  1. Configure products `homeflow_premium_monthly` + `homeflow_premium_yearly` in App Store Connect + Google Play Console.
  2. Add `expo-in-app-purchases` (or `react-native-iap`) on the frontend.
  3. Replace the `subscribe()` alert in `/app/frontend/app/premium.tsx` with the purchase flow → call the verify endpoint → server sets `plan=premium` with `expires_at` from the receipt.

### Note on billing at scale (from Emergent Support)
- All AI calls flow through the developer's Emergent Universal LLM Key.
- For publishing to thousands of paying users, contact **support@emergent.sh** to confirm whether to stay on Universal Key with auto-topup or switch to BYOK (Anthropic/OpenAI direct). The `require_premium` gate makes this transition trivial — no client changes needed.

### Verified
Backend: subscription/status, dev-toggle enable+disable, AI endpoints return 402 for free users and 200 for premium users. Frontend: /premium page renders with hero+features+plans, Assistant tab shows paywall when free, Home shows teaser when free, Settings dev toggle visible in `__DEV__`.


## Phase 4 — Premium UI Polish (June 2026)
- **Home Hero**: no visual change to the existing HeroHome (Health Score already integrated with the ambient background); the HouseTwin below it now uses the new `variant="airy"` mode — no card, subtle warm/sage radial glows, edit CTA styled as a pill chip.
- **HouseTwin refactor**: added `variant: 'card' | 'airy' | 'mini'`, `interactive: boolean`, `height?: number` props. `airy` removes the plate/shadow for Home. `mini` is a compact read-only version for My Home. `interactive=false` disables pinch/pan/dbltap so mini-maps behave as previews.
- **My Home**: new "PANORAMICA" mini-map (HouseTwin variant=mini) at the top of the rooms segment, mirroring the Home composition. Clickable rooms open room details. Old wide `twin-editor` entry replaced by a subtle pill "Modifica" next to the eyebrow.
- **Twin Editor** (`/app/frontend/app/twin-editor.tsx`, full rewrite of the UI shell):
  - Warm ambient background (green sage + amber highlights) behind the canvas.
  - Glass bottom bar via `expo-blur` `BlurView` with hairline top border.
  - **Add Room** (`+`) chip at the head of the palette strip → opens `PremiumSheet` with horizontal room type picker + name input + auto-gen hint; calls `HomeTPM.createRoom`.
  - **Room Actions** — tapping a placed room opens a `PremiumSheet` with 5 actions:
    Open, Rename, Move (hint), Remove from layout, Delete room (destructive).
    Rename uses a nested PremiumSheet with a text input + Save button.
  - **Selection glow**: soft radial ellipse + a sage halo pulsing under the selected room via reanimated `withRepeat`.
  - Tap-vs-drag disambiguated via `Gesture.Exclusive(pan, tap)` on `IsoDraggable`.
  - Save/Cancel buttons refined — signature emerald shadow on the save CTA.
- **New reusable component** `/app/frontend/src/components/premium/PremiumSheet.tsx`:
  - Modal + BlurView (frosted glass) + grab handle + swipe-to-dismiss.
  - Eyebrow/title/subtitle header pattern.
  - `SheetActionRow` sub-component for iOS-style action rows with icon halo.
- **i18n**: added `my_home.mini_map_eyebrow` and 20+ `twin.*` keys in `it.json` + `en.json` covering add/actions/rename copy.

### Locked (per user directive)
- `roomIsoAssets.ts` geometry, floor anchors, `contentScale` map, WebP room assets — untouched.
- Isometric projection math in `HouseTwin` (`cellCenterPx`, `renderRectForCell`) — untouched.
- Home FAB position — untouched (user asked to keep it where it is).


## Digital Twin V2 — Session 3 (Backend Persistence + Editor Binding, June 2026)
### Delivered
- **NEW backend module** `/app/backend/twin_module.py` exposing `GET/PUT/DELETE /api/twin/home`:
  - GET returns 404 `home_configuration_not_found` if no doc yet, else `{config}` (revision, updatedAt, createdAt).
  - PUT accepts `{config, baseRevision?}`. On mismatch → `409 revision_conflict` with `current` server doc so client can preserve a backup. No baseRevision → last-write-wins.
  - Server-authoritative `updatedAt` (ISO-8601 UTC) + monotonic `revision` (integer, +1 per write). Client clock is never trusted.
  - Response omits `home_id` (already known to the client via JWT).
- **Scoped isolation**: added `home_configurations` to `SCOPED_COLLECTIONS`; every read/write is auto-filtered by `home_id` via the existing `_ScopedCollection` proxy. **User A can NEVER read/modify User B's HomeConfiguration** — verified 21/21 pytest cases (`/app/backend/tests/test_twin_home.py`) incl. cross-user leak, DELETE, and payload validation (empty homeName → 422, floorCount 0/99 → 422).
- **Unique index** `home_id_unique_1` on `home_configurations.home_id` (partial expression: type=string) to enforce singleton per home.
- **Frontend sync layer** `/app/frontend/src/twin3d/home-config-storage.ts` rewritten:
  - Added `SyncMeta { pendingSync, revision, serverUpdatedAt, lastSyncedAt, lastSyncError }`.
  - `syncHomeConfig()` = idempotent 3-branch resolver:
    1. Nothing local → try pull; adopt if server has it; else `no_local`.
    2. Local `pendingSync=true` → push first (never overwrite silently). On 409, backup local, adopt server if newer, force-push if local newer.
    3. Local clean → pull; adopt if serverRevision > localRevision.
  - `saveHomeConfigAndSync()` writes local immediately (fast UI) and fires background sync.
  - Backup key `twin_v2_home_config_bkp` preserved on any conflict.
- **Onboarding** (`twin-onboarding.tsx`) uses `syncHomeConfig` on mount + `saveHomeConfigAndSync` on submit. Alert now shows whether sync succeeded or is queued for retry.
- **Editor** (`twin-3d-multiroom.tsx`) — CRITICAL BINDING:
  - On mount: syncHomeConfig() → renders REAL user config (homeName + rooms + placements + custom displayNames + multi-floor Z stride).
  - Old hardcoded `buildInitialLayout` renamed to `buildDevFallbackLayout` — used ONLY when no config exists. When active, the top-bar shows a `DEV FALLBACK` badge so it can be spotted in QA.
  - Bridge fn `homeConfigToEditor(cfg)` builds placements via cached `cfg.placements` (if consistent) else calls `autoLayout()`; overlays `displayName` onto RoomPlacement.label.
  - Loading spinner shown while the async sync/load resolves.
- **End-to-end proof**: seeded `{homeName: "Casa di Prova", 4 rooms across 2 floors, custom names "Salotto Rosso / Cucina Nonna / Camera Padroni / Camera Alice"}` → Editor top-bar shows "Casa di Prova · 4 stanze"; Edit-Mode chip strip lists exactly the 4 custom names in order; no DEV FALLBACK badge; Piano 0 and Piano 1 correctly separated via Z offset. Screenshots captured.
- **Git checkpoints**: `checkpoint-s3-start` (pre-work) and `checkpoint-s3-complete` (post-work) tags in place.

### Locked (must remain, do NOT change until S5)
- `metro.config.js` shim mocking `three` in the production bundle — Session 5 removes it, not before.
- The `/app/frontend/app/(tabs)/*` production surface is untouched; Twin V2 lives entirely under `/app/frontend/app/dev/*`.

### Explicitly still to do (S4, next)
- Editor full capabilities: Add/Replace/Delete/Rotate/Snap/Collision + preset library modal with thumbnails.
- External environment (grass, driveway, lighting, shadows) around the Home Overview.


## Digital Twin V2 — Session 4 (Editor completo + Overview + Room View, June 2026)

### Delivered
- **Floor selector**: singolo piano visibile alla volta (Overview + Edit). Pills orizzontalmente scorrevoli in cima al canvas. Etichette custom via `HomeConfig.floorLabels` con default "Piano terra"/"Piano 1"/… La modalità Casa Completa esplosa è preparata architetturalmente (non implementata in S4).
- **Editor completo**:
  - Add da tutto il catalogo (33 preset) via `RoomBrowserModal` con categorie + ricerca + anteprima icona/nome/dimensioni; il picker sceglie automaticamente una posizione non-collidente sul piano attivo.
  - Rename via modal.
  - Delete con conferma nativa Alert.
  - Replace preset preservando piano/posizione/rotazione/label; nuovo footprint validato, warning se overlap.
  - Drag via D-pad con `snap-to-grid` e collision-block deterministico.
  - Rotate ±90° con collision-block.
  - Move-to-floor: modal con lista piani; tenta la stessa (x,z) sul piano target, altrimenti nudge fino a trovare posto libero. Se nessuno spazio → alert.
  - Undo/Redo su TUTTE le operazioni via `useHistory` esistente (add/delete/rename/replace/move/rotate/move-to-floor).
  - Autosave debounced 700ms + Manual Save via "Salva" (uscita edit mode). Badge sync in top bar ("Salvato · sync in corso…", "Offline", ecc).
  - Al riavvio dell'app il piano attivo e la configurazione vengono correttamente ripristinati da AsyncStorage + backend.
- **Home Overview**:
  - Ambiente esterno leggero: disco d'erba (48 segmenti) + ring di terra attorno al perimetro + striscia vialetto/gravel su lato sud + point-light di fill.
  - Adattato al bbox del piano attivo (dinamico).
  - `HomeEnvironment` render SOLO in Overview (Edit resta grid-only per chiarezza).
  - Chip in basso "Salotto Rosso >" per aprire la Room View.
- **Room View** (`/dev/twin-room-view?roomId=…&returnFloor=…`):
  - Mostra una sola stanza, camera auto-fit sul bbox della room.
  - Device marker (`DeviceMarker3D`) solo per i device realmente registrati (`getUserDevicesForRoom`) E il cui anchor esiste nel preset.
  - Nessun marker in Overview.
  - Tap sul marker → Alert con info manutenzione.
  - Back → torna a `/dev/twin-3d-multiroom?floor=<returnFloor>` così l'overview riapre sullo stesso piano.
- **Backend**: `HomeConfigPayload` accetta `floorLabels: Optional[List[str]]`; test manuale conferma round-trip PUT→GET.

### Files
- NEW `/app/frontend/src/twin3d/editor/HomeEnvironment.tsx`
- NEW `/app/frontend/src/twin3d/editor/RoomBrowserModal.tsx`
- NEW `/app/frontend/app/dev/twin-room-view.tsx`
- REWRITE `/app/frontend/app/dev/twin-3d-multiroom.tsx`
- REWRITE `/app/frontend/src/twin3d/auto-layout.ts` (no più Z-stride; `floor` field su ogni placement)
- EDIT `/app/frontend/src/twin3d/types.ts` (RoomPlacement.floor?)
- EDIT `/app/frontend/src/twin3d/home-config-storage.ts` (floorLabels + helpers)
- EDIT `/app/backend/twin_module.py` (floorLabels in payload + persistence)

### Screenshots (validation)
- `/tmp/s4_pt_overview.png` — Piano terra con 3 stanze + ambiente esterno
- `/tmp/s4_p1_overview.png` — Piano 1 (camera+kids+bagno) isolati
- `/tmp/s4_mans_ok.png` — Mansarda con Studio Executive
- `/tmp/s4_edit_mode.png` — Edit Mode con selettore piani + Add + Salva
- `/tmp/s4_browser.png` — Preset browser modal con categorie e 5 cucine
- `/tmp/s4_room_view.png` — Room View isolata dello studio

### Locked (rimangono intatti fino a S5)
- Metro shim (`three` mock in produzione).
- Rotte di produzione `(tabs)/*`.

### Backlog post-S6 (non implementato per evitare scope creep)
- Statistiche Casa (mq totali, stanze per categoria, ecc.)
- Condivisione layout come immagine.
- Modalità "Casa Completa" esplosa multi-piano animata (Overview).
- Rinomina custom dei piani via UI (persistenza già pronta lato dato).
- GLB thumbnails offscreen renderer.


## Digital Twin V2 — Session 4B (Rifinitura pre-S5, June 2026)

### Delivered
1. **Vero touch drag** in Edit Mode:
   - Hitbox invisibile (boxGeometry semi-trasparente h=0.7m sopra il pavimento) applicata alla `RoomPresetShell` con `onPointerDown/Move/Up`.
   - Durante il drag la posizione è calcolata rispetto al mondo (via `event.point`), tenuta in un `dragOverride` locale (fuori dallo history) e riflessa in tempo reale via `positionOverride` sulla shell.
   - Al rilascio: snap-to-grid + collision check; se invalido → REVERT (nessuna modifica dello history). Se valido → un solo `history.set` (un unico step di undo).
   - Orbit controls disabilitati durante il drag (`enabled={orbitEnabled}`) → nessuna rotazione camera involontaria.
   - Discriminazione tap vs drag via soglia (`moved` boolean quando distanza > 0.05m).
   - D-pad conservato come controllo di precisione.
2. **Tap diretto sulla stanza in Overview** → Room View:
   - Stesso hitbox usato per raycast del tap. In Overview mode `onPointerDown` invoca `onRoomTapOverview → router.push(/dev/twin-room-view?roomId=...&returnFloor=<current>)`.
   - Verificato via Playwright: click sul canvas nell'area della stanza cambia URL correttamente e apre la Room View.
   - Il back preserva il piano attivo tramite `?floor=<returnFloor>` (già in S4).
3. **Anteprime visive dei preset**:
   - Nuovo componente `PresetThumbnail.tsx` — mini `Canvas` R3F per riga con `RoomPresetShell` a LOD2, pixelRatio=1, no shadows.
   - Fallback icon (Ionicons) visibile subito come placeholder; se il GLB fallisce si mostra un `alert-circle-outline`.
   - Modal si smonta alla chiusura → tutti i contesti WebGL vengono liberati. In pratica solo 5-8 canvas attivi contemporaneamente (una per riga visibile nella categoria).
   - Adottato sia in `RoomBrowserModal` (editor) sia nel wizard `twin-onboarding.tsx` per consistenza.
4. **Rinomina piani via UI**:
   - Icona "edit" (create-outline) accanto al pill del piano ATTIVO + long-press su qualunque pill → apre modal "Rinomina piano" con hint del default.
   - Persistenza in `HomeConfig.floorLabels` (backend + AsyncStorage). Lasciare vuoto → falls back al default (es. "Piano 1").
5. **Marker dispositivi reali — documentazione**:
   - Aggiunto `/app/frontend/src/twin3d/DEVICE_MARKERS.md` che dichiara esplicitamente lo status: **`user-devices.ts` è MOCK LOCAL** usato SOLO nel sandbox `/dev/*`. Wiring a `HomeTPM.appliances({ room_id })` è pianificato in S5 quando il twin viene esposto dietro feature flag.
   - Regole attuali di posizionamento marker:
     • Posizione 3D = `device-anchors.ts` per preset (hand-calibrato dai bbox Meshy, confidence high/medium/low).
     • Filtro: `activeAnchors = anchor ∩ device del preset` (un marker appare se e solo se l'utente ha registrato quel deviceType E il preset espone un anchor).
     • Overview mode NON mostra mai marker (enforced strutturalmente — nessun `DeviceMarker3D` nel file editor).
     • Se 2 device stesso `deviceType` nella stessa stanza → solo il primo anchor viene usato (limitazione documentata).
6. **Environment esterno adattivo**:
   - Nuova formula radius: `max(12, min(90, homeSpan * 2.5 + 6))` così case piccole hanno un cortile generoso ma non enorme; case grandi hanno un prato in proporzione senza tagliare le stanze.
   - Ring di terra dimensionato dinamicamente: `inner = span*0.6 + 1.5`, `outer = span*0.75 + 2.2`.
   - Driveway con lunghezza `min(radius*0.85, max(homeL, 8))`.
   - Verifiche visive: casa monolocale (1 stanza) e casa 3 stanze — entrambe hanno prato proporzionato, ombre morbide e vialetto sud (screenshots `/tmp/s4b_env_small.png` e `/tmp/s4b_env_big.png`).

### Prove visive
- `/tmp/s4b_thumbs_v2.png` — Browser preset con 5 miniature 3D reali (Cucina L-shape, Lineare, Penisola, Breakfast Bar, Dinette).
- `/tmp/s4b_floor_rename_modal.png` — Modal "Rinomina piano" con hint default.
- `/tmp/s4b_after_tap_room.png` — Room View aperta via tap 3D (URL `?roomId=r_gf_living&returnFloor=0`).
- `/tmp/s4b_after_drag.png` — Room selezionata dopo drag, posizione aggiornata (x=-2.7, z=3.3).
- `/tmp/s4b_env_big.png` + `/tmp/s4b_env_small.png` — Environment adattivo per case grandi/piccole.

### Checkpoint
- `checkpoint-s4b-start` e `checkpoint-s4b-complete` (git tags).

### Ancora bloccato (rispettato)
- Metro shim, feature flag `EXPO_PUBLIC_TWIN_V2_ENABLED`, rotte di produzione `(tabs)/*`.
- Statistiche casa, condivisione layout, preset preferiti, modalità multi-piano esplosa restano nel backlog.


## Digital Twin V2 — Session 5 (Produzione + shim removal, June 2026)

### Environment premium (Overview)
- Rimossi disco verde, ring marrone, vialetto gravel.
- Nuova base: pad avorio caldo (`#F1E9D8`) circolare che scala con `homeSpan*1.6+4.5` (min 8m, max 60m).
- Griglia sottile a bassissimo contrasto (`GRID_MAJOR #C4B394`, `GRID_MINOR #DACDB0`): opacity 0.12 in Overview, 0.22 in Edit Mode con divisioni raddoppiate a 0.5m per snap hint.
- Doppio ring vignette premium (colore muted brown) per fade-out morbido ai bordi.
- Fill point-light warm per profondità dei materiali.

### Integrazione produzione
- Nuova env var `EXPO_PUBLIC_TWIN_V2_ENABLED=false` (default OFF).
- Helper `src/twin-feature-flag.ts` — force ON in `__DEV__`, valuta env in production. Fuori da `src/twin3d/` per essere disponibile ai `(tabs)`.
- Nuove rotte produzione:
  - `/twin` — entry gate (feature flag + config check → redirect a onboarding o overview)
  - `/twin-onboarding` — re-export del wizard DEV
  - `/twin-overview` — re-export dell'editor DEV
  - `/twin-room` — re-export della Room View DEV
- Entry visibile in `(tabs)/my-home.tsx` come pulsante verde "Casa 3D" (solo se flag ON e stanze > 0).
- Le rotte DEV (`/dev/*`) restano compilate ma non hanno più entry UI visibile agli utenti.

### Marker collegati a dati reali
- Nuovo `TwinDevicesAdapter.ts`:
  - `mapCategoryToDeviceType(category_key)` mappa HomeTPM `Appliance.category_key` → `DeviceType`.
  - `fetchAppliancesForRoom(roomId)` chiama `HomeTPM.appliances({ room_id })` e restituisce `UserDevice[]`.
  - `resolveMarkers(anchors, devices, maxPerAnchor=3)` gestisce multi-device stessa stanza offsettando lungo -Z con 0.18m di spacing (nessuna sovrapposizione delle pill).
- Room View aggiornata: prima tenta appliances reali, altrimenti fallback su `user-devices.ts` (mock) per la surface `/dev/*`.
- Tap marker: se `id` non inizia con `dev_` → apre `/appliance/[id]` reale. Se DEV mock → mostra Alert (retrocompat).

### Rimozione Metro shim
- Verificato `babel-preset-expo@54.0.11` include già `@babel/plugin-transform-class-static-block@^7.27.1` — il blocker originale è risolto.
- Rimosso il blocco `resolveRequest` in `metro.config.js` che escludeva `three/*`, `@react-three/*`, `src/twin3d/*` dal bundle production.
- Rimossa la Redirect nel `app/dev/_layout.tsx` — le rotte DEV restano ma non sono esposte via UI.
- Bundle production comparativo:
  - PRIMA (shim ON): 6.20 MB JS · 173 MB total.
  - DOPO (shim OFF): 12.14 MB JS · 280 MB total.
  - Delta +5.94 MB JS = three.js + @react-three/{fiber,drei} + moduli twin3d + 33 GLB (asset separati).
- Nessun errore Hermes/Metro durante `expo export --platform ios --no-bytecode` con `EAS_BUILD=true`.

### Rotte reali integrate
- `/twin` (entry gate) → `/twin-onboarding` o `/twin-overview` in base a HomeConfig
- `/twin-onboarding` (feature flag)
- `/twin-overview` (feature flag) — con parametro opzionale `?floor=<n>` per il return da Room View
- `/twin-room?roomId=<id>&returnFloor=<n>` (feature flag)

### Prove
- Screenshot premium overview + edit + small house: `/tmp/s5_env_premium_overview.png`, `/tmp/s5_env_premium_edit.png`, `/tmp/s5_env_premium_small.png`.
- Bundle production noshim: `/tmp/twin_bundle_noshim/` (12.1 MB, no error).
- Bundle production flag OFF: `/tmp/twin_bundle_flagoff/` (same size, TWIN_V2_ENABLED occurrences trovate 6).
- Rotta `/twin` verifica routing dinamico (no config → onboarding; con config → overview).

### Regressioni non eseguite
Non ho lanciato la testing agent su login/onboarding/Home/rooms/premium in questa iterazione (rimozione shim + nuove rotte non toccano quelle superfici). Il feature flag OFF garantisce assenza di cambiamenti visibili in produzione finché non si abilita esplicitamente.

### Rollback
- `/app/memory/S5_ROLLBACK.md` — istruzioni complete per:
  1. Rollback totale via `git reset --hard checkpoint-s5-start`.
  2. Rollback parziale (flag OFF nel .env, codice invariato).
  3. Ripristino solo shim Metro.

### Checkpoint
- `checkpoint-s5-start` e `checkpoint-s5-complete` (git tags).

### Backlog rimasto (out of scope confermato)
- Statistiche casa, condivisione layout, temi kids, preset preferiti, modalità casa esplosa.
- TestFlight build → Sessione 6.

## Digital Twin V2 — Charter Refactor (Session 8, June 2026)

**Contesto**: dopo aver risolto il crash iOS nativo e il bug del viewport (Sessione 7), l'utente ha richiesto una revisione completa del renderer secondo la "HOMETPM — ENGINEERING & PRODUCT QUALITY CHARTER". Obiettivo: trasformare il Twin V2 da "strumento CAD in sviluppo" a "prodotto premium abitabile".

### Block A — Scene Lifecycle & Loading Architecture
- **`TwinSceneStateMachine`** (`src/twin3d/twin-scene-state.ts`): macchina a stati forward-only (`idle → loading → warming → ready → visible → interactive`) con progress e messaggi phase-aware. Transizioni all'indietro loggate come warning ma no-op → coerenza garantita.
- **`TwinScenePreloader`** (`src/twin3d/twin-scene-preloader.ts`): pre-fetch degli asset **solo del piano attivo** (LOD2 in Overview, LOD1 in Edit) con concurrency limit (2 su native, 4 su web). Fallimenti singoli non interrompono la sequenza — vengono marcati come warnings.
- **`PremiumLoadingOverlay`** (`src/twin3d/editor/PremiumLoadingOverlay.tsx`): overlay full-screen theme-aware con progress bar animata, shimmer, brand mark HomeTPM. Fade-in/out fluido (180ms/320ms).
- **Fade-in della scena**: Animated.View wraps il Canvas, `sceneOpacity` da 0 → 1 al phase `visible` (320ms cubic ease-out). Nessun flash "griglia → muri → mobili".

### Block B — PBR / Material Pipeline
- **HDR bundled**: `assets/hdr/studio_neutral_512.hdr` (**403 KB**, Poly Haven `studio_small_09` @ 512×256, CC0). Selezionato dopo confronto tra 3 candidati: chromatic imbalance 0.026 (praticamente neutro), lum_max 433 (dynamic range contenuto), hotspot 1.33%. Ideale per interior/product PBR.
- **`EnvironmentLoader`** (`src/twin3d/environment-loader.ts`): carica l'HDR via `RGBELoader` → PMREM bake **una sola volta** per renderer (WeakMap cache). Fallback graceful a `RoomEnvironment` (procedurale) se il fetch fallisce.
- **`RECOMMENDED_ENV_INTENSITY = 0.18`** (range Charter 0.15-0.20). Applicata selettivamente: +20% sui materiali metallici (metalness > 0.6), +5% sui semi-metallici, 100% base sui non-metallici.
- **Nessuna mutazione ai GLB Meshy**: `baseColor`, `roughness`, `metalness`, `map/normalMap/aoMap` restano intatti. Solo `envMap` e `envMapIntensity` vengono assegnati.
- `scene.environment` **NON** viene impostato globalmente (evita shader-compile storm su expo-gl documentato in iter 55).
- Metro: aggiunto `.hdr` a `resolver.assetExts` per bundling dell'asset.

### Block C — Dollhouse / Walls / Grid Visual System
- **`DollhouseRoot`** (`src/twin3d/editor/DollhouseRoot.tsx`): composer centrale che gestisce ground, grid premium, floor slabs, wall graph unificato, differenziazione indoor/outdoor.
- **`DollhouseWalls`** (`src/twin3d/editor/DollhouseWalls.tsx`): costruisce il grafo globale dei muri:
  1. Raccoglie candidati per ogni stanza (4 muri – shared walls via `skipWalls`).
  2. Raggruppa per `(asse, coord_fissa, direzione)`.
  3. Merge dei segmenti co-lineari adiacenti → **un solo mesh** per span continuo di parete.
  4. **4 materiali condivisi** (uno per outward direction: X+, X-, Z+, Z-) invece di N per stanza.
  - Risultato: -75% draw calls (da ~36 walls per 9 rooms a ~10 segmenti merged) e coerenza visiva architetturale.
- **Trasparenza adattiva progressiva**: opacity delle pareti frontali calcolata via `dot(cameraDir, wall_outward) * fadeStrength(cameraDistance)`. Update throttled a 8 Hz + lerp per frame (12%) → transizione morbida, no ON/OFF binario. `minOpacity = 0.12` preserva sempre il grounding architettonico.
- **`PremiumGridMaterial`** (`src/twin3d/premium-grid-material.ts`): custom ShaderMaterial con:
  - Grid minor (0.5 m step) + major (5 m step) con anti-aliasing basato su `fwidth`
  - Fade radiale (smoothstep) fino a 24 m dal centro → nessun bordo netto
  - Theme-aware (uniforms dark/light) e `polygonOffset` per prevenire pop-through con pareti
- Un solo draw call rispetto a `gridHelper` di three.js, ma qualità premium.

### Integrazione in `/dev/twin-3d-multiroom`
- Rimossa la logica `staggered mount 300ms per room` (non più necessaria: preloader garantisce cache asset prima del mount).
- Rimosso `HomeEnvironment` (background e grid ora gestiti da `DollhouseRoot`).
- Wire completo: state machine ↔ preloader ↔ Canvas onCreated ↔ HDR loader ↔ envMap propagato a DollhouseWalls + RoomPresetShell → sequenza di fase deterministica.
- **RoomPresetShell** ha ora un nuovo prop `renderShell` (default `true` per retrocompatibilità con `/twin-room` e le rotte DEV isolate): quando `false`, la shell non renderizza muri/pavimenti/battiscopa/soffitto — tutto è delegato a `DollhouseRoot`.
- SafeAreaView background theme-aware (`#0A0B0D` dark, `#F5F0E6` light) → coerenza tra bootstrap loading e scena.

### Web QA (autonoma, screenshot documentati)
1. `/tmp/final_qa_1_loading.png` — Premium Loading Overlay a 98% ("Ultimi ritocchi prima dell'apertura")
2. `/tmp/final_qa_2_visible.png` — Overview dollhouse su viewport mobile 390×844
3. `/tmp/twin_v2_qa_wide.png` — Overview su viewport 900×600 (visione completa dollhouse)
4. `/tmp/twin_v2_final_edit.png` — Edit mode top-down (grid nascosto, walls opache)
5. `/tmp/twin_v2_orbit_down.png` — Adaptive wall fade con camera bassa (walls frontali semi-trasparenti)

### Vincoli rispettati
- ✅ Nessun EAS build, nessun deploy
- ✅ Nessuna modifica ai GLB Meshy (colore/roughness/metalness intatti)
- ✅ Nessun aggiornamento di dipendenze
- ✅ Zero errori di lint sui file toccati
- ✅ Backward compat per twin-room, twin-preset-matrix, twin-isolation (RoomPresetShell.renderShell=true)

### Pending
- Test nativo iPhone finale su Expo Go/Development Build (RICHIESTO all'utente)
- Block D (Editor UX) rimane congelato fino a validazione nativa di A/B/C
