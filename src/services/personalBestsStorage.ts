import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { GridSize } from '../types/puzzle';
import type { PersonalBestMap } from '../types/onlineDuel';

const BESTS_STORAGE_KEY = 'tilecraft_personal_bests_ms_v1';
const NICKNAME_STORAGE_KEY = 'tilecraft_duel_nickname_v1';
const DEVICE_ID_STORAGE_KEY = 'tilecraft_duel_device_id_v1';

async function readKey(key: string): Promise<string | null> {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

async function writeKey(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    } else {
      await AsyncStorage.setItem(key, value);
    }
  } catch {
    // Best-effort storage
  }
}

export async function loadPersonalBestsMs(): Promise<PersonalBestMap> {
  const raw = await readKey(BESTS_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as PersonalBestMap;
    const out: PersonalBestMap = {};
    for (const s of [3, 4, 5] as GridSize[]) {
      const val = parsed[s];
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        out[s] = val;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Updates personal best time (in ms) for a board size if `timeMs` beats the previous record.
 * Returns `{ isNewBest, previousBestMs, bests }`.
 */
export async function recordPersonalBestMs(
  gridSize: GridSize,
  timeMs: number
): Promise<{
  isNewBest: boolean;
  previousBestMs: number | null;
  bests: PersonalBestMap;
}> {
  const current = await loadPersonalBestsMs();
  const prev = current[gridSize] ?? null;
  if (!Number.isFinite(timeMs) || timeMs <= 0) {
    return { isNewBest: false, previousBestMs: prev, bests: current };
  }
  const isNewBest = prev === null || timeMs < prev;
  if (isNewBest) {
    const next: PersonalBestMap = { ...current, [gridSize]: Math.round(timeMs) };
    await writeKey(BESTS_STORAGE_KEY, JSON.stringify(next));
    return { isNewBest: true, previousBestMs: prev, bests: next };
  }
  return { isNewBest: false, previousBestMs: prev, bests: current };
}

export async function getOrCreateDuelDeviceId(): Promise<string> {
  const existing = await readKey(DEVICE_ID_STORAGE_KEY);
  if (existing && existing.length >= 12) return existing;
  let generated = '';
  try {
    const c = (globalThis as { crypto?: Crypto }).crypto;
    if (c && typeof c.randomUUID === 'function') {
      generated = `dev_${c.randomUUID().replace(/-/g, '')}`;
    } else if (c && typeof c.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      c.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      generated = `dev_${hex}`;
    }
  } catch {
    // Fallback below if WebCrypto unavailable
  }
  if (!generated) {
    generated = `dev_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 10)}${Math.random().toString(36).slice(2, 6)}`;
  }
  await writeKey(DEVICE_ID_STORAGE_KEY, generated);
  return generated;
}

export async function loadSavedDuelNickname(): Promise<string> {
  const raw = await readKey(NICKNAME_STORAGE_KEY);
  return raw ? raw.trim().slice(0, 18) : '';
}

export async function saveDuelNickname(name: string): Promise<string> {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 18);
  await writeKey(NICKNAME_STORAGE_KEY, clean);
  return clean;
}
