# Twin V2 — Production Promotion Checklist

Questo documento traccia il debito tecnico dell'iter 53 legato all'esclusione di Digital Twin V2 dal bundle production.

## Contesto

Durante l'iter 53 (Build 127 prep) è stato necessario **escludere Twin V2 dal bundle production** perché:

1. `three@0.180.0` usa `static { }` class blocks (ES2022)
2. Il preset babel di EAS Cloud Build non trasformava questo pattern
3. Expo Router file-based routing bundlava staticamente `app/dev/twin-3d-*.tsx` in produzione anche senza navigazione UI
4. Il bundling iOS/Android quindi falliva

## Soluzione TEMPORANEA in vigore (dal iter 53)

**Non è un'architettura definitiva**. È un workaround che:
- Ha permesso lo sblocco della Build 127 (che non prevede Twin V2 pubblico)
- Preserva il POC Twin V2 come funzionale in dev preview
- Ha zero impatto sull'esperienza degli utenti finali (Twin V2 non sarebbe stato accessibile comunque)

### Componenti del workaround

| File | Ruolo | Marker |
|---|---|---|
| `/app/frontend/metro.config.js` | Empty-shim resolver per `three`, `@react-three/*`, `src/twin3d/*` in production build | `TODO(TWIN_V2_PRODUCTION)` |
| `/app/frontend/app/dev/_layout.tsx` | Redirect `/dev/*` → `/` in non-DEV builds | `TODO(TWIN_V2_PRODUCTION)` |
| `src/twin3d/HOME_COMPOSITION_POC_iter52.md` | POC docs | riferimento incrociato |

## Cosa fare quando Twin V2 va in produzione

**⚠️ NON rimuovere lo shim alla cieca. Segui questa procedura.**

### Passo 1 · Verifica compatibilità toolchain (blocking)
1. Verifica la versione di `babel-preset-expo` usata da EAS Cloud Build al momento del publish
2. Conferma che includa `@babel/plugin-transform-class-static-block` (o equivalente per ES2022 features)
3. In caso negativo:
   - Opzione A: aggiornare `babel-preset-expo` a una versione compatibile
   - Opzione B: aggiungere manualmente il plugin in `babel.config.js` (attualmente non esiste in questo repo — sarà da creare)
   - Opzione C: downgrade di `three` (SCONSIGLIATO — rompe API attualmente in uso in Twin V2)

### Passo 2 · Test EAS staging (blocking)
1. Su un branch di test, rimuovi/commenta il blocco `IS_PROD_BUILD` in `metro.config.js`
2. Lancia una EAS build su profilo `preview` o `staging` per iOS **e** Android
3. Verifica che entrambi i bundle non producano `SyntaxError: Static class blocks are not enabled`
4. Verifica bundle size (senza l'esclusione, aspetta +8–12 MB per three)
5. Se qualche platform fallisce → torna al Passo 1

### Passo 3 · Cleanup codice
Una volta confermato che l'EAS build passa:

1. `/app/frontend/metro.config.js` — rimuovi tutto il blocco `if (IS_PROD_BUILD) { config.resolver.resolveRequest = … }` e il commento `TODO(TWIN_V2_PRODUCTION)`. Il resolver deve tornare al default Expo.
2. `/app/frontend/app/dev/_layout.tsx` — decidi:
   - Se **tutto** Twin V2 va in produzione: elimina il file (le route saranno normalmente accessibili)
   - Se **solo alcune** parti di Twin V2 vanno in produzione (es. `twin-3d-multiroom` sì, `twin-3d-hotspot-qa` no): sposta i file production sotto `app/twin/` e lascia sotto `app/dev/` solo gli screen sperimentali con guard `__DEV__` invariata
3. Aggiorna `/app/frontend/src/twin3d/HOME_COMPOSITION_POC_iter52.md` con lo stato "promosso" e la data
4. Rimuovi questo file (o marca come "closed")

### Passo 4 · Regression test post-cleanup
Dopo il cleanup, verifica su una nuova EAS build production:
- Bundle iOS/Android completa senza errori
- Le route promosse sono raggiungibili via UI
- Il POC in dev (`localhost:3000/dev/twin-3d-multiroom`) continua a funzionare
- Il security audit non rileva nuovi finding

### Passo 5 · Note di sicurezza
Quando Twin V2 va in produzione, ricontrollare:
- Le route Twin V2 di produzione richiedono la stessa auth degli altri screens? (Se sì, agganciare al provider auth esistente)
- I preset GLB sono serviti via CDN o bundlati? (Bundle size implication)
- Il `HomeTPM` mock in `user-devices.ts` deve essere sostituito con la persistence reale

## Come cercare il debito

```
$ grep -rn "TODO(TWIN_V2_PRODUCTION)" /app/frontend
frontend/metro.config.js:XX: // TODO(TWIN_V2_PRODUCTION): TEMPORARY WORKAROUND — REMOVE WHEN…
frontend/metro.config.js:YY: // TODO(TWIN_V2_PRODUCTION): the empty-shim below…
frontend/app/dev/_layout.tsx:ZZ:  * TODO(TWIN_V2_PRODUCTION): temporary guard…
```

Ogni call-site è annotato con il marker `TODO(TWIN_V2_PRODUCTION)` per garantire che nessun component venga dimenticato.

## Owner e timeline

- **Introdotto:** iter 53 (Build 127 prep, agosto 2026)
- **Motivazione:** sblocco EAS build failure senza rompere Twin V2 POC
- **Da rimuovere entro:** quando Twin V2 viene promosso da DEV a feature pubblica (nessuna data prefissata, dipende dalla priorità utente)
- **Rischio se lasciato in produzione dopo la promotion:** il resolver silenziosamente disattiverebbe Twin V2 in production build → feature non funzionante per utenti finali senza segnali di errore visibili in codice
