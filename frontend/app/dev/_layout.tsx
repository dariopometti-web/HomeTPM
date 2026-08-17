/**
 * DEV-only route guard — Digital Twin V2 (iter 53).
 *
 * All screens under `app/dev/*` are DEVELOPMENT-ONLY (Twin V2 POC,
 * catalog, hotspot QA, etc). They must NEVER be reachable in a
 * production release even via URL scheme / deep link.
 *
 * `__DEV__` is `true` in Expo dev / preview and `false` in EAS
 * production build (Hermes constant folding replaces it inline).
 * Combined with the Metro `resolver.resolveRequest` empty-shim for
 * `three` / `@react-three/*` / `src/twin3d/*`, this ensures:
 *   - dev preview keeps working normally
 *   - production bundle does not include Twin V2 modules
 *   - if someone reaches a /dev/* URL in production, it redirects to /
 *
 * TODO(TWIN_V2_PRODUCTION): temporary guard. When Digital Twin V2 is
 * promoted to a public feature, either delete this file (letting `/dev/*`
 * routes render normally in production) or split the guard so only
 * genuinely dev-only screens (catalog, hotspot QA, preset bench) are
 * redirected. See `/app/frontend/metro.config.js` for the companion
 * Metro shim that must also be removed at the same time.
 */
import React from 'react';
import { Redirect, Stack } from 'expo-router';

export default function DevLayout() {
  if (!__DEV__) {
    return <Redirect href="/" />;
  }
  return <Stack screenOptions={{ headerShown: false }} />;
}
