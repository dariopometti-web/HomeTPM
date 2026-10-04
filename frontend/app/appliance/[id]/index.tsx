import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Alert, Linking, Modal, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import QRCode from 'react-native-qrcode-svg';
import Animated, { FadeIn } from 'react-native-reanimated';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Haptics from 'expo-haptics';

import { spacing, radius, typography, shadows } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, Appliance, Task, Completion, Room, translateRoomName, getApplianceDisplayName, translateApplianceCategory } from '@/src/api';
import TaskRow from '@/src/components/TaskRow';
import PremiumCard from '@/src/components/premium/PremiumCard';
import EmptyState from '@/src/components/premium/EmptyState';
import ApplianceIllustration from '@/src/components/illustrations/ApplianceIllustration';
import ApplianceVisionEnrichmentSheet from '@/src/components/ApplianceVisionEnrichmentSheet';
import { confirm } from '@/src/utils/confirm';

// Small helper to keep HTML injection safe when building the print
// document. QR codes and names come from user data.
function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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
  const params = useLocalSearchParams<{ id: string; openVision?: string }>();
  const id = params.id;
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();

  const [appliance, setAppliance] = useState<Appliance | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [completions, setCompletions] = useState<Completion[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [qrOpen, setQrOpen] = useState(false);
  // When arriving via Progressive Knowledge deep-link, auto-open the
  // Vision sheet. We only honour the query param ONCE per mount so that
  // closing the sheet doesn't re-trigger it on the next focus.
  const [visionOpen, setVisionOpen] = useState<boolean>(params.openVision === '1');
  const [regenBusy, setRegenBusy] = useState(false);
  const [qrActionBusy, setQrActionBusy] = useState<null | 'print' | 'share' | 'save'>(null);
  const qrRef = useRef<any>(null);

  // Convert the currently-rendered QR SVG into a PNG data URL. Uses
  // `react-native-qrcode-svg`'s built-in `toDataURL` bridge. Returns
  // null when the QR isn't mounted yet.
  const captureQrDataUrl = (): Promise<string | null> => new Promise((resolve) => {
    const c = qrRef.current;
    if (!c || typeof c.toDataURL !== 'function') { resolve(null); return; }
    try {
      c.toDataURL((base64: string) => resolve(`data:image/png;base64,${base64}`));
    } catch { resolve(null); }
  });

  // Build the print/share HTML for the appliance passport. Kept simple
  // and B/W-friendly: works when the user prints from a receipt printer
  // or a colour laser. NO app data other than the QR itself is included.
  const buildPassportHtml = (qrDataUrl: string) => {
    if (!appliance) return '';
    const title = t('appliance.qr_print_title', { defaultValue: 'HomeTPM · Digital passport' });
    const scanHint = t('appliance.qr_print_hint', { defaultValue: 'Scan to open the digital passport' });
    const name = escapeHtml(getApplianceDisplayName(appliance));
    const brand = escapeHtml(appliance.brand || '');
    const model = escapeHtml(appliance.model || '');
    const cat = escapeHtml(translateApplianceCategory(appliance.category_key));
    const meta = [brand, model].filter(Boolean).join(' · ') || cat;
    return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>
  @page { margin: 24mm; }
  html, body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif; color: #111; background: #FFFFFF; }
  .wrap { padding: 48px; max-width: 620px; margin: 0 auto; }
  .brand { font-size: 14px; letter-spacing: 3px; text-transform: uppercase; color: #555; margin-bottom: 32px; }
  .name  { font-size: 34px; font-weight: 700; line-height: 1.15; margin: 0; }
  .meta  { font-size: 16px; color: #444; margin-top: 8px; }
  .qr    { margin-top: 40px; text-align: center; }
  .qr img { width: 320px; height: 320px; image-rendering: pixelated; }
  .hint  { font-size: 14px; color: #333; margin-top: 24px; text-align: center; }
  .rule  { border-top: 1px solid #DDD; margin: 40px 0 12px; }
  .foot  { font-size: 11px; color: #888; text-align: center; }
</style></head><body>
  <div class="wrap">
    <div class="brand">HomeTPM</div>
    <div class="name">${name || cat}</div>
    ${meta ? `<div class="meta">${meta}</div>` : ''}
    <div class="qr"><img src="${qrDataUrl}" alt="QR" /></div>
    <div class="hint">${scanHint}</div>
    <div class="rule"></div>
    <div class="foot">${title}</div>
  </div>
</body></html>`;
  };

  const onPrintQr = async () => {
    if (!appliance?.qr_token || qrActionBusy) return;
    setQrActionBusy('print');
    try {
      Haptics.selectionAsync();
      const qr = await captureQrDataUrl();
      if (!qr) throw new Error('qr_capture_failed');
      const html = buildPassportHtml(qr);
      await Print.printAsync({ html });
    } catch (e: any) {
      // User cancel on iOS throws — swallow silently.
      const msg = String(e?.message || '');
      if (!msg.toLowerCase().includes('cancel')) {
        Alert.alert(t('appliance.qr_print_error', { defaultValue: 'Could not open print dialog' }));
      }
    } finally { setQrActionBusy(null); }
  };

  const onShareQr = async () => {
    if (!appliance?.qr_token || qrActionBusy) return;
    setQrActionBusy('share');
    try {
      Haptics.selectionAsync();
      const qr = await captureQrDataUrl();
      if (!qr) throw new Error('qr_capture_failed');
      const html = buildPassportHtml(qr);
      const { uri } = await Print.printToFileAsync({ html });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { UTI: 'com.adobe.pdf', mimeType: 'application/pdf', dialogTitle: getApplianceDisplayName(appliance) });
      } else if (Platform.OS === 'ios') {
        await Linking.openURL(uri);
      } else {
        Alert.alert(t('appliance.qr_share_error', { defaultValue: 'Sharing not available on this device' }));
      }
    } catch {
      Alert.alert(t('appliance.qr_share_error', { defaultValue: 'Sharing not available on this device' }));
    } finally { setQrActionBusy(null); }
  };

  // Phase 4.1 (Nov 2026) — standalone "Save image" action.
  //
  // Writes the QR label as a PNG into the device Photo Library using
  // `expo-media-library`. This is separate from Share/Print so the user
  // can save without going through the native share sheet.
  //
  // Permission flow follows the project contract: contextual request on
  // explicit user intent (tap on "Save image"); never auto-prompt; on
  // denial, show a clear Settings deep-link; respect `canAskAgain`.
  const onSaveQr = async () => {
    if (!appliance?.qr_token || qrActionBusy) return;
    setQrActionBusy('save');
    try {
      Haptics.selectionAsync();
      // Pre-check & request. We only need WRITE access on iOS/Android.
      const current = await MediaLibrary.getPermissionsAsync();
      let granted = current.granted || current.status === 'granted';
      if (!granted && current.canAskAgain !== false) {
        const asked = await MediaLibrary.requestPermissionsAsync();
        granted = asked.granted || asked.status === 'granted';
        if (!granted && asked.canAskAgain === false) {
          Alert.alert(
            t('appliance.qr_save_permission_title', { defaultValue: 'Permission required' }),
            t('appliance.qr_save_permission_body', { defaultValue: 'Allow photo library access to save the QR image.' }),
            [
              { text: t('common.cancel', { defaultValue: 'Cancel' }), style: 'cancel' },
              { text: t('appliance.qr_save_open_settings', { defaultValue: 'Open Settings' }), onPress: () => Linking.openSettings() },
            ],
          );
          return;
        }
      }
      if (!granted) {
        Alert.alert(t('appliance.qr_save_permission_denied', { defaultValue: 'Permission denied' }));
        return;
      }
      // Capture the QR as a base64 PNG.
      const qr = await captureQrDataUrl();
      if (!qr) throw new Error('qr_capture_failed');
      const base64 = qr.replace(/^data:image\/png;base64,/, '');
      // HARDENING PASS 3 (Jun 2026) — A5 fix. Previously we read
      // `(FileSystem as any).cacheDirectory` which is `undefined` on
      // expo-file-system v19 (Expo SDK 54). The resulting path was
      // `"undefinedHomeTPM_QR_xxx.png"`, which the native layer rejected
      // but the exception was swallowed by the broad try/catch and the
      // user only saw "Could not save the image". We now use the modern
      // `Paths.cache` + `File` API and fall back to the legacy
      // `writeAsStringAsync` only when the modern path isn't available.
      const safeName = `HomeTPM_QR_${(appliance.qr_token || 'appliance').slice(0, 10)}.png`;
      let fileUri = '';
      try {
        const Paths = (FileSystem as any).Paths;
        const FileCtor = (FileSystem as any).File;
        if (Paths && Paths.cache && FileCtor) {
          const file = new FileCtor(Paths.cache, safeName);
          // v19: `write` accepts a base64 string with options; `create` first.
          try { file.create?.({ overwrite: true }); } catch { /* already exists is fine */ }
          await file.write(base64, { encoding: 'base64' });
          fileUri = file.uri;
        }
      } catch {
        fileUri = '';
      }
      if (!fileUri) {
        // Legacy fallback — load the legacy namespace lazily so the modern
        // code path doesn't pull it on devices that don't need it.
        const legacy = await import('expo-file-system/legacy');
        const dir = (legacy as any).cacheDirectory;
        if (!dir) throw new Error('fs_cache_dir_unavailable');
        fileUri = `${dir}${safeName}`;
        await (legacy as any).writeAsStringAsync(fileUri, base64, {
          encoding: (legacy as any).EncodingType?.Base64 || 'base64',
        });
      }
      const asset = await MediaLibrary.createAssetAsync(fileUri);
      // Try to put it in a HomeTPM album for discoverability; non-fatal.
      try {
        const album = await MediaLibrary.getAlbumAsync('HomeTPM');
        if (album) await MediaLibrary.addAssetsToAlbumAsync([asset], album, false);
        else await MediaLibrary.createAlbumAsync('HomeTPM', asset, false);
      } catch { /* keep the raw asset if album API is restricted */ }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        t('appliance.qr_save_success_title', { defaultValue: 'Image saved' }),
        t('appliance.qr_save_success_body', { defaultValue: 'The QR label was saved to your Photo library.' }),
      );
    } catch (e: any) {
      const msg = String(e?.message || '');
      // HARDENING PASS 3 (Jun 2026) — surface the real failure cause in
      // dev logs so future device-only failures are debuggable. The
      // user-facing alert stays short; the console carries the detail.
      // eslint-disable-next-line no-console
      console.log('[QR save] failed:', msg);
      if (!msg.toLowerCase().includes('cancel')) {
        Alert.alert(t('appliance.qr_save_error', { defaultValue: 'Could not save the image' }));
      }
    } finally { setQrActionBusy(null); }
  };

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

  if (loading) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }
  if (!appliance) {
    // Graceful empty state for stale deep-links / deleted appliances.
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface }}>
        <SafeAreaView edges={['top']}>
          <View style={styles.appBar}>
            <Pressable testID="back-btn" onPress={() => router.back()} style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
              <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
            </Pressable>
            <View style={{ flex: 1 }} />
          </View>
        </SafeAreaView>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl }}>
          <Ionicons name="cube-outline" size={48} color={colors.onSurfaceTertiary} />
          <Text style={{ color: colors.onSurface, fontWeight: '700', fontSize: 18, marginTop: spacing.md, textAlign: 'center' }}>
            {t('appliance.not_found_title', { defaultValue: 'Elettrodomestico non disponibile' })}
          </Text>
          <Text style={{ color: colors.onSurfaceSecondary, marginTop: spacing.sm, textAlign: 'center' }}>
            {t('appliance.not_found_body', { defaultValue: 'Questo elettrodomestico è stato eliminato o non esiste.' })}
          </Text>
        </View>
      </View>
    );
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
            <Pressable testID="vision-btn" onPress={() => setVisionOpen(true)} style={[styles.iconBtn, { backgroundColor: colors.brandPrimary + '15', borderColor: colors.brandPrimary + '55' }]}>
              <Ionicons name="sparkles-outline" size={18} color={colors.brandPrimary} />
            </Pressable>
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
                <QRCode
                  value={`homeflow://appliance/${appliance.qr_token}`}
                  size={220}
                  backgroundColor="#FFFFFF"
                  color="#111111"
                  getRef={(c) => { qrRef.current = c; }}
                />
              ) : (
                <Text style={{ color: '#111', textAlign: 'center' }}>{t('appliance.qr_none')}</Text>
              )}
            </View>

            {/* Primary actions: Print + Share */}
            <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
              <Pressable
                testID="qr-print-btn"
                onPress={onPrintQr}
                disabled={!!qrActionBusy || !appliance.qr_token}
                style={({ pressed }) => [
                  styles.qrPrimaryBtn,
                  { backgroundColor: colors.brandPrimary, opacity: pressed || qrActionBusy ? 0.85 : 1 },
                ]}
              >
                {qrActionBusy === 'print'
                  ? <ActivityIndicator color={colors.onBrandPrimary} />
                  : <><Ionicons name="print-outline" size={16} color={colors.onBrandPrimary} />
                      <Text style={[typography.emphasized, { color: colors.onBrandPrimary }]}>{t('appliance.qr_print', { defaultValue: 'Print' })}</Text></>}
              </Pressable>
              <Pressable
                testID="qr-share-btn"
                onPress={onShareQr}
                disabled={!!qrActionBusy || !appliance.qr_token}
                style={({ pressed }) => [
                  styles.qrPrimaryBtn,
                  {
                    backgroundColor: 'transparent',
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.brandPrimary,
                    opacity: pressed || qrActionBusy ? 0.85 : 1,
                  },
                ]}
              >
                {qrActionBusy === 'share'
                  ? <ActivityIndicator color={colors.brandPrimary} />
                  : <><Ionicons name="share-outline" size={16} color={colors.brandPrimary} />
                      <Text style={[typography.emphasized, { color: colors.brandPrimary }]}>{t('appliance.qr_share', { defaultValue: 'Share' })}</Text></>}
              </Pressable>
            </View>

            {/* Save image — standalone, Phase 4.1 (Nov 2026). Writes the QR
                label PNG to the Photo library via expo-media-library.
                Distinct from Share (PDF via native sheet) and Print (airprint). */}
            <Pressable
              testID="qr-save-btn"
              onPress={onSaveQr}
              disabled={!!qrActionBusy || !appliance.qr_token}
              style={({ pressed }) => [
                styles.qrSecondaryBtn,
                { borderColor: colors.divider, opacity: pressed || qrActionBusy ? 0.85 : 1 },
              ]}
            >
              {qrActionBusy === 'save'
                ? <ActivityIndicator color={colors.onSurface} />
                : <><Ionicons name="download-outline" size={16} color={colors.onSurface} />
                    <Text style={[typography.emphasized, { color: colors.onSurface }]}>
                      {t('appliance.qr_save_image', { defaultValue: 'Save image' })}
                    </Text></>}
            </Pressable>

            {/* Secondary: regenerate — de-emphasised text link. */}
            <Pressable
              testID="qr-regen-btn"
              onPress={onRegenerateQr}
              disabled={regenBusy}
              hitSlop={10}
              style={({ pressed }) => ({
                marginTop: spacing.md, alignSelf: 'center',
                opacity: pressed || regenBusy ? 0.65 : 1,
                flexDirection: 'row', alignItems: 'center', gap: 6,
              })}
            >
              {regenBusy
                ? <ActivityIndicator size="small" color={colors.onSurfaceTertiary} />
                : <><Ionicons name="refresh-outline" size={14} color={colors.onSurfaceTertiary} />
                    <Text style={[typography.caption, { color: colors.onSurfaceTertiary, fontWeight: '600' }]}>
                      {t('appliance.qr_regenerate')}
                    </Text></>}
            </Pressable>
          </View>
        </View>
      </Modal>
      {/* AI Vision Enrichment sheet — Phase 4 (Nov 2026).
          Preserves the same appliance id, qr_token, room_id and all task
          / timeline / maintenance history relations. Nothing is persisted
          until the user explicitly taps "Apply selected". */}
      <ApplianceVisionEnrichmentSheet
        visible={visionOpen}
        applianceId={appliance.id}
        // HARDENING PASS 3 (Jun 2026) — A4 fix. Previously the language
        // prop was never passed, so the backend defaulted to "en" and
        // the AI returned EN hints/name_suggestions ("Front-loading
        // washing machine") in an IT UI. Now we forward the active i18n
        // language so AI Vision replies in Italian.
        language={(i18n.language || 'en').split('-')[0].toLowerCase()}
        onClose={() => setVisionOpen(false)}
        onApplied={() => { setVisionOpen(false); load(); }}
      />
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
  qrPrimaryBtn: {
    flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center',
    paddingVertical: 12, borderRadius: radius.md,
  },
  qrSecondaryBtn: {
    marginTop: spacing.sm,
    flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center',
    paddingVertical: 12, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
