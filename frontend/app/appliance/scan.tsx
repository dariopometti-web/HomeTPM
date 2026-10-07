import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator, Alert, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { CameraView, useCameraPermissions, BarcodeScanningResult } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as Linking from 'expo-linking';
import * as ImageManipulator from 'expo-image-manipulator';

import { spacing, radius, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, VisionApplianceResult } from '@/src/api';
import { useSubscription } from '@/src/subscription-context';

// Two scanning modes on a single screen — a segmented control at the top
// lets the user flip between "Snap a photo" (AI Vision) and "Scan barcode"
// (QR/UPC/EAN via expo-camera's built-in scanner). Both funnels feed the
// same "new appliance" form pre-filled with what the AI returned.
//
// PREMIUM GATE: AI Vision is a HomeTPM Premium feature. Free users that
// deep-link into this screen are redirected to the paywall immediately —
// no camera stream is opened and NO Claude call is made.

type Mode = 'photo' | 'barcode';

export default function ApplianceScanScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { isPremium, status } = useSubscription();
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<Mode>('photo');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VisionApplianceResult | null>(null);
  const [flashOn, setFlashOn] = useState(false);
  const cameraRef = useRef<CameraView>(null);
  const barcodeCooldownRef = useRef(0);

  // Hard-gate: send free users to the paywall before we even mount the
  // camera. IMPORTANT: wait until subscription context has ACTUALLY loaded
  // (`status !== null`) — otherwise premium users get bounced to /premium
  // on cold mount because `isPremium` defaults to `false` while loading.
  useEffect(() => {
    if (status !== null && !isPremium) {
      router.replace('/premium');
    }
  }, [status, isPremium, router]);

  // Ask for camera permission the first time the screen mounts.
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) {
      requestPermission();
    }
  }, [permission, requestPermission]);

  const handleCapture = useCallback(async () => {
    if (!cameraRef.current || busy) return;
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setBusy(true);
      // We deliberately capture WITHOUT base64 here: iPhones may return HEIC
      // when `skipProcessing:true` is used, which Claude cannot process
      // ("Could not process image"). Instead we grab the file URI and then
      // re-encode to JPEG via ImageManipulator — guaranteed compatible.
      const photo = await cameraRef.current.takePictureAsync({
        base64: false,
        quality: 0.85,
        skipProcessing: false,
      });
      if (!photo?.uri) throw new Error('capture_failed');
      const jpeg = await toJpegBase64(photo.uri);
      const res = await HomeTPM.aiVisionAnalyzeAppliance(jpeg, i18n.language);
      setResult(res);
      if (!res.detected) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (e: any) {
      Alert.alert(t('scan.error_title'), friendlyVisionError(e, t));
    } finally {
      setBusy(false);
    }
  }, [busy, i18n.language, t]);

  const handleBarcode = useCallback(async (data: BarcodeScanningResult) => {
    // expo-camera fires the callback continuously — throttle to 1 scan / 3s.
    const now = Date.now();
    if (busy || now - barcodeCooldownRef.current < 3000) return;
    barcodeCooldownRef.current = now;
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setBusy(true);
      const res = await HomeTPM.aiVisionLookupBarcode(data.data, data.type, i18n.language);
      setResult(res);
      Haptics.notificationAsync(res.detected
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Warning);
    } catch (e: any) {
      Alert.alert(t('scan.error_title'), friendlyVisionError(e, t));
    } finally {
      setBusy(false);
    }
  }, [busy, i18n.language, t]);

  const handlePickFromGallery = useCallback(async () => {
    if (busy) return;
    try {
      Haptics.selectionAsync();
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t('scan.gallery_denied_title'), t('scan.gallery_denied_body'));
        return;
      }
      const pick = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        // No base64 here: iPhone gallery images can be HEIC. We re-encode
        // to JPEG explicitly so Claude's Vision API never sees HEIC.
        base64: false,
        quality: 1,
        allowsEditing: false,
      });
      if (pick.canceled || !pick.assets?.[0]?.uri) return;
      setBusy(true);
      const jpeg = await toJpegBase64(pick.assets[0].uri);
      const res = await HomeTPM.aiVisionAnalyzeAppliance(jpeg, i18n.language);
      setResult(res);
    } catch (e: any) {
      Alert.alert(t('scan.error_title'), friendlyVisionError(e, t));
    } finally {
      setBusy(false);
    }
  }, [busy, i18n.language, t]);

  const useResult = useCallback(() => {
    if (!result) return;
    // Prefill the create-appliance form via query params.
    router.replace({
      pathname: '/new-appliance',
      params: {
        name: result.name_suggestion || '',
        category: result.category || '',
        brand: result.brand || '',
        model: result.model || '',
        from_ai: '1',
      },
    });
  }, [result, router]);

  // ---- Permission gate ----------------------------------------------
  if (permission && !permission.granted && !permission.canAskAgain) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface }}>
        <Stack.Screen options={{ headerShown: false }} />
        <SafeAreaView edges={['top']}>
          <Pressable onPress={() => router.back()} style={styles.headerBtn}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
        </SafeAreaView>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.xl }}>
          <Ionicons name="camera-outline" size={48} color={colors.onSurfaceTertiary} />
          <Text style={{ color: colors.onSurface, fontSize: 18, fontWeight: '700', marginTop: spacing.md, textAlign: 'center' }}>
            {t('scan.perm_denied_title')}
          </Text>
          <Text style={{ color: colors.onSurfaceSecondary, fontSize: 14, marginTop: 8, textAlign: 'center', lineHeight: 20 }}>
            {t('scan.perm_denied_body')}
          </Text>
          <Pressable
            onPress={() => Linking.openSettings()}
            style={[styles.primaryBtn, { backgroundColor: colors.brandPrimary, marginTop: spacing.xl }]}
          >
            <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>{t('scan.open_settings')}</Text>
          </Pressable>
          <Pressable onPress={handlePickFromGallery} style={{ padding: spacing.md, marginTop: spacing.sm }}>
            <Text style={{ color: colors.brandPrimary, fontWeight: '600' }}>{t('scan.use_gallery')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Camera preview */}
      {permission?.granted && (
        <CameraView
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={flashOn}
          barcodeScannerSettings={mode === 'barcode' ? {
            barcodeTypes: ['qr', 'ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'code93', 'itf14', 'pdf417', 'datamatrix'],
          } : undefined}
          onBarcodeScanned={mode === 'barcode' ? handleBarcode : undefined}
        />
      )}

      {/* Dimmed overlay + reticle */}
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <View style={styles.dimTop} />
        <View style={styles.reticleRow}>
          <View style={styles.dimSide} />
          <View style={[styles.reticle, mode === 'barcode' && styles.reticleBarcode]}>
            <View style={[styles.corner, styles.tl]} />
            <View style={[styles.corner, styles.tr]} />
            <View style={[styles.corner, styles.bl]} />
            <View style={[styles.corner, styles.br]} />
          </View>
          <View style={styles.dimSide} />
        </View>
        <View style={styles.dimBottom} />
      </View>

      {/* Top bar */}
      <SafeAreaView edges={['top']}>
        <View style={styles.topBar}>
          <Pressable testID="scan-close" onPress={() => router.back()} style={styles.roundBtn}>
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
          <View style={styles.segmented}>
            <SegmentBtn active={mode === 'photo'} onPress={() => setMode('photo')} label={t('scan.mode_photo')} icon="camera-outline" />
            <SegmentBtn active={mode === 'barcode'} onPress={() => setMode('barcode')} label={t('scan.mode_barcode')} icon="barcode-outline" />
          </View>
          <Pressable
            testID="scan-flash"
            onPress={() => { Haptics.selectionAsync(); setFlashOn(v => !v); }}
            style={[styles.roundBtn, flashOn && { backgroundColor: '#FFCC0022' }]}
          >
            <Ionicons name={flashOn ? 'flash' : 'flash-off'} size={20} color={flashOn ? '#FFCC00' : '#fff'} />
          </Pressable>
        </View>
      </SafeAreaView>

      {/* Hint centered under reticle */}
      <View style={styles.hintWrap} pointerEvents="none">
        <Text style={styles.hintText}>
          {mode === 'photo' ? t('scan.hint_photo') : t('scan.hint_barcode')}
        </Text>
      </View>

      {/* Bottom controls — ergonomic shutter position (polish v12.3).
          Previously the bottom SafeAreaView lived in the normal
          vertical flow directly after the top bar, which on iPhone
          collapsed the shutter against the "Foto / Codice" selector
          instead of parking it under the thumb. We now anchor the
          dock to the physical bottom of the screen via absolute
          positioning while keeping SafeAreaView ownership of the
          Home Indicator inset (edges=['bottom']). The shutter design,
          size, touch target and capture logic are unchanged. */}
      <SafeAreaView edges={['bottom']} style={styles.bottomDock}>
        <View style={styles.bottomBar}>
          <Pressable
            testID="scan-gallery"
            onPress={handlePickFromGallery}
            style={styles.roundBtnLg}
            disabled={busy}
          >
            <Ionicons name="images-outline" size={26} color="#fff" />
          </Pressable>

          {mode === 'photo' ? (
            <Pressable
              testID="scan-shutter"
              onPress={handleCapture}
              disabled={busy}
              style={styles.shutterOuter}
            >
              <View style={styles.shutterInner} />
            </Pressable>
          ) : (
            <View style={styles.shutterOuter}>
              {busy ? <ActivityIndicator size="large" color="#fff" /> : <Ionicons name="barcode" size={44} color="#fff" />}
            </View>
          )}

          <View style={styles.roundBtnLg} />
        </View>
      </SafeAreaView>

      {/* Result sheet (slides up) */}
      {result && (
        <View style={styles.resultSheetWrap}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setResult(null)} />
          <View style={[styles.resultSheet, { backgroundColor: colors.surface }]}>
            <View style={styles.grabber} />
            <ScrollView contentContainerStyle={{ padding: spacing.xl }}>
              {result.detected ? (
                <>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                    <View style={[styles.badgeCircle, { backgroundColor: colors.brandPrimary + '18' }]}>
                      <Ionicons name="sparkles" size={22} color={colors.brandPrimary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.brandPrimary, fontSize: 11, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' }}>
                        {t('scan.detected')} · {Math.round(result.confidence * 100)}%
                      </Text>
                      <Text style={{ color: colors.onSurface, fontSize: 20, fontWeight: '800', marginTop: 2 }}>
                        {result.name_suggestion || result.brand || t('scan.appliance_generic')}
                      </Text>
                    </View>
                  </View>

                  <View style={{ marginTop: spacing.lg, gap: spacing.sm }}>
                    <Row
                      c={colors}
                      label={t('appliance.category')}
                      // HARDENING PASS 3 (Jun 2026) — A4 fix. Translate raw
                      // canonical category key (e.g. "washer") to the
                      // user's locale so AI Vision never shows raw EN
                      // slugs on the confirmation card.
                      value={t(`appliance.categories.${result.category}`, { defaultValue: result.category }) as string}
                    />
                    {!!result.brand && <Row c={colors} label={t('appliance.brand')} value={result.brand} />}
                    {!!result.model && <Row c={colors} label={t('appliance.model')} value={result.model} />}
                  </View>

                  {result.hints.length > 0 && (
                    <View style={{ marginTop: spacing.lg, backgroundColor: colors.surfaceSecondary, borderRadius: radius.md, padding: spacing.md }}>
                      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 6 }}>
                        {t('scan.hints')}
                      </Text>
                      {result.hints.map((h, i) => (
                        <Text key={i} style={{ color: colors.onSurfaceSecondary, fontSize: 13, lineHeight: 19 }}>• {h}</Text>
                      ))}
                    </View>
                  )}

                  <Pressable
                    testID="scan-use-result"
                    onPress={useResult}
                    style={[styles.primaryBtn, { backgroundColor: colors.brandPrimary, marginTop: spacing.xl }]}
                  >
                    <Ionicons name="checkmark-circle" size={20} color={colors.onBrandPrimary} />
                    <Text style={{ color: colors.onBrandPrimary, fontWeight: '800', marginLeft: 8 }}>{t('scan.use_result')}</Text>
                  </Pressable>
                  <Pressable onPress={() => setResult(null)} style={{ alignItems: 'center', padding: spacing.md }}>
                    <Text style={{ color: colors.onSurfaceSecondary, fontWeight: '600' }}>{t('scan.retry')}</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <View style={{ alignItems: 'center', padding: spacing.md }}>
                    <View style={[styles.badgeCircle, { backgroundColor: '#FF950018' }]}>
                      <Ionicons name="help-circle-outline" size={28} color="#FF9500" />
                    </View>
                    <Text style={{ color: colors.onSurface, fontSize: 18, fontWeight: '700', marginTop: spacing.md, textAlign: 'center' }}>
                      {t('scan.not_detected_title')}
                    </Text>
                    <Text style={{ color: colors.onSurfaceSecondary, fontSize: 14, marginTop: 6, textAlign: 'center', lineHeight: 20 }}>
                      {t('scan.not_detected_body')}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setResult(null)}
                    style={[styles.primaryBtn, { backgroundColor: colors.brandPrimary, marginTop: spacing.md }]}
                  >
                    <Text style={{ color: colors.onBrandPrimary, fontWeight: '800' }}>{t('scan.retry')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => router.replace('/new-appliance')}
                    style={{ alignItems: 'center', padding: spacing.md }}
                  >
                    <Text style={{ color: colors.onSurfaceSecondary, fontWeight: '600' }}>{t('scan.manual_entry')}</Text>
                  </Pressable>
                </>
              )}
            </ScrollView>
          </View>
        </View>
      )}

      {/* Analyzing overlay */}
      {busy && !result && (
        <View style={styles.busyWrap} pointerEvents="none">
          <View style={styles.busyCard}>
            <ActivityIndicator size="large" color="#fff" />
            <Text style={{ color: '#fff', fontSize: 14, fontWeight: '600', marginTop: 12 }}>
              {t('scan.analyzing')}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}

function SegmentBtn({ active, onPress, label, icon }: { active: boolean; onPress: () => void; label: string; icon: keyof typeof Ionicons.glyphMap }) {
  return (
    <Pressable onPress={onPress} style={[styles.segItem, active && styles.segItemActive]}>
      <Ionicons name={icon} size={14} color={active ? '#000' : '#fff'} />
      <Text style={{ color: active ? '#000' : '#fff', fontSize: 12, fontWeight: '700', marginLeft: 4 }}>{label}</Text>
    </Pressable>
  );
}

function Row({ c, label, value }: { c: any; label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, borderBottomColor: 'rgba(0,0,0,0.06)', borderBottomWidth: StyleSheet.hairlineWidth }}>
      <Text style={{ color: c.onSurfaceTertiary, fontSize: 12, fontWeight: '600' }}>{label}</Text>
      <Text style={{ color: c.onSurface, fontSize: 14, fontWeight: '600', maxWidth: '70%' }} numberOfLines={2}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headerBtn: { padding: spacing.lg },
  topBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm,
  },
  roundBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  roundBtnLg: { width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  segmented: { flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 999, padding: 3 },
  segItem: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  segItemActive: { backgroundColor: '#fff' },

  dimTop: { position: 'absolute', top: 0, left: 0, right: 0, height: 130, backgroundColor: 'rgba(0,0,0,0.55)' },
  dimBottom: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 200, backgroundColor: 'rgba(0,0,0,0.55)' },
  reticleRow: { flexDirection: 'row', flex: 1, alignItems: 'center' },
  dimSide: { flex: 1, height: '100%', backgroundColor: 'rgba(0,0,0,0.55)' },
  reticle: { width: 300, height: 300, position: 'relative' },
  reticleBarcode: { height: 180 },
  corner: { position: 'absolute', width: 30, height: 30, borderColor: '#fff', borderRadius: 4 },
  tl: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3 },
  tr: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3 },
  br: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3 },

  hintWrap: { position: 'absolute', top: '55%', left: 0, right: 0, alignItems: 'center' },
  hintText: { color: '#fff', fontSize: 13, fontWeight: '600', textAlign: 'center', paddingHorizontal: spacing.xl, textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 4 },

  bottomBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around',
    paddingHorizontal: spacing.xl, paddingBottom: spacing.lg, paddingTop: spacing.md,
  },
  // Anchors the shutter dock to the physical bottom edge regardless of
  // the top-bar height. SafeAreaView edges=['bottom'] keeps the shutter
  // clear of the iPhone Home Indicator.
  bottomDock: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
  },
  shutterOuter: { width: 80, height: 80, borderRadius: 40, borderWidth: 5, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 62, height: 62, borderRadius: 31, backgroundColor: '#fff' },

  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 999 },

  resultSheetWrap: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  resultSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '80%', ...elevation.card },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(0,0,0,0.15)', marginTop: 8 },
  badgeCircle: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },

  busyWrap: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', alignItems: 'center' },
  busyCard: { backgroundColor: 'rgba(0,0,0,0.8)', borderRadius: radius.md, padding: spacing.xl, alignItems: 'center', minWidth: 200 },
});

// ---------------------------------------------------------------------
// Image pipeline helpers
// ---------------------------------------------------------------------
// Claude / Anthropic Vision accepts ONLY image/jpeg, png, gif, webp.
// iPhone captures and library images can be HEIC/HEIF which the API
// rejects with "Could not process image". We normalise every image to
// JPEG here, resizing to max 2048px so payloads stay <2MB.
async function toJpegBase64(uri: string): Promise<string> {
  const result = await ImageManipulator.manipulateAsync(
    uri,
    [{ resize: { width: 2048 } }],
    { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG, base64: true },
  );
  if (!result.base64) throw new Error('image_encode_failed');
  return result.base64;
}

// Map backend / axios errors to a short user-friendly message. Never expose
// LiteLLM / Anthropic raw errors — the tech detail stays in server logs.
function friendlyVisionError(e: any, t: (k: string, o?: any) => string): string {
  const raw = e?.response?.data?.detail;
  const detail = typeof raw === 'string' ? raw : String(raw?.code || '');
  const status = e?.response?.status;
  if (detail === 'image_too_large' || status === 413) {
    return t('scan.error_too_large', { defaultValue: 'Image too large. Try a smaller photo.' });
  }
  // 429 quota_exceeded → personal HomeTPM quota (Free 10 / Premium 300).
  if (status === 429 && detail === 'quota_exceeded') {
    return t('ai_quota.exhausted_body', { date: '' });
  }
  // 503 ai_temporarily_unavailable → provider budget out / kill switch.
  // Never surface "personal quota exceeded" wording.
  if (status === 503 && detail === 'ai_temporarily_unavailable') {
    return t('ai_quota.temporarily_unavailable');
  }
  if (status === 504 || detail === 'ai_timeout') {
    return t('scan.error_timeout', { defaultValue: 'The AI is taking too long. Please try again.' });
  }
  return t('scan.error_generic', { defaultValue: "Couldn't recognise the appliance. Try another angle or better lighting." });
}
