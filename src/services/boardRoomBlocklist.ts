import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const BLOCKLIST_KEY = 'tilecraft_board_blocked_tokens_v1';
const MAX_BLOCKED_TOKENS = 200;

async function readRaw(): Promise<string | null> {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(BLOCKLIST_KEY);
    }
    return await AsyncStorage.getItem(BLOCKLIST_KEY);
  } catch {
    return null;
  }
}

async function writeRaw(val: string): Promise<void> {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(BLOCKLIST_KEY, val);
    } else {
      await AsyncStorage.setItem(BLOCKLIST_KEY, val);
    }
  } catch {
    // Best-effort device storage
  }
}

/**
 * Loads opaque player block tokens stored strictly on this device.
 * Never uploaded to user accounts or exposed publicly.
 */
export async function loadBlockedBoardTokens(): Promise<string[]> {
  const raw = await readRaw();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t): t is string => typeof t === 'string' && /^blk_[a-f0-9]{12,32}$/i.test(t))
      .slice(0, MAX_BLOCKED_TOKENS);
  } catch {
    return [];
  }
}

export async function addBlockedBoardToken(token: string): Promise<string[]> {
  const clean = token.trim();
  if (!/^blk_[a-f0-9]{12,32}$/i.test(clean)) {
    return loadBlockedBoardTokens();
  }
  const existing = await loadBlockedBoardTokens();
  if (existing.includes(clean)) return existing;
  const next = [clean, ...existing].slice(0, MAX_BLOCKED_TOKENS);
  await writeRaw(JSON.stringify(next));
  return next;
}
