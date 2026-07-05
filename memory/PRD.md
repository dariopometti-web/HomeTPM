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
