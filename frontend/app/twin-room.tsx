/**
 * Digital Home V3 · Room View · 2.5D / 3D toggle.
 * Route: /twin-room?roomId=<hometpm-room-id>
 *
 * Layout:
 *   • Hero: switches between:
 *       - 2.5D → canonical hybrid asset (assets/2d/production/<variant>/runtime.webp)
 *       - 3D   → RoomPresetShell (GLB from assets/3d/presets/) in an isolated Canvas
 *   • Bottom sheet: task/appliance/consumables (unchanged HomeTPM operational data).
 *
 * Mapping variant → 3D preset comes from `VARIANT_3D_PRESET` in v3/domain/catalog.ts.
 * The 2.5D asset comes from the same catalog entry (single source of truth: variantId).
 * Choice of 2.5D vs 3D is persisted in AsyncStorage per-user (`hometpm.roomview.viewMode`).
 */
import React, { useCallback, useEffect, useMemo, useState, Suspense } from "react";
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Image } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { spacing, radius, typography, elevation } from "@/src/theme";
import { useTheme } from "@/src/theme-context";
import { HomeTPM, Room, Task, Appliance, Consumable, translateRoomName, translateTaskName, getApplianceDisplayName } from "@/src/api";
import { canonicalRoom } from "@/src/assets/roomAssets";
import { isoAsset } from "@/src/assets/roomIsoAssets";
import { VARIANT_CATALOG, VARIANT_3D_PRESET } from "@/src/v3/domain/catalog";

const VIEW_MODE_KEY = "hometpm.roomview.viewMode";
type ViewMode = "2.5d" | "3d";

/**
 * Best-effort mapping from HomeTPM `room.key` (kitchen, bathroom, …) to a
 * V3 variantId. This keeps the Room View compatible with users whose home
 * was set up before the V3 catalog existed. It always picks the smallest
 * canonical footprint variant for the given category.
 */
const ROOM_KEY_TO_VARIANT: Record<string, string> = {
  kitchen: "kitchen_dining_2x1",
  bathroom: "bathroom_1x1",
  bedroom: "bedroom_1x1",
  master_bedroom: "master_bedroom_2x1",
  kids_room: "kids_bedroom_1x1",
  living_room: "living_1x1",
  living: "living_1x1",
  dining: "kitchen_dining_2x1",
  laundry: "laundry_1x1",
  storage: "storage_1x1",
  garage: "storage_1x1",
  studio: "office_1x1",
  office: "office_1x1",
  entryway: "storage_1x1",
  garden: "garden_2x2",
  terrace: "terrace_2x2",
  balcony: "terrace_2x2",
  cellar: "storage_1x1",
  attic: "storage_1x1",
  loft: "storage_1x1",
};

export default function TwinRoomView() {
  const { colors, dark } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ roomId?: string; variantId?: string }>();
  const roomId = typeof params.roomId === "string" ? params.roomId : undefined;
  const overrideVariantId = typeof params.variantId === "string" ? params.variantId : undefined;

  const [room, setRoom] = useState<Room | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [appliances, setAppliances] = useState<Appliance[]>([]);
  const [consumables, setConsumables] = useState<Consumable[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>("2.5d");

  // Load persisted view mode
  useEffect(() => {
    AsyncStorage.getItem(VIEW_MODE_KEY).then(v => {
      if (v === "3d" || v === "2.5d") setViewMode(v);
    }).catch(() => {});
  }, []);
  const setViewModePersist = useCallback((m: ViewMode) => {
    setViewMode(m);
    AsyncStorage.setItem(VIEW_MODE_KEY, m).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    if (!roomId) {
      // Preview mode — no HomeTPM room, we still render the hero using
      // the variantId override so 2.5D / 3D can be inspected in isolation
      // (used by dev routes and Room Twin standalone previews).
      setLoading(false);
      return;
    }
    try {
      const [rooms, ts, apps, cons] = await Promise.all([
        HomeTPM.rooms(),
        HomeTPM.tasks({ room_id: roomId }),
        HomeTPM.appliances(roomId),
        HomeTPM.consumables().catch(() => [] as Consumable[]),
      ]);
      const r = rooms.find(x => x.id === roomId) ?? null;
      setRoom(r);
      setTasks(ts);
      setAppliances(apps);
      setConsumables(cons.filter(c => c.room_id === roomId || apps.some(a => a.id === c.appliance_id)));
    } catch {
      // silent
    } finally { setLoading(false); }
  }, [roomId]);

  useEffect(() => { load(); }, [load]);

  const health = useMemo(() => {
    const now = new Date();
    const overdue = tasks.filter(t => new Date(t.next_due) < now).length;
    const score = Math.round(Math.max(0, 1 - overdue / Math.max(1, tasks.length)) * 100);
    return { overdue, total: tasks.length, score };
  }, [tasks]);

  const canonicalKey = room ? canonicalRoom(room.key || room.name) : "living_room";

  // Resolve V3 variant + master hybrid asset + 3D preset id.
  const variantResolution = useMemo(() => {
    const vid = overrideVariantId
      || (room ? ROOM_KEY_TO_VARIANT[room.key || ""] : null)
      || "living_1x1";
    const variant = VARIANT_CATALOG[vid];
    const preset3D = VARIANT_3D_PRESET[vid];
    return { vid, variant, preset3D };
  }, [room, overrideVariantId]);

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.surface }]}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  if (!room) {
    // Preview mode — user landed on /twin-room without a valid HomeTPM
    // roomId. If they passed a `variantId` we still show the hero + toggle
    // so 2.5D and 3D can be inspected. This is used by dev routes and the
    // Room Twin standalone preview.
    if (overrideVariantId && VARIANT_CATALOG[overrideVariantId]) {
      const variant = VARIANT_CATALOG[overrideVariantId];
      const preset3D = VARIANT_3D_PRESET[overrideVariantId];
      return (
        <View style={{ flex: 1, backgroundColor: colors.surface }} testID="twin-room-preview">
          <SafeAreaView edges={["top"]}>
            <View style={styles.header}>
              <Pressable onPress={() => router.back()} hitSlop={10} style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary }]}>
                <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
              </Pressable>
              <View style={{ flex: 1, alignItems: "center" }}>
                <Text style={[typography.emphasized, { color: colors.onSurface }]}>{variant.displayName}</Text>
                <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>{variant.cellsW}×{variant.cellsL} · {variant.kind}</Text>
              </View>
              <View style={{ width: 40 }} />
            </View>
          </SafeAreaView>
          <View style={[styles.hero, { height: 420, backgroundColor: dark ? colors.surfaceSecondary : "#F5EFE1" }]}>
            {viewMode === "2.5d" ? (
              <Hero25D variantAsset={variant.runtimeAsset} />
            ) : (
              <Hero3D preset3D={preset3D ?? "living_01"} isOutdoor={variant.kind === "outdoor"} />
            )}
            <View style={styles.toggleWrap} pointerEvents="box-none">
              <View style={[styles.toggle, { backgroundColor: dark ? "rgba(20,20,20,0.72)" : "rgba(255,255,255,0.85)" }]}>
                <ToggleChip label="2.5D" active={viewMode === "2.5d"} onPress={() => setViewModePersist("2.5d")} color={colors.brandPrimary} textColor={colors.onSurface} />
                <ToggleChip label="3D" active={viewMode === "3d"} onPress={() => setViewModePersist("3d")} color={colors.brandPrimary} textColor={colors.onSurface} />
              </View>
            </View>
          </View>
        </View>
      );
    }
    return (
      <View style={[styles.center, { backgroundColor: colors.surface }]}>
        <SafeAreaView edges={["top"]} style={{ position: "absolute", top: 0, left: 0 }}>
          <Pressable onPress={() => router.back()} style={{ padding: spacing.md }}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
        </SafeAreaView>
        <Ionicons name="alert-circle-outline" size={44} color={colors.onSurfaceTertiary} />
        <Text style={{ color: colors.onSurface, marginTop: spacing.md, fontWeight: "600" }}>
          {t("twin.room_not_found", { defaultValue: "Stanza non trovata" })}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="twin-room-screen">
      <SafeAreaView edges={["top"]}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} hitSlop={10} style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary }]}>
            <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
          </Pressable>
          <View style={{ flex: 1, alignItems: "center" }}>
            <Text style={[typography.emphasized, { color: colors.onSurface }]}>{translateRoomName(room)}</Text>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>
              {t("twin.room_scene_subtitle", {
                defaultValue: "{{count}} task · {{apps}} devices",
                count: tasks.length,
                apps: appliances.length,
              })}
            </Text>
          </View>
          <View style={{ width: 40 }} />
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingBottom: spacing.xxxl }} showsVerticalScrollIndicator={false}>
        {/* Hero — 2.5D or 3D ================================================== */}
        <View style={[styles.hero, { backgroundColor: dark ? colors.surfaceSecondary : "#F5EFE1" }]}>
          {viewMode === "2.5d" ? (
            <Hero25D
              variantAsset={variantResolution.variant?.runtimeAsset ?? isoAsset(canonicalKey)}
            />
          ) : (
            <Hero3D preset3D={variantResolution.preset3D ?? "living_01"} isOutdoor={variantResolution.variant?.kind === "outdoor"} />
          )}

          {/* Toggle 2.5D / 3D — top-left */}
          <View style={styles.toggleWrap} pointerEvents="box-none">
            <View style={[styles.toggle, { backgroundColor: dark ? "rgba(20,20,20,0.72)" : "rgba(255,255,255,0.85)" }]}>
              <ToggleChip
                label="2.5D"
                active={viewMode === "2.5d"}
                onPress={() => setViewModePersist("2.5d")}
                color={colors.brandPrimary}
                textColor={colors.onSurface}
              />
              <ToggleChip
                label="3D"
                active={viewMode === "3d"}
                onPress={() => setViewModePersist("3d")}
                color={colors.brandPrimary}
                textColor={colors.onSurface}
              />
            </View>
          </View>

          {/* Health badge — top-right */}
          <View style={[styles.healthBadge, { backgroundColor: health.score >= 70 ? colors.brandPrimary : health.score >= 40 ? colors.warning : colors.error }]}>
            <Ionicons name="pulse" size={14} color="#fff" />
            <Text style={styles.healthTxt}>{health.score}</Text>
          </View>
        </View>

        {/* Stats row */}
        <View style={styles.statsRow}>
          <StatChip icon="checkmark-done-outline" label={t("twin.stat_tasks", { defaultValue: "Task" })} value={String(tasks.length)} colors={colors} />
          <StatChip icon="alert-circle-outline" label={t("twin.stat_overdue", { defaultValue: "Overdue" })} value={String(health.overdue)} colors={colors} tone={health.overdue > 0 ? colors.error : undefined} />
          <StatChip icon="hardware-chip-outline" label={t("twin.stat_devices", { defaultValue: "Devices" })} value={String(appliances.length)} colors={colors} />
        </View>

        {/* Sections */}
        <Section title={t("twin.section_tasks", { defaultValue: "Attività della stanza" })} colors={colors}>
          {tasks.length === 0 ? (
            <EmptyLine label={t("twin.empty_tasks", { defaultValue: "Nessuna attività pianificata." })} colors={colors} />
          ) : (
            tasks.slice(0, 6).map(tk => (
              <Pressable
                key={tk.id}
                onPress={() => router.push(`/task/${tk.id}`)}
                style={({ pressed }) => [styles.row, { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 }]}
              >
                <View style={[styles.rowIcon, { backgroundColor: colors.brandPrimary + "22" }]}>
                  <Ionicons name="sparkles-outline" size={18} color={colors.brandPrimary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[typography.body, { color: colors.onSurface }]} numberOfLines={1}>{translateTaskName(tk)}</Text>
                  <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]} numberOfLines={1}>
                    {new Date(tk.next_due).toLocaleDateString()} · {tk.estimated_duration_min ?? 15} min
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
              </Pressable>
            ))
          )}
        </Section>

        <Section title={t("twin.section_devices", { defaultValue: "Elettrodomestici" })} colors={colors}>
          {appliances.length === 0 ? (
            <EmptyLine label={t("twin.empty_devices", { defaultValue: "Nessun elettrodomestico associato." })} colors={colors} />
          ) : (
            appliances.map(a => (
              <Pressable
                key={a.id}
                onPress={() => router.push(`/appliance/${a.id}`)}
                style={({ pressed }) => [styles.row, { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 }]}
              >
                <View style={[styles.rowIcon, { backgroundColor: colors.brandPrimary + "22" }]}>
                  <Ionicons name="hardware-chip-outline" size={18} color={colors.brandPrimary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[typography.body, { color: colors.onSurface }]} numberOfLines={1}>{getApplianceDisplayName(a)}</Text>
                  <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]} numberOfLines={1}>
                    {a.brand || t("appliance.status_ok", { defaultValue: "OK" })}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
              </Pressable>
            ))
          )}
        </Section>

        {consumables.length > 0 && (
          <Section title={t("twin.section_consumables", { defaultValue: "Consumabili" })} colors={colors}>
            {consumables.slice(0, 4).map(c => (
              <Pressable
                key={c.id}
                onPress={() => router.push("/consumables")}
                style={({ pressed }) => [styles.row, { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.85 : 1 }]}
              >
                <View style={[styles.rowIcon, { backgroundColor: (c.low_stock ? colors.warning : colors.brandPrimary) + "22" }]}>
                  <Ionicons name="cube-outline" size={18} color={c.low_stock ? colors.warning : colors.brandPrimary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[typography.body, { color: colors.onSurface }]} numberOfLines={1}>{c.name}</Text>
                  <Text style={[typography.caption, { color: c.low_stock ? colors.warning : colors.onSurfaceTertiary }]}>
                    {c.quantity} {c.unit}{c.low_stock ? ` · ${t("consumables.low_stock", { defaultValue: "scorta bassa" })}` : ""}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
              </Pressable>
            ))}
          </Section>
        )}
      </ScrollView>
    </View>
  );
}

// ── 2.5D Hero ─────────────────────────────────────────────────────────
function Hero25D({ variantAsset }: { variantAsset: any }) {
  return <Image source={variantAsset} style={styles.heroImg} resizeMode="contain" />;
}

// ── 3D Hero (lazy — imports three/fiber only when 3D is selected) ─────
function Hero3D({ preset3D, isOutdoor }: { preset3D: string; isOutdoor: boolean }) {
  const [LazyCanvas, setLazyCanvas] = useState<null | React.ComponentType<any>>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [fiberMod, presetMod] = await Promise.all([
          import("@react-three/fiber/native"),
          import("@/src/twin3d/editor/RoomPresetShell"),
        ]);
        if (cancelled) return;
        const { Canvas } = fiberMod as any;
        const { RoomPresetShell } = presetMod as any;
        const Room = () => (
          <>
            <ambientLight intensity={0.7} />
            <directionalLight position={[6, 10, 6]} intensity={0.85} castShadow />
            <RoomPresetShell
              room={{
                roomId: "room-3d-preview",
                type: "living_room",
                kind: isOutdoor ? "outdoor" : "indoor",
                x: 0, z: 0, rotationY: 0,
                width: 4, length: 4, height: 2.7,
              }}
              presetId={preset3D}
              lod="lod1"
              renderShell={true}
              hideCeiling={true}
              cutawayEnabled={false}
            />
          </>
        );
        setLazyCanvas(() => function Hero3DCanvas() {
          return (
            <Canvas
              shadows
              camera={{ position: [7, 6.5, 7], fov: 32 }}
              gl={{ antialias: true, powerPreference: "high-performance" }}
              style={{ width: "100%", height: "100%" }}
            >
              <Suspense fallback={null}>
                <Room />
              </Suspense>
            </Canvas>
          );
        });
      } catch (e: any) {
        if (!cancelled) setError(String(e?.message ?? e));
      }
    })();
    return () => { cancelled = true; };
  }, [preset3D, isOutdoor]);

  if (error) {
    return (
      <View style={styles.hero3DFallback}>
        <Ionicons name="cube-outline" size={38} color="#B0A78F" />
        <Text style={{ color: "#8B806B", marginTop: 8, fontSize: 12 }}>3D non disponibile</Text>
      </View>
    );
  }
  if (!LazyCanvas) {
    return <View style={styles.hero3DLoading}><ActivityIndicator /></View>;
  }
  return <LazyCanvas />;
}

function ToggleChip({ label, active, onPress, color, textColor }: { label: string; active: boolean; onPress: () => void; color: string; textColor: string; }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.toggleChip,
        { backgroundColor: active ? color : "transparent", opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <Text style={{ color: active ? "#fff" : textColor, fontWeight: "700", fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

function Section({ title, children, colors }: { title: string; children: React.ReactNode; colors: any }) {
  return (
    <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
      <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.sm }]}>{title}</Text>
      <View style={{ gap: spacing.sm }}>{children}</View>
    </View>
  );
}

function StatChip({ icon, label, value, colors, tone }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string; colors: any; tone?: string }) {
  return (
    <View style={[styles.statChip, { backgroundColor: colors.surfaceSecondary }]}>
      <Ionicons name={icon} size={18} color={tone ?? colors.brandPrimary} />
      <Text style={{ color: tone ?? colors.onSurface, fontWeight: "800", fontSize: 18, marginTop: 4 }}>{value}</Text>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11 }}>{label}</Text>
    </View>
  );
}

function EmptyLine({ label, colors }: { label: string; colors: any }) {
  return (
    <View style={{ paddingVertical: spacing.md, alignItems: "center" }}>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13 }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  hero: { height: 260, alignItems: "center", justifyContent: "center", overflow: "hidden", marginHorizontal: spacing.xl, borderRadius: radius.lg, marginTop: spacing.md },
  heroImg: { width: "100%", height: "100%" },
  hero3DLoading: { flex: 1, width: "100%", alignItems: "center", justifyContent: "center" },
  hero3DFallback: { flex: 1, width: "100%", alignItems: "center", justifyContent: "center" },
  healthBadge: { position: "absolute", top: spacing.md, right: spacing.md, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  healthTxt: { color: "#fff", fontWeight: "800", fontSize: 12 },
  toggleWrap: { position: "absolute", top: spacing.md, left: spacing.md },
  toggle: { flexDirection: "row", padding: 3, borderRadius: 999, gap: 2 },
  toggleChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, minWidth: 40, alignItems: "center", justifyContent: "center" },
  statsRow: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.xl, marginTop: spacing.md },
  statChip: { flex: 1, borderRadius: radius.md, padding: spacing.md, alignItems: "flex-start", ...elevation.card },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, borderRadius: radius.md },
  rowIcon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
});
