/**
 * Twin V2 Overview + Editor — production route (S5).
 * Route: /twin-overview
 * Re-exports the DEV editor screen.
 */
import { Redirect } from 'expo-router';
import React from 'react';
import { TWIN_V2_ENABLED } from '@/src/twin-feature-flag';
import EditorScreen from '@/app/dev/twin-3d-multiroom';

export default function TwinOverviewProd() {
  if (!TWIN_V2_ENABLED) return <Redirect href="/" />;
  return <EditorScreen />;
}
