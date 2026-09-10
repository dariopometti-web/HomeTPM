// Digital Home V3 · Theme tokens
// Contract §12: theme responds to canvas/grid/UI only. Asset never tinted.

import { useColorScheme } from "react-native";

export const dhTokens = {
  light: {
    // Canvas
    canvasBg: "#F5F1EA",
    canvasBgTop: "#FAF6EE",
    canvasBgBottom: "#EEE7DA",
    gridPrimary: "rgba(74, 63, 46, 0.09)",
    gridSecondary: "rgba(74, 63, 46, 0.045)",
    gridOverviewOpacity: 0.35,

    // UI chrome
    surface: "#FFFFFF",
    surfaceElevated: "#FFFFFF",
    scrim: "rgba(20, 18, 14, 0.08)",
    divider: "rgba(20, 18, 14, 0.08)",

    // Text
    textPrimary: "#1B1815",
    textSecondary: "#5C544A",
    textMuted: "#8F857A",

    // Brand
    brand: "#248A59",
    brandSoft: "rgba(36, 138, 89, 0.12)",
    accent: "#B77A3A",

    // Placement feedback
    ghostValid: "rgba(36, 138, 89, 0.18)",
    ghostValidBorder: "rgba(36, 138, 89, 0.65)",
    ghostInvalid: "rgba(196, 60, 60, 0.18)",
    ghostInvalidBorder: "rgba(196, 60, 60, 0.7)",

    // Selection
    selectionGlow: "rgba(36, 138, 89, 0.28)",
    selectionOutline: "rgba(36, 138, 89, 0.72)",

    // Canonical floor polygons (drawn UNDER the master asset — always
    // pixel-exact regardless of asset conformance).
    indoorFloor: "rgba(214, 195, 165, 0.62)",   // warm parquet base
    outdoorFloor: "rgba(120, 170, 100, 0.55)",  // grass base

    statusBar: "dark" as const,
  },
  dark: {
    canvasBg: "#0E1116",
    canvasBgTop: "#141822",
    canvasBgBottom: "#0A0D12",
    gridPrimary: "rgba(199, 210, 234, 0.08)",
    gridSecondary: "rgba(199, 210, 234, 0.038)",
    gridOverviewOpacity: 0.4,

    surface: "#1B2027",
    surfaceElevated: "#232932",
    scrim: "rgba(0, 0, 0, 0.35)",
    divider: "rgba(255, 255, 255, 0.08)",

    textPrimary: "#F1EDE5",
    textSecondary: "#B0AA9F",
    textMuted: "#7A756D",

    brand: "#4CC58A",
    brandSoft: "rgba(76, 197, 138, 0.16)",
    accent: "#E6B27B",

    ghostValid: "rgba(76, 197, 138, 0.22)",
    ghostValidBorder: "rgba(76, 197, 138, 0.72)",
    ghostInvalid: "rgba(240, 110, 110, 0.22)",
    ghostInvalidBorder: "rgba(240, 110, 110, 0.78)",

    selectionGlow: "rgba(76, 197, 138, 0.32)",
    selectionOutline: "rgba(76, 197, 138, 0.78)",

    indoorFloor: "rgba(120, 100, 78, 0.5)",
    outdoorFloor: "rgba(80, 120, 74, 0.5)",

    statusBar: "light" as const,
  },
};

export type DhTheme = typeof dhTokens.light;

export function useDhTheme(): DhTheme {
  const scheme = useColorScheme() || "light";
  return scheme === "dark" ? dhTokens.dark : dhTokens.light;
}

export const dhSpacing = {
  xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32,
};

export const dhRadius = {
  sm: 6, md: 10, lg: 14, xl: 22, pill: 999,
};

export const dhShadow = {
  soft: {
    shadowColor: "#000",
    shadowOpacity: 0.14,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  card: {
    shadowColor: "#000",
    shadowOpacity: 0.10,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
};

export const dhMotion = {
  quick: 180,
  normal: 260,
  soft: 380,
  spring: { damping: 22, stiffness: 220, mass: 0.9 },
};
