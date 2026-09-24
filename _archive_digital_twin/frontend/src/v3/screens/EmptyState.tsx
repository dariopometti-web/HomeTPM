// Digital Home V3 · Empty state (no rooms yet).
import React from "react";
import { StyleSheet, View, Text, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Animated, { FadeIn } from "react-native-reanimated";

import type { DhTheme } from "../theme/tokens";
import { dhRadius, dhShadow } from "../theme/tokens";

interface Props {
  theme: DhTheme;
  onStart: () => void;
  onLoadDemo: () => void;
}

export function EmptyState({ theme, onStart, onLoadDemo }: Props) {
  return (
    <Animated.View entering={FadeIn.duration(220)} style={styles.wrap} pointerEvents="box-none">
      <View style={[styles.card, { backgroundColor: theme.surfaceElevated, borderColor: theme.divider }, dhShadow.soft]}>
        <View style={[styles.iconWrap, { backgroundColor: theme.brandSoft }]}>
          <Ionicons name="home-outline" size={30} color={theme.brand} />
        </View>
        <Text style={[styles.title, { color: theme.textPrimary }]}>Build your Digital Home</Text>
        <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
          Pick rooms from the catalog and drop them on the grid — they snap into place and stay in sync with the 3D twin.
        </Text>
        <Pressable
          onPress={onStart}
          style={({ pressed }) => [styles.primary, { backgroundColor: theme.brand, opacity: pressed ? 0.9 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
        >
          <Ionicons name="add" size={20} color="#fff" />
          <Text style={styles.primaryLabel}>Add your first room</Text>
        </Pressable>
        <Pressable onPress={onLoadDemo} hitSlop={10} style={styles.secondary}>
          <Text style={[styles.secondaryLabel, { color: theme.textSecondary }]}>or load a sample home</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 400,
    padding: 22,
    borderRadius: dhRadius.xl,
    borderWidth: 1,
    alignItems: "center",
  },
  iconWrap: {
    width: 56, height: 56, borderRadius: 28,
    alignItems: "center", justifyContent: "center",
    marginBottom: 14,
  },
  title: { fontSize: 20, fontWeight: "700", textAlign: "center" },
  subtitle: { fontSize: 14, lineHeight: 20, textAlign: "center", marginTop: 8 },
  primary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 22,
    borderRadius: dhRadius.pill,
    marginTop: 18,
  },
  primaryLabel: { color: "#fff", fontSize: 15, fontWeight: "700" },
  secondary: { marginTop: 12, paddingVertical: 4, paddingHorizontal: 6 },
  secondaryLabel: { fontSize: 13, textDecorationLine: "underline" },
});
