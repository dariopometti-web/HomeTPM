import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Task, Room, translateRoomName } from '@/src/api';
import TaskRow from '@/src/components/TaskRow';
import { useTranslation } from 'react-i18next';

type Mode = 'library' | 'scheduler';

export default function TasksScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('scheduler');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  // Oct 2026 hardening — distinguish FIRST-load spinner from refresh.
  // Previously `loading=true` was reused on every focus-triggered refetch
  // which swallowed cached data between renders; even worse, on fetch
  // failure the catch() cleared `loading` without surfacing the error,
  // so the empty-state ("Nessuna attività") appeared whenever the request
  // failed or was still in flight. That caused tasks to apparently
  // "disappear and reappear" on real-device TestFlight runs.
  const [firstLoading, setFirstLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedRoom, setSelectedRoom] = useState<string | null>(null);
  const everLoadedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      setLoadError(null);
      const [t, r] = await Promise.all([HomeTPM.tasks(), HomeTPM.rooms()]);
      setTasks(t);
      setRooms(r);
      everLoadedRef.current = true;
    } catch (e: any) {
      // IMPORTANT: do NOT reset tasks/rooms here. Preserve any cached
      // state so the user keeps seeing their previous list while we
      // show an inline error that distinguishes "load failed" from
      // "no tasks". The empty state renders ONLY after at least one
      // successful hydration.
      console.log('[tasks] load failed', e?.message || e);
      setLoadError(String(e?.message || e || 'load_failed'));
    } finally {
      setFirstLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const roomById = (id?: string | null) => translateRoomName(rooms.find(r => r.id === id));

  const filtered = useMemo(() => {
    let list = tasks;
    if (selectedRoom) list = list.filter(t => t.room_id === selectedRoom);
    if (mode === 'scheduler') {
      list = [...list].sort((a, b) => new Date(a.next_due).getTime() - new Date(b.next_due).getTime());
    } else {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    }
    return list;
  }, [tasks, mode, selectedRoom]);

  if (firstLoading) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="tasks-screen">
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
        <View style={{ paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: spacing.md }}>
          <Text style={[styles.h1, { color: colors.onSurface }]}>{t('tabs.tasks', { defaultValue: 'Attività' })}</Text>
          <View style={[styles.segment, { backgroundColor: colors.surfaceSecondary }]}>
            {(['scheduler', 'library'] as Mode[]).map(m => (
              <Pressable
                key={m}
                testID={`segment-${m}`}
                onPress={() => { Haptics.selectionAsync(); setMode(m); }}
                style={[styles.segItem, mode === m && { backgroundColor: colors.surface }]}
              >
                <Text style={[styles.segText, { color: mode === m ? colors.onSurface : colors.onSurfaceTertiary }]}>
                  {m === 'scheduler' ? t('tasks.segment_scheduler') : t('tasks.segment_library')}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Room filter chips - horizontal scroll */}
        <View style={{ height: 56 }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: spacing.xl, gap: spacing.sm, alignItems: 'center' }}
          >
            <Chip label={t('common.all')} active={!selectedRoom} onPress={() => setSelectedRoom(null)} colors={colors} testID="chip-all" />
            {rooms.map(r => (
              <Chip key={r.id} label={translateRoomName(r)} active={selectedRoom === r.id} onPress={() => setSelectedRoom(r.id)} colors={colors} testID={`chip-${r.id}`} />
            ))}
          </ScrollView>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingTop: spacing.md, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.brandPrimary} />}
      >
        {filtered.length === 0 ? (
          // Three distinct states, never confused with each other:
          //   1. we never fetched successfully → inline error + retry
          //   2. empty filter result on an otherwise populated list
          //   3. truly empty tasks collection
          loadError && !everLoadedRef.current ? (
            <View style={{ alignItems: 'center', paddingVertical: spacing.xxxl }}>
              <Ionicons name="cloud-offline-outline" size={40} color={colors.onSurfaceTertiary} />
              <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.md, textAlign: 'center', paddingHorizontal: spacing.xl }}>
                {t('tasks.load_error', { defaultValue: 'Impossibile caricare le attività. Tira per aggiornare.' })}
              </Text>
              <Pressable onPress={() => { setRefreshing(true); load(); }} style={{ marginTop: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceSecondary }}>
                <Text style={{ color: colors.brandPrimary }}>{t('common.retry', { defaultValue: 'Riprova' })}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={{ alignItems: 'center', paddingVertical: spacing.xxxl }}>
              <Ionicons name="sparkles-outline" size={40} color={colors.onSurfaceTertiary} />
              <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.md }}>{t('tasks.empty')}</Text>
            </View>
          )
        ) : (
          filtered.map(tk => (
            <TaskRow key={tk.id} task={tk} roomName={roomById(tk.room_id) || undefined} onPress={() => router.push(`/task/${tk.id}`)} />
          ))
        )}
      </ScrollView>

      <Pressable
        testID="add-task-fab-tasks"
        onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); router.push('/new-task'); }}
        style={({ pressed }) => [styles.fab, { backgroundColor: colors.brandPrimary, bottom: 84 + insets.bottom / 2 + spacing.md, opacity: pressed ? 0.9 : 1 }]}
      >
        <Ionicons name="add" size={28} color={colors.onBrandPrimary} />
      </Pressable>
    </View>
  );
}

function Chip({ label, active, onPress, colors, testID }: { label: string; active: boolean; onPress: () => void; colors: any; testID?: string }) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      style={{
        height: 36,
        paddingHorizontal: spacing.lg,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary,
        borderWidth: 1,
        borderColor: active ? colors.brandPrimary : colors.border,
        flexShrink: 0,
      }}
    >
      <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurfaceSecondary, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  h1: { fontSize: 34, fontWeight: '700', letterSpacing: -0.8, marginBottom: spacing.md },
  segment: { flexDirection: 'row', borderRadius: radius.md, padding: 3 },
  segItem: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: radius.md - 3 },
  segText: { fontSize: 14, fontWeight: '600' },
  fab: { position: 'absolute', right: spacing.xl, width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
});
