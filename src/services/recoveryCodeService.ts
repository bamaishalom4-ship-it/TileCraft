import { Platform } from 'react-native';
import type { DuelHistoryEntry } from '../types/onlineDuel';
import type { GridSize } from '../types/puzzle';
import {
  ensureAuthenticatedUser,
  getSupabaseClient,
  isSupabaseConfigured,
} from './supabaseClient';
import { getOrCreateDuelDeviceId } from './personalBestsStorage';
import { saveLocalWallet } from './localWalletDb';
import { replaceDuelHistoryEntries } from './duelHistoryDb';
import { trackEvent } from './analyticsService';
import { normalizeRecoveryCode } from '../utils/recoveryCodeUtils';

const LOCAL_PREVIEW_MODE =
  (process.env.EXPO_PUBLIC_ADMIN_API_MODE ?? '').trim().toLowerCase() === 'local';
const LOCAL_PLAYER_TOKEN_KEY = 'tilecraft_local_player_session_v1';
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export interface RecoveryStatusResult {
  ok: boolean;
  hasCode: boolean;
  createdAt: string | null;
  error?: string;
}

export interface CreateRecoveryCodeResult {
  ok: boolean;
  code?: string;
  replaced?: boolean;
  createdAt?: string;
  error?: string;
}

export interface RestoredPlayerSummary {
  userId: string;
  username: string;
  coins: number;
  unlockedGridSizes: GridSize[];
  unlockedAllFrames: boolean;
  dailyStreak: number;
  loginStreak: number;
  historyCount: number;
  publishedCount: number;
  history: DuelHistoryEntry[];
  publishedPuzzles?: Array<{
    id: string;
    title: string;
    category: string;
    gridSize: GridSize;
    coinPrice: number;
    authorName: string;
  }>;
}

export interface RestoreRecoveryCodeResult {
  ok: boolean;
  lockedOut?: boolean;
  retryAfterSeconds?: number;
  restored?: RestoredPlayerSummary;
  error?: string;
}

function isLocalPreviewHost(): boolean {
  if (LOCAL_PREVIEW_MODE) return true;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1';
  }
  return false;
}

function getLocalApiOrigin(): string {
  const configured = (process.env.EXPO_PUBLIC_ADMIN_LOCAL_API_URL ?? '').trim();
  if (configured) {
    return configured.replace(/\/api\/admin\/?$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'http://127.0.0.1:4173';
}

export function getOrCreateLocalPlayerSessionToken(): string {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 'lps_fallback_session';
  }
  try {
    let tok = window.localStorage.getItem(LOCAL_PLAYER_TOKEN_KEY);
    if (!tok || tok.length < 16) {
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      tok =
        'lps_' +
        Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      window.localStorage.setItem(LOCAL_PLAYER_TOKEN_KEY, tok);
    }
    return tok;
  } catch {
    return 'lps_fallback_session';
  }
}

async function resolveRecoveryEndpoint(): Promise<{
  url: string | null;
  headers: Record<string, string>;
  error?: string;
}> {
  if (isLocalPreviewHost()) {
    const localToken = getOrCreateLocalPlayerSessionToken();
    return {
      url: `${getLocalApiOrigin()}/api/recovery-code`,
      headers: {
        'Content-Type': 'application/json',
        'X-Local-Player-Token': localToken,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      url: null,
      headers: { 'Content-Type': 'application/json' },
      error: 'Cloud progress sync is not configured.',
    };
  }

  const auth = await ensureAuthenticatedUser();
  if (!auth.ok) {
    return {
      url: null,
      headers: { 'Content-Type': 'application/json' },
      error: auth.message ?? 'Could not connect to TileCraft Cloud.',
    };
  }

  const supabase = getSupabaseClient()!;
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const jwt = session?.access_token;
  if (!jwt) {
    return {
      url: null,
      headers: { 'Content-Type': 'application/json' },
      error: 'Active session required to manage recovery codes.',
    };
  }

  return {
    url: `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/recovery-code`,
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${jwt}`,
    },
  };
}

export async function fetchRecoveryCodeStatus(): Promise<RecoveryStatusResult> {
  try {
    const ep = await resolveRecoveryEndpoint();
    if (!ep.url) {
      return { ok: false, hasCode: false, createdAt: null, error: ep.error };
    }
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: ep.headers,
      body: JSON.stringify({ action: 'status' }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      hasCode?: boolean;
      createdAt?: string | null;
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        hasCode: false,
        createdAt: null,
        error: json.error ?? 'Could not check recovery code status.',
      };
    }
    return {
      ok: true,
      hasCode: Boolean(json.hasCode),
      createdAt: json.createdAt ?? null,
    };
  } catch {
    return {
      ok: false,
      hasCode: false,
      createdAt: null,
      error: 'No internet connection. Reconnect and try again.',
    };
  }
}

export async function createRecoveryCode(): Promise<CreateRecoveryCodeResult> {
  try {
    const ep = await resolveRecoveryEndpoint();
    if (!ep.url) {
      return { ok: false, error: ep.error };
    }
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: ep.headers,
      body: JSON.stringify({ action: 'create' }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      code?: string;
      replaced?: boolean;
      createdAt?: string;
      error?: string;
    };
    if (!res.ok || !json.ok || !json.code) {
      return {
        ok: false,
        error: json.error ?? 'Could not generate a recovery code right now.',
      };
    }
    trackEvent('recovery_code_created');
    return {
      ok: true,
      code: json.code,
      replaced: Boolean(json.replaced),
      createdAt: json.createdAt,
    };
  } catch {
    return {
      ok: false,
      error: 'No internet connection. Reconnect and try again.',
    };
  }
}

export async function restoreProgressWithCode(
  rawCode: string
): Promise<RestoreRecoveryCodeResult> {
  try {
    const ep = await resolveRecoveryEndpoint();
    if (!ep.url) {
      return { ok: false, error: ep.error };
    }
    const deviceId = await getOrCreateDuelDeviceId();
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: ep.headers,
      body: JSON.stringify({
        action: 'restore',
        code: normalizeRecoveryCode(rawCode),
        deviceId,
      }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      lockedOut?: boolean;
      retryAfterSeconds?: number;
      restored?: RestoredPlayerSummary;
      error?: string;
    };

    if (!res.ok || !json.ok || !json.restored) {
      trackEvent('recovery_restore_fail');
      return {
        ok: false,
        lockedOut: Boolean(json.lockedOut) || res.status === 429,
        retryAfterSeconds: json.retryAfterSeconds,
        error: json.error ?? 'Code not found or expired',
      };
    }

    const restored = json.restored;

    // Immediately persist restored authoritative wallet & duel history locally
    const validSizes = (restored.unlockedGridSizes ?? [3, 4]).filter(
      (n): n is GridSize => n === 3 || n === 4 || n === 5
    );
    await saveLocalWallet({
      coins: Math.max(0, Number(restored.coins ?? 200)),
      unlockedGridSizes: validSizes.length >= 2 ? validSizes : [3, 4],
      unlockedAllFrames: Boolean(restored.unlockedAllFrames),
      dailyStreak: Math.max(0, Number(restored.loginStreak ?? restored.dailyStreak ?? 0)),
      lastDailyClaimDate: null,
      rewardedAdsDate: null,
      rewardedAdsWatchedToday: 0,
      soloRewardDate: null,
      soloWinsToday: 0,
      soloCoinsEarnedToday: 0,
      updatedAt: new Date().toISOString(),
    });

    if (Array.isArray(restored.history)) {
      await replaceDuelHistoryEntries(
        restored.history.map((h) => ({ ...h, photoThumbUri: null }))
      );
    }

    trackEvent('recovery_restore_success');
    return {
      ok: true,
      restored,
    };
  } catch {
    return {
      ok: false,
      error: 'No internet connection. Reconnect and try again.',
    };
  }
}

export async function fetchLocalPreviewPlayerState(): Promise<{
  ok: boolean;
  revoked?: boolean;
  player?: RestoredPlayerSummary;
}> {
  if (!isLocalPreviewHost()) return { ok: false };
  try {
    const token = getOrCreateLocalPlayerSessionToken();
    const res = await fetch(`${getLocalApiOrigin()}/api/local-player/state`, {
      method: 'GET',
      headers: { 'X-Local-Player-Token': token },
    });
    const json = (await res.json()) as {
      ok?: boolean;
      revoked?: boolean;
      player?: RestoredPlayerSummary;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      revoked: Boolean(json.revoked),
      player: json.player,
    };
  } catch {
    return { ok: false };
  }
}
