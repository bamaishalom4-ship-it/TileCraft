import { Platform } from 'react-native';
import type { BrowserPushPermission } from '../utils/liveRacesWidgetUtils';

const DISMISSED_AT_KEY = 'tilecraft_push_prompt_dismissed_at_v1';

export interface SerializedPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function isIosDevice(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const maxTouchPoints = Number((window.navigator as Navigator & { maxTouchPoints?: number }).maxTouchPoints ?? 0);
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh with multi-touch
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return true;
  return false;
}

export function isStandalonePwa(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    nav.standalone === true
  );
}

export function isIosNotInstalled(): boolean {
  return isIosDevice() && !isStandalonePwa();
}

export function isWebPushSupported(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  return (
    'serviceWorker' in window.navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getBrowserPushPermission(): BrowserPushPermission {
  if (!isWebPushSupported()) return 'unsupported';
  const perm = window.Notification.permission;
  if (perm === 'granted' || perm === 'denied' || perm === 'default') {
    return perm;
  }
  return 'unsupported';
}

export function loadPushPromptDismissedAt(): number | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DISMISSED_AT_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function savePushPromptDismissedAt(tsMs: number = Date.now()): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISMISSED_AT_KEY, String(Math.round(tsMs)));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearPushPromptDismissedAt(): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DISMISSED_AT_KEY);
  } catch {
    // Ignore
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window
    .btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function serializeSubscription(sub: PushSubscription): SerializedPushSubscription | null {
  const endpoint = sub.endpoint;
  const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'));
  const auth = arrayBufferToBase64Url(sub.getKey('auth'));
  if (!endpoint || !p256dh || !auth) return null;
  return { endpoint, p256dh, auth };
}

export async function getExistingBrowserPushSubscription(): Promise<SerializedPushSubscription | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await window.navigator.serviceWorker.getRegistration('/');
    if (!reg || !reg.pushManager) return null;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return null;
    return serializeSubscription(sub);
  } catch {
    return null;
  }
}

/**
 * Requests browser Notification permission (MUST only be called from an explicit user tap)
 * and subscribes via PushManager with the server's public VAPID key.
 */
export async function subscribeBrowserWebPush(vapidPublicKey: string): Promise<{
  permissionResult: 'granted' | 'denied' | 'dismissed';
  subscription: SerializedPushSubscription | null;
  error?: string;
}> {
  if (!isWebPushSupported()) {
    return {
      permissionResult: 'dismissed',
      subscription: null,
      error: 'Push alerts are not supported in this browser.',
    };
  }
  if (!vapidPublicKey || vapidPublicKey.trim().length < 20) {
    return {
      permissionResult: 'dismissed',
      subscription: null,
      error: 'Race alerts are not configured on the server yet.',
    };
  }

  let permission: NotificationPermission;
  try {
    permission =
      window.Notification.permission === 'granted'
        ? 'granted'
        : await window.Notification.requestPermission();
  } catch {
    return {
      permissionResult: 'dismissed',
      subscription: null,
      error: 'Could not request notification permission.',
    };
  }

  if (permission === 'denied') {
    return { permissionResult: 'denied', subscription: null };
  }
  if (permission !== 'granted') {
    return { permissionResult: 'dismissed', subscription: null };
  }

  try {
    let reg = await window.navigator.serviceWorker.getRegistration('/');
    if (!reg) {
      reg = await window.navigator.serviceWorker.register('/sw.js', { scope: '/' });
    }
    const readyReg = await window.navigator.serviceWorker.ready;
    const activeReg = readyReg || reg;

    let sub = await activeReg.pushManager.getSubscription();
    if (!sub) {
      const appServerKey = urlBase64ToUint8Array(vapidPublicKey.trim());
      sub = await activeReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
    }
    const serialized = serializeSubscription(sub);
    if (!serialized) {
      return {
        permissionResult: 'granted',
        subscription: null,
        error: 'Could not read browser push subscription keys.',
      };
    }
    return { permissionResult: 'granted', subscription: serialized };
  } catch {
    return {
      permissionResult: 'granted',
      subscription: null,
      error: 'Could not activate push subscription in this browser.',
    };
  }
}

export async function unsubscribeBrowserWebPush(): Promise<boolean> {
  if (!isWebPushSupported()) return true;
  try {
    const reg = await window.navigator.serviceWorker.getRegistration('/');
    if (!reg || !reg.pushManager) return true;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await sub.unsubscribe();
    }
    return true;
  } catch {
    return false;
  }
}
