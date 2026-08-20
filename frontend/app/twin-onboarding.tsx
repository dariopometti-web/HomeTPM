/**
 * Twin V2 Onboarding — production route (S5).
 * Route: /twin-onboarding
 * Re-exports the DEV screen so we have ONE source of truth.
 */
import { Redirect } from 'expo-router';
import React from 'react';
import { TWIN_V2_ENABLED } from '@/src/twin-feature-flag';
import OnboardingScreen from '@/app/dev/twin-onboarding';

export default function TwinOnboardingProd() {
  if (!TWIN_V2_ENABLED) return <Redirect href="/" />;
  return <OnboardingScreen />;
}
