/**
 * Digital Home V3 · Overview — readonly.
 * Route: /twin-overview
 *
 * Stessa scena logica dell'editor, ma senza controlli di modifica.
 * Tap su una stanza → /twin-room?id=<roomId>
 */
import React from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { DigitalHomeV3 } from "@/src/v3/DigitalHomeV3";

export default function TwinOverview() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <DigitalHomeV3 initialMode="overview" />
    </GestureHandlerRootView>
  );
}
