# HomeTPM · Product Requirements Document

**Version**: 1.0 · **Last update**: 2026-06 · **Status**: Digital Home V3 as unified Twin

## Vision
HomeTPM porta il metodo Total Productive Maintenance nella casa dell'utente consumer. È un'app iOS-first (con web landing pubblica) che aiuta a manutenere casa, elettrodomestici e consumabili con task ricorrenti, un AI Assistant contestuale e una rappresentazione visiva "Digital Home" della propria abitazione.

## Core features (esistenti, mantenute)
- Sign in with Apple, JWT + refresh
- Onboarding wizard (profilo casa, ritmo, robot, features, location)
- Dashboard Home con Health Score, meteo+AI, focus di oggi
- Task management (CRUD, checklist, ricorrenze, modalità robot)
- Stanze CRUD + preset auto-gen
- Elettrodomestici CRUD + AI Vision (Claude) + barcode
- Consumabili (inventory cross-cut)
- Insights (charts, streak, top rooms)
- AI Assistant multi-sessione (Premium)
- Timeline / Cronologia
- Notifiche locali
- RevenueCat + subscription-manage + Restore + Cancel
- Privacy/Terms/Support in-app + web
- GDPR Export + Delete Account
- i18n 6 lingue + theme light/dark/system

## Digital Home V3 (nuovo, questa release)
- **Editor 2.5D** isometrico canonico (route `/twin`) — 15 varianti stanza validate col Charter (floorCornersPx, logicalFootprint, canvasConform)
- **Overview 2.5D** readonly (route `/twin-overview`)
- **Room View** (route `/twin-room?roomId=<id>`) — hero asset 2.5D + integrazione naturale con task/appliance/consumabili/health di HomeTPM tramite backend esistente
- **Room View 3D** — toggle 2.5D/3D pianificato per prossimo checkpoint riutilizzando i GLB in `assets/3d/presets/` con LOD
- Local-first persistence via AsyncStorage; backend reconciliation scheduled

## Legacy rimosso
- Twin V1 (twin-editor 2.5D isometrico)
- Twin V2 (dollhouse 3D)
- HouseTwin component
- POC (twin-poc, twin-grid-poc, twin-qa)
- Feature flag TWIN_V2_ENABLED (ora costante true)
- 4 GLB working copies (~97MB) nella root
- Dev routes gated in produzione

## Compliance Apple
✅ Sign in with Apple · Privacy Policy pubblica · Terms + EULA · LegalLinksRow nel paywall e subscription-manage · Restore Purchases · Delete Account (5.1.1v) · Manage Subscription native · GDPR export · No IDFA · No cross-app tracking · Usage descriptions camera/photo/location.
