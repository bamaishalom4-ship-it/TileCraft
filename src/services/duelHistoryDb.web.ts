import type { DuelHistoryEntry } from '../types/onlineDuel';
import { getExistingSessionUserId, getSupabaseClient } from './supabaseClient';

export const MAX_DUEL_HISTORY_ENTRIES = 50;

const DB_NAME = 'tilecraft_duel_history_db';
const DB_VERSION = 1;
const STORE_NAME = 'duel_history';

interface StoredDuelHistoryRecord {
  id: string;
  sessionId: string;
  code: string;
  playedAt: string;
  myName: string;
  opponentName: string;
  opponentLeft: boolean;
  rounds: DuelHistoryEntry['rounds'];
  myTotalMs: number | null;
  opponentTotalMs: number | null;
  outcome: DuelHistoryEntry['outcome'];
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
        db.createObjectStore(STORE_NAME, { keyPath: 'sessionId' });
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

function getThumbObjectUrl(sessionId: string, blob: Blob | null): string | null {
  if (!blob) return null;
  const prev = activeHistoryThumbUrls.get(sessionId);
  if (prev) URL.revokeObjectURL(prev);
  const url = URL.createObjectURL(blob);
  activeHistoryThumbUrls.set(sessionId, url);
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
        session_id: entry.sessionId,
        code: entry.code,
        played_at: entry.playedAt,
        my_name: entry.myName,
        opponent_name: entry.opponentName,
        opponent_left: entry.opponentLeft,
        rounds_json: entry.rounds,
        my_total_ms: entry.myTotalMs,
        opponent_total_ms: entry.opponentTotalMs,
        outcome: entry.outcome,
      },
      { onConflict: 'user_id,session_id' }
    );
  } catch {
    // Cloud sync is strictly best-effort; local IndexedDB is authoritative.
  }
}

export async function saveDuelHistoryEntry(
  entry: DuelHistoryEntry
): Promise<{ ok: boolean; entries: DuelHistoryEntry[]; error?: string }> {
  try {
    const blob = await uriToBlobSafe(entry.photoThumbUri);
    const db = await openHistoryDb();

    const record: StoredDuelHistoryRecord = {
      id: entry.id,
      sessionId: entry.sessionId,
      code: entry.code,
      playedAt: entry.playedAt,
      myName: entry.myName,
      opponentName: entry.opponentName,
      opponentLeft: entry.opponentLeft,
      rounds: entry.rounds,
      myTotalMs: entry.myTotalMs,
      opponentTotalMs: entry.opponentTotalMs,
      outcome: entry.outcome,
      photoBlob: blob,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to write duel history.'));
    });

    // Enforce max 50 most recent entries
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
          store.delete(old.sessionId);
          const url = activeHistoryThumbUrls.get(old.sessionId);
          if (url) {
            URL.revokeObjectURL(url);
            activeHistoryThumbUrls.delete(old.sessionId);
          }
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    db.close();

    syncHistoryToCloudBestEffort(entry).catch(() => {});

    const trimmed = all.slice(0, MAX_DUEL_HISTORY_ENTRIES).map((rec) => ({
      id: rec.id,
      sessionId: rec.sessionId,
      code: rec.code,
      playedAt: rec.playedAt,
      myName: rec.myName,
      opponentName: rec.opponentName,
      opponentLeft: rec.opponentLeft,
      photoThumbUri: getThumbObjectUrl(rec.sessionId, rec.photoBlob),
      rounds: rec.rounds,
      myTotalMs: rec.myTotalMs,
      opponentTotalMs: rec.opponentTotalMs,
      outcome: rec.outcome,
    }));

    return { ok: true, entries: trimmed };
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

    return records.slice(0, MAX_DUEL_HISTORY_ENTRIES).map((rec) => ({
      id: rec.id,
      sessionId: rec.sessionId,
      code: rec.code,
      playedAt: rec.playedAt,
      myName: rec.myName,
      opponentName: rec.opponentName,
      opponentLeft: rec.opponentLeft,
      photoThumbUri: getThumbObjectUrl(rec.sessionId, rec.photoBlob),
      rounds: rec.rounds,
      myTotalMs: rec.myTotalMs,
      opponentTotalMs: rec.opponentTotalMs,
      outcome: rec.outcome,
    }));
  } catch {
    return [];
  }
}
