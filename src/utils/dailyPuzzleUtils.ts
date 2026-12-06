import type { Board, GridSize } from '../types/puzzle';
import { generateSeededDuelBoard } from '../engine/seededDuel';
import {
  evaluateCappedSoloWinReward,
  type SoloRewardProgress,
  type SoloWinCapEvaluation,
} from './soloRewardCap';

/** Epoch date for Daily Puzzle #1 (Africa/Lagos). */
export const DAILY_EPOCH_LAGOS = '2026-12-01';
export const DAILY_TIMEZONE = 'Africa/Lagos';
/** Africa/Lagos (WAT) is permanently UTC+1 (no DST). */
export const LAGOS_UTC_OFFSET_MS = 60 * 60 * 1000;
export const DAILY_STREAK_BONUS_PER_DAY = 10;
export const DAILY_STREAK_BONUS_CAP = 50;
export const DAILY_STREAK_SAVE_COOLDOWN_DAYS = 7;

export interface DailyArtworkTheme {
  id: string;
  title: string;
  bgTop: string;
  bgBottom: string;
  accentA: string;
  accentB: string;
  accentC: string;
  motif:
    | 'skyline'
    | 'sunset'
    | 'mountain'
    | 'comet'
    | 'lighthouse'
    | 'eclipse'
    | 'highway'
    | 'cassette'
    | 'valley'
    | 'express'
    | 'torii'
    | 'pyramid'
    | 'reef'
    | 'lunar';
}

export interface DailyPuzzleSpec {
  dateKey: string;
  puzzleNumber: number;
  seed: number;
  gridSize: GridSize;
  theme: DailyArtworkTheme;
  title: string;
  imageUri: string;
  board: Board;
}

export interface DailyCompletionEntry {
  dateKey: string;
  puzzleNumber: number;
  gridSize: GridSize;
  moves: number;
  elapsedSeconds: number;
  stars: 1 | 2 | 3;
  rank?: number | null;
  usedStreakSave?: boolean;
  completedAt: string;
}

export interface DailyProgressState {
  currentStreak: number;
  bestStreak: number;
  lastCompletedDate: string | null;
  lastStreakSaveDate: string | null;
  history: DailyCompletionEntry[];
}

export const EMPTY_DAILY_PROGRESS: DailyProgressState = {
  currentStreak: 0,
  bestStreak: 0,
  lastCompletedDate: null,
  lastStreakSaveDate: null,
  history: [],
};

export interface DailyLeaderboardEntry {
  rank: number;
  nickname: string;
  elapsedSeconds: number;
  moves: number;
  stars: 1 | 2 | 3;
  isMe: boolean;
  completedAt: string;
}

export interface DailyLeaderboardData {
  date: string;
  totalPlayers: number;
  entries: DailyLeaderboardEntry[];
  myEntry: DailyLeaderboardEntry | null;
}

export interface DailyRemotePuzzlePayload {
  date: string;
  puzzleId: string | null;
  gridSize: GridSize;
  title: string | null;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  authorName: string;
  category: string;
  creditName?: string | null;
  creditLink?: string | null;
  contentLabel?: string | null;
  sponsorId?: string | null;
  isScheduled: boolean;
  isAutoFallback: boolean;
}

export interface DailyTodayPayload {
  date: string;
  timezone: string;
  serverNow: string;
  nextMidnightIso: string;
  puzzle: DailyRemotePuzzlePayload;
  totalSolvesToday: number;
  myCompletion: {
    date: string;
    gridSize: GridSize;
    elapsedSeconds: number;
    moves: number;
    stars: 1 | 2 | 3;
    rank: number | null;
    usedStreakSave: boolean;
    completedAt: string;
  } | null;
  streak: {
    currentStreak: number;
    bestStreak: number;
    lastCompletedDate: string | null;
    lastStreakSaveDate: string | null;
    streakSaveAvailable: boolean;
  };
  /** True when backed by server RPC/API; false when using offline local fallback. */
  syncedWithServer: boolean;
}

export const DAILY_ARTWORK_THEMES: DailyArtworkTheme[] = [
  { id: 'midnight-skyline', title: 'Midnight Skyline', bgTop: '#162038', bgBottom: '#2B3A67', accentA: '#FF8A16', accentB: '#F3B78E', accentC: '#38A382', motif: 'skyline' },
  { id: 'neon-sunset', title: 'Neon Sunset', bgTop: '#2D1436', bgBottom: '#A63A50', accentA: '#FFB74D', accentB: '#FF6F61', accentC: '#4ECDC4', motif: 'sunset' },
  { id: 'pixel-mountain', title: 'Pixel Mountain', bgTop: '#183046', bgBottom: '#355C7D', accentA: '#F67280', accentB: '#F8B195', accentC: '#6CE0B8', motif: 'mountain' },
  { id: 'arcade-comet', title: 'Arcade Comet', bgTop: '#11162B', bgBottom: '#243B55', accentA: '#FF8A16', accentB: '#FFD166', accentC: '#5BC0EB', motif: 'comet' },
  { id: 'harbor-lighthouse', title: 'Harbor Lighthouse', bgTop: '#1B2D45', bgBottom: '#2E5984', accentA: '#E85D5A', accentB: '#F4F3EF', accentC: '#FFD166', motif: 'lighthouse' },
  { id: 'solar-eclipse', title: 'Solar Eclipse', bgTop: '#191326', bgBottom: '#3B1F4B', accentA: '#FF8A16', accentB: '#FFE082', accentC: '#80CBC4', motif: 'eclipse' },
  { id: 'cyber-highway', title: 'Cyber Highway', bgTop: '#1A1334', bgBottom: '#3A1C71', accentA: '#FF8A16', accentB: '#D76D77', accentC: '#4DD0E1', motif: 'highway' },
  { id: 'retro-cassette', title: 'Retro Cassette', bgTop: '#242933', bgBottom: '#3B4252', accentA: '#FF8A16', accentB: '#EBCB8B', accentC: '#88C0D0', motif: 'cassette' },
  { id: 'emerald-valley', title: 'Emerald Valley', bgTop: '#13312E', bgBottom: '#26605A', accentA: '#F4A261', accentB: '#E9C46A', accentC: '#6CE0B8', motif: 'valley' },
  { id: 'starlight-express', title: 'Starlight Express', bgTop: '#141A2E', bgBottom: '#2E3B59', accentA: '#FF8A16', accentB: '#F4F3EF', accentC: '#64B5F6', motif: 'express' },
  { id: 'crimson-torii', title: 'Crimson Torii', bgTop: '#23192D', bgBottom: '#5E2B41', accentA: '#E63946', accentB: '#FFB703', accentC: '#F4F3EF', motif: 'torii' },
  { id: 'golden-pyramid', title: 'Golden Pyramid', bgTop: '#1F2442', bgBottom: '#6D4C3D', accentA: '#F4A261', accentB: '#FFD166', accentC: '#48CAE4', motif: 'pyramid' },
  { id: 'deep-reef', title: 'Deep Reef', bgTop: '#0F2940', bgBottom: '#1B5E7A', accentA: '#FF7F50', accentB: '#FFD166', accentC: '#6CE0B8', motif: 'reef' },
  { id: 'lunar-base', title: 'Lunar Base', bgTop: '#121420', bgBottom: '#282C3E', accentA: '#FF8A16', accentB: '#90E0EF', accentC: '#F4F3EF', motif: 'lunar' },
];

/**
 * Returns the canonical `Africa/Lagos` (WAT, UTC+1) date string `YYYY-MM-DD`.
 */
export function getLagosDateKey(nowMs: number = Date.now()): string {
  const shifted = new Date(nowMs + LAGOS_UTC_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Backwards-compatible alias pointing to Africa/Lagos canonical day key. */
export function getUtcDateKey(date: Date = new Date()): string {
  return getLagosDateKey(date.getTime());
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export function diffDaysBetweenKeys(laterKey: string, earlierKey: string): number {
  const [y1, m1, d1] = laterKey.split('-').map(Number);
  const [y2, m2, d2] = earlierKey.split('-').map(Number);
  return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86_400_000);
}

/**
 * Computes exact UTC ISO timestamp for the next midnight in `Africa/Lagos` (UTC+1).
 */
export function getNextLagosMidnightIso(nowMs: number = Date.now()): string {
  const todayLagos = getLagosDateKey(nowMs);
  const tomorrowLagos = addDaysToDateKey(todayLagos, 1);
  const [y, m, d] = tomorrowLagos.split('-').map(Number);
  // Midnight WAT (00:00 UTC+1) === 23:00 UTC the previous UTC day
  const nextMidnightUtcMs = Date.UTC(y, m - 1, d) - LAGOS_UTC_OFFSET_MS;
  return new Date(nextMidnightUtcMs).toISOString();
}

export function formatCountdownToIso(
  targetIso: string,
  nowMs: number = Date.now()
): string {
  const targetMs = new Date(targetIso).getTime();
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimeUntilNextDailyUtc(nowMs: number = Date.now()): string {
  const nextIso = getNextLagosMidnightIso(nowMs);
  const diffSec = Math.max(0, Math.floor((new Date(nextIso).getTime() - nowMs) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export function formatShortDailyDate(dateKey: string): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3) return dateKey;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const day = String(parts[2]).padStart(2, '0');
  const mon = months[(parts[1] || 1) - 1] ?? 'Jan';
  return `${day} ${mon}`;
}

export function formatCompactDuration(elapsedSeconds: number): string {
  const safe = Math.max(0, Math.floor(elapsedSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Deterministic 32-bit FNV-1a hash used to turn a date key into an integer seed.
 */
export function hashStringToSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h === 0 ? 1 : h >>> 0;
}

export function getDailyPuzzleNumber(dateKey: string): number {
  return Math.max(1, diffDaysBetweenKeys(dateKey, DAILY_EPOCH_LAGOS) + 1);
}

/**
 * Rotates sizes 3 -> 4 -> 5 deterministically when a day has no scheduled puzzle.
 */
export function getRotatedFallbackGridSize(dateKey: string): GridSize {
  const dayIdx = Math.max(0, diffDaysBetweenKeys(dateKey, DAILY_EPOCH_LAGOS));
  const rotation: GridSize[] = [3, 4, 5];
  return rotation[dayIdx % rotation.length];
}

export function getDailyGridSize(dateKey: string): GridSize {
  return getRotatedFallbackGridSize(dateKey);
}

/**
 * Generates the canonical deterministic daily board for a given Lagos date and grid size.
 */
export function generateDailyBoardForDate(
  dateKey: string,
  gridSize: GridSize
): Board {
  const seed = hashStringToSeed(`tilecraft-daily:${dateKey}:${gridSize}`);
  return generateSeededDuelBoard(gridSize, seed);
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeAsciiBase64(input: string): string {
  if (typeof btoa === 'function') {
    return btoa(input);
  }
  let out = '';
  for (let i = 0; i < input.length; i += 3) {
    const a = input.charCodeAt(i) & 0xff;
    const b = i + 1 < input.length ? input.charCodeAt(i + 1) & 0xff : 0;
    const c = i + 2 < input.length ? input.charCodeAt(i + 2) & 0xff : 0;
    const triplet = (a << 16) | (b << 8) | c;
    out += BASE64_ALPHABET[(triplet >> 18) & 63];
    out += BASE64_ALPHABET[(triplet >> 12) & 63];
    out += i + 1 < input.length ? BASE64_ALPHABET[(triplet >> 6) & 63] : '=';
    out += i + 2 < input.length ? BASE64_ALPHABET[triplet & 63] : '=';
  }
  return out;
}

function encodeSvgDataUri(svg: string): string {
  const compact = svg.replace(/\s+/g, ' ').trim();
  return `data:image/svg+xml;base64,${encodeAsciiBase64(compact)}`;
}

export function buildDailyArtworkDataUri(
  theme: DailyArtworkTheme,
  puzzleNumber: number
): string {
  const { bgTop, bgBottom, accentA, accentB, accentC, motif } = theme;
  let scene = '';
  switch (motif) {
    case 'skyline':
      scene = `<circle cx="388" cy="112" r="52" fill="${accentB}"/><circle cx="408" cy="100" r="46" fill="${bgTop}"/><rect x="34" y="210" width="76" height="270" fill="#161820"/><rect x="122" y="150" width="92" height="330" fill="#1D2230"/><rect x="228" y="185" width="84" height="295" fill="#161820"/><rect x="326" y="128" width="98" height="352" fill="#21283B"/><rect x="434" y="232" width="54" height="248" fill="#161820"/><rect x="52" y="232" width="16" height="16" fill="${accentA}"/><rect x="142" y="178" width="20" height="20" fill="${accentA}"/><rect x="176" y="220" width="20" height="20" fill="${accentC}"/><rect x="348" y="158" width="20" height="20" fill="${accentA}"/><rect x="384" y="196" width="20" height="20" fill="${accentB}"/><rect x="0" y="424" width="512" height="88" fill="${accentA}"/>`;
      break;
    case 'sunset':
      scene = `<circle cx="256" cy="236" r="128" fill="${accentA}"/><rect x="110" y="250" width="292" height="12" fill="${bgBottom}"/><rect x="110" y="276" width="292" height="16" fill="${bgBottom}"/><polygon points="0,350 150,210 280,350" fill="#161820"/><polygon points="210,350 368,188 512,350" fill="#201929"/><rect x="0" y="350" width="512" height="162" fill="#141320"/><line x1="0" y1="382" x2="512" y2="382" stroke="${accentC}" stroke-width="5"/><line x1="0" y1="428" x2="512" y2="428" stroke="${accentB}" stroke-width="5"/>`;
      break;
    case 'eclipse':
      scene = `<circle cx="256" cy="224" r="124" fill="${accentA}"/><circle cx="256" cy="224" r="102" fill="${accentB}"/><circle cx="256" cy="224" r="88" fill="#12101A"/><rect x="44" y="64" width="18" height="18" fill="${accentC}"/><rect x="442" y="84" width="20" height="20" fill="${accentB}"/><polygon points="0,420 120,336 256,404 392,326 512,418 512,512 0,512" fill="#161820"/><polygon points="200,512 256,374 312,512" fill="${accentC}"/>`;
      break;
    default:
      scene = `<circle cx="256" cy="200" r="96" fill="${accentA}"/><circle cx="116" cy="112" r="34" fill="${accentB}"/><polygon points="0,410 176,184 352,410" fill="#161820"/><polygon points="210,410 384,210 512,410" fill="#243B55"/><rect x="0" y="400" width="512" height="112" fill="${accentC}"/>`;
      break;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${bgTop}"/><stop offset="100%" stop-color="${bgBottom}"/></linearGradient></defs><rect width="512" height="512" fill="url(#bg)"/>${scene}<rect x="8" y="8" width="496" height="496" fill="none" stroke="rgba(244,243,239,0.22)" stroke-width="6"/><rect x="22" y="22" width="112" height="32" rx="6" fill="rgba(22,24,32,0.78)"/><text x="78" y="44" text-anchor="middle" font-family="monospace" font-size="18" font-weight="bold" fill="#F4F3EF">DAY #${puzzleNumber}</text></svg>`;
  return encodeSvgDataUri(svg);
}

/**
 * Offline fallback Daily Puzzle specification when no approved catalog photos are available.
 */
export function getDailyPuzzleSpec(
  dateKey: string = getLagosDateKey(),
  overrideGridSize?: GridSize
): DailyPuzzleSpec {
  const puzzleNumber = getDailyPuzzleNumber(dateKey);
  const gridSize = overrideGridSize ?? getRotatedFallbackGridSize(dateKey);
  const seed = hashStringToSeed(`tilecraft-daily:${dateKey}:${gridSize}`);
  const theme = DAILY_ARTWORK_THEMES[(puzzleNumber - 1) % DAILY_ARTWORK_THEMES.length];
  const board = generateSeededDuelBoard(gridSize, seed);
  const imageUri = buildDailyArtworkDataUri(theme, puzzleNumber);

  return {
    dateKey,
    puzzleNumber,
    seed,
    gridSize,
    theme,
    title: `Daily #${puzzleNumber} · ${theme.title}`,
    imageUri,
    board,
  };
}

/**
 * Computes streak bonus coins: +10 per consecutive streak day, capped at +50.
 */
export function computeDailyStreakBonusCoins(streakCount: number): number {
  const safe = Math.max(0, Math.floor(streakCount));
  return Math.min(DAILY_STREAK_BONUS_CAP, safe * DAILY_STREAK_BONUS_PER_DAY);
}

export function isStreakSaveAvailable(
  lastStreakSaveDate: string | null | undefined,
  todayDateKey: string
): boolean {
  if (!lastStreakSaveDate) return true;
  return diffDaysBetweenKeys(todayDateKey, lastStreakSaveDate) >= DAILY_STREAK_SAVE_COOLDOWN_DAYS;
}

/**
 * Records a Daily Puzzle completion with:
 * - Consecutive Lagos day streak increment (+1)
 * - Automatic 1 free Streak Save per 7 days covering a single missed day (gap === 2)
 * - Reset to 1 if missed > 1 day or missed 1 day while streak save is on cooldown
 * - Idempotent on same-day replays (never double-counts streak or awards extra bonus)
 */
export function recordDailyCompletionInProgress(
  prev: DailyProgressState,
  entry: DailyCompletionEntry
): {
  progress: DailyProgressState;
  alreadyCompletedToday: boolean;
  usedStreakSave: boolean;
  streakBonusCoins: number;
} {
  const existingIdx = prev.history.findIndex((h) => h.dateKey === entry.dateKey);
  if (existingIdx >= 0 || prev.lastCompletedDate === entry.dateKey) {
    return {
      progress: prev,
      alreadyCompletedToday: true,
      usedStreakSave: false,
      streakBonusCoins: 0,
    };
  }

  let nextStreak = 1;
  let usedStreakSave = false;
  let nextSaveDate = prev.lastStreakSaveDate ?? null;

  if (prev.lastCompletedDate && prev.currentStreak > 0) {
    const gap = diffDaysBetweenKeys(entry.dateKey, prev.lastCompletedDate);
    if (gap === 1) {
      nextStreak = prev.currentStreak + 1;
    } else if (
      gap === 2 &&
      isStreakSaveAvailable(prev.lastStreakSaveDate, entry.dateKey)
    ) {
      nextStreak = prev.currentStreak + 1;
      usedStreakSave = true;
      nextSaveDate = entry.dateKey;
    } else {
      nextStreak = 1;
    }
  }

  const nextBest = Math.max(prev.bestStreak, nextStreak);
  const storedEntry: DailyCompletionEntry = {
    ...entry,
    usedStreakSave,
  };
  const nextHistory = [storedEntry, ...prev.history]
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
    .slice(0, 60);

  return {
    progress: {
      currentStreak: nextStreak,
      bestStreak: nextBest,
      lastCompletedDate: entry.dateKey,
      lastStreakSaveDate: nextSaveDate,
      history: nextHistory,
    },
    alreadyCompletedToday: false,
    usedStreakSave,
    streakBonusCoins: computeDailyStreakBonusCoins(nextStreak),
  };
}

/**
 * Returns the active display streak as of `todayDateKey` (Africa/Lagos).
 * Accounts for the 1 free Streak Save per 7 days: if the player missed exactly
 * yesterday and has a streak save available, their streak stays alive today!
 */
export function getActiveDailyStreak(
  progress: DailyProgressState,
  todayDateKey: string = getLagosDateKey()
): number {
  if (!progress.lastCompletedDate || progress.currentStreak <= 0) return 0;
  const gap = diffDaysBetweenKeys(todayDateKey, progress.lastCompletedDate);
  if (gap === 0 || gap === 1) return progress.currentStreak;
  if (
    gap === 2 &&
    isStreakSaveAvailable(progress.lastStreakSaveDate, todayDateKey)
  ) {
    return progress.currentStreak;
  }
  return 0;
}

export function getDailyCompletionForDate(
  progress: DailyProgressState,
  dateKey: string = getLagosDateKey()
): DailyCompletionEntry | null {
  return progress.history.find((h) => h.dateKey === dateKey) ?? null;
}

/**
 * Evaluates Daily Puzzle coin award (normal solo coins + streak bonus 10/day up to 50)
 * strictly obeying BOTH the existing 150/day cap AND the minimum-time/move rule,
 * while guaranteeing 0 extra coins on practice replays.
 */
export function evaluateDailyWinCoins(input: {
  baseCoins: number;
  streakBonusCoins: number;
  alreadyCompletedToday: boolean;
  gridSize: GridSize;
  moves: number;
  elapsedSeconds: number;
  storedProgress: Partial<SoloRewardProgress>;
  now?: Date;
}): SoloWinCapEvaluation & { bonusCoinsAwarded: number } {
  if (input.alreadyCompletedToday) {
    return {
      coinsToAward: 0,
      bonusCoinsAwarded: 0,
      scaleApplied: 'capped',
      dailyCapReached: false,
      wasAlreadyAtCap: false,
      implausibleSolve: false,
      nextProgress: {
        soloCoinsEarnedToday: input.storedProgress.soloCoinsEarnedToday ?? 0,
        soloWinsToday: input.storedProgress.soloWinsToday ?? 0,
        soloRewardDate: input.storedProgress.soloRewardDate ?? null,
        soloRewardHighWaterDate: input.storedProgress.soloRewardHighWaterDate ?? null,
      },
    };
  }

  const baseEval = evaluateCappedSoloWinReward({
    baseCoins: input.baseCoins,
    gridSize: input.gridSize,
    moves: input.moves,
    elapsedSeconds: input.elapsedSeconds,
    storedProgress: input.storedProgress,
    now: input.now,
  });

  if (baseEval.implausibleSolve || baseEval.wasAlreadyAtCap) {
    return { ...baseEval, bonusCoinsAwarded: 0 };
  }

  const remainingAfterBase = Math.max(
    0,
    150 - baseEval.nextProgress.soloCoinsEarnedToday
  );
  const safeBonus = Math.max(
    0,
    Math.min(DAILY_STREAK_BONUS_CAP, Math.floor(input.streakBonusCoins))
  );
  const bonusCoinsAwarded = Math.min(remainingAfterBase, safeBonus);
  const totalAwarded = baseEval.coinsToAward + bonusCoinsAwarded;
  const nextCoinsToday =
    baseEval.nextProgress.soloCoinsEarnedToday + bonusCoinsAwarded;

  return {
    ...baseEval,
    coinsToAward: totalAwarded,
    bonusCoinsAwarded,
    dailyCapReached: nextCoinsToday >= 150,
    nextProgress: {
      ...baseEval.nextProgress,
      soloCoinsEarnedToday: nextCoinsToday,
    },
  };
}

/**
 * Generates the exact concise spoiler-free text share format (zero nicknames or PII):
 * e.g. "TileCraft Daily 06 Dec: 0:42, 21 moves, streak 5. tilecraft-five.vercel.app"
 */
export function buildDailyShareText(params: {
  dateKey: string;
  elapsedSeconds: number;
  moves: number;
  streak: number;
  url?: string;
}): string {
  const shortDate = formatShortDailyDate(params.dateKey);
  const timeStr = formatCompactDuration(params.elapsedSeconds);
  const url = params.url ?? 'tilecraft-five.vercel.app';
  return `TileCraft Daily ${shortDate}: ${timeStr}, ${params.moves} moves, streak ${Math.max(1, params.streak)}. ${url}`;
}
