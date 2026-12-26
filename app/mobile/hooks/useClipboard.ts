import { useCallback, useState } from 'react';
import { Clipboard, ToastAndroid, Platform } from 'react-native';
import * as ClipboardExpo from 'expo-clipboard';

const CLIPBOARD_CLEAR_MS = 60_000;
let clipboardClearTimer: ReturnType<typeof setTimeout> | null = null;

/** Clears the clipboard after 60s, only if it still holds what we copied. */
function scheduleClipboardClear(copied: string) {
  if (clipboardClearTimer) clearTimeout(clipboardClearTimer);
  clipboardClearTimer = setTimeout(async () => {
    clipboardClearTimer = null;
    try {
      const current = ClipboardExpo.getStringAsync
        ? await ClipboardExpo.getStringAsync()
        : copied;
      if (current === copied) {
        if (ClipboardExpo.setStringAsync) await ClipboardExpo.setStringAsync('');
        else Clipboard.setString('');
      }
    } catch {
      // best effort
    }
  }, CLIPBOARD_CLEAR_MS);
}

interface UseClipboardReturn {
  copied: boolean;
  copy: (text: string, label?: string) => Promise<void>;
}

/**
 * Cross-platform clipboard hook with toast feedback
 */
export function useClipboard(): UseClipboardReturn {
  const [copied, setCopied] = useState(false);

  const showToast = useCallback((message: string) => {
    if (Platform.OS === 'android') {
      ToastAndroid.show(message, ToastAndroid.SHORT);
    }
    // iOS: rely on haptic + visual feedback in UI
  }, []);

  const copy = useCallback(async (text: string, label: string = 'Copied') => {
    try {
      // Use expo-clipboard if available, fallback to RN Clipboard
      if (ClipboardExpo.setStringAsync) {
        await ClipboardExpo.setStringAsync(text);
      } else {
        Clipboard.setString(text);
      }
      
      scheduleClipboardClear(text);
      setCopied(true);
      showToast(`${label} to clipboard`);
      
      // Reset copied state after 2 seconds
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error('Clipboard error:', error);
      showToast('Failed to copy');
    }
  }, [showToast]);

  return { copied, copy };
}