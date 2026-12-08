import type { DuelHistoryEntry } from '../types/onlineDuel';
import { getExistingSessionUserId, getSupabaseClient } from './supabaseClient';

export const MAX_DUEL_HISTORY_ENTRIES = 50;

const DB_NAME = 'tilecraft_duel_history_db';
const DB_VERSION = 2;
const STORE_NAME = 'duel_race_history';

interface StoredDuelHistoryRecord extends Omit<DuelHistoryEntry, 'photoThumbUri'> {
  photoBlob: Blob | null;
}

const activeHistoryThumbUrls = new Map<string, string>();

function openHistoryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open duel history DB.'));
  });
}

async function uriToBlobSafe(uri: string | null): Promise<Blob | null> {
  if (!uri) return null;
  try {
    const res = await fetch(uri);
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

function getThumbObjectUrl(id: string, blob: Blob | null): string | null {
  if (!blob) return null;
  const prev = activeHistoryThumbUrls.get(id);
  if (prev) URL.revokeObjectURL(prev);
  const url = URL.createObjectURL(blob);
  activeHistoryThumbUrls.set(id, url);
  return url;
}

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
    // Cloud sync is strictly best-effort; local IndexedDB is authoritative.
  }
}

function toEntry(rec: StoredDuelHistoryRecord): DuelHistoryEntry {
  const { photoBlob, ...rest } = rec;
  return {
    ...rest,
    photoThumbUri: getThumbObjectUrl(rec.id, photoBlob),
  };
}

export async function saveDuelHistoryEntry(
  entry: DuelHistoryEntry
): Promise<{ ok: boolean; entries: DuelHistoryEntry[]; error?: string }> {
  try {
    const blob = await uriToBlobSafe(entry.photoThumbUri);
    const db = await openHistoryDb();
    const { photoThumbUri: _unused, ...meta } = entry;

    const record: StoredDuelHistoryRecord = {
      ...meta,
      photoBlob: blob,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to write duel history.'));
    });

    const all = await new Promise<StoredDuelHistoryRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredDuelHistoryRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });

    all.sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime());

    if (all.length > MAX_DUEL_HISTORY_ENTRIES) {
      const toPrune = all.slice(MAX_DUEL_HISTORY_ENTRIES);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const old of toPrune) {
          store.delete(old.id);
          const url = activeHistoryThumbUrls.get(old.id);
          if (url) {
            URL.revokeObjectURL(url);
            activeHistoryThumbUrls.delete(old.id);
          }
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    db.close();
    syncHistoryToCloudBestEffort(entry).catch(() => {});

    return {
      ok: true,
      entries: all.slice(0, MAX_DUEL_HISTORY_ENTRIES).map(toEntry),
    };
  } catch (err) {
    return {
      ok: false,
      entries: [],
      error: err instanceof Error ? err.message : 'Failed to save duel history.',
    };
  }
}

export async function loadDuelHistoryEntries(): Promise<DuelHistoryEntry[]> {
  try {
    const db = await openHistoryDb();
    const records = await new Promise<StoredDuelHistoryRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredDuelHistoryRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();

    records.sort(
      (a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime()
    );

    return records.slice(0, MAX_DUEL_HISTORY_ENTRIES).map(toEntry);
  } catch {
    return [];
  }
}

export async function replaceDuelHistoryEntries(
  entries: DuelHistoryEntry[]
): Promise<DuelHistoryEntry[]> {
  const kept = [...entries]
    .sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime())
    .slice(0, MAX_DUEL_HISTORY_ENTRIES);

  try {
    const db = await openHistoryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      for (const entry of kept) {
        const { photoThumbUri: _unused, ...meta } = entry;
        const rec: StoredDuelHistoryRecord = { ...meta, photoBlob: null };
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to replace duel history.'));
    });
    db.close();
  } catch {
    // Best-effort IndexedDB write
  }

  return kept;
}
