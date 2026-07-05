import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Alert, Linking, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import QRCode from 'react-native-qrcode-svg';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeFlow, Appliance, Task, Completion, Room, translateRoomName, getApplianceDisplayName, translateApplianceCategory } from '@/src/api';
import TaskRow from '@/src/components/TaskRow';
import { confirm } from '@/src/utils/confirm';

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
  const [qrOpen, setQrOpen] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [a, ts, rs] = await Promise.all([HomeFlow.appliance(id), HomeFlow.tasks({ appliance_id: id }), HomeFlow.rooms()]);
      setAppliance(a); setTasks(ts); setRooms(rs);
      // gather all completions of those tasks
      const results = await Promise.all(ts.map(t => HomeFlow.completions(t.id)));
      setCompletions(results.flat().sort((a, b) => new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime()));
    } catch (e) {
      console.log(e);
    } finally { setLoading(false); }
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onDelete = async () => {
    if (!appliance) return;
    const ok = await confirm({
      title: t('appliance.delete_confirm_title'),
      message: t('appliance.delete_confirm_body'),
      confirmText: t('common.delete'),
      destructive: true,
    });
    if (!ok) return;
    try {
      await HomeFlow.deleteAppliance(appliance.id);
      router.back();
    } catch (e) {
      Alert.alert(t('common.retry'));
    }
  };

  const openFile = async (dataUri: string | null | undefined) => {
    if (!dataUri) return;
    try { await Linking.openURL(dataUri); } catch { Alert.alert(t('common.retry')); }
  };

  const onRegenerateQr = async () => {
    if (!appliance) return;
    setRegenBusy(true);
    try {
      const res = await HomeFlow.regenerateQr(appliance.id);
      setAppliance({ ...appliance, qr_token: res.qr_token });
    } catch (e) {
      Alert.alert(t('common.retry'));
    } finally { setRegenBusy(false); }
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
          <View style={{ flexDirection: 'row' }}>
            <Pressable testID="edit-btn" onPress={() => router.push(`/appliance/${appliance.id}/edit`)} style={styles.iconBtn}>
              <Ionicons name="create-outline" size={22} color={colors.onSurface} />
            </Pressable>
            <Pressable testID="qr-btn" onPress={() => setQrOpen(true)} style={styles.iconBtn}>
              <Ionicons name="qr-code-outline" size={22} color={colors.onSurface} />
            </Pressable>
            <Pressable testID="delete-btn" onPress={onDelete} style={styles.iconBtn}>
              <Ionicons name="trash-outline" size={22} color={colors.error} />
            </Pressable>
          </View>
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

        <Text style={[styles.title, { color: colors.onSurface }]}>{getApplianceDisplayName(appliance)}</Text>
        <Text style={[styles.subtitle, { color: colors.onSurfaceTertiary }]}>
          {translateApplianceCategory(appliance.category_key)}{room ? ` · ${translateRoomName(room)}` : ''}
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

      {/* QR Modal */}
      <Modal visible={qrOpen} animationType="fade" transparent onRequestClose={() => setQrOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.qrCard, { backgroundColor: colors.surface }]} testID="qr-modal">
            <View style={styles.qrHeader}>
              <Text style={{ color: colors.onSurface, fontSize: 18, fontWeight: '700' }}>{t('appliance.qr_title')}</Text>
              <Pressable onPress={() => setQrOpen(false)} testID="qr-close-btn" style={{ padding: spacing.sm }}>
                <Ionicons name="close" size={22} color={colors.onSurface} />
              </Pressable>
            </View>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13, marginBottom: spacing.md }}>
              {t('appliance.qr_body')}
            </Text>
            <View style={[styles.qrBox, { backgroundColor: '#FFFFFF' }]}>
              {appliance.qr_token ? (
                <QRCode
                  value={`homeflow://appliance/${appliance.qr_token}`}
                  size={220}
                  backgroundColor="#FFFFFF"
                  color="#111111"
                />
              ) : (
                <Text style={{ color: '#111', textAlign: 'center' }}>{t('appliance.qr_none')}</Text>
              )}
            </View>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, marginTop: spacing.sm, textAlign: 'center' }} numberOfLines={1}>
              {appliance.qr_token ? `homeflow://appliance/${appliance.qr_token}` : ''}
            </Text>
            <Pressable
              testID="qr-regen-btn"
              onPress={onRegenerateQr}
              disabled={regenBusy}
              style={({ pressed }) => [styles.qrBtn, { backgroundColor: colors.brandPrimary, opacity: pressed ? 0.85 : 1 }]}
            >
              {regenBusy ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
                <>
                  <Ionicons name="refresh-outline" size={16} color={colors.onBrandPrimary} />
                  <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>{t('appliance.qr_regenerate')}</Text>
                </>
              )}
            </Pressable>
          </View>
        </View>
      </Modal>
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
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  qrCard: { width: '100%', maxWidth: 360, borderRadius: radius.lg, padding: spacing.xl },
  qrHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  qrBox: { padding: spacing.md, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  qrBtn: { marginTop: spacing.lg, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: radius.md },
});
