/**
 * Digital Home V3 · Onboarding entry (production route).
 * Route: /twin-onboarding
 *
 * Point of entry when the user opens the Digital Home for the first time
 * and has no rooms placed yet. Simply hands off to the V3 editor which
 * shows an EmptyState with "Start" / "Load demo" actions.
 */
import React from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { DigitalHomeV3 } from "@/src/v3/DigitalHomeV3";

export default function TwinOnboarding() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <DigitalHomeV3 initialMode="edit" />
    </GestureHandlerRootView>
  );
}
