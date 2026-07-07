import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable, Modal, TextInput, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { spacing, radius, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeFlow, Room, Task, RoomPreset, translateRoomName, translateTaskName } from '@/src/api';
import TaskRow from '@/src/components/TaskRow';
import { useTranslation } from 'react-i18next';

// Curated set of icons + colors offered in the room-edit modal. Kept small on
// purpose so the picker stays tap-friendly and coherent with the rest of the
// design system.
const ICON_CHOICES: { icon: keyof typeof Ionicons.glyphMap; color: string }[] = [
  { icon: 'restaurant-outline', color: '#FF9500' },
  { icon: 'water-outline', color: '#5AC8FA' },
  { icon: 'bed-outline', color: '#AF52DE' },
  { icon: 'tv-outline', color: '#248A59' },
  { icon: 'shirt-outline', color: '#FF3B30' },
  { icon: 'car-outline', color: '#8E8E93' },
  { icon: 'leaf-outline', color: '#34C759' },
  { icon: 'sunny-outline', color: '#FF9F0A' },
  { icon: 'book-outline', color: '#5856D6' },
  { icon: 'wine-outline', color: '#8E44AD' },
  { icon: 'triangle-outline', color: '#A2845E' },
  { icon: 'cube-outline', color: '#78716C' },
  { icon: 'walk-outline', color: '#059669' },
  { icon: 'home-outline', color: '#0A84FF' },
  { icon: 'briefcase-outline', color: '#EA580C' },
  { icon: 'brush-outline', color: '#EC4899' },
];

export default function RoomDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const [room, setRoom] = useState<Room | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [suggested, setSuggested] = useState<RoomPreset[]>([]);
  const [loading, setLoading] = useState(true);

  // Edit modal state
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editIcon, setEditIcon] = useState('home-outline');
  const [editColor, setEditColor] = useState('#0A84FF');
  const [savingEdit, setSavingEdit] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const [rooms, ts] = await Promise.all([HomeFlow.rooms(), HomeFlow.tasks({ room_id: id })]);
    const r = rooms.find(x => x.id === id) ?? null;
    setRoom(r);
    setTasks(ts);
    // Fetch preset suggestions based on the room's type key. Filter out
    // presets already added (matched by preset `key` on the task).
    if (r?.key) {
      try {
        const presets = await HomeFlow.roomPresets(r.key);
        const existingKeys = new Set(ts.map(tk => tk.key).filter(Boolean));
        setSuggested(presets.filter(p => !existingKeys.has(p.key)));
      } catch { setSuggested([]); }
    } else { setSuggested([]); }
    setLoading(false);
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const openEdit = () => {
    if (!room) return;
    Haptics.selectionAsync();
    setEditName(translateRoomName(room));
    setEditIcon(room.icon || 'home-outline');
    setEditColor(room.color || '#0A84FF');
    setEditOpen(true);
  };

  const saveEdit = async () => {
    if (!room || !editName.trim()) return;
    setSavingEdit(true);
    try {
      await HomeFlow.updateRoom(room.id, { name: editName.trim(), icon: editIcon, color: editColor });
      setEditOpen(false);
      await load();
    } catch {
      Alert.alert(t('common.retry'));
    } finally { setSavingEdit(false); }
  };

  const addSuggested = async (preset: RoomPreset) => {
    if (!room) return;
    Haptics.selectionAsync();
    try {
      await HomeFlow.addPresetToRoom(room.id, preset.key);
      await load();
    } catch { Alert.alert(t('common.retry')); }
  };

  if (loading || !room) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  const now = new Date();
  const overdue = tasks.filter(tk => new Date(tk.next_due) < now).length;
  const score = Math.round(Math.max(0, 1 - overdue / Math.max(1, tasks.length)) * 100);

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="room-detail">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={{ padding: spacing.sm }}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.h1, { color: colors.onSurface }]} numberOfLines={1}>{translateRoomName(room)}</Text>
          <Pressable testID="edit-room-btn" onPress={openEdit} style={{ padding: spacing.sm }}>
            <Ionicons name="create-outline" size={22} color={colors.onSurface} />
          </Pressable>
        </View>
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}>
        <View style={[styles.summary, { backgroundColor: colors.surfaceSecondary }]}>
          <View style={[styles.icon, { backgroundColor: room.color + '22' }]}>
            <Ionicons name={room.icon as any} size={26} color={room.color} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.onSurface, fontSize: 22, fontWeight: '700' }}>{t('my_home.health_label', { n: score })}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, marginTop: 2 }}>
              {t('my_home.tasks_count', { count: tasks.length })}{overdue > 0 ? t('my_home.overdue_count', { count: overdue }) : ''}
            </Text>
          </View>
        </View>

        <Text style={[styles.section, { color: colors.onSurface }]}>{t('tabs.tasks')}</Text>
        {tasks.length === 0 && (
          <Text style={{ color: colors.onSurfaceTertiary, marginBottom: spacing.md }}>{t('my_home.no_tasks_room')}</Text>
        )}
        {tasks.map(tk => <TaskRow key={tk.id} task={tk} onPress={() => router.push(`/task/${tk.id}`)} />)}

        {/* Suggested tasks — presets for the room type not yet added.
            This gives every room a native path to grow without leaving the page. */}
        {suggested.length > 0 && (
          <>
            <Text style={[styles.section, { color: colors.onSurface }]}>{t('room.suggested_activities')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: -spacing.sm, marginBottom: spacing.md }}>
              {t('room.suggested_activities_sub')}
            </Text>
            <View style={{ gap: spacing.sm }}>
              {suggested.map(preset => {
                // Reuse translateTaskName by constructing a minimal Task-shaped object.
                const localName = translateTaskName({ key: preset.key, name: preset.name } as any);
                return (
                  <View key={preset.key} style={[styles.suggestedRow, { backgroundColor: colors.surfaceSecondary }]}>
                    <View style={[styles.suggestedIcon, { backgroundColor: colors.surfaceTertiary }]}>
                      <Ionicons name={preset.icon as any} size={20} color={colors.onSurfaceSecondary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.onSurface, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{localName}</Text>
                      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
                        {t('room.est_min', { n: preset.estimated_duration_min })}
                      </Text>
                    </View>
                    <Pressable
                      testID={`add-preset-${preset.key}`}
                      onPress={() => addSuggested(preset)}
                      style={[styles.addBtn, { backgroundColor: colors.brandPrimary }]}
                    >
                      <Ionicons name="add" size={20} color={colors.onBrandPrimary} />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </>
        )}
      </ScrollView>

      {/* Edit modal — name + icon (with color) picker */}
      <Modal visible={editOpen} transparent animationType="fade" onRequestClose={() => setEditOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface }]}>
            <Text style={{ color: colors.onSurface, fontSize: 18, fontWeight: '700' }}>
              {t('room.edit_title')}
            </Text>

            <Text style={[styles.label, { color: colors.onSurfaceTertiary }]}>{t('room.name_label')}</Text>
            <TextInput
              testID="edit-room-name"
              value={editName}
              onChangeText={setEditName}
              placeholder={t('my_home.new_room_placeholder')}
              placeholderTextColor={colors.onSurfaceTertiary}
              style={[styles.input, { backgroundColor: colors.surfaceSecondary, color: colors.onSurface }]}
            />

            <Text style={[styles.label, { color: colors.onSurfaceTertiary }]}>{t('room.icon_label')}</Text>
            <View style={styles.iconGrid}>
              {ICON_CHOICES.map((c, i) => {
                const active = editIcon === c.icon && editColor === c.color;
                return (
                  <Pressable
                    key={`${c.icon}-${i}`}
                    testID={`icon-${c.icon}`}
                    onPress={() => { Haptics.selectionAsync(); setEditIcon(String(c.icon)); setEditColor(c.color); }}
                    style={[styles.iconTile, {
                      backgroundColor: active ? c.color + '30' : colors.surfaceSecondary,
                      borderColor: active ? c.color : 'transparent',
                    }]}
                  >
                    <Ionicons name={c.icon} size={22} color={c.color} />
                  </Pressable>
                );
              })}
            </View>

            <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg }}>
              <Pressable
                onPress={() => setEditOpen(false)}
                style={[styles.modalBtn, { backgroundColor: colors.surfaceSecondary, flex: 1 }]}
              >
                <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('common.cancel')}</Text>
              </Pressable>
              <Pressable
                testID="edit-room-save"
                onPress={saveEdit}
                disabled={savingEdit || !editName.trim()}
                style={[styles.modalBtn, { backgroundColor: colors.brandPrimary, flex: 1, opacity: savingEdit || !editName.trim() ? 0.6 : 1 }]}
              >
                <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>{t('common.save')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  h1: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3, flex: 1, textAlign: 'center', marginHorizontal: spacing.sm },
  summary: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', padding: spacing.lg, borderRadius: radius.md, marginTop: spacing.md },
  icon: { width: 52, height: 52, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  section: { fontSize: 18, fontWeight: '700', marginTop: spacing.xl, marginBottom: spacing.md },
  suggestedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md },
  suggestedIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  addBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', ...elevation.card },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  modalCard: { width: '100%', maxWidth: 400, borderRadius: radius.lg, padding: spacing.xl },
  label: { fontSize: 12, fontWeight: '600', marginTop: spacing.md, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.4 },
  input: { padding: spacing.md, borderRadius: radius.md, fontSize: 16 },
  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  iconTile: { width: 48, height: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  modalBtn: { paddingVertical: 12, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
