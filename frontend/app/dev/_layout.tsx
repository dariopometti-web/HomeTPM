/**
 * DEV routes layout — production-gated.
 *
 * All `app/dev/*` screens are QA/lab surfaces. In production builds
 * (`!__DEV__`) any attempt to open them is redirected to `/` so
 * App Store reviewers cannot land on unfinished dev screens via
 * deep-link probing. In DEV they remain fully accessible.
 */
import React from 'react';
import { Stack, Redirect } from 'expo-router';

export default function DevLayout() {
  if (!__DEV__) return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
