# HomePM — Product Requirements

**Tagline:** Total Productive Maintenance for your home. Cleaning and maintenance, on autopilot.

## Vision
A premium, Apple-like consumer app that turns household maintenance into a satisfying, glanceable routine — inspired by TPM principles from manufacturing, adapted for the home.

## Delivered — MVP (initial)
- Dashboard with Home Health ring, Today / Overdue / Upcoming sections.
- Task scheduler with recurring rules (daily / weekly / monthly / yearly / every X days).
- Task detail with interactive mandatory-vs-optional checklist, sticky Complete CTA, notes, per-task history.
- Rooms grid + Rooms detail.
- Insights (consistency, missed, most delayed, timeline).
- AI Assistant tips via Claude Sonnet 4.5 (Emergent Universal Key).

## Delivered — Block 1 (Fondamenta)
- **i18n**: full internationalization (i18next + react-i18next + expo-localization).
  - Locales: EN (default), IT, DE, FR, ES, PT.
  - Auto-detects device language, user override in Settings (system / individual language) with persistence.
  - Translated: tabs, dashboard, tasks, task detail, new task, rooms, my home, insights, settings, health detail; room names via `key`; frequency labels rendered from recurrence rule; relative time; difficulty; category.
- **Data model refactor**:
  - `Task.category: 'cleaning' | 'maintenance'` (seeded HVAC filter task → maintenance).
  - `Task.appliance_id` optional link.
  - New `Appliance` model + CRUD (brand, model, serial, room, purchase_date, warranty_expiry, manual_base64, invoice_base64, photo_base64, notes).
  - Maintenance suggestions catalog per category (ac, washer, dryer, fridge, oven, dishwasher, coffee, robot_vacuum, tv, boiler, other).
  - Mongo indexes on `next_due`, `room_id`, `appliance_id`, `task_id+completed_at`.
- **Settings screen**: Language, Theme (system/light/dark, applied globally via `ThemeProvider`), Reset demo data, Version.
- **Home Health Score v2**:
  - Weighted score: **Cleaning 40% · Maintenance 40% · Consistency 20%**.
  - Endpoint `/api/health-score` returns full breakdown, reasons_up[], reasons_down[], tips[], streak days.
  - "Home Health" ring on Home is tappable → Health Detail screen with 3 breakdown rows, "Why it's going up", "Why it's going down", "How to improve".
- **Tab rename**: `Rooms` → `My Home`. Segmented: Rooms (functional) + Appliances (empty state; full CRUD in Block 2).

## Next: Block 2 (Feature killer)
- B1 Full "La mia casa" — Appliance CRUD UI with photos, manual (base64), invoice, warranty tracking.
- B2 Maintenance suggestions bottom-sheet — one-tap adds recommended maintenance tasks when creating an appliance.
- B3 Local notifications (expo-notifications) — schedule reminders before tasks become overdue; requires dev build to fully test.

## Backend endpoints (all `/api`)
Rooms, Tasks (with `?category=` and `?appliance_id=` filters), Appliances CRUD, Completions, Dashboard, **Health Score (v2)**, Stats, AI Tips (language-aware), Floor recommendations, Maintenance Suggestions, Admin Reset Demo.

## Auth
Single-user local — no auth in MVP.

## Guideline (agreed with user)
Before implementing any new feature, evaluate whether it truly increases value or only adds complexity. Prefer simple, intuitive, elegant, commercial-grade product over feature quantity. When in doubt, propose as future work.
