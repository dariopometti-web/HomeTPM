/**
 * Digital Home V3 · Room View
 * Route: /twin-room?roomId=<hometpm-room-id>
 *
 * Mostra i dettagli della singola stanza (task, elettrodomestici, consumabili,
 * health) partendo dai dati HomeTPM. Layout: hero 2.5D dell'asset canonico
 * della stanza + bottom sheet contestuale con le informazioni operative.
 *
 * NOTA: nella prossima iterazione qui verrà aggiunto il toggle 2.5D/3D
 * che riutilizzerà i GLB già presenti in `assets/3d/presets/`. In questo
 * checkpoint la view resta focalizzata sul 2.5D coerente col resto della V3.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Image } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";

import { spacing, radius, typography, elevation } from "@/src/theme";
import { useTheme } from "@/src/theme-context";
import { HomeTPM, Room, Task, Appliance, Consumable, translateRoomName, translateTaskName, getApplianceDisplayName } from "@/src/api";
import { canonicalRoom } from "@/src/assets/roomAssets";
import { isoAsset } from "@/src/assets/roomIsoAssets";

export default function TwinRoomView() {
  const { colors, dark } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ roomId?: string }>();
  const roomId = typeof params.roomId === "string" ? params.roomId : undefined;

  const [room, setRoom] = useState<Room | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [appliances, setAppliances] = useState<Appliance[]>([]);
  const [consumables, setConsumables] = useState<Consumable[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!roomId) { setLoading(false); return; }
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
    } catch (e) {
      // silent — UI gestisce lo stato "not found"
    } finally { setLoading(false); }
  }, [roomId]);

  useEffect(() => { load(); }, [load]);

  const health = useMemo(() => {
    const now = new Date();
    const overdue = tasks.filter(t => new Date(t.next_due) < now).length;
    const total = Math.max(1, tasks.length);
    const score = Math.round(Math.max(0, 1 - overdue / total) * 100);
    return { overdue, total: tasks.length, score };
  }, [tasks]);

  const canonicalKey = room ? canonicalRoom(room.key || room.name) : "living_room";

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.surface }]}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }

  if (!room) {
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
        {/* Hero 2.5D — asset canonico della stanza */}
        <View style={[styles.hero, { backgroundColor: dark ? colors.surfaceSecondary : "#F5EFE1" }]}>
          <Image source={isoAsset(canonicalKey)} style={styles.heroImg} resizeMode="contain" />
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
  hero: { height: 240, alignItems: "center", justifyContent: "center", overflow: "hidden", marginHorizontal: spacing.xl, borderRadius: radius.lg, marginTop: spacing.md },
  heroImg: { width: "90%", height: "100%" },
  healthBadge: { position: "absolute", top: spacing.md, right: spacing.md, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  healthTxt: { color: "#fff", fontWeight: "800", fontSize: 12 },
  statsRow: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.xl, marginTop: spacing.md },
  statChip: { flex: 1, borderRadius: radius.md, padding: spacing.md, alignItems: "flex-start", ...elevation.card },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, borderRadius: radius.md },
  rowIcon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
});
