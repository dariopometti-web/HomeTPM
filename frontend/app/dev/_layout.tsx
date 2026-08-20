/**
 * DEV routes layout (S5, June 2026).
 *
 * `app/dev/*` screens (Twin V2 QA, catalog, hotspot bench) are still
 * available in production too now that the Metro shim has been removed
 * — but users NEVER see a UI entry point to them. The canonical way to
 * reach the twin is `/twin` (feature-flag gated). The DEV routes stay as
 * a QA surface for testing agents and internal navigation.
 *
 * If a future release wants to hide them from production entirely,
 * uncomment the __DEV__ redirect below.
 */
import React from 'react';
import { Stack /* , Redirect */ } from 'expo-router';

export default function DevLayout() {
  // if (!__DEV__) return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
