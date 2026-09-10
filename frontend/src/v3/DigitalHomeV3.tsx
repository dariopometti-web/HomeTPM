// Digital Home V3 · Main container: Overview / Edit modes, TopBar, FAB.
import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, View, Text, Pressable, StatusBar, Platform } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { router } from "expo-router";

import { CanvasView } from "./renderer/CanvasView";
import { RoomCatalog } from "./screens/RoomCatalog";
import { ContextualToolbar } from "./screens/ContextualToolbar";
import { EmptyState } from "./screens/EmptyState";
import { useHomeStore } from "./domain/store";
import { VARIANT_CATALOG } from "./domain/catalog";
import { makeDemoHome } from "./domain/demoHome";
import { useDhTheme, dhRadius, dhShadow } from "./theme/tokens";
import type { GhostState, VariantCatalogEntry } from "./domain/types";

export function DigitalHomeV3({ initialMode }: { initialMode?: "overview" | "edit" } = {}) {
  const theme = useDhTheme();
  const insets = useSafeAreaInsets();

  const storeMode = useHomeStore(s => s.mode);
  const setMode = useHomeStore(s => s.setMode);

  // Route-driven initial mode (e.g. `/twin` → edit, `/twin-overview` →
  // overview). Priority: props > store. We propagate to the store lazily
  // via useEffect so persistence still tracks the last user-toggled mode.
  const mode = (initialMode ?? storeMode) as "overview" | "edit";
  React.useEffect(() => {
    if (initialMode && initialMode !== storeMode) setMode(initialMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const rooms = useHomeStore(s => s.home.rooms);
  const selectedId = useHomeStore(s => s.selectedRoomId);
  const select = useHomeStore(s => s.select);
  const addRoom = useHomeStore(s => s.addRoom);
  const deleteRoom = useHomeStore(s => s.deleteRoom);
  const duplicateRoom = useHomeStore(s => s.duplicateRoom);
  const undo = useHomeStore(s => s.undo);
  const redo = useHomeStore(s => s.redo);
  const canUndo = useHomeStore(s => s.canUndo());
  const canRedo = useHomeStore(s => s.canRedo());
  const setCamera = useHomeStore(s => s.setCamera);
  const isPlacementValid = useHomeStore(s => s.isPlacementValid);
  const hydrate = useHomeStore(s => s.hydrate);
  const home = useHomeStore(s => s.home);

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [pendingVariant, setPendingVariant] = useState<VariantCatalogEntry | null>(null);
  const [ghost, setGhost] = useState<GhostState | null>(null);
  const [debug, setDebug] = useState(false);

  useEffect(() => { hydrate(); }, [hydrate]);

  const isEmpty = rooms.length === 0;

  const selectedRoom = selectedId ? rooms.find(r => r.id === selectedId) : null;
  const selectedVariant = selectedRoom ? VARIANT_CATALOG[selectedRoom.variantId] : null;

  // ── Ghost placement flow ────────────────────────────────────
  // Touch-first flow (v3.2):
  //   1. User apre catalog, tap una variante.
  //   2. addRoom colloca la stanza alla prima posizione libera vicino
  //      al centro della griglia.
  //   3. Il catalog si chiude, la stanza è selezionata → l'utente la
  //      trascina con il dito nella posizione desiderata (drag&drop
  //      diretto gestito da CanvasView `roomDragGesture`).
  //   4. Rilascio → snap-to-grid + collision check → commit o revert.
  const startPlacement = useCallback((v: VariantCatalogEntry) => {
    // Find first free grid position, prefer near the current camera center.
    const rooms = useHomeStore.getState().home.rooms;
    // Scan a small square around origin; on first empty slot, place.
    let placed = false;
    outer: for (let r = 0; r <= 4; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const chk = isPlacementValid(v.id, dx, dy);
          if (chk.ok) {
            const id = addRoom(v.id, dx, dy);
            if (id) {
              setCatalogOpen(false);
              select(id);
              setMode("edit");
              placed = true;
              break outer;
            }
          }
        }
      }
    }
    // Fallback: place at (0,0) regardless (edge case: home totally full).
    if (!placed) {
      const id = addRoom(v.id, 0, 0);
      if (id) { setCatalogOpen(false); select(id); setMode("edit"); }
    }
  }, [addRoom, select, isPlacementValid, setMode]);

  const commitPlacement = useCallback(() => {
    // Kept for backwards-compat with legacy ghost UI (now hidden).
    setGhost(null);
    setPendingVariant(null);
  }, []);

  const cancelPlacement = useCallback(() => {
    setGhost(null);
    setPendingVariant(null);
  }, []);

  // Kept for backwards-compat with legacy stepper (no longer rendered).
  const moveGhost = useCallback((dgx: number, dgy: number) => {
    setGhost(g => {
      if (!g) return g;
      const gx = g.gridX + dgx, gy = g.gridY + dgy;
      const chk = isPlacementValid(g.variantId, gx, gy);
      return { ...g, gridX: gx, gridY: gy, valid: chk.ok, reason: chk.reason ?? null };
    });
  }, [isPlacementValid]);

  const loadDemo = useCallback(() => {
    // Replace home state
    const demo = makeDemoHome();
    useHomeStore.setState({ home: demo, history: [], future: [], selectedRoomId: null, mode: "overview" });
    useHomeStore.getState().persist();
  }, []);

  // ── Toolbar actions ─────────────────────────────────────────
  const toolbarActions = React.useMemo(() => {
    if (!selectedRoom || !selectedVariant) return [];
    return [
      { key: "open",   icon: "enter-outline" as const, label: "Open room", primary: true,
        onPress: () => {
          // Room View V3 — mostra i dettagli operativi HomeTPM della stanza
          // (task, elettrodomestici, consumabili, health) sopra l'asset
          // canonico 2.5D. Il modello dati è unico: stessa scena V3.
          router.push({ pathname: "/twin-room", params: { roomId: selectedRoom.id } });
        } },
      { key: "dup",    icon: "copy-outline" as const,  label: "Duplicate",
        onPress: () => duplicateRoom(selectedRoom.id) },
      { key: "del",    icon: "trash-outline" as const, label: "Delete", destructive: true,
        onPress: () => deleteRoom(selectedRoom.id) },
    ];
  }, [selectedRoom, selectedVariant, duplicateRoom, deleteRoom]);

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.canvasBg }]}>
      <StatusBar barStyle={theme.statusBar === "light" ? "light-content" : "dark-content"} />

      <View style={[styles.canvasWrap]}>
        <CanvasView
          theme={theme}
          ghost={ghost}
          onGhostChange={setGhost}
          onGhostCommit={commitPlacement}
          debug={debug}
        />

        {/* Top bar */}
        <View style={[styles.topBar, { paddingTop: insets.top + 6 }]}>
          <View style={[styles.topInner, { backgroundColor: theme.surfaceElevated }, dhShadow.card]}>
            <Pressable onPress={() => router.back()} hitSlop={10} style={styles.iconBtn}>
              <Ionicons name="chevron-back" size={20} color={theme.textPrimary} />
            </Pressable>
            <View style={{ flex: 1, alignItems: "center" }}>
              <Text style={[styles.title, { color: theme.textPrimary }]}>Digital Home</Text>
              <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                {mode === "overview" ? "Overview" : "Edit"} · {rooms.length} room{rooms.length !== 1 ? "s" : ""}
              </Text>
            </View>

            {mode === "edit" && (
              <>
                <Pressable onPress={undo} disabled={!canUndo} hitSlop={8} style={[styles.iconBtn, !canUndo && { opacity: 0.35 }]}>
                  <Ionicons name="arrow-undo" size={18} color={theme.textPrimary} />
                </Pressable>
                <Pressable onPress={redo} disabled={!canRedo} hitSlop={8} style={[styles.iconBtn, !canRedo && { opacity: 0.35 }]}>
                  <Ionicons name="arrow-redo" size={18} color={theme.textPrimary} />
                </Pressable>
                {/* Debug overlay toggle — surfaces the canonical floor
                    polygon, corner labels and adjacency graph so the
                    placement engine can be verified visually. Hidden by
                    default; visible only in edit mode. */}
                <Pressable
                  testID="debug-toggle-btn"
                  onPress={() => setDebug(d => !d)}
                  hitSlop={8}
                  style={[styles.iconBtn, debug && { backgroundColor: theme.brandSoft, borderRadius: 8 }]}
                >
                  <Ionicons name="bug-outline" size={18} color={debug ? theme.brand : theme.textPrimary} />
                </Pressable>
              </>
            )}

            <Pressable
              testID="mode-toggle-btn"
              onPress={() => setMode(mode === "overview" ? "edit" : "overview")}
              hitSlop={8}
              style={[
                styles.modeBtn,
                { backgroundColor: mode === "edit" ? theme.brand : theme.surface,
                  borderColor: theme.divider },
              ]}
            >
              <Ionicons name={mode === "edit" ? "checkmark" : "create-outline"} size={16}
                        color={mode === "edit" ? "#fff" : theme.textPrimary} />
              <Text style={[styles.modeLabel, { color: mode === "edit" ? "#fff" : theme.textPrimary }]}>
                {mode === "edit" ? "Done" : "Edit"}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Empty state */}
        {isEmpty && !ghost && (
          <EmptyState
            theme={theme}
            onStart={() => { setMode("edit"); setCatalogOpen(true); }}
            onLoadDemo={loadDemo}
          />
        )}

        {/* Legacy ghost stepper — kept out of the render tree. The new
            touch-first flow places the room immediately on catalog tap
            and the user drags it with a finger to the desired location.
            See `startPlacement` in this file and `roomDragGesture` in
            CanvasView.tsx. */}
        {false && ghost && pendingVariant && (
          <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)}
            style={[styles.ghostHud, { backgroundColor: theme.surfaceElevated, borderColor: theme.divider }, dhShadow.card]}>
            <Text style={[styles.ghostTitle, { color: theme.textPrimary }]} numberOfLines={1}>
              Place {pendingVariant.displayName}
            </Text>
            <Text style={[styles.ghostSub, { color: ghost.valid ? theme.brand : "#D0524B" }]}>
              {ghost.valid ? "Placement valid" : "Overlaps another room"}
            </Text>
            <View style={styles.ghostControls}>
              <View style={{ flex: 1 }} />
              <Pressable onPress={cancelPlacement} style={[styles.ghostBtn, { borderColor: theme.divider, backgroundColor: theme.surface }]}>
                <Text style={{ color: theme.textPrimary, fontWeight: "600" }}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={commitPlacement}
                disabled={!ghost.valid}
                style={[styles.ghostBtn, { backgroundColor: ghost.valid ? theme.brand : theme.surface,
                  borderColor: theme.divider, opacity: ghost.valid ? 1 : 0.5 }]}>
                <Text style={{ color: ghost.valid ? "#fff" : theme.textMuted, fontWeight: "700" }}>Place</Text>
              </Pressable>
            </View>
          </Animated.View>
        )}

        {/* Placement hint — appears when a freshly-added room is selected
            in edit mode so the user knows they can drag it with a finger. */}
        {mode === "edit" && selectedRoom && !catalogOpen && (
          <Animated.View
            entering={FadeIn.duration(220)} exiting={FadeOut.duration(160)}
            pointerEvents="none"
            style={[styles.dragHint, { backgroundColor: theme.surfaceElevated, borderColor: theme.divider }, dhShadow.card]}>
            <Ionicons name="hand-left-outline" size={14} color={theme.brand} />
            <Text style={{ color: theme.textPrimary, fontSize: 12, fontWeight: "600", marginLeft: 6 }}>
              Trascina con il dito per posizionare
            </Text>
          </Animated.View>
        )}

        {/* Contextual toolbar (selection in overview or edit) */}
        <ContextualToolbar
          theme={theme}
          visible={!!selectedRoom && !ghost}
          title={selectedVariant?.displayName || ""}
          subtitle={selectedVariant ? `${selectedVariant.cellsW}×${selectedVariant.cellsL} · ${selectedVariant.kind}` : undefined}
          actions={toolbarActions}
        />

        {/* Edit mode FAB */}
        {mode === "edit" && !ghost && !selectedRoom && !isEmpty && (
          <Pressable
            testID="add-room-fab"
            onPress={() => setCatalogOpen(true)}
            style={({ pressed }) => [styles.fab, { backgroundColor: theme.brand, opacity: pressed ? 0.9 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] }, dhShadow.soft]}>
            <Ionicons name="add" size={26} color="#fff" />
          </Pressable>
        )}

        {/* Fit-home in overview */}
        {mode === "overview" && !isEmpty && (
          <Pressable
            testID="fit-home-btn"
            onPress={() => useHomeStore.getState().fitHome()}
            style={({ pressed }) => [
              styles.fitBtn,
              { backgroundColor: theme.surfaceElevated, borderColor: theme.divider,
                opacity: pressed ? 0.85 : 1 }, dhShadow.card ]}>
            <Ionicons name="scan-outline" size={18} color={theme.textPrimary} />
          </Pressable>
        )}
      </View>

      <RoomCatalog
        theme={theme}
        visible={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        onPick={startPlacement}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  canvasWrap: { flex: 1 },
  topBar: {
    position: "absolute", top: 0, left: 0, right: 0, padding: 12,
  },
  topInner: {
    flexDirection: "row", alignItems: "center", gap: 8,
    borderRadius: dhRadius.xl, paddingHorizontal: 8, paddingVertical: 8,
  },
  title: { fontSize: 15, fontWeight: "700" },
  subtitle: { fontSize: 11, marginTop: 1 },
  iconBtn: {
    width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center",
  },
  modeBtn: {
    flexDirection: "row", alignItems: "center", gap: 6,
    paddingHorizontal: 12, paddingVertical: 8,
    borderRadius: dhRadius.pill, borderWidth: 1,
  },
  modeLabel: { fontSize: 13, fontWeight: "600" },
  dragHint: {
    position: "absolute", bottom: 100, alignSelf: "center",
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 12, paddingVertical: 8,
    borderRadius: dhRadius.pill, borderWidth: 1,
  },
  fab: {
    position: "absolute", right: 20, bottom: 30,
    width: 56, height: 56, borderRadius: 28,
    alignItems: "center", justifyContent: "center",
  },
  fitBtn: {
    position: "absolute", right: 16, bottom: 24,
    width: 44, height: 44, borderRadius: 22,
    alignItems: "center", justifyContent: "center",
    borderWidth: 1,
  },
  ghostHud: {
    position: "absolute", left: 16, right: 16, bottom: 24,
    padding: 14, borderRadius: dhRadius.xl, borderWidth: 1,
  },
  ghostTitle: { fontSize: 16, fontWeight: "700" },
  ghostSub: { fontSize: 12, fontWeight: "600", marginTop: 4 },
  ghostControls: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12 },
  pad: {
    width: 34, height: 30, borderRadius: 8, borderWidth: 1,
    alignItems: "center", justifyContent: "center",
  },
  ghostBtn: {
    paddingHorizontal: 16, paddingVertical: 10,
    borderRadius: dhRadius.pill, borderWidth: 1,
  },
});
