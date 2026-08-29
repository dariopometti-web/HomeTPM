// Dev route: Digital Home V3 preview (isolated from production Twin flow).
// Not linked from main app tabs. Only accessible via /dev/digital-home-v3.
import React from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { DigitalHomeV3 } from "@/src/v3/DigitalHomeV3";

export default function Screen() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <DigitalHomeV3 />
    </GestureHandlerRootView>
  );
}
