# HomePM — Product Requirements

**Tagline:** Total Productive Maintenance for your home. Cleaning and maintenance, on autopilot.

## Vision
A premium, Apple-like consumer app that turns household maintenance into a satisfying, glanceable routine — inspired by TPM principles from manufacturing, adapted for the home.

## Delivered — MVP
Dashboard, recurring scheduler, cleaning library, interactive checklist, rooms, insights, AI tips (Claude Sonnet 4.5 via Emergent Universal Key).

## Delivered — Block 1 (Fondamenta)
- **i18n**: EN (default) / IT / DE / FR / ES / PT via `i18next` + `expo-localization`, device detect + user override in Settings, persisted.
- **Data model refactor**: `Task.category` (cleaning/maintenance) + `Task.appliance_id`; new `Appliance` collection; `MAINTENANCE_SUGGESTIONS` catalog per category.
- **Settings screen**: language, theme (system/light/dark via `ThemeProvider`), reset demo, version.
- **Home Health Score v2**: weighted **40 % cleaning · 40 % maintenance · 20 % consistency**, with breakdown + reasons_up/down + tips + streak. Ring on Home is tappable → Health Detail screen.
- Tab rename Rooms → **My Home** with segmented control.

## Delivered — Block 2 (Feature killer)
- **My Home > Appliances (CRUD completo)**:
  - Add / view / delete appliance
  - Fields: name, category (11 preset icons), brand, model, serial, room, purchase date, warranty expiry, notes
  - **Photo** capture / library via `expo-image-picker` (base64, compressed q=0.5)
  - **Manual** and **Invoice** attachments via `expo-document-picker` (image or PDF, base64 + filename stored)
  - Warranty banner (active / expired / none)
  - Linked maintenance tasks and per-appliance history
- **Auto maintenance suggestions**: after creating an appliance, a bottom sheet proposes the recommended maintenance routines for that category (checkboxes preselected). One tap → creates the tasks linked to the appliance (`appliance_id`, `category=maintenance`).
- **Timeline della casa** (Digital home logbook): `/timeline` screen accessible from Home, groups events by day (Today / Yesterday / Tomorrow / date), event types: completion · scheduled · appliance_added; entries clickable → open task or appliance detail.
- **QR architecture prep (no UI yet)**:
  - `Appliance.qr_token` auto-generated (uuid4 hex), unique sparse index
  - `GET /api/appliances/by-qr/{token}` (moved BEFORE parametric route to avoid shadowing)
  - `POST /api/appliances/{id}/qr/regenerate`
- **Fixes during Senior/QA review**:
  - Bug: route ordering `/appliances/by-qr/{token}` was shadowed by `/appliances/{app_id}` — fixed
  - Edge: dashboard `completion_pct` now uses `today_start..today_end` bounds
  - Added Mongo indexes: `appliances.qr_token` (unique sparse), `appliances.created_at`

## Backend endpoints (`/api`)
Rooms · Tasks (`?category=`, `?appliance_id=`, `?room_id=`) · Completions · Dashboard · Health Score v2 · Stats · AI Tips (language-aware) · Floor Recommendations · Maintenance Suggestions · **Appliances CRUD (+ by-qr, qr/regenerate)** · **Apply Suggestions** · **Timeline** · Admin Reset Demo.

## Auth
Single-user local — no auth.

## Guideline (agreed)
Before implementing any new feature, evaluate whether it truly increases value or only adds complexity. Prefer simple, intuitive, elegant, commercial-grade product over feature quantity.

## Future — Block 3 candidates
- **QR codes UI**: generate + print, scanner (uses `by-qr` endpoint), print-friendly labels.
- **Local notifications** (`expo-notifications`): reminders before task overdue, quiet hours, per-category toggle. Needs dev build to fully test.
- **Photo of completion** on task detail (already stored server-side via `photo_base64`).
- **Global Toast system** to replace `Alert.alert` (web compat + non-blocking UX).
- **Consumables tracking** and inventory per room / appliance.
- **Family sharing** (Emergent Google Auth).
- **Widget iOS/Android** with Home Health Score.
- **Export / import** JSON (or iCloud/Drive).
