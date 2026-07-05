import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Alert, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomePM, Appliance, Task, Completion, Room, translateRoomName, localizedFrequencyLabel } from '@/src/api';
import TaskRow from '@/src/components/TaskRow';

export default function ApplianceDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();

  const [appliance, setAppliance] = useState<Appliance | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [completions, setCompletions] = useState<Completion[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [a, ts, rs] = await Promise.all([HomePM.appliance(id), HomePM.tasks({ appliance_id: id }), HomePM.rooms()]);
      setAppliance(a); setTasks(ts); setRooms(rs);
      // gather all completions of those tasks
      const results = await Promise.all(ts.map(t => HomePM.completions(t.id)));
      setCompletions(results.flat().sort((a, b) => new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime()));
    } catch (e) {
      console.log(e);
    } finally { setLoading(false); }
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onDelete = () => {
    if (!appliance) return;
    Alert.alert(t('appliance.delete_confirm_title'), t('appliance.delete_confirm_body'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: async () => {
        await HomePM.deleteAppliance(appliance.id);
        router.back();
      }}
    ]);
  };

  const openFile = async (dataUri: string | null | undefined) => {
    if (!dataUri) return;
    try { await Linking.openURL(dataUri); } catch { Alert.alert(t('common.retry')); }
  };

  if (loading || !appliance) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  const room = rooms.find(r => r.id === appliance.room_id);
  const warrantyDate = appliance.warranty_expiry ? new Date(appliance.warranty_expiry) : null;
  const warrantyActive = warrantyDate && warrantyDate > new Date();

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="appliance-detail">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={styles.iconBtn}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Pressable testID="delete-btn" onPress={onDelete} style={styles.iconBtn}>
            <Ionicons name="trash-outline" size={22} color={colors.error} />
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}>
        {appliance.photo_base64 ? (
          <View style={styles.photo}>
            <Image source={{ uri: appliance.photo_base64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
          </View>
        ) : (
          <View style={[styles.photo, { backgroundColor: colors.surfaceSecondary, alignItems: 'center', justifyContent: 'center' }]}>
            <Ionicons name="hardware-chip-outline" size={50} color={colors.onSurfaceTertiary} />
          </View>
        )}

        <Text style={[styles.title, { color: colors.onSurface }]}>{appliance.name}</Text>
        <Text style={[styles.subtitle, { color: colors.onSurfaceTertiary }]}>
          {t(`appliance.categories.${appliance.category_key}`)}{room ? ` · ${translateRoomName(room)}` : ''}
        </Text>

        {/* Warranty banner */}
        <View style={[styles.warranty, {
          backgroundColor: warrantyDate ? (warrantyActive ? colors.brandSecondary : colors.error + '22') : colors.surfaceSecondary
        }]}>
          <Ionicons
            name={warrantyDate ? (warrantyActive ? 'shield-checkmark' : 'alert-circle') : 'shield-outline'}
            size={20} color={warrantyDate ? (warrantyActive ? colors.brandPrimary : colors.error) : colors.onSurfaceTertiary}
          />
          <Text style={{ color: colors.onSurface, fontWeight: '600', fontSize: 14, flex: 1 }}>
            {!warrantyDate ? t('appliance.warranty_none') :
              warrantyActive ? t('appliance.warranty_active', { date: warrantyDate.toLocaleDateString() }) : t('appliance.warranty_expired', { date: warrantyDate.toLocaleDateString() })}
          </Text>
        </View>

        {/* Data grid */}
        <View style={styles.grid}>
          <DataRow label={t('appliance.brand')} value={appliance.brand} colors={colors} />
          <DataRow label={t('appliance.model')} value={appliance.model} colors={colors} />
          <DataRow label={t('appliance.serial')} value={appliance.serial} colors={colors} />
          <DataRow label={t('appliance.purchase_date')} value={appliance.purchase_date ? new Date(appliance.purchase_date).toLocaleDateString() : null} colors={colors} />
        </View>

        {/* Attachments */}
        {(appliance.manual_base64 || appliance.invoice_base64) && (
          <View style={{ marginTop: spacing.lg, gap: spacing.sm }}>
            {appliance.manual_base64 && (
              <Pressable onPress={() => openFile(appliance.manual_base64)} style={[styles.fileRow, { backgroundColor: colors.surfaceSecondary }]}>
                <Ionicons name="document-attach" size={20} color={colors.brandPrimary} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, textTransform: 'uppercase' }}>{t('appliance.manual')}</Text>
                  <Text style={{ color: colors.onSurface, fontWeight: '600', fontSize: 14 }}>{appliance.manual_filename || t('appliance.attached')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
              </Pressable>
            )}
            {appliance.invoice_base64 && (
              <Pressable onPress={() => openFile(appliance.invoice_base64)} style={[styles.fileRow, { backgroundColor: colors.surfaceSecondary }]}>
                <Ionicons name="receipt" size={20} color={colors.brandPrimary} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, textTransform: 'uppercase' }}>{t('appliance.invoice')}</Text>
                  <Text style={{ color: colors.onSurface, fontWeight: '600', fontSize: 14 }}>{appliance.invoice_filename || t('appliance.attached')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
              </Pressable>
            )}
          </View>
        )}

        {appliance.notes && (
          <View style={{ marginTop: spacing.lg }}>
            <Text style={[styles.section, { color: colors.onSurface }]}>{t('appliance.notes')}</Text>
            <Text style={{ color: colors.onSurfaceSecondary, fontSize: 14, lineHeight: 20 }}>{appliance.notes}</Text>
          </View>
        )}

        {/* Linked maintenance tasks */}
        <Text style={[styles.section, { color: colors.onSurface }]}>{t('appliance.linked_tasks')}</Text>
        {tasks.length === 0 ? (
          <Text style={{ color: colors.onSurfaceTertiary }}>{t('appliance.no_linked_tasks')}</Text>
        ) : (
          tasks.map(tk => <TaskRow key={tk.id} task={tk} roomName={room ? translateRoomName(room) : undefined} onPress={() => router.push(`/task/${tk.id}`)} />)
        )}

        {/* Maintenance history */}
        {completions.length > 0 && (
          <>
            <Text style={[styles.section, { color: colors.onSurface }]}>{t('appliance.maintenance_history')}</Text>
            {completions.slice(0, 20).map(c => (
              <View key={c.id} style={[styles.histRow, { backgroundColor: colors.surfaceSecondary }]}>
                <Ionicons name="checkmark-circle" size={18} color={colors.brandPrimary} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{new Date(c.completed_at).toLocaleString()}</Text>
                  {!!c.notes && <Text style={{ color: colors.onSurfaceSecondary, fontSize: 13, marginTop: 2 }}>{c.notes}</Text>}
                </View>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function DataRow({ label, value, colors }: { label: string; value?: string | null; colors: any }) {
  const { t } = useTranslation();
  return (
    <View style={{ flexBasis: '48%', backgroundColor: colors.surfaceSecondary, borderRadius: radius.md, padding: spacing.md }}>
      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</Text>
      <Text style={{ color: value ? colors.onSurface : colors.onSurfaceTertiary, fontWeight: '600', fontSize: 14, marginTop: 4 }} numberOfLines={1}>
        {value || t('appliance.not_set')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  iconBtn: { padding: spacing.sm },
  photo: { height: 220, borderRadius: radius.md, overflow: 'hidden' },
  title: { fontSize: 30, fontWeight: '700', marginTop: spacing.lg, letterSpacing: -0.5 },
  subtitle: { fontSize: 14, marginTop: 4 },
  warranty: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, borderRadius: radius.md, marginTop: spacing.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.lg },
  section: { fontSize: 16, fontWeight: '700', marginTop: spacing.xl, marginBottom: spacing.sm, letterSpacing: -0.2 },
  fileRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', padding: spacing.md, borderRadius: radius.md },
  histRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', padding: spacing.md, borderRadius: radius.md, marginTop: spacing.sm },
});
