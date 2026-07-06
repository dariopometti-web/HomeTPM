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

