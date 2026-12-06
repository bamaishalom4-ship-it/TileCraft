import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { GridSize } from '../types/puzzle';
import {
  ensureAuthenticatedUser,
  getSupabaseClient,
  isSupabaseConfigured,
} from './supabaseClient';
import {
  getActiveDailyStreak,
  getDailyCompletionForDate,
  getDailyPuzzleNumber,
  getDailyPuzzleSpec,
  getLagosDateKey,
  getNextLagosMidnightIso,
  isStreakSaveAvailable,
  type DailyLeaderboardData,
  type DailyProgressState,
  type DailyTodayPayload,
} from '../utils/dailyPuzzleUtils';
import { loadDailyProgress } from './dailyPuzzleStorage';

const LOCAL_PREVIEW_MODE =
  (process.env.EXPO_PUBLIC_ADMIN_API_MODE ?? '').trim().toLowerCase() === 'local';
const LOCAL_PLAYER_KEY = 'tilecraft_local_daily_player_id_v1';

async function getLocalPlayerKey(): Promise<string> {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      let id = window.localStorage.getItem(LOCAL_PLAYER_KEY);
      if (!id) {
        id = `lp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        window.localStorage.setItem(LOCAL_PLAYER_KEY, id);
      }
      return id;
    }
    let id = await AsyncStorage.getItem(LOCAL_PLAYER_KEY);
    if (!id) {
      id = `lp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      await AsyncStorage.setItem(LOCAL_PLAYER_KEY, id);
    }
    return id;
  } catch {
    return 'lp_fallback_player';
  }
}

function getLocalDailyBaseUrl(): string {
  const configured = (process.env.EXPO_PUBLIC_ADMIN_LOCAL_API_URL ?? '').trim();
  if (configured) {
    return `${configured.replace(/\/api\/admin\/?$/, '')}/api/daily`;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/api/daily`;
  }
  return 'http://127.0.0.1:4173/api/daily';
}

function buildOfflineFallbackToday(
  localProgress: DailyProgressState
): DailyTodayPayload {
  const nowMs = Date.now();
  const dateKey = getLagosDateKey(nowMs);
  const spec = getDailyPuzzleSpec(dateKey);
  const comp = getDailyCompletionForDate(localProgress, dateKey);
  const activeStreak = getActiveDailyStreak(localProgress, dateKey);

  return {
    date: dateKey,
    timezone: 'Africa/Lagos',
    serverNow: new Date(nowMs).toISOString(),
    nextMidnightIso: getNextLagosMidnightIso(nowMs),
    puzzle: {
      date: dateKey,
      puzzleId: null,
      gridSize: spec.gridSize,
      title: spec.theme.title,
      imageUrl: spec.imageUri,
      thumbnailUrl: spec.imageUri,
      authorName: 'TileCraft',
      category: 'Arcade',
      isScheduled: false,
      isAutoFallback: true,
    },
    totalSolvesToday: comp ? 1 : 0,
    myCompletion: comp
      ? {
          date: comp.dateKey,
          gridSize: comp.gridSize,
          elapsedSeconds: comp.elapsedSeconds,
          moves: comp.moves,
          stars: comp.stars,
          rank: comp.rank ?? 1,
          usedStreakSave: Boolean(comp.usedStreakSave),
          completedAt: comp.completedAt,
        }
      : null,
    streak: {
      currentStreak: activeStreak,
      bestStreak: localProgress.bestStreak,
      lastCompletedDate: localProgress.lastCompletedDate,
      lastStreakSaveDate: localProgress.lastStreakSaveDate,
      streakSaveAvailable: isStreakSaveAvailable(
        localProgress.lastStreakSaveDate,
        dateKey
      ),
    },
    syncedWithServer: false,
  };
}

function hydratePuzzleImageFallback(payload: DailyTodayPayload): DailyTodayPayload {
  if (payload.puzzle.imageUrl) return payload;
  const spec = getDailyPuzzleSpec(payload.date, payload.puzzle.gridSize);
  return {
    ...payload,
    puzzle: {
      ...payload.puzzle,
      title: payload.puzzle.title || spec.theme.title,
      imageUrl: spec.imageUri,
      thumbnailUrl: payload.puzzle.thumbnailUrl || spec.imageUri,
    },
  };
}

/**
 * Fetches today's Daily Puzzle using server-authoritative `Africa/Lagos` time.
 * Falls back cleanly to deterministic offline mode when offline or before migration 014.
 */
export async function fetchDailyPuzzleToday(): Promise<DailyTodayPayload> {
  const localProgress = await loadDailyProgress();

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.onLine === 'boolean' &&
    !navigator.onLine
  ) {
    return buildOfflineFallbackToday(localProgress);
  }

  if (LOCAL_PREVIEW_MODE) {
    try {
      const playerKey = await getLocalPlayerKey();
      const res = await fetch(`${getLocalDailyBaseUrl()}/today`, {
        headers: { 'X-Daily-Player-Id': playerKey },
      });
      if (res.ok) {
        const json = (await res.json()) as DailyTodayPayload;
        return hydratePuzzleImageFallback({ ...json, syncedWithServer: true });
      }
    } catch {
      // Fallback below
    }
    return buildOfflineFallbackToday(localProgress);
  }

  if (!isSupabaseConfigured()) {
    return buildOfflineFallbackToday(localProgress);
  }

  try {
    const supabase = getSupabaseClient()!;
    const { data, error } = await supabase.rpc('get_daily_puzzle_today');
    if (!error && data && typeof data === 'object') {
      const payload = data as DailyTodayPayload;
      return hydratePuzzleImageFallback({ ...payload, syncedWithServer: true });
    }
  } catch {
    // Non-fatal: migration 014 may not be applied yet or user is offline
  }

  return buildOfflineFallbackToday(localProgress);
}

export interface DailySubmitResult {
  ok: boolean;
  syncedWithServer: boolean;
  alreadyCompleted?: boolean;
  rejectedReason?: string;
  expectedGridSize?: GridSize;
  baseCoinsAwarded?: number;
  streakBonusCoins: number;
  totalCoinsAwarded?: number;
  newBalance?: number;
  dailyCapReached?: boolean;
  wasAlreadyAtCap?: boolean;
  coinsToday?: number;
  winsToday?: number;
  usedStreakSave: boolean;
  rank: number | null;
  streak?: {
    currentStreak: number;
    bestStreak: number;
    lastCompletedDate: string | null;
    lastStreakSaveDate: string | null;
    streakSaveAvailable: boolean;
  };
  completion?: {
    date: string;
    gridSize: GridSize;
    elapsedSeconds: number;
    moves: number;
    stars: 1 | 2 | 3;
    rank: number | null;
    usedStreakSave: boolean;
    completedAt: string;
  };
}

/**
 * Registers an authoritative server-side Daily Puzzle start timestamp (Audit F6)
 * so `submit_daily_completion` derives elapsed time strictly on the server.
 */
export async function startDailyPuzzleAttempt(): Promise<{
  ok: boolean;
  date?: string;
  gridSize?: GridSize;
  startedAt?: string;
} | null> {
  if (LOCAL_PREVIEW_MODE) {
    try {
      const playerKey = await getLocalPlayerKey();
      const res = await fetch(`${getLocalDailyBaseUrl()}/start-attempt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Daily-Player-Id': playerKey,
        },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        return (await res.json()) as {
          ok: boolean;
          date?: string;
          gridSize?: GridSize;
          startedAt?: string;
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  if (!isSupabaseConfigured()) return null;

  try {
    const auth = await ensureAuthenticatedUser();
    if (!auth.ok) return null;
    const supabase = getSupabaseClient()!;
    const { data, error } = await supabase.rpc('start_daily_attempt');
    if (!error && data && typeof data === 'object') {
      return data as {
        ok: boolean;
        date?: string;
        gridSize?: GridSize;
        startedAt?: string;
      };
    }
  } catch {
    // Non-fatal fallback if offline or pre-018
  }
  return null;
}

/**
 * Submits a player's daily solve to the server (one scored attempt per Lagos day,
 * minimum-time anti-cheat, server-side streak + free save per 7 days).
 */
export async function submitDailyPuzzleCompletion(input: {
  gridSize: GridSize;
  elapsedSeconds: number;
  moves: number;
  stars: 1 | 2 | 3;
  nickname: string;
}): Promise<DailySubmitResult | null> {
  const cleanNick = input.nickname.trim() || 'Player';

  if (LOCAL_PREVIEW_MODE) {
    try {
      const playerKey = await getLocalPlayerKey();
      const res = await fetch(`${getLocalDailyBaseUrl()}/complete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Daily-Player-Id': playerKey,
        },
        body: JSON.stringify({
          gridSize: input.gridSize,
          elapsedSeconds: input.elapsedSeconds,
          moves: input.moves,
          stars: input.stars,
          nickname: cleanNick,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as DailySubmitResult;
        return { ...json, syncedWithServer: true };
      }
    } catch {
      return null;
    }
    return null;
  }

  if (!isSupabaseConfigured()) return null;

  try {
    const auth = await ensureAuthenticatedUser();
    if (!auth.ok) return null;
    const supabase = getSupabaseClient()!;
    const { data, error } = await supabase.rpc('submit_daily_completion', {
      p_grid_size: input.gridSize,
      p_elapsed_seconds: input.elapsedSeconds,
      p_moves: input.moves,
      p_stars: input.stars,
      p_nickname: cleanNick,
    });
    if (!error && data && typeof data === 'object') {
      return { ...(data as DailySubmitResult), syncedWithServer: true };
    }
  } catch {
    // Non-fatal fallback to local daily streak tracking
  }
  return null;
}

/**
 * Fetches today's Top 20 fastest Daily Puzzle solves plus the player's own rank.
 */
export async function fetchDailyLeaderboard(
  dateKey?: string
): Promise<DailyLeaderboardData> {
  const fallbackDate = dateKey || getLagosDateKey();

  if (LOCAL_PREVIEW_MODE) {
    try {
      const playerKey = await getLocalPlayerKey();
      const qs = dateKey ? `?date=${encodeURIComponent(dateKey)}` : '';
      const res = await fetch(`${getLocalDailyBaseUrl()}/leaderboard${qs}`, {
        headers: { 'X-Daily-Player-Id': playerKey },
      });
      if (res.ok) {
        return (await res.json()) as DailyLeaderboardData;
      }
    } catch {
      // Fallback below
    }
  } else if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient()!;
      const { data, error } = await supabase.rpc('get_daily_leaderboard', {
        p_date: dateKey ?? null,
      });
      if (!error && data && typeof data === 'object') {
        return data as DailyLeaderboardData;
      }
    } catch {
      // Fallback below
    }
  }

  // Local fallback if offline
  const localProgress = await loadDailyProgress();
  const comp = getDailyCompletionForDate(localProgress, fallbackDate);
  if (!comp) {
    return { date: fallbackDate, totalPlayers: 0, entries: [], myEntry: null };
  }
  const entry = {
    rank: 1,
    nickname: 'You',
    elapsedSeconds: comp.elapsedSeconds,
    moves: comp.moves,
    stars: comp.stars,
    isMe: true,
    completedAt: comp.completedAt,
  };
  return {
    date: fallbackDate,
    totalPlayers: 1,
    entries: [entry],
    myEntry: entry,
  };
}

export function getDailyPuzzleDisplayTitle(
  dateKey: string,
  puzzleTitle: string | null | undefined
): string {
  const num = getDailyPuzzleNumber(dateKey);
  if (puzzleTitle && puzzleTitle.trim()) {
    return `Daily #${num} · ${puzzleTitle.trim()}`;
  }
  return `Daily #${num}`;
}
