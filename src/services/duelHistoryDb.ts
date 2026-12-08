import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import type { DuelHistoryEntry } from '../types/onlineDuel';
import { getExistingSessionUserId, getSupabaseClient } from './supabaseClient';

export const MAX_DUEL_HISTORY_ENTRIES = 50;
const HISTORY_META_KEY = 'tilecraft_duel_race_history_v2';

async function syncHistoryToCloudBestEffort(entry: DuelHistoryEntry): Promise<void> {
  try {
    const userId = await getExistingSessionUserId();
    if (!userId) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase.from('online_duel_history').upsert(
      {
        user_id: userId,
        race_key: entry.id,
        session_id: entry.sessionId,
        race_number: entry.raceNumber,
        code: entry.code,
        grid_size: entry.gridSize,
        my_name: entry.myName,
        opponent_name: entry.opponentName,
        winner_name: entry.winnerName,
        outcome: entry.outcome,
        winning_time_ms: entry.winningTimeMs,
        my_tiles_correct: entry.myTilesCorrect,
        opponent_tiles_correct: entry.opponentTilesCorrect,
        my_hints_used: entry.myHintsUsed,
        opponent_hints_used: entry.opponentHintsUsed,
        my_session_score: entry.mySessionScore,
        opponent_session_score: entry.opponentSessionScore,
        played_at: entry.playedAt,
      },
      { onConflict: 'user_id,race_key' }
    );
  } catch {
    // Best-effort cloud sync
  }
}

export async function loadDuelHistoryEntries(): Promise<DuelHistoryEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(HISTORY_META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DuelHistoryEntry[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime())
      .slice(0, MAX_DUEL_HISTORY_ENTRIES);
  } catch {
    return [];
  }
}

export async function saveDuelHistoryEntry(
  entry: DuelHistoryEntry
): Promise<{ ok: boolean; entries: DuelHistoryEntry[]; error?: string }> {
  try {
    let savedThumbUri = entry.photoThumbUri;
    if (entry.photoThumbUri && FileSystem.documentDirectory) {
      try {
        const dir = `${FileSystem.documentDirectory}duel-history/`;
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
        const dest = `${dir}${entry.id}.jpg`;
        if (entry.photoThumbUri.startsWith('http')) {
          await FileSystem.downloadAsync(entry.photoThumbUri, dest);
          savedThumbUri = dest;
        } else if (entry.photoThumbUri.startsWith('file://')) {
          await FileSystem.copyAsync({ from: entry.photoThumbUri, to: dest });
          savedThumbUri = dest;
        }
      } catch {
        // Keep original URI fallback
      }
    }

    const storedEntry: DuelHistoryEntry = {
      ...entry,
      photoThumbUri: savedThumbUri,
    };

    const existing = await loadDuelHistoryEntries();
    const merged = [
      storedEntry,
      ...existing.filter((e) => e.id !== storedEntry.id),
    ].sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime());

    const kept = merged.slice(0, MAX_DUEL_HISTORY_ENTRIES);
    const pruned = merged.slice(MAX_DUEL_HISTORY_ENTRIES);
    for (const old of pruned) {
      if (old.photoThumbUri?.startsWith('file://')) {
        FileSystem.deleteAsync(old.photoThumbUri, { idempotent: true }).catch(() => {});
      }
    }

    await AsyncStorage.setItem(HISTORY_META_KEY, JSON.stringify(kept));
    syncHistoryToCloudBestEffort(storedEntry).catch(() => {});

    return { ok: true, entries: kept };
  } catch (err) {
    return {
      ok: false,
      entries: [],
      error: err instanceof Error ? err.message : 'Failed to save duel history.',
    };
  }
}

export async function replaceDuelHistoryEntries(
  entries: DuelHistoryEntry[]
): Promise<DuelHistoryEntry[]> {
  try {
    const kept = [...entries]
      .sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime())
      .slice(0, MAX_DUEL_HISTORY_ENTRIES);
    await AsyncStorage.setItem(HISTORY_META_KEY, JSON.stringify(kept));
    return kept;
  } catch {
    return entries.slice(0, MAX_DUEL_HISTORY_ENTRIES);
  }
}
