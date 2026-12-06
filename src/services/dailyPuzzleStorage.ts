import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  EMPTY_DAILY_PROGRESS,
  type DailyCompletionEntry,
  type DailyProgressState,
} from '../utils/dailyPuzzleUtils';

const DAILY_PROGRESS_KEY = 'tilecraft_daily_progress_v1';

function sanitizeEntry(raw: unknown): DailyCompletionEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<DailyCompletionEntry>;
  if (typeof r.dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.dateKey)) {
    return null;
  }
  const size = r.gridSize === 3 || r.gridSize === 4 || r.gridSize === 5 ? r.gridSize : 3;
  const stars = r.stars === 1 || r.stars === 2 || r.stars === 3 ? r.stars : 1;
  return {
    dateKey: r.dateKey,
    puzzleNumber: Math.max(1, Math.floor(Number(r.puzzleNumber) || 1)),
    gridSize: size,
    moves: Math.max(0, Math.floor(Number(r.moves) || 0)),
    elapsedSeconds: Math.max(0, Math.floor(Number(r.elapsedSeconds) || 0)),
    stars,
    rank: typeof r.rank === 'number' ? r.rank : null,
    usedStreakSave: Boolean(r.usedStreakSave),
    completedAt:
      typeof r.completedAt === 'string' ? r.completedAt : new Date().toISOString(),
  };
}

export async function loadDailyProgress(): Promise<DailyProgressState> {
  try {
    const raw =
      Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage
        ? window.localStorage.getItem(DAILY_PROGRESS_KEY)
        : await AsyncStorage.getItem(DAILY_PROGRESS_KEY);
    if (!raw) return EMPTY_DAILY_PROGRESS;
    const parsed = JSON.parse(raw) as Partial<DailyProgressState>;
    const history = Array.isArray(parsed.history)
      ? parsed.history
          .map(sanitizeEntry)
          .filter((x): x is DailyCompletionEntry => x !== null)
          .slice(0, 60)
      : [];
    return {
      currentStreak: Math.max(0, Math.floor(Number(parsed.currentStreak) || 0)),
      bestStreak: Math.max(0, Math.floor(Number(parsed.bestStreak) || 0)),
      lastCompletedDate:
        typeof parsed.lastCompletedDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastCompletedDate)
          ? parsed.lastCompletedDate
          : null,
      lastStreakSaveDate:
        typeof parsed.lastStreakSaveDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastStreakSaveDate)
          ? parsed.lastStreakSaveDate
          : null,
      history,
    };
  } catch {
    return EMPTY_DAILY_PROGRESS;
  }
}

export async function saveDailyProgress(
  progress: DailyProgressState
): Promise<void> {
  try {
    const serialized = JSON.stringify(progress);
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(DAILY_PROGRESS_KEY, serialized);
    } else {
      await AsyncStorage.setItem(DAILY_PROGRESS_KEY, serialized);
    }
  } catch {
    // Fail silently on restricted storage
  }
}
