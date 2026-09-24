// Digital Home V3 · Contextual toolbar. Appears only on selection.
import React from "react";
import { StyleSheet, View, Text, Pressable } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";

import type { DhTheme } from "../theme/tokens";
import { dhRadius, dhShadow } from "../theme/tokens";

interface Action {
  key: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  destructive?: boolean;
  primary?: boolean;
}

interface Props {
  theme: DhTheme;
  visible: boolean;
  title: string;
  subtitle?: string;
  actions: Action[];
}

export function ContextualToolbar({ theme, visible, title, subtitle, actions }: Props) {
  if (!visible) return null;
  return (
    <Animated.View
      entering={FadeInDown.duration(220)}
      exiting={FadeOutDown.duration(160)}
      style={[styles.wrap, { backgroundColor: theme.surfaceElevated, borderColor: theme.divider }, dhShadow.soft]}
      pointerEvents="box-none"
    >
      <View style={styles.textBlock}>
        <Text style={[styles.title, { color: theme.textPrimary }]} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={[styles.subtitle, { color: theme.textSecondary }]} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      <View style={styles.actions}>
        {actions.map(a => (
          <Pressable
            key={a.key}
            onPress={a.onPress}
            hitSlop={8}
            style={({ pressed }) => [
              styles.btn,
              a.primary && { backgroundColor: theme.brand },
              a.destructive && { backgroundColor: "transparent" },
              !a.primary && !a.destructive && { backgroundColor: theme.surface },
              { borderColor: a.destructive ? "rgba(196,60,60,0.35)" : theme.divider,
                opacity: pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] },
            ]}
          >
            <Ionicons name={a.icon} size={18}
              color={a.primary ? "#fff" : a.destructive ? "#D0524B" : theme.textPrimary} />
            <Text style={[
              styles.label,
              { color: a.primary ? "#fff" : a.destructive ? "#D0524B" : theme.textPrimary },
              a.primary && { fontWeight: "700" },
            ]}>
              {a.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 16, right: 16, bottom: 24,
    borderRadius: dhRadius.xl,
    paddingHorizontal: 14, paddingVertical: 12,
    borderWidth: 1,
  },
  textBlock: { paddingHorizontal: 4, paddingBottom: 8 },
  title: { fontSize: 16, fontWeight: "700" },
  subtitle: { fontSize: 12, marginTop: 2 },
  actions: { flexDirection: "row", gap: 8 },
  btn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    borderWidth: 1, borderRadius: dhRadius.md,
    paddingHorizontal: 14, paddingVertical: 10, gap: 6,
  },
  label: { fontSize: 13 },
});
