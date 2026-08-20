# Session 5 Rollback Procedure

If a production regression appears after the Twin V2 promotion, rollback to
the pre-S5 state with a SINGLE git command:

## Quick rollback

```bash
cd /app
git reset --hard checkpoint-s5-start
# Then restart services:
sudo supervisorctl restart backend expo
```

`checkpoint-s5-start` was tagged BEFORE any S5 change was applied. Reverting
to that tag restores:

- The Metro shim (three / @react-three / src/twin3d excluded from prod bundle)
- The DEV route guard (`app/dev/_layout.tsx` with `!__DEV__ ⇒ Redirect`)
- The old grass/gravel HomeEnvironment
- The DEV-only room-view (no HomeTPM appliances wiring)
- No `/twin*` production routes (they will be deleted)
- No `EXPO_PUBLIC_TWIN_V2_ENABLED` entry in `.env`

## Partial rollback (feature flag only, keep code)

If the code is fine but you just want to hide the Twin from users:

```bash
# In /app/frontend/.env
EXPO_PUBLIC_TWIN_V2_ENABLED=false
```

`src/twin-feature-flag.ts` still force-enables the twin in `__DEV__` builds
for internal QA, but the production bundle will treat the flag as OFF and:
  - Hide the "Casa 3D" button in `my-home.tsx`.
  - Redirect `/twin`, `/twin-overview`, `/twin-onboarding`, `/twin-room`
    back to `/`.

## Restore the Metro shim (defensive)

If the bundle bloats or a specific device fails on `three`:

```bash
git checkout checkpoint-s5-start -- frontend/metro.config.js frontend/app/dev/_layout.tsx
```

This restores the shim without reverting the twin routes / feature flag /
adapter wiring — the twin becomes inert in production while remaining OK in
DEV.

## Bundle size comparison (verified at S5 close)

| Bundle                        | JS size (--no-bytecode) | Total dir |
|-------------------------------|-------------------------|-----------|
| Baseline (shim ON)            | 6.20 MB                 | 173 MB    |
| No shim (three + r3f active)  | 12.14 MB                | 280 MB    |

Delta: +5.94 MB of JS for three.js + @react-three/{fiber,drei} + twin3d.
GLB assets are hashed by Metro; total dir delta is dominated by them.

## Verified during S5

- Production bundle exports without Hermes / Metro errors.
- babel-preset-expo 54.0.11 includes @babel/plugin-transform-class-static-block
  (original blocker resolved).
- Backend Twin V2 tests still 21/21 green (unchanged).
- Feature flag ON in DEV: `/twin` routes work, "Casa 3D" button appears
  when the home has rooms.
- Feature flag OFF (simulated via env-var override): `/twin*` redirects to
  `/`, "Casa 3D" button not rendered.
- Overview + Edit Mode + Room View verified with the new premium neutral
  base (no grass, subtle greige grid, soft vignette).
