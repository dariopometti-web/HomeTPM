// Cross-platform confirm dialog.
// react-native-web's Alert.alert does not reliably invoke callbacks for
// destructive/cancel actions, so we fall back to window.confirm on web.

import { Alert, Platform } from 'react-native';
import i18n from '@/src/i18n';

export type ConfirmOptions = {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
};

export function confirm(opts: ConfirmOptions): Promise<boolean> {
  const {
    title,
    message,
    confirmText = i18n.t('common.confirm'),
    cancelText = i18n.t('common.cancel'),
    destructive = false,
  } = opts;

  if (Platform.OS === 'web') {
    // window.confirm is synchronous but Promise-wrap it for uniformity.
    // Compose title + message into the single line the browser shows.
    const text = message ? `${title}\n\n${message}` : title;
    // eslint-disable-next-line no-alert
    const ok = typeof window !== 'undefined' && window.confirm ? window.confirm(text) : false;
    return Promise.resolve(ok);
  }

  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: cancelText, style: 'cancel', onPress: () => resolve(false) },
      { text: confirmText, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}
