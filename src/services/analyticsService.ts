import AsyncStorage from '@react-native-async-storage/async-storage';
import { isSupabaseConfigured } from './supabaseClient';
import {
  sanitizeAnalyticsEvent,
  type AnalyticsEventName,
  type AnalyticsProps,
  type SponsorAnalyticsPlacement,
} from '../utils/analyticsSanitizer';

const ANON_DEVICE_ID_KEY = 'tilecraft_analytics_device_id_v1';
const SEEN_BEFORE_KEY = 'tilecraft_analytics_seen_before_v1';

const FLUSH_INTERVAL_MS = 2200;
const MAX_BATCH_SIZE = 12;
const MAX_QUEUE_SIZE = 100;

interface QueuedAnalyticsRow {
  device_id: string;
  session_id: string;
  name: AnalyticsEventName;
  props: AnalyticsProps;
  created_at: string;
}

const LOCAL_PREVIEW_MODE =
  (process.env.EXPO_PUBLIC_ADMIN_API_MODE ?? '').trim().toLowerCase() === 'local';

function generateRandomId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
    }
  } catch {
    // Fallback below
  }
  const randA = Math.random().toString(36).slice(2, 12);
  const randB = Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${randA}${randB}`;
}

const SESSION_ID = generateRandomId('sess');
let cachedDeviceId: string | null = null;
let deviceIdPromise: Promise<string> | null = null;
let queue: QueuedAnalyticsRow[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let lifecycleBound = false;

// Deduplicates sponsor_impression to at most 1 per sponsor per placement per session
const seenSponsorImpressions = new Set<string>();

async function getStorageItem(key: string): Promise<string | null> {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

async function setStorageItem(key: string, value: string): Promise<void> {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
      return;
    }
    await AsyncStorage.setItem(key, value);
  } catch {
    // Fail silently
  }
}

async function getOrCreateAnonymousDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  if (deviceIdPromise) return deviceIdPromise;

  deviceIdPromise = (async () => {
    const existing = await getStorageItem(ANON_DEVICE_ID_KEY);
    if (existing && existing.length >= 8 && existing.length <= 128) {
      cachedDeviceId = existing;
      return existing;
    }
    const created = generateRandomId('dev');
    cachedDeviceId = created;
    await setStorageItem(ANON_DEVICE_ID_KEY, created);
    return created;
  })().finally(() => {
    deviceIdPromise = null;
  });

  return deviceIdPromise;
}

function bindWebLifecycleFlush(): void {
  if (lifecycleBound || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  lifecycleBound = true;
  try {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') {
        flushAnalyticsQueue(true).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', () => {
      flushAnalyticsQueue(true).catch(() => {});
    });
  } catch {
    // Fail silently
  }
}

function getLocalAnalyticsIngestUrl(): string {
  const configured = (process.env.EXPO_PUBLIC_ADMIN_LOCAL_API_URL ?? '').trim();
  if (configured) {
    return `${configured.replace(/\/api\/admin\/?$/, '')}/api/analytics/events`;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/api/analytics/events`;
  }
  return 'http://127.0.0.1:4173/api/analytics/events';
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushAnalyticsQueue(false).catch(() => {});
  }, FLUSH_INTERVAL_MS);
}

/**
 * Sends queued analytics rows off the main interaction path.
 * Always fails silently so analytics can never block, slow, or crash TileCraft.
 */
export async function flushAnalyticsQueue(keepalive = false): Promise<void> {
  if (flushing || queue.length === 0) return;

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.onLine === 'boolean' &&
    !navigator.onLine
  ) {
    return;
  }

  const batch = queue.splice(0, MAX_BATCH_SIZE);
  flushing = true;

  try {
    if (LOCAL_PREVIEW_MODE) {
      await fetch(getLocalAnalyticsIngestUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: batch }),
        keepalive,
      });
      return;
    }

    if (!isSupabaseConfigured()) {
      return;
    }

    const url = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/analytics_events`;
    const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(batch),
      keepalive,
    });
  } catch {
    // Strictly fail silently — never surface analytics errors to players
  } finally {
    flushing = false;
    if (queue.length > 0 && !keepalive) {
      scheduleFlush();
    }
  }
}

/**
 * Enqueues a single privacy-safe analytics event without blocking the caller.
 */
export function trackEvent(
  name: AnalyticsEventName,
  rawProps?: Record<string, unknown>
): void {
  try {
    const sanitized = sanitizeAnalyticsEvent(name, rawProps);
    if (!sanitized) return;

    // Never track admin console traffic
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      if (/^\/admin(\/|$)/i.test(p)) return;
    }

    bindWebLifecycleFlush();

    getOrCreateAnonymousDeviceId()
      .then((deviceId) => {
        if (queue.length >= MAX_QUEUE_SIZE) {
          queue.shift();
        }
        queue.push({
          device_id: deviceId,
          session_id: SESSION_ID,
          name: sanitized.name,
          props: sanitized.props,
          created_at: new Date().toISOString(),
        });

        if (queue.length >= MAX_BATCH_SIZE) {
          if (flushTimer !== null) {
            clearTimeout(flushTimer);
            flushTimer = null;
          }
          flushAnalyticsQueue(false).catch(() => {});
        } else {
          scheduleFlush();
        }
      })
      .catch(() => {});
  } catch {
    // Fail silently
  }
}

/**
 * Tracks `app_open` once per app launch with `first_open` and `install_mode`.
 */
let appOpenTracked = false;
export function trackAppOpen(): void {
  if (appOpenTracked) return;
  appOpenTracked = true;
  try {
    getStorageItem(SEEN_BEFORE_KEY)
      .then(async (seen) => {
        const firstOpen = seen !== '1';
        if (firstOpen) {
          await setStorageItem(SEEN_BEFORE_KEY, '1');
        }
        let installMode: 'browser' | 'installed' = 'browser';
        if (typeof window !== 'undefined') {
          const nav = window.navigator as Navigator & { standalone?: boolean };
          if (
            window.matchMedia?.('(display-mode: standalone)').matches === true ||
            nav.standalone === true
          ) {
            installMode = 'installed';
          }
        }
        trackEvent('app_open', {
          first_open: firstOpen,
          install_mode: installMode,
        });
      })
      .catch(() => {});
  } catch {
    // Fail silently
  }
}

/**
 * Tracks at most ONE `sponsor_impression` per sponsor per placement per session.
 */
export function trackSponsorImpressionOnce(
  sponsorId: string,
  placement: SponsorAnalyticsPlacement
): void {
  try {
    if (!sponsorId) return;
    const dedupeKey = `${sponsorId}:${placement}`;
    if (seenSponsorImpressions.has(dedupeKey)) return;
    seenSponsorImpressions.add(dedupeKey);
    trackEvent('sponsor_impression', {
      sponsor_id: sponsorId,
      placement,
    });
  } catch {
    // Fail silently
  }
}

export function trackSponsorClick(
  sponsorId: string,
  placement: SponsorAnalyticsPlacement
): void {
  try {
    if (!sponsorId) return;
    trackEvent('sponsor_click', {
      sponsor_id: sponsorId,
      placement,
    });
  } catch {
    // Fail silently
  }
}
