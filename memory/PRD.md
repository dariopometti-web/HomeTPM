# HomePM — Product Requirements

**Tagline:** Total Productive Maintenance for your home. Cleaning and maintenance, on autopilot.

## Vision
A premium, Apple-like consumer app that turns household maintenance into a satisfying, glanceable routine — inspired by TPM principles from manufacturing, adapted for the home.

## MVP Scope (Delivered)
- **Dashboard** — Home Health Score ring, Today / Overdue / Done-7d / Rooms stat cards, Today + Upcoming + Overdue task sections, hero visual with gradient scrim.
- **Scheduler & Cleaning Library** — Segmented view, per-room filter chips, sortable list. Recurring rules: daily / weekly / monthly / yearly / every X days.
- **Task Detail (Checklist Mode)** — Interactive checklist with mandatory vs optional items, live progress bar, sticky glassmorphic Complete-Task CTA (disabled until all mandatory steps checked), notes, per-task completion history, tools/products/safety-tips.
- **Rooms** — 8 seeded rooms (Kitchen, Bathroom, Bedroom, Living Room, Laundry, Garage, Garden, Balcony) as a 2-col grid with per-room health bars. Room detail lists that room's tasks.
- **Insights** — Home Health ring, Consistency %, Completed 30d / 7d, Missed 7d, Most Delayed task, recent completion history.
- **AI Assistant** — Claude Sonnet 4.5 (via Emergent Universal Key) returns structured JSON tips: detergent, equipment, estimated time, tips, mistakes.
- **Floor recommendations** — Static reference data for ceramic / marble / wood / vinyl / parquet / stone.
- **Theme** — Full dark + light mode, Sage/Emerald palette, Ionicons only, no emojis.

## Data Model
- `Room` `{ id, name, icon, color }`
- `Task` `{ id, name, room_id, icon, frequency_label, recurrence {frequency, interval}, estimated_duration_min, difficulty, products[], tools[], safety_tips[], checklist [{id, label, mandatory}], notes, next_due, last_completed_at }`
- `Completion` `{ id, task_id, completed_at, time_spent_min, notes, photo_base64, completed_steps[] }`

## Backend endpoints (all `/api`)
`GET /rooms`, `POST /rooms`, `DELETE /rooms/{id}` · `GET /tasks?room_id=`, `POST /tasks`, `GET /tasks/{id}`, `PATCH /tasks/{id}`, `DELETE /tasks/{id}` · `POST /completions`, `GET /completions?task_id=` · `GET /dashboard`, `GET /stats` · `POST /ai/tips` · `GET /floor-recommendations` / `GET /floor-recommendations/{type}`.

## Future Expansion (architected for)
Inventory of cleaning products, barcode scanner, smart-home & robot-vacuum integration, family members with assignments, consumables tracking, appliance / vehicle maintenance, home documentation, warranty management, QR codes.

## Auth
Single-user local — no auth in MVP.

## Notifications
Deferred (design allows local Expo notifications later, requires dev build).
