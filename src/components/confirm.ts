import { Alert, Platform } from 'react-native';

export type ConfirmOptions = {
  title: string;
  message: string;
  confirmLabel: string;
  /** The button that backs out (default "Cancel"). */
  cancelLabel?: string;
  destructive?: boolean;
  dismissible?: boolean;
};

/**
 * Cross-platform confirmation prompt. Uses `Alert.alert` on iOS/Android and
 * the browser-native `window.confirm` on web (since `Alert` is a no-op in
 * react-native-web).
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined' || typeof window.confirm !== 'function') {
      return Promise.resolve(false);
    }
    return Promise.resolve(window.confirm(`${options.title}\n\n${options.message}`));
  }

  return new Promise<boolean>((resolve) => {
    const alertOptions = options.dismissible
      ? {
          cancelable: true,
          onDismiss: () => resolve(false),
        }
      : undefined;
    Alert.alert(options.title, options.message, [
      { text: options.cancelLabel ?? 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      {
        text: options.confirmLabel,
        style: options.destructive ? 'destructive' : 'default',
        onPress: () => resolve(true),
      },
    ], alertOptions);
  });
}

export function notify(title: string, message: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(`${title}\n\n${message}`);
    }
    return Promise.resolve();
  }

  Alert.alert(title, message);
  return Promise.resolve();
}
