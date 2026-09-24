# HomeTPM · PRD

## Product summary
HomeTPM applica il metodo Total Productive Maintenance alla casa: pianifica task giornaliere/settimanali/stagionali, gestisce stanze, elettrodomestici, consumabili e manutenzione. AI Assistant (Claude) + AI Vision (foto elettrodomestici) + Home Health Score.

## 2026 pivot — Digital Twin → Hero Images (September 2026)
- Digital Twin (2.5D editor + 3D toggle + pipeline Gemini) è stato **archiviato** in `/app/_archive_digital_twin/` (fuori build).
- Nuova esperienza "La tua casa": Hero image statica basata sulla tipologia di abitazione scelta dall'utente (monolocale, bilocale, trilocale, quadrilocale, casa, villa, villa con giardino, villa con piscina).
- Le stanze reali configurate continuano a guidare tutta la logica (task, pulizie, elettrodomestici, consumabili, manutenzione).
- Zero editor, zero drag&drop, zero generazione dinamica: Hero è puramente decorativa.
- Selezione tipologia: onboarding step 5 (dopo il profilo) + Settings → La tua casa.

## Cleanup impact
- **Bundle assets**: 404 MB → 7.8 MB (–396 MB, –98%)
- **Dependencies removed**: `three`, `@react-three/fiber`, `@react-three/drei`, `expo-gl`
- **Backend routes removed**: `/api/twin/*`, `/api/dhv3/*`

## Apple review
- Reject 3.1.2 **congelato** in attesa della call con Apple. Nessuna modifica speculativa.

## Repository archive
`/app/_archive_digital_twin/` contiene tutto il codice/pipeline del Digital Twin per uso futuro (mai bundled).
