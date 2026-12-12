import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import type { GridSize } from '../types/puzzle';
import type {
  ActiveBoardJoinRequest,
  BoardRoomListing,
  DuelApiResult,
  DuelErrorCode,
  DuelSessionSnapshot,
  OpenByCodeResult,
} from '../types/onlineDuel';
import {
  ensureAuthenticatedUser,
  getSupabaseClient,
  isSupabaseConfigured,
} from './supabaseClient';
import { getOrCreateLocalPlayerSessionToken } from './recoveryCodeService';
import { getOrCreateDuelDeviceId } from './personalBestsStorage';
import { loadBlockedBoardTokens } from './boardRoomBlocklist';
import { DUEL_PHOTO_MAX_BYTES } from './imageService';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXPLICIT_DUEL_API_URL = process.env.EXPO_PUBLIC_DUEL_API_URL ?? '';
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export function resolveDuelEndpoint(): {
  url: string | null;
  headers: Record<string, string>;
  mode: 'explicit' | 'local-preview' | 'supabase' | 'none';
} {
  if (EXPLICIT_DUEL_API_URL.startsWith('http')) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (EXPLICIT_DUEL_API_URL.includes('.supabase.co') && SUPABASE_ANON_KEY) {
      headers.apikey = SUPABASE_ANON_KEY;
      headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
    }
    return { url: EXPLICIT_DUEL_API_URL, headers, mode: 'explicit' };
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return {
        url: `${window.location.origin}/api/online-duel`,
        headers: { 'Content-Type': 'application/json' },
        mode: 'local-preview',
      };
    }
  }

  if (isSupabaseConfigured()) {
    return {
      url: `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/online-duel`,
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      mode: 'supabase',
    };
  }

  return { url: null, headers: { 'Content-Type': 'application/json' }, mode: 'none' };
}

export function buildDuelInviteUrl(code: string): string {
  const clean = code.replace(/\D/g, '').slice(0, 6);
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/play?code=${clean}`;
  }
  const base = (process.env.EXPO_PUBLIC_APP_ORIGIN ?? 'https://tilecraft-five.vercel.app').replace(
    /\/$/,
    ''
  );
  return `${base}/play?code=${clean}`;
}

export function describeDuelError(code?: DuelErrorCode, fallback?: string): string {
  switch (code) {
    case 'offline':
      return 'No internet connection. Reconnect and try again.';
    case 'code_not_found':
      return fallback || 'Code not found. Double-check the 6 digits and try again.';
    case 'session_expired':
      return fallback || 'This session has expired. Ask your friend for a new code.';
    case 'session_full':
      return fallback || 'This session already has 2 players.';
    case 'session_finished':
      return fallback || 'This session has already finished.';
    case 'rate_limited':
      return fallback || 'Too many wrong code attempts. Wait a minute and try again.';
    case 'invalid_photo':
      return fallback || 'Please choose a JPEG, PNG, or WebP photo under 8 MB.';
    case 'upload_failed':
      return fallback || 'Photo upload failed. Check your connection and retry.';
    case 'tampered_submission':
      return fallback || 'Completion could not be verified by the server.';
    case 'board_disabled':
      return fallback || 'The Board Room is currently turned off.';
    case 'invalid_nickname':
      return fallback || 'Please choose a friendly nickname without links or offensive words.';
    case 'request_already_exists':
      return fallback || 'You cannot request this race right now.';
    case 'request_not_found':
      return fallback || 'Join request not found or already closed.';
    case 'banned':
      return fallback || 'This device is temporarily restricted from the Board Room.';
    default:
      return fallback || 'Could not reach the TileCraft server. Please try again.';
  }
}

async function callDuelApi<T>(
  action: string,
  body: Record<string, unknown> = {}
): Promise<DuelApiResult<T>> {
  if (
    Platform.OS === 'web' &&
    typeof navigator !== 'undefined' &&
    navigator.onLine === false
  ) {
    return {
      ok: false,
      errorCode: 'offline',
      message: describeDuelError('offline'),
    };
  }

  const endpoint = resolveDuelEndpoint();
  if (!endpoint.url) {
    return {
      ok: false,
      errorCode: 'server_error',
      message: 'Online Play backend is not configured in this environment yet.',
    };
  }

  const deviceId = await getOrCreateDuelDeviceId();
  const headers: Record<string, string> = { ...endpoint.headers };

  if (endpoint.mode === 'local-preview') {
    headers['X-Local-Player-Token'] = getOrCreateLocalPlayerSessionToken();
  } else if (endpoint.mode === 'supabase') {
    try {
      const supabase = getSupabaseClient();
      if (supabase) {
        let {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session?.access_token) {
          await ensureAuthenticatedUser().catch(() => null);
          const refreshed = await supabase.auth.getSession();
          session = refreshed.data.session;
        }
        if (session?.access_token) {
          headers.Authorization = `Bearer ${session.access_token}`;
        }
      }
    } catch {
      // Fall back to anon header if auth bootstrap is unavailable
    }
  }

  try {
    const res = await fetch(endpoint.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action,
        deviceId,
        ...body,
      }),
    });

    let json: DuelApiResult<T> | null = null;
    try {
      json = (await res.json()) as DuelApiResult<T>;
    } catch {
      json = null;
    }

    if (!res.ok || !json?.ok) {
      const errorCode: DuelErrorCode =
        json?.errorCode ??
        (res.status === 429
          ? 'rate_limited'
          : res.status === 404
          ? 'code_not_found'
          : res.status === 409
          ? 'session_full'
          : res.status === 410
          ? 'session_expired'
          : res.status === 422
          ? 'tampered_submission'
          : 'server_error');

      return {
        ok: false,
        errorCode,
        message: describeDuelError(errorCode, json?.message),
        retryAfterSeconds: json?.retryAfterSeconds,
        ...(json?.existingSessionId ? { existingSessionId: json.existingSessionId } : {}),
        ...(json?.existingCode ? { existingCode: json.existingCode } : {}),
      };
    }

    return json;
  } catch {
    const offline =
      Platform.OS === 'web' &&
      typeof navigator !== 'undefined' &&
      navigator.onLine === false;
    return {
      ok: false,
      errorCode: offline ? 'offline' : 'server_error',
      message: describeDuelError(offline ? 'offline' : 'server_error'),
    };
  }
}

export async function createDuelSession(
  nickname: string,
  gridSize: GridSize,
  communityPuzzleId?: string | null,
  postToBoard = false
): Promise<DuelApiResult<DuelSessionSnapshot>> {
  const body: Record<string, unknown> = {
    nickname,
    gridSize,
    postToBoard: Boolean(postToBoard),
  };
  if (communityPuzzleId && communityPuzzleId.trim().length > 0) {
    body.communityPuzzleId = communityPuzzleId.trim();
  }
  return callDuelApi<DuelSessionSnapshot>('create_session', body);
}

export async function uriToUploadPayload(uri: string): Promise<{
  ok: boolean;
  base64Data?: string;
  mimeType?: string;
  byteLength?: number;
  errorCode?: DuelErrorCode;
  message?: string;
}> {
  try {
    if (Platform.OS === 'web') {
      const response = await fetch(uri);
      if (!response.ok) {
        return {
          ok: false,
          errorCode: 'invalid_photo',
          message: 'Could not read the selected photo.',
        };
      }
      const blob = await response.blob();
      const mimeType = (blob.type || 'image/jpeg').toLowerCase();
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        return {
          ok: false,
          errorCode: 'invalid_photo',
          message: 'Only JPEG, PNG, and WebP photos are supported.',
        };
      }
      if (blob.size <= 0 || blob.size > DUEL_PHOTO_MAX_BYTES) {
        return {
          ok: false,
          errorCode: 'invalid_photo',
          message: 'Photo must be smaller than 8 MB.',
        };
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to encode photo'));
        reader.readAsDataURL(blob);
      });
      return {
        ok: true,
        base64Data: dataUrl,
        mimeType,
        byteLength: blob.size,
      };
    }

    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) {
      return {
        ok: false,
        errorCode: 'invalid_photo',
        message: 'Could not find cropped photo on device.',
      };
    }
    if ('size' in info && typeof info.size === 'number' && info.size > DUEL_PHOTO_MAX_BYTES) {
      return {
        ok: false,
        errorCode: 'invalid_photo',
        message: 'Photo must be smaller than 8 MB.',
      };
    }
    const base64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const estimatedBytes = Math.floor((base64.length * 3) / 4);
    if (estimatedBytes <= 0 || estimatedBytes > DUEL_PHOTO_MAX_BYTES) {
      return {
        ok: false,
        errorCode: 'invalid_photo',
        message: 'Photo must be smaller than 8 MB.',
      };
    }
    return {
      ok: true,
      base64Data: base64,
      mimeType: 'image/jpeg',
      byteLength: estimatedBytes,
    };
  } catch {
    return {
      ok: false,
      errorCode: 'upload_failed',
      message: 'Could not prepare this photo for upload.',
    };
  }
}

export async function uploadDuelPhoto(
  sessionId: string,
  croppedPhotoUri: string,
  postToBoard = false
): Promise<DuelApiResult<DuelSessionSnapshot>> {
  const encoded = await uriToUploadPayload(croppedPhotoUri);
  if (!encoded.ok || !encoded.base64Data || !encoded.mimeType) {
    return {
      ok: false,
      errorCode: encoded.errorCode ?? 'invalid_photo',
      message: encoded.message ?? describeDuelError('invalid_photo'),
    };
  }

  return callDuelApi<DuelSessionSnapshot>('upload_photo', {
    sessionId,
    base64Data: encoded.base64Data,
    mimeType: encoded.mimeType,
    postToBoard: Boolean(postToBoard),
  });
}

export async function joinDuelSession(
  code: string,
  nickname: string
): Promise<DuelApiResult<DuelSessionSnapshot>> {
  const cleanCode = code.replace(/\D/g, '').slice(0, 6);
  const blockedTokens = await loadBlockedBoardTokens();
  return callDuelApi<DuelSessionSnapshot>('join_session', {
    code: cleanCode,
    nickname,
    ...(blockedTokens.length > 0 ? { blockedTokens } : {}),
  });
}

export async function openDuelByCode(
  code: string
): Promise<DuelApiResult<OpenByCodeResult>> {
  const cleanCode = code.replace(/\D/g, '').slice(0, 6);
  const blockedTokens = await loadBlockedBoardTokens();
  return callDuelApi<OpenByCodeResult>('open_by_code', {
    code: cleanCode,
    ...(blockedTokens.length > 0 ? { blockedTokens } : {}),
  });
}

export async function fetchMyOpenRace(): Promise<
  DuelApiResult<{ openRace: DuelSessionSnapshot | null }>
> {
  const blockedTokens = await loadBlockedBoardTokens();
  return callDuelApi<{ openRace: DuelSessionSnapshot | null }>('get_my_open_race', {
    ...(blockedTokens.length > 0 ? { blockedTokens } : {}),
  });
}

export async function getDuelSession(
  sessionId: string
): Promise<DuelApiResult<DuelSessionSnapshot>> {
  const blockedTokens = await loadBlockedBoardTokens();
  return callDuelApi<DuelSessionSnapshot>('get_session', {
    sessionId,
    ...(blockedTokens.length > 0 ? { blockedTokens } : {}),
  });
}

export async function updateDuelProgress(params: {
  sessionId: string;
  raceNumber: number;
  tilesCorrect: number;
  moves: number;
  hintsUsed: number;
}): Promise<DuelApiResult<DuelSessionSnapshot>> {
  return callDuelApi<DuelSessionSnapshot>('update_progress', params);
}

export async function submitDuelFinish(params: {
  sessionId: string;
  raceNumber: number;
  moves: number;
  hintsUsed: number;
  finalBoard: number[];
  moveHistory: number[];
  clientElapsedMs: number;
}): Promise<DuelApiResult<DuelSessionSnapshot>> {
  return callDuelApi<DuelSessionSnapshot>('submit_finish', params);
}

export async function requestDuelRematch(
  sessionId: string
): Promise<DuelApiResult<DuelSessionSnapshot>> {
  return callDuelApi<DuelSessionSnapshot>('request_rematch', { sessionId });
}

export async function leaveDuelSession(
  sessionId: string,
  mode: 'drop' | 'exit' = 'exit'
): Promise<DuelApiResult> {
  return callDuelApi('leave_session', { sessionId, mode });
}

export async function reportDuelSession(
  sessionId: string,
  reason: 'nsfw' | 'harassment' | 'copyright' | 'spam' | 'other',
  details?: string
): Promise<DuelApiResult> {
  return callDuelApi('report_session', {
    sessionId,
    reason,
    details: details?.trim().slice(0, 300) ?? '',
  });
}

/**
 * Caches a remote duel photo locally as a data URL so the Result Card, Play Again
 * new-invite clone, and Game History thumbnails remain intact after server photo deletion.
 */
export async function cacheRemotePhotoLocally(
  photoUrl: string,
  maxThumbPx = 640
): Promise<string | null> {
  const cleanUrl = (photoUrl ?? '').trim();
  if (!cleanUrl) return null;

  try {
    if (Platform.OS !== 'web') {
      return cleanUrl;
    }

    const fetchPhotoBlob = async (url: string): Promise<Blob | null> => {
      const isRemote = /^https?:\/\//i.test(url);
      const tryUrls = [url];
      if (
        isRemote &&
        !/[?&](token|signature|x-amz-signature|googleaccessid)=/i.test(url)
      ) {
        const sep = url.includes('?') ? '&' : '?';
        tryUrls.push(`${url}${sep}_tc_cors=1`);
      }

      for (const target of tryUrls) {
        try {
          const res = isRemote
            ? await fetch(target, {
                mode: 'cors',
                cache: 'no-store',
                credentials: 'omit',
              })
            : await fetch(target);
          if (res.ok) {
            const b = await res.blob();
            if (b && b.size > 0) return b;
          }
        } catch {
          // Try next candidate
        }
      }
      return null;
    };

    const blob = await fetchPhotoBlob(cleanUrl);
    if (!blob) {
      return cleanUrl.startsWith('data:image/') ? cleanUrl : null;
    }

    const encodeCanvasSquare = (
      source: CanvasImageSource,
      srcW: number,
      srcH: number
    ): string | null => {
      if (typeof document === 'undefined' || srcW <= 0 || srcH <= 0) return null;
      const side = Math.min(srcW, srcH);
      const sx = Math.floor((srcW - side) / 2);
      const sy = Math.floor((srcH - side) / 2);
      const dim = Math.max(1, Math.min(maxThumbPx, side));
      const canvas = document.createElement('canvas');
      canvas.width = dim;
      canvas.height = dim;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(source, sx, sy, side, side, 0, 0, dim, dim);
      return canvas.toDataURL('image/jpeg', 0.84);
    };

    // Prefer HTMLImageElement decode via same-origin blob URL (most reliable on Android Chrome)
    if (
      typeof window !== 'undefined' &&
      typeof window.Image === 'function' &&
      typeof URL?.createObjectURL === 'function'
    ) {
      const objUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement | null>((resolve) => {
          const el = new window.Image();
          el.decoding = 'async';
          el.onload = async () => {
            try {
              if (typeof el.decode === 'function') await el.decode();
            } catch {
              // ignore
            }
            resolve(el.naturalWidth > 0 && el.naturalHeight > 0 ? el : null);
          };
          el.onerror = () => resolve(null);
          el.src = objUrl;
        });
        if (img) {
          const encoded = encodeCanvasSquare(img, img.naturalWidth, img.naturalHeight);
          if (encoded) return encoded;
        }
      } catch {
        // Fallback below
      } finally {
        try {
          URL.revokeObjectURL(objUrl);
        } catch {
          // ignore
        }
      }
    }

    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(blob);
        try {
          const encoded = encodeCanvasSquare(bitmap, bitmap.width, bitmap.height);
          if (encoded) return encoded;
        } finally {
          bitmap.close();
        }
      } catch {
        // Fallback below
      }
    }

    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => resolve(cleanUrl.startsWith('data:image/') ? cleanUrl : null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return cleanUrl.startsWith('data:image/') ? cleanUrl : null;
  }
}

export function subscribeDuelSession(
  sessionId: string,
  onPing: () => void,
  intervalMs = 600
): () => void {
  let stopped = false;

  const timer = setInterval(() => {
    if (!stopped) onPing();
  }, intervalMs);

  const endpoint = resolveDuelEndpoint();
  let channelCleanup: (() => void) | null = null;

  if (endpoint.mode === 'supabase') {
    const supabase = getSupabaseClient();
    if (supabase) {
      const channel = supabase
        .channel(`duel:${sessionId}`)
        .on('broadcast', { event: 'state_changed' }, () => {
          if (!stopped) onPing();
        })
        .subscribe();

      channelCleanup = () => {
        supabase.removeChannel(channel).catch(() => {});
      };
    }
  }

  return () => {
    stopped = true;
    clearInterval(timer);
    if (channelCleanup) channelCleanup();
  };
}

export function broadcastDuelChange(sessionId: string): void {
  const endpoint = resolveDuelEndpoint();
  if (endpoint.mode !== 'supabase') return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const channel = supabase.channel(`duel:${sessionId}`);
  channel
    .send({
      type: 'broadcast',
      event: 'state_changed',
      payload: { at: Date.now() },
    })
    .catch(() => {});
}

// =============================================================================
// BOARD ROOM CLIENT API & REALTIME CHANNEL
// =============================================================================

export async function fetchBoardRoomStatus(): Promise<boolean> {
  const res = await callDuelApi<{ enabled: boolean }>('board_status');
  if (!res.ok || !res.data) return true;
  return res.data.enabled !== false;
}

export async function listBoardRoomListings(): Promise<
  DuelApiResult<{ enabled: boolean; listings: BoardRoomListing[]; serverNow: string }>
> {
  const blockedTokens = await loadBlockedBoardTokens();
  return callDuelApi<{ enabled: boolean; listings: BoardRoomListing[]; serverNow: string }>(
    'list_board',
    blockedTokens.length > 0 ? { blockedTokens } : {}
  );
}

export async function makeDuelPrivate(
  sessionId: string
): Promise<DuelApiResult<DuelSessionSnapshot>> {
  return callDuelApi<DuelSessionSnapshot>('make_private', { sessionId });
}

export async function relistDuelToBoard(
  sessionId: string
): Promise<DuelApiResult<DuelSessionSnapshot>> {
  return callDuelApi<DuelSessionSnapshot>('relist_board', { sessionId });
}

export async function requestJoinBoardListing(
  sessionId: string,
  nickname: string
): Promise<DuelApiResult<{ request: ActiveBoardJoinRequest }>> {
  return callDuelApi<{ request: ActiveBoardJoinRequest }>('request_join', {
    sessionId,
    nickname,
  });
}

export async function getBoardJoinRequestStatus(requestId: string): Promise<
  DuelApiResult<{
    status: ActiveBoardJoinRequest['status'];
    session?: DuelSessionSnapshot;
    expiresAt?: string;
    serverNow: string;
  }>
> {
  return callDuelApi('get_join_request_status', { requestId });
}

export async function cancelBoardJoinRequestApi(
  requestId: string
): Promise<DuelApiResult<{ cancelled: boolean }>> {
  return callDuelApi('cancel_join_request', { requestId });
}

export async function respondToBoardJoinRequest(
  sessionId: string,
  requestId: string,
  decision: 'accept' | 'reject'
): Promise<DuelApiResult<DuelSessionSnapshot>> {
  return callDuelApi<DuelSessionSnapshot>('respond_join_request', {
    sessionId,
    requestId,
    decision,
  });
}

export async function reportBoardRoomListing(
  sessionId: string,
  reason: 'nsfw' | 'harassment' | 'copyright' | 'spam' | 'other',
  details?: string
): Promise<DuelApiResult<{ reported: boolean; autoHidden: boolean }>> {
  return callDuelApi('report_board_listing', {
    sessionId,
    reason,
    details: details?.trim().slice(0, 300) ?? '',
  });
}

export async function fetchBoardBlockToken(params: {
  sessionId?: string;
  requestId?: string;
}): Promise<DuelApiResult<{ blockToken: string }>> {
  return callDuelApi('get_block_token', params);
}

export async function fetchPushAlertStatus(): Promise<
  DuelApiResult<{
    raceAlertsEnabled: boolean;
    vapidPublicKey: string | null;
    subscribed: boolean;
  }>
> {
  return callDuelApi('push_status', {});
}

export async function savePushSubscriptionApi(params: {
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<DuelApiResult<{ saved: boolean }>> {
  const blockedTokens = await loadBlockedBoardTokens();
  return callDuelApi('save_push_subscription', {
    endpoint: params.endpoint,
    p256dh: params.p256dh,
    auth: params.auth,
    blockedTokens,
  });
}

export async function deletePushSubscriptionApi(): Promise<DuelApiResult<{ deleted: boolean }>> {
  return callDuelApi('delete_push_subscription', {});
}

/**
 * Subscribes to live Board Room updates via the project's existing Supabase Broadcast channel,
 * with a gentle 15-second fallback refresh (never aggressive polling).
 */
export function subscribeBoardRoom(
  onUpdate: () => void,
  fallbackIntervalMs = 15_000
): () => void {
  let stopped = false;

  const timer = setInterval(() => {
    if (!stopped) onUpdate();
  }, fallbackIntervalMs);

  const endpoint = resolveDuelEndpoint();
  let channelCleanup: (() => void) | null = null;

  if (endpoint.mode === 'supabase') {
    const supabase = getSupabaseClient();
    if (supabase) {
      const channel = supabase
        .channel('board_room')
        .on('broadcast', { event: 'board_changed' }, () => {
          if (!stopped) onUpdate();
        })
        .subscribe();

      channelCleanup = () => {
        supabase.removeChannel(channel).catch(() => {});
      };
    }
  }

  return () => {
    stopped = true;
    clearInterval(timer);
    if (channelCleanup) channelCleanup();
  };
}

export function broadcastBoardRoomChange(): void {
  const endpoint = resolveDuelEndpoint();
  if (endpoint.mode !== 'supabase') return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const channel = supabase.channel('board_room');
  channel
    .send({
      type: 'broadcast',
      event: 'board_changed',
      payload: { at: Date.now() },
    })
    .catch(() => {});
}
