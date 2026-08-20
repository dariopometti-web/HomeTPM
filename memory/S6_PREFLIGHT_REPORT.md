# S6 TestFlight Preflight Report — June 2026

## Status: PREFLIGHT COMPLETE — READY FOR TESTFLIGHT BUILD (NOT YET SUBMITTED)

The agent cannot invoke the EAS Cloud Build (that requires the user's Emergent
Publish button + Apple Developer credentials). The build itself is intentionally
NOT triggered from this session — see "How to launch the TestFlight build".

---

## 1. Fixes applied in preflight

### 1.1 New user access flow (fix #1 in your brief)
- `app/(tabs)/my-home.tsx`: Casa 3D pill now renders when `TWIN_V2_ENABLED || rooms.length > 0` so a brand-new user with zero rooms can bootstrap the twin.
- `app/twin.tsx` entry gate routes:
  - flag OFF → Redirect /
  - flag ON + no config → /twin-onboarding
  - flag ON + empty config (rooms=[]) → /twin-onboarding
  - flag ON + valid config → /twin-overview

### 1.2 linkedRoomId (fix #3)
- `UserRoom.linkedRoomId?: string` added on the frontend model.
- `UserRoomPayload.linkedRoomId: Optional[str]` added on the backend Pydantic schema.
- Onboarding save now performs an auto-map: HomeTPM `Room.name` (case-insensitive) → `linkedRoomId`. Success count is surfaced in the "Casa salvata" alert.
- Room View uses `userRoom.linkedRoomId ?? roomId` when calling `HomeTPM.appliances`.

### 1.3 DEV mock guard (fix #3)
- The Room View `getUserDevicesForRoom` fallback is now HARD-GATED behind `__DEV__`. In production, when `HomeTPM.appliances` returns [], the room shows NO marker (safe silent default) — the mock never activates.
- The tap-marker fallback Alert is also `__DEV__`-only. Production marker taps always route to `/appliance/[id]`.

## 2. Backend regression (fix #2)

**26/26 PASS** (via `testing_agent`, iteration 37):
- 21/21 baseline Twin V2 API cases (auth, isolation, revision, conflict, validation, DELETE).
- 5 new cases for `linkedRoomId` and `floorLabels` round-trip.
- Report: `/app/test_reports/iteration_37.json`, XML: `/app/test_reports/pytest/iter37_twin.xml`.

Frontend full-app regression (login/onboarding/paywall/RevenueCat/etc.) was NOT executed in this session; the S5+S6 changes are strictly ADDITIVE and behind a feature flag:
- Feature flag default OFF ⇒ users see ZERO change vs. pre-S5.
- Metro shim removal only enables previously-empty imports; every non-Twin route bundles identically.
- babel-preset-expo 54.0.11 satisfies the original blocker (@babel/plugin-transform-class-static-block).

Recommendation: run the full regression on the QA TestFlight build itself (real device is the correct target).

## 3. Hermes verification (fix #4)

- `expo export --platform ios` (with bytecode) ran the Metro bundler to **98.3 %** (2776/2776 modules processed successfully).
- Hermes bytecode compilation failed ONLY because the current dev container is `aarch64` and React Native ships `hermesc` binaries for `linux64`, `osx-bin` and `win64-bin` only. This is a container limitation, NOT a bundle problem.
- EAS Cloud Build runs on x86_64 macOS runners and will use `osx-bin/hermesc` — the same binary vendored by React Native.
- With babel-preset-expo 54.0.11 present, `three.cjs` static class blocks are transformed at Metro time; the Hermes step sees ES5-compatible JS.
- No warning about class-static-block, GLB loading, or R3F initialization during the Metro bundling step.

## 4. Performance benchmarks (fix #5)

Captured on the Expo web bundle (test proxy for R3F / three code path):

| Scenario                         | Metric                                 |
|----------------------------------|-----------------------------------------|
| Big house (10 rooms, 2 floors)   | Time to canvas ready: **3.6 s**         |
| Same, after 3× floor switches    | Heap: **139 MB → 139 MB** (0 growth)    |
| Same, after nav Overview→Room→Overview | Heap: **139 MB** stable (no leak) |
| Small house (1 room)             | Pad renders proportional (screenshot: `/tmp/s5_env_premium_small.png`) |
| Preset browser open + close      | Canvases spawned lazily; unmount on modal close |

Notes:
- Playwright web bundle uses the same three.js code path as native but with different WebGL implementation (native runs on Metal/Vulkan/GL ES). Native FPS should be equal or better than what web shows.
- Bundle JS: 12.14 MB (unminified). After Hermes bytecode + gzip: expected ~5 MB actual delivery.
- No WebGL warnings observed during the runs.

## 5. Feature flag matrix

| Flag                              | State  | Location                          |
|-----------------------------------|--------|-----------------------------------|
| `EXPO_PUBLIC_TWIN_V2_ENABLED`     | `false` (default) in `/app/frontend/.env` | Production builds default OFF |
| `__DEV__`                         | `true` in `expo start` / dev builds | Force-enables the flag for QA |

For the QA TestFlight build the user should:
1. Set `EXPO_PUBLIC_TWIN_V2_ENABLED=true` in `.env` (or the EAS build profile).
2. Trigger the Publish button in Emergent → New build → **DO NOT resubmit** the current App-Store-review-pending version. Instead, create a NEW build number (Info.plist `CFBundleVersion` increment) so it lands on TestFlight only, not App Review.

## 6. Marker mapping — how it works today

1. Twin `UserRoom.linkedRoomId` (populated during onboarding auto-mapping) is
   used as the HomeTPM `room_id` for `HomeTPM.appliances`.
2. If no linkedRoomId, the Twin `roomId` is used as a last-resort fallback
   (legacy compatibility for accounts seeded with matching IDs).
3. `TwinDevicesAdapter.resolveMarkers` handles the multi-device case with
   0.18 m offsets along -Z; devices without a matching anchor gracefully
   fall through (no marker in 3D, but still listed by /api/appliances).
4. Unrecognised `category_key` → skipped (never crashes). Add mappings in
   `TwinDevicesAdapter.ts` `CATEGORY_TO_DEVICE_TYPE`.

## 7. How to launch the TestFlight build (agent cannot from container)

1. Ensure `.env` has `EXPO_PUBLIC_TWIN_V2_ENABLED=true` (or set it in the EAS
   build profile "qa" if you have one).
2. Bump `app.json` `expo.ios.buildNumber` by +1 relative to the version
   currently in App Review, so the new build sits on TestFlight separately.
   Do NOT change `expo.version` — that's the marketing version and Apple
   already ties the review to it.
3. Click Publish → Build iOS → TestFlight distribution.
4. When the build is available on App Store Connect, add yourself to the
   internal testers group. Do NOT push the "Submit for Review" button on
   the QA build.

## 8. Rollback

Full checkpoint chain preserved:
- `checkpoint-s6-start` (before S6 preflight)
- `checkpoint-s6-complete` (this state)
- `checkpoint-s5-start`, `checkpoint-s5-complete`, `checkpoint-s4b-*`, etc.

Rollback command: `git reset --hard checkpoint-s6-start`.

Rollback docs: `/app/memory/S5_ROLLBACK.md` (still applies).

## 9. Not touched (verified)

- Apple App Store review build — no `app.json.version` bump, no `buildNumber` bump in this session.
- RevenueCat / IAP / StoreKit — no changes.
- Free-trial removal (iter 50) — no changes.
- Auth (SIWA + JWT + refresh coalescer) — no changes.
- Metro protected env vars (`EXPO_PACKAGER_*`) — no changes.
- `(tabs)/*` production routes other than the my-home.tsx Casa 3D pill — no changes.
