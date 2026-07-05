// Small wrapper around expo-image-picker to keep the UI code short.
// Contract:
//   - Returns a base64 data URL (data:image/jpeg;base64,…) or null if canceled/denied.
//   - Never throws — all errors surface as null.
//   - Requests permissions contextually and follows the handle_permissions_contract.

import { Alert, Linking, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import i18n from '@/src/i18n';

type PhotoSource = 'camera' | 'library';

function toDataUrl(base64?: string | null, mime = 'image/jpeg'): string | null {
  if (!base64) return null;
  if (base64.startsWith('data:')) return base64;
  return `data:${mime};base64,${base64}`;
}

async function requestSourcePerm(source: PhotoSource): Promise<{ granted: boolean; canAskAgain: boolean }> {
  if (source === 'camera') {
    const cur = await ImagePicker.getCameraPermissionsAsync();
    if (cur.status === 'granted') return { granted: true, canAskAgain: cur.canAskAgain ?? true };
    if (!(cur.canAskAgain ?? true)) return { granted: false, canAskAgain: false };
    const req = await ImagePicker.requestCameraPermissionsAsync();
    return { granted: req.status === 'granted', canAskAgain: req.canAskAgain ?? false };
  }
  const cur = await ImagePicker.getMediaLibraryPermissionsAsync();
  if (cur.status === 'granted') return { granted: true, canAskAgain: cur.canAskAgain ?? true };
  if (!(cur.canAskAgain ?? true)) return { granted: false, canAskAgain: false };
  const req = await ImagePicker.requestMediaLibraryPermissionsAsync();
  return { granted: req.status === 'granted', canAskAgain: req.canAskAgain ?? false };
}

function offerOpenSettings(source: PhotoSource) {
  const title = source === 'camera' ? i18n.t('photo.camera_denied_title') : i18n.t('photo.library_denied_title');
  const body = source === 'camera' ? i18n.t('photo.camera_denied_body') : i18n.t('photo.library_denied_body');
  Alert.alert(title, body, [
    { text: i18n.t('common.cancel'), style: 'cancel' },
    { text: i18n.t('photo.open_settings'), onPress: () => Linking.openSettings().catch(() => {}) },
  ]);
}

async function launch(source: PhotoSource): Promise<string | null> {
  const perm = await requestSourcePerm(source);
  if (!perm.granted) {
    if (!perm.canAskAgain) offerOpenSettings(source);
    return null;
  }
  try {
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync({
          allowsEditing: false,
          quality: 0.55,
          base64: true,
          exif: false,
          mediaTypes: ['images'],
        })
      : await ImagePicker.launchImageLibraryAsync({
          allowsEditing: false,
          quality: 0.55,
          base64: true,
          exif: false,
          mediaTypes: ['images'],
        });
    if (result.canceled || !result.assets?.length) return null;
    const asset = result.assets[0];
    const dataUrl = toDataUrl(asset.base64, asset.mimeType || 'image/jpeg');
    return dataUrl;
  } catch (e) {
    console.warn('[photo] pick error', e);
    return null;
  }
}

/**
 * Presents a small dialog to choose Camera or Library, then returns a base64 data URL.
 * On web the native Alert with 3 buttons does not resolve callbacks reliably,
 * so we skip the picker and jump straight to the library.
 */
export function pickCompletionPhoto(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return launch('library');
  }
  return new Promise((resolve) => {
    Alert.alert(
      i18n.t('photo.pick_title'),
      i18n.t('photo.pick_body'),
      [
        { text: i18n.t('photo.pick_camera'), onPress: async () => resolve(await launch('camera')) },
        { text: i18n.t('photo.pick_library'), onPress: async () => resolve(await launch('library')) },
        { text: i18n.t('common.cancel'), style: 'cancel', onPress: () => resolve(null) },
      ],
      { cancelable: true, onDismiss: () => resolve(null) },
    );
  });
}
