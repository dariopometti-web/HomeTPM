/**
 * ApplianceVisionEnrichmentSheet — Phase 4 (Nov 2026, HomeTPM 1.1).
 *
 * Shown from the Appliance Detail "AI Vision" button.
 *
 * Flow:
 *   1. Camera / library picker → base64 JPEG (<= ~9MB decoded)
 *   2. POST /ai-vision/preview   → per-field diff with per-field confidence
 *   3. User toggles per-field acceptance (defaults: fill = ON, conflict = OFF)
 *   4. POST /ai-vision/apply with the whitelist of fields + accept_conflicts
 *   5. onApplied() → parent re-fetches the appliance (keeps id/qr/room/tasks)
 *
 * Guarantees surfaced to the user:
 *   - Vision never deletes/recreates the appliance (same id + QR + Tasks)
 *   - Fields already filled are NEVER overwritten unless the user ACKs
 *   - Preview is read-only; nothing is persisted until "Apply" is tapped
 */
import React, { useCallback, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, Pressable, Image, ActivityIndicator,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as Haptics from 'expo-haptics';

import { useTheme } from '@/src/theme-context';
import { spacing, radius, typography } from '@/src/theme';
import {
  HomeTPM,
  type ApplianceVisionField,
  type ApplianceVisionPreview,
  type ApplianceVisionFieldDiff,
} from '@/src/api';

type Props = {
  visible: boolean;
  applianceId: string;
  language?: string;
  onClose: () => void;
  onApplied: () => void;
};

type Stage = 'picker' | 'analyzing' | 'preview' | 'applying' | 'done';

export default function ApplianceVisionEnrichmentSheet({ visible, applianceId, language, onClose, onApplied }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [stage, setStage] = useState<Stage>('picker');
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [preview, setPreview] = useState<ApplianceVisionPreview | null>(null);
  const [checked, setChecked] = useState<Record<ApplianceVisionField, boolean>>({
    brand: false, model: false, category_key: false, name: false,
  });
  const [accepted, setAccepted] = useState<Record<ApplianceVisionField, boolean>>({
    brand: false, model: false, category_key: false, name: false,
  });
  const [error, setError] = useState<string | null>(null);

  const reset = useCallback(() => {
    setStage('picker'); setImageUri(null); setPreview(null); setError(null);
    setChecked({ brand: false, model: false, category_key: false, name: false });
    setAccepted({ brand: false, model: false, category_key: false, name: false });
  }, []);

  const doClose = useCallback(() => { reset(); onClose(); }, [reset, onClose]);

  // ---- Image acquisition --------------------------------------------
  const pickImage = useCallback(async (source: 'camera' | 'library') => {
    setError(null);
    try {
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          setError(t('appliance.vision.permission_camera', { defaultValue: 'Camera permission is required.' }));
          return;
        }
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          setError(t('appliance.vision.permission_library', { defaultValue: 'Photo library permission is required.' }));
          return;
        }
      }
      const res = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ quality: 0.85, allowsEditing: false })
        : await ImagePicker.launchImageLibraryAsync({ quality: 0.85, allowsEditing: false, mediaTypes: ImagePicker.MediaTypeOptions.Images });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      // Normalise iPhone HEIC → JPEG and cap longest side at 1600 px.
      const manip = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: 1600 } }],
        { compress: 0.82, format: ImageManipulator.SaveFormat.JPEG, base64: true },
      );
      setImageUri(manip.uri);
      await runPreview(manip.base64 || '');
    } catch (e: any) {
      setError(String(e?.message || e));
    }
  }, [t]);

  // ---- Preview call -------------------------------------------------
  const runPreview = useCallback(async (base64: string) => {
    if (!base64) return;
    setStage('analyzing');
    try {
      const res = await HomeTPM.applianceVisionPreview(applianceId, base64, language);
      setPreview(res);
      // Default-select: fill actions ON, conflict actions OFF, match/skip hidden.
      const nextChecked: any = { brand: false, model: false, category_key: false, name: false };
      (['brand', 'model', 'category_key', 'name'] as ApplianceVisionField[]).forEach((k) => {
        const diff = res.fields?.[k];
        if (!diff) return;
        if (diff.action === 'fill') nextChecked[k] = true;
        if (diff.action === 'fill_low_confidence') nextChecked[k] = false;
      });
      setChecked(nextChecked);
      setStage('preview');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      const code = e?.response?.data?.detail;
      if (code === 'image_format_heic') setError(t('appliance.vision.err_heic', { defaultValue: 'Format not supported. Please re-save as JPEG.' }));
      else if (code === 'image_too_large') setError(t('appliance.vision.err_too_large', { defaultValue: 'Image too large.' }));
      else if (code === 'ai_disabled' || code === 'ai_temporarily_unavailable') setError(t('appliance.vision.err_unavailable', { defaultValue: 'AI Vision is temporarily unavailable.' }));
      else setError(t('appliance.vision.err_generic', { defaultValue: 'Could not analyse the image.' }));
      setStage('picker');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  }, [applianceId, language, t]);

  // ---- Apply --------------------------------------------------------
  const canApply = useMemo(() => {
    if (!preview) return false;
    return (['brand', 'model', 'category_key', 'name'] as ApplianceVisionField[]).some((k) => {
      if (!checked[k]) return false;
      const diff = preview.fields?.[k];
      if (!diff) return false;
      // For conflicts the user must also check the "accept override" switch.
      if (diff.action === 'conflict' || diff.action === 'conflict_low_confidence') return accepted[k];
      return diff.action === 'fill' || diff.action === 'fill_low_confidence';
    });
  }, [preview, checked, accepted]);

  const doApply = useCallback(async () => {
    if (!preview || !canApply) return;
    setStage('applying');
    try {
      const fields: Partial<Record<ApplianceVisionField, string>> = {};
      const accept_conflicts: ApplianceVisionField[] = [];
      (['brand', 'model', 'category_key', 'name'] as ApplianceVisionField[]).forEach((k) => {
        const d = preview.fields?.[k];
        if (!d || !checked[k]) return;
        if ((d.action === 'conflict' || d.action === 'conflict_low_confidence') && !accepted[k]) return;
        if (d.detected_value) {
          fields[k] = d.detected_value;
          if (d.action === 'conflict' || d.action === 'conflict_low_confidence') accept_conflicts.push(k);
        }
      });
      const res = await HomeTPM.applianceVisionApply(applianceId, fields, accept_conflicts);
      if (!res.applied) {
        setError(t('appliance.vision.err_nothing_applied', { defaultValue: 'Nothing was applied.' }));
        setStage('preview');
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setStage('done');
      onApplied();
    } catch (e: any) {
      setError(String(e?.message || e));
      setStage('preview');
    }
  }, [preview, canApply, checked, accepted, applianceId, onApplied, t]);

  // ---- Render -------------------------------------------------------
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={doClose}>
      <Pressable style={styles.backdrop} onPress={doClose} />
      <View style={[styles.sheet, { backgroundColor: colors.surface }]} testID="appliance-vision-sheet">
        <View style={styles.handle} />
        <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
          <View style={{ paddingHorizontal: spacing.xl }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
              {t('appliance.vision.title', { defaultValue: 'AI Vision' })}
            </Text>
            <Text style={[typography.title, { color: colors.onSurface, marginTop: 4 }]}>
              {t('appliance.vision.subtitle', { defaultValue: 'Snap the label — I\u2019ll fill in what I recognise.' })}
            </Text>
            <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: 4 }]}>
              {t('appliance.vision.hint_safety', { defaultValue: 'Nothing is saved until you confirm. Existing values are never overwritten without your explicit approval.' })}
            </Text>
          </View>

          {error && (
            <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.md }}>
              <View style={[styles.errorBox, { borderColor: colors.error }]}>
                <Ionicons name="alert-circle-outline" size={16} color={colors.error} />
                <Text style={[typography.body, { color: colors.error, marginLeft: 8, flex: 1 }]}>{error}</Text>
              </View>
            </View>
          )}

          {stage === 'picker' && (
            <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg, gap: spacing.sm }}>
              <ActionButton
                icon="camera-outline"
                label={t('appliance.vision.take_photo', { defaultValue: 'Take a photo' })}
                variant="primary"
                onPress={() => pickImage('camera')}
                testID="vision-camera"
              />
              <ActionButton
                icon="image-outline"
                label={t('appliance.vision.pick_library', { defaultValue: 'Choose from library' })}
                variant="secondary"
                onPress={() => pickImage('library')}
                testID="vision-library"
              />
            </View>
          )}

          {stage === 'analyzing' && (
            <View style={{ padding: spacing.xl, alignItems: 'center', gap: spacing.md }}>
              {imageUri && <Image source={{ uri: imageUri }} style={styles.thumb} />}
              <ActivityIndicator color={colors.brandPrimary} />
              <Text style={[typography.body, { color: colors.onSurfaceSecondary }]}>
                {t('appliance.vision.analyzing', { defaultValue: 'Analysing the image\u2026' })}
              </Text>
            </View>
          )}

          {stage === 'preview' && preview && (
            <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
              {imageUri && <Image source={{ uri: imageUri }} style={[styles.thumb, { alignSelf: 'center', marginBottom: spacing.md }]} />}
              {(['name', 'brand', 'model', 'category_key'] as ApplianceVisionField[]).map((k) => {
                const d = preview.fields?.[k];
                if (!d || d.action === 'skip') return null;
                return (
                  <DiffRow
                    key={k}
                    field={k}
                    diff={d}
                    checked={!!checked[k]}
                    accepted={!!accepted[k]}
                    onToggleChecked={() => {
                      Haptics.selectionAsync();
                      setChecked((prev) => ({ ...prev, [k]: !prev[k] }));
                    }}
                    onToggleAccepted={() => {
                      Haptics.selectionAsync();
                      setAccepted((prev) => ({ ...prev, [k]: !prev[k] }));
                    }}
                  />
                );
              })}
              {preview.hints?.length > 0 && (
                <View style={{ marginTop: spacing.md }}>
                  {preview.hints.slice(0, 3).map((h, i) => (
                    <View key={i} style={styles.hintRow}>
                      <Ionicons name="bulb-outline" size={14} color={colors.onSurfaceTertiary} />
                      <Text style={[typography.caption, { color: colors.onSurfaceSecondary, marginLeft: 6, flex: 1 }]}>{h}</Text>
                    </View>
                  ))}
                </View>
              )}
              <View style={styles.preserveNote}>
                <Ionicons name="shield-checkmark-outline" size={14} color={colors.brandPrimary} />
                <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginLeft: 6 }]}>
                  {t('appliance.vision.preserve_note', { defaultValue: 'Keeps QR, room, tasks and history.' })}
                </Text>
              </View>
              <View style={{ marginTop: spacing.lg, gap: spacing.sm }}>
                <ActionButton
                  icon="checkmark-circle-outline"
                  label={t('appliance.vision.apply', { defaultValue: 'Apply selected' })}
                  variant="primary"
                  onPress={doApply}
                  disabled={!canApply}
                  testID="vision-apply-btn"
                />
                <ActionButton
                  icon="refresh-outline"
                  label={t('appliance.vision.retake', { defaultValue: 'Retake' })}
                  variant="ghost"
                  onPress={() => { setPreview(null); setStage('picker'); setImageUri(null); }}
                  testID="vision-retake-btn"
                />
              </View>
            </View>
          )}

          {stage === 'applying' && (
            <View style={{ padding: spacing.xl, alignItems: 'center', gap: spacing.md }}>
              <ActivityIndicator color={colors.brandPrimary} />
            </View>
          )}

          {stage === 'done' && (
            <View style={{ padding: spacing.xl, alignItems: 'center', gap: spacing.md }}>
              <Ionicons name="checkmark-circle" size={48} color={colors.brandPrimary} />
              <Text style={[typography.title, { color: colors.onSurface, textAlign: 'center' }]}>
                {t('appliance.vision.done_title', { defaultValue: 'Updated' })}
              </Text>
              <Text style={[typography.body, { color: colors.onSurfaceSecondary, textAlign: 'center' }]}>
                {t('appliance.vision.done_body', { defaultValue: 'Same appliance, with better data.' })}
              </Text>
              <ActionButton
                icon="close-outline"
                label={t('common.close', { defaultValue: 'Close' })}
                variant="primary"
                onPress={doClose}
                testID="vision-close-btn"
              />
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

// ---- Diff row --------------------------------------------------------
function DiffRow({
  field, diff, checked, accepted, onToggleChecked, onToggleAccepted,
}: {
  field: ApplianceVisionField; diff: ApplianceVisionFieldDiff;
  checked: boolean; accepted: boolean;
  onToggleChecked: () => void; onToggleAccepted: () => void;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const isConflict = diff.action === 'conflict' || diff.action === 'conflict_low_confidence';
  const isLowConf = diff.action === 'fill_low_confidence' || diff.action === 'conflict_low_confidence';
  const label = {
    name: t('appliance.vision.field.name', { defaultValue: 'Display name' }),
    brand: t('appliance.vision.field.brand', { defaultValue: 'Brand' }),
    model: t('appliance.vision.field.model', { defaultValue: 'Model' }),
    category_key: t('appliance.vision.field.category', { defaultValue: 'Category' }),
  }[field];
  // HARDENING PASS 3 (Jun 2026) — A4 structural leak-guard.
  // When the field is a canonical identifier (`category_key`) we must
  // translate the raw value through the appliance.categories i18n table
  // before rendering, otherwise the user sees raw EN keys like "washer"
  // in an Italian UI. For brand/model/name we keep the value as-is
  // (brand/model are proper nouns, name is user-facing already).
  const renderValue = (raw: any): string => {
    if (!raw) return '';
    const s = String(raw);
    if (field === 'category_key') {
      const translated = t(`appliance.categories.${s}`, { defaultValue: '' });
      return translated || s;
    }
    return s;
  };
  return (
    <View style={[styles.diffCard, { borderColor: isConflict ? (colors.warning || '#E89C3E') : colors.divider }]}>
      <Pressable onPress={onToggleChecked} style={styles.diffHeader} testID={`vision-row-${field}`}>
        <View style={[styles.checkbox, { borderColor: colors.brandPrimary, backgroundColor: checked ? colors.brandPrimary : 'transparent' }]}>
          {checked && <Ionicons name="checkmark" size={14} color={colors.onBrandPrimary} />}
        </View>
        <Text style={[typography.subtitle, { color: colors.onSurface, marginLeft: 10, flex: 1 }]}>{label}</Text>
        {isLowConf && (
          <View style={[styles.tag, { backgroundColor: (colors.warning || '#E89C3E') + '22' }]}>
            <Text style={{ fontSize: 10, fontWeight: '700', color: colors.warning || '#E89C3E' }}>
              {t('appliance.vision.low_confidence', { defaultValue: 'LOW CONFIDENCE' })}
            </Text>
          </View>
        )}
      </Pressable>
      <View style={{ marginTop: 10 }}>
        {diff.existing_value && (
          <View style={styles.valueRow}>
            <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>
              {t('appliance.vision.current', { defaultValue: 'Current' })}
            </Text>
            <Text style={[typography.body, { color: colors.onSurface, flexShrink: 1 }]} numberOfLines={1}>
              {renderValue(diff.existing_value)}
            </Text>
          </View>
        )}
        <View style={styles.valueRow}>
          <Text style={[typography.caption, { color: colors.brandPrimary }]}>
            {t('appliance.vision.detected', { defaultValue: 'Detected' })}
          </Text>
          <Text style={[typography.body, { color: colors.onSurface, flexShrink: 1 }]} numberOfLines={1}>
            {renderValue(diff.detected_value)}
          </Text>
        </View>
      </View>
      {isConflict && (
        <Pressable
          onPress={onToggleAccepted}
          style={[styles.conflictAck, { backgroundColor: (colors.warning || '#E89C3E') + '14', borderColor: (colors.warning || '#E89C3E') + '55' }]}
          testID={`vision-conflict-ack-${field}`}
        >
          <View style={[styles.checkbox, { borderColor: colors.warning || '#E89C3E', backgroundColor: accepted ? (colors.warning || '#E89C3E') : 'transparent' }]}>
            {accepted && <Ionicons name="checkmark" size={14} color="#FFFFFF" />}
          </View>
          <Text style={[typography.caption, { color: colors.onSurfaceSecondary, marginLeft: 10, flex: 1 }]}>
            {t('appliance.vision.ack_conflict', { defaultValue: 'I confirm I want to replace the current value with the detected one.' })}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function ActionButton({
  icon, label, onPress, variant, disabled, testID,
}: {
  icon: keyof typeof import('@expo/vector-icons').Ionicons.glyphMap;
  label: string; onPress: () => void;
  variant: 'primary' | 'secondary' | 'ghost'; disabled?: boolean; testID?: string;
}) {
  const { colors } = useTheme();
  const bg = variant === 'primary' ? colors.brandPrimary : variant === 'secondary' ? colors.surfaceSecondary : 'transparent';
  const fg = variant === 'primary' ? colors.onBrandPrimary : variant === 'secondary' ? colors.onSurface : colors.onSurfaceSecondary;
  const border = variant === 'secondary' ? colors.divider : 'transparent';
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.btn, { backgroundColor: bg, borderColor: border, opacity: pressed || disabled ? 0.6 : 1 }]}
      testID={testID}
    >
      <Ionicons name={icon} size={18} color={fg} />
      <Text style={{ color: fg, fontWeight: '600', marginLeft: 8 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg,
    paddingTop: 10, maxHeight: '92%',
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#D0D0D0', marginBottom: 10 },
  btn: {
    minHeight: 48, borderWidth: 1, borderRadius: radius.md,
    paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
  },
  errorBox: { flexDirection: 'row', alignItems: 'flex-start', padding: 12, borderWidth: 1, borderRadius: radius.md },
  thumb: { width: 140, height: 140, borderRadius: radius.md },
  diffCard: { borderWidth: 1, borderRadius: radius.md, padding: 14, marginBottom: 10 },
  diffHeader: { flexDirection: 'row', alignItems: 'center' },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  valueRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  conflictAck: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.md, padding: 10, marginTop: 10 },
  hintRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 4 },
  preserveNote: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
});
