import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Alert, Linking, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import QRCode from 'react-native-qrcode-svg';
import Animated, { FadeIn } from 'react-native-reanimated';

import { spacing, radius, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Appliance, Task, Completion, Room, translateRoomName, getApplianceDisplayName, translateApplianceCategory } from '@/src/api';
import TaskRow from '@/src/components/TaskRow';
import PremiumCard from '@/src/components/premium/PremiumCard';
import EmptyState from '@/src/components/premium/EmptyState';
import ApplianceIllustration from '@/src/components/illustrations/ApplianceIllustration';
import { confirm } from '@/src/utils/confirm';

// -----------------------------------------------------------------------
// Digital Passport — premium appliance detail (Phase 2).
//
// The passport is composed of three vertical sections:
//   1. Hero: illustration + name + category + room + warranty pill.
//   2. Data plate: brand · model · serial · purchase date (as a "spec card").
//   3. Living care: linked maintenance tasks + timeline history.
// Attachments (manual, invoice) and QR pass sit as chips at the bottom.
// -----------------------------------------------------------------------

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
      const [a, ts, rs] = await Promise.all([HomeTPM.appliance(id), HomeTPM.tasks({ appliance_id: id }), HomeTPM.rooms()]);
      setAppliance(a); setTasks(ts); setRooms(rs);
      const results = await Promise.all(ts.map(tt => HomeTPM.completions(tt.id)));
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
      await HomeTPM.deleteAppliance(appliance.id);
      router.back();
    } catch {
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
      const res = await HomeTPM.regenerateQr(appliance.id);
      setAppliance({ ...appliance, qr_token: res.qr_token });
    } catch {
      Alert.alert(t('common.retry'));
    } finally { setRegenBusy(false); }
  };

  const nextMaint = useMemo(() => {
    if (tasks.length === 0) return null;
    return tasks.reduce((min, tk) => {
      const d = new Date(tk.next_due);
      return d < min.date ? { task: tk, date: d } : min;
    }, { task: tasks[0], date: new Date(tasks[0].next_due) });
  }, [tasks]);

  if (loading || !appliance) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  const room = rooms.find(r => r.id === appliance.room_id);
  const accent = room?.color || colors.brandPrimary;
  const warrantyDate = appliance.warranty_expiry ? new Date(appliance.warranty_expiry) : null;
  const warrantyActive = !!warrantyDate && warrantyDate > new Date();
  const displayName = getApplianceDisplayName(appliance);

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="appliance-detail">
      <SafeAreaView edges={['top']}>
        <View style={styles.appBar}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
            <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
          </Pressable>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Pressable testID="qr-btn" onPress={() => setQrOpen(true)} style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
              <Ionicons name="qr-code-outline" size={18} color={colors.onSurface} />
            </Pressable>
            <Pressable testID="edit-btn" onPress={() => router.push(`/appliance/${appliance.id}/edit`)} style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
              <Ionicons name="create-outline" size={18} color={colors.onSurface} />
            </Pressable>
            <Pressable testID="delete-btn" onPress={onDelete} style={[styles.iconBtn, { backgroundColor: colors.error + '15', borderColor: colors.error + '55' }]}>
              <Ionicons name="trash-outline" size={18} color={colors.error} />
            </Pressable>
          </View>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        {/* Hero passport card */}
        <Animated.View entering={FadeIn.duration(320)} style={{ paddingHorizontal: spacing.xl, marginTop: spacing.md }}>
          <PremiumCard
            elevated="floating"
            bordered
            padded={false}
            style={{
              padding: spacing.xl,
              backgroundColor: accent + '10',
              borderColor: accent + '35',
              borderWidth: 1,
              alignItems: 'center',
            }}
          >
            <Text style={[typography.eyebrow, { color: accent }]}>
              {t('appliance.passport_eyebrow', { defaultValue: 'Digital passport' })}
            </Text>

            {appliance.photo_base64 ? (
              <View style={[styles.photo, { borderColor: accent + '30' }]}>
                <Image source={{ uri: appliance.photo_base64 }} style={StyleSheet.absoluteFill as any} contentFit="cover" />
              </View>
            ) : (
              <ApplianceIllustration kind={appliance.category_key} color={accent} size={180} style={{ marginTop: spacing.sm }} />
            )}

            <Text style={[typography.display, { color: colors.onSurface, marginTop: spacing.md, textAlign: 'center' }]} numberOfLines={2}>
              {displayName}
            </Text>
            <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 4, textAlign: 'center' }]}>
              {translateApplianceCategory(appliance.category_key)}
              {room ? ` · ${translateRoomName(room)}` : ''}
            </Text>

            {/* Warranty + next maintenance chips */}
            <View style={styles.badgeRow}>
              <StatusChip
                icon={warrantyDate ? (warrantyActive ? 'shield-checkmark' : 'shield-outline') : 'shield-outline'}
                label={
                  !warrantyDate ? t('appliance.warranty_none')
                    : warrantyActive ? t('appliance.warranty_active', { date: warrantyDate.toLocaleDateString() })
                    : t('appliance.warranty_expired', { date: warrantyDate.toLocaleDateString() })
                }
                tone={warrantyDate && !warrantyActive ? colors.error : (warrantyActive ? colors.brandPrimary : colors.onSurfaceTertiary)}
                colors={colors}
              />
              {nextMaint && (
                <StatusChip
                  icon="calendar-outline"
                  label={t('appliance.next_maint', {
                    date: nextMaint.date.toLocaleDateString(),
                    defaultValue: `Next: ${nextMaint.date.toLocaleDateString()}`,
                  })}
                  tone={nextMaint.date < new Date() ? colors.error : accent}
                  colors={colors}
                />
              )}
            </View>
          </PremiumCard>
        </Animated.View>

        {/* Data plate — brand/model/serial/purchase */}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.sm }]}>
            {t('appliance.specs_eyebrow', { defaultValue: 'Specifications' })}
          </Text>
          <PremiumCard elevated="soft" bordered padded={false} style={{ padding: spacing.lg }}>
            <SpecRow label={t('appliance.brand')} value={appliance.brand} colors={colors} first />
            <SpecRow label={t('appliance.model')} value={appliance.model} colors={colors} />
            <SpecRow label={t('appliance.serial')} value={appliance.serial} colors={colors} />
            <SpecRow
              label={t('appliance.purchase_date')}
              value={appliance.purchase_date ? new Date(appliance.purchase_date).toLocaleDateString() : null}
              colors={colors}
            />
          </PremiumCard>
        </View>

        {/* Attachments */}
        {(appliance.manual_base64 || appliance.invoice_base64) && (
          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.sm }]}>
              {t('appliance.attachments_eyebrow', { defaultValue: 'Attachments' })}
            </Text>
            <View style={{ gap: spacing.sm }}>
              {appliance.manual_base64 && (
                <AttachmentRow
                  icon="document-attach-outline"
                  label={t('appliance.manual')}
                  value={appliance.manual_filename || t('appliance.attached')}
                  onPress={() => openFile(appliance.manual_base64)}
                  colors={colors}
                />
              )}
              {appliance.invoice_base64 && (
                <AttachmentRow
                  icon="receipt-outline"
                  label={t('appliance.invoice')}
                  value={appliance.invoice_filename || t('appliance.attached')}
                  onPress={() => openFile(appliance.invoice_base64)}
                  colors={colors}
                />
              )}
            </View>
          </View>
        )}

        {/* Notes */}
        {appliance.notes && (
          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.sm }]}>{t('appliance.notes')}</Text>
            <PremiumCard elevated="soft" bordered>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, lineHeight: 22 }]}>
                {appliance.notes}
              </Text>
            </PremiumCard>
          </View>
        )}

        {/* Linked tasks */}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.sm }]}>
            {t('appliance.linked_tasks')}
          </Text>
          {tasks.length === 0 ? (
            <EmptyState
              compact
              icon="clipboard-outline"
              title={t('appliance.no_linked_tasks')}
            />
          ) : (
            <View style={{ gap: spacing.sm }}>
              {tasks.map(tk => (
                <TaskRow key={tk.id} task={tk} roomName={room ? translateRoomName(room) : undefined} onPress={() => router.push(`/task/${tk.id}`)} />
              ))}
            </View>
          )}
        </View>

        {/* Maintenance history */}
        {completions.length > 0 && (
          <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.xl }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginBottom: spacing.sm }]}>
              {t('appliance.maintenance_history')}
            </Text>
            <View style={{ gap: spacing.sm }}>
              {completions.slice(0, 20).map(c => (
                <PremiumCard key={c.id} elevated="soft" bordered padded={false} style={{ padding: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                  <View style={[styles.tickWrap, { backgroundColor: colors.brandPrimary + '18' }]}>
                    <Ionicons name="checkmark-circle" size={18} color={colors.brandPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[typography.emphasized, { color: colors.onSurface }]}>
                      {new Date(c.completed_at).toLocaleString()}
                    </Text>
                    {!!c.notes && (
                      <Text style={[typography.caption, { color: colors.onSurfaceSecondary, marginTop: 3 }]}>{c.notes}</Text>
                    )}
                  </View>
                </PremiumCard>
              ))}
            </View>
          </View>
        )}
      </ScrollView>

      {/* QR modal */}
      <Modal visible={qrOpen} animationType="fade" transparent onRequestClose={() => setQrOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.qrCard, { backgroundColor: colors.surface }]} testID="qr-modal">
            <View style={styles.qrHeader}>
              <Text style={[typography.heading, { color: colors.onSurface }]}>{t('appliance.qr_title')}</Text>
              <Pressable onPress={() => setQrOpen(false)} testID="qr-close-btn" style={{ padding: spacing.sm }}>
                <Ionicons name="close" size={22} color={colors.onSurface} />
              </Pressable>
            </View>
            <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary, marginBottom: spacing.md }]}>
              {t('appliance.qr_body')}
            </Text>
            <View style={[styles.qrBox, { backgroundColor: '#FFFFFF' }]}>
              {appliance.qr_token ? (
                <QRCode value={`homeflow://appliance/${appliance.qr_token}`} size={220} backgroundColor="#FFFFFF" color="#111111" />
              ) : (
                <Text style={{ color: '#111', textAlign: 'center' }}>{t('appliance.qr_none')}</Text>
              )}
            </View>
            <Pressable
              testID="qr-regen-btn"
              onPress={onRegenerateQr}
              disabled={regenBusy}
              style={({ pressed }) => [styles.qrBtn, { backgroundColor: colors.brandPrimary, opacity: pressed ? 0.85 : 1 }]}
            >
              {regenBusy ? <ActivityIndicator color={colors.onBrandPrimary} /> : (
                <>
                  <Ionicons name="refresh-outline" size={16} color={colors.onBrandPrimary} />
                  <Text style={[typography.emphasized, { color: colors.onBrandPrimary }]}>{t('appliance.qr_regenerate')}</Text>
                </>
              )}
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Sub components ─────────────────────────────────────────────────────

function StatusChip({ icon, label, tone, colors }: { icon: keyof typeof Ionicons.glyphMap; label: string; tone: string; colors: any }) {
  return (
    <View style={[styles.chip, { backgroundColor: tone + '15', borderColor: tone + '45' }]}>
      <Ionicons name={icon} size={14} color={tone} />
      <Text style={[typography.caption, { color: colors.onSurface, marginLeft: 6 }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

function SpecRow({ label, value, colors, first }: { label: string; value?: string | null; colors: any; first?: boolean }) {
  const { t } = useTranslation();
  return (
    <View style={[styles.specRow, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
      <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>{label.toUpperCase()}</Text>
      <Text
        style={[typography.emphasized, { color: value ? colors.onSurface : colors.onSurfaceTertiary, marginTop: 3, fontFamily: value ? undefined : undefined }]}
        numberOfLines={1}
      >
        {value || t('appliance.not_set')}
      </Text>
    </View>
  );
}

function AttachmentRow({ icon, label, value, onPress, colors }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string; onPress: () => void; colors: any }) {
  return (
    <PremiumCard
      onPress={onPress}
      elevated="soft"
      bordered
      padded={false}
      style={{ padding: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
    >
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.brandPrimary + '18', alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={20} color={colors.brandPrimary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>{label.toUpperCase()}</Text>
        <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: 3 }]} numberOfLines={1}>{value}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
    </PremiumCard>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  appBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.xl, paddingVertical: spacing.sm,
  },
  iconBtn: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  photo: {
    width: 180, height: 180, borderRadius: 90, overflow: 'hidden',
    marginTop: spacing.sm, borderWidth: 3,
  },
  badgeRow: {
    marginTop: spacing.md,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    justifyContent: 'center',
  },
  chip: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 7, paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  specRow: {
    paddingVertical: spacing.sm,
  },
  tickWrap: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  qrCard: { width: '100%', maxWidth: 360, borderRadius: radius.lg, padding: spacing.xl, ...shadows.hover },
  qrHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  qrBox: { padding: spacing.md, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  qrBtn: { marginTop: spacing.lg, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: radius.md },
});
