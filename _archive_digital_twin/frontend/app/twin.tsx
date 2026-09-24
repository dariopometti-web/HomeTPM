/**
 * Digital Home V3 · Route ufficiale unica del Digital Twin di HomeTPM.
 * `/twin` → Editor 2.5D isometrico (V3).
 *
 * Sostituisce completamente Twin V1 (twin-editor legacy) e Twin V2 (dollhouse 3D).
 * Overview e Room View sono route separate ma condividono la stessa scena V3.
 */
import React from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { DigitalHomeV3 } from "@/src/v3/DigitalHomeV3";

export default function TwinEntry() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <DigitalHomeV3 initialMode="edit" />
    </GestureHandlerRootView>
  );
}
