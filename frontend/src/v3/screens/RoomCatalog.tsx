// Digital Home V3 · Room catalog (bottom sheet, categorised).
import React, { useMemo, useState } from "react";
import { StyleSheet, View, Text, ScrollView, Pressable, Image as RNImage } from "react-native";
import { Image } from "expo-image";
import Animated, { FadeIn, FadeOut, SlideInDown, SlideOutDown } from "react-native-reanimated";

import { VARIANT_LIST } from "../domain/catalog";
import type { VariantCatalogEntry, RoomCategory } from "../domain/types";
import type { DhTheme } from "../theme/tokens";
import { dhRadius, dhShadow, dhSpacing } from "../theme/tokens";

const CATEGORIES: { key: RoomCategory; label: string }[] = [
  { key: "living",   label: "Living" },
  { key: "kitchen",  label: "Kitchen" },
  { key: "bedroom",  label: "Bedroom" },
  { key: "kids",     label: "Kids" },
  { key: "bathroom", label: "Bath" },
  { key: "office",   label: "Office" },
  { key: "utility",  label: "Utility" },
  { key: "outdoor",  label: "Outdoor" },
];

interface Props {
  theme: DhTheme;
  visible: boolean;
  onClose: () => void;
  onPick: (variant: VariantCatalogEntry) => void;
}

export function RoomCatalog({ theme, visible, onClose, onPick }: Props) {
  const [selectedCat, setSelectedCat] = useState<RoomCategory>("living");
  const inCat = useMemo(
    () => VARIANT_LIST.filter(v => v.category === selectedCat),
    [selectedCat]
  );

  if (!visible) return null;

  return (
    <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(160)} style={[styles.overlay, { backgroundColor: theme.scrim }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <Animated.View
        entering={SlideInDown.springify().damping(22).stiffness(220)}
        exiting={SlideOutDown.duration(220)}
        style={[styles.sheet, { backgroundColor: theme.surfaceElevated }, dhShadow.soft]}
      >
        <View style={styles.handleWrap}><View style={[styles.handle, { backgroundColor: theme.divider }]} /></View>
        <Text style={[styles.title, { color: theme.textPrimary }]}>Add a room</Text>
        <Text style={[styles.subtitle, { color: theme.textSecondary }]}>Pick a room type — tap once to place it on your home.</Text>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: dhSpacing.lg }} style={{ marginTop: dhSpacing.md }}>
          {CATEGORIES.map(c => {
            const active = c.key === selectedCat;
            return (
              <Pressable key={c.key} onPress={() => setSelectedCat(c.key)} hitSlop={8} style={[
                styles.chip,
                { backgroundColor: active ? theme.brand : theme.surface, borderColor: theme.divider },
              ]}>
                <Text style={{ color: active ? "#fff" : theme.textPrimary, fontWeight: "600", fontSize: 13 }}>{c.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.grid}>
          {inCat.length === 0 && (
            <Text style={{ color: theme.textMuted, padding: dhSpacing.lg, fontStyle: "italic" }}>
              No rooms in this category yet.
            </Text>
          )}
          {inCat.map(v => (
            <Pressable
              key={v.id}
              testID={`catalog-card-${v.id}`}
              onPress={() => { onPick(v); onClose(); }}
              style={({ pressed }) => [
                styles.card,
                { backgroundColor: theme.surface, borderColor: theme.divider,
                  opacity: pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
              ]}
            >
              <View style={[styles.thumbBox, { backgroundColor: theme.canvasBg }]}>
                <Image source={v.runtimeAsset} style={styles.thumb} contentFit="contain" cachePolicy="memory-disk" />
              </View>
              <View style={styles.cardMeta}>
                <Text style={[styles.cardName, { color: theme.textPrimary }]} numberOfLines={1}>{v.displayName}</Text>
                <View style={styles.cardTags}>
                  <View style={[styles.tag, { backgroundColor: theme.brandSoft }]}>
                    <Text style={{ color: theme.brand, fontSize: 11, fontWeight: "700" }}>{v.cellsW}×{v.cellsL}</Text>
                  </View>
                  {v.kind === "outdoor" && (
                    <View style={[styles.tag, { backgroundColor: theme.brandSoft }]}>
                      <Text style={{ color: theme.brand, fontSize: 11, fontWeight: "700" }}>OUTDOOR</Text>
                    </View>
                  )}
                </View>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "flex-end",
    zIndex: 100,
  },
  sheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingBottom: 24,
    maxHeight: "80%",
  },
  handleWrap: { alignItems: "center", paddingTop: 10 },
  handle: { width: 44, height: 4, borderRadius: 3 },
  title: { fontSize: 22, fontWeight: "700", paddingHorizontal: dhSpacing.lg, marginTop: 6 },
  subtitle: { fontSize: 13, paddingHorizontal: dhSpacing.lg, marginTop: 2 },
  chip: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: dhRadius.pill, borderWidth: 1, marginRight: 8,
  },
  grid: {
    padding: dhSpacing.lg,
    paddingTop: dhSpacing.md,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  } as any,
  card: {
    width: "48%",
    borderRadius: dhRadius.lg,
    borderWidth: 1,
    overflow: "hidden",
  },
  thumbBox: {
    aspectRatio: 16 / 10,
    alignItems: "center",
    justifyContent: "center",
    padding: 6,
  },
  thumb: { width: "100%", height: "100%" },
  cardMeta: { paddingHorizontal: 12, paddingVertical: 10 },
  cardName: { fontSize: 14, fontWeight: "600" },
  cardTags: { flexDirection: "row", gap: 6, marginTop: 6 },
  tag: {
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: dhRadius.pill,
  },
});
