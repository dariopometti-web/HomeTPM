/**
 * Digital Home V3 · Composability preview screens.
 * Route: /dev/composability
 *
 * Loads a specific layout (Test A/B/C/D/E) into the store and shows
 * the Overview so we can screenshot each composition end-to-end.
 * DEV-only — gated by app/dev/_layout.tsx.
 */
import React from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useLocalSearchParams } from "expo-router";
import { DigitalHomeV3 } from "@/src/v3/DigitalHomeV3";
import { useHomeStore } from "@/src/v3/domain/store";
import type { HybridHome } from "@/src/v3/domain/types";

const CASES: Record<string, HybridHome> = {
  A: {
    version: "3.1", updatedAt: Date.now(), camera: { x: 0, y: 60, zoom: 0.95 },
    rooms: [
      { id: "A1", variantId: "living_1x1", gridX: 0, gridY: 0, createdAt: 1 },
      { id: "A2", variantId: "bedroom_1x1", gridX: 1, gridY: 0, createdAt: 2 },
      { id: "A3", variantId: "bathroom_1x1", gridX: 0, gridY: 1, createdAt: 3 },
      { id: "A4", variantId: "office_1x1", gridX: 1, gridY: 1, createdAt: 4 },
    ],
  },
  B: {
    version: "3.1", updatedAt: Date.now(), camera: { x: 20, y: 70, zoom: 0.85 },
    rooms: [
      { id: "B1", variantId: "kitchen_dining_2x1", gridX: 0, gridY: 0, createdAt: 1 },
      { id: "B2", variantId: "living_1x1", gridX: 2, gridY: 0, createdAt: 2 },
      { id: "B3", variantId: "bathroom_1x1", gridX: 0, gridY: 1, createdAt: 3 },
    ],
  },
  C: {
    version: "3.1", updatedAt: Date.now(), camera: { x: 20, y: 110, zoom: 0.7 },
    rooms: [
      { id: "C1", variantId: "living_large_2x1", gridX: 0, gridY: 0, createdAt: 1 },
      { id: "C2", variantId: "master_bedroom_2x1", gridX: 0, gridY: 1, createdAt: 2 },
      { id: "C3", variantId: "garden_2x2", gridX: 2, gridY: 0, createdAt: 3 },
    ],
  },
  D: {
    version: "3.1", updatedAt: Date.now(), camera: { x: 0, y: 150, zoom: 0.65 },
    rooms: [
      { id: "D1", variantId: "kitchen_dining_2x1", gridX: 0, gridY: 0, createdAt: 1 },
      { id: "D2", variantId: "bathroom_1x1", gridX: 0, gridY: 1, createdAt: 2 },
      { id: "D3", variantId: "living_1x1", gridX: 1, gridY: 1, createdAt: 3 },
      { id: "D4", variantId: "master_bedroom_2x1", gridX: 0, gridY: 2, createdAt: 4 },
      { id: "D5", variantId: "garden_2x2", gridX: 2, gridY: 0, createdAt: 5 },
      { id: "D6", variantId: "garden_2x2", gridX: 2, gridY: 2, createdAt: 6 },
    ],
  },
  E: {
    version: "3.1", updatedAt: Date.now(), camera: { x: 20, y: 90, zoom: 0.8 },
    rooms: [
      { id: "E1", variantId: "living_large_2x1", gridX: 0, gridY: 0, createdAt: 1 },
      { id: "E2", variantId: "kitchen_dining_2x1", gridX: 0, gridY: 1, createdAt: 2 },
      { id: "E3", variantId: "terrace_2x2", gridX: 2, gridY: 0, createdAt: 3 },
    ],
  },
};

export default function ComposabilityCase() {
  const { c = "A" } = useLocalSearchParams<{ c?: string }>();
  const home = CASES[String(c)] || CASES.A;

  React.useEffect(() => {
    useHomeStore.setState({ home, history: [], future: [], selectedRoomId: null, mode: "overview" });
  }, [home]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <DigitalHomeV3 initialMode="overview" />
    </GestureHandlerRootView>
  );
}
