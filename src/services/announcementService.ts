import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  selectActiveAnnouncement,
  type ActiveAnnouncement,
} from '../utils/announcementUtils';

const DISMISSED_STORAGE_KEY = 'tilecraft_dismissed_announcements_v1';
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

let cachedRows: ActiveAnnouncement[] | null = null;
let cachedAtMs = 0;

async function loadDismissedIds(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(DISMISSED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

export async function dismissAnnouncement(id: string): Promise<void> {
  if (!id) return;
  try {
    const existing = await loadDismissedIds();
    existing.add(id);
    // Cap stored IDs at 50 most recent
    const next = Array.from(existing).slice(-50);
    await AsyncStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal
  }
}

export async function fetchActivePlayerAnnouncement(): Promise<ActiveAnnouncement | null> {
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.onLine === 'boolean' &&
    !navigator.onLine
  ) {
    return null;
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  const nowMs = Date.now();
  const dismissedIds = await loadDismissedIds();

  if (cachedRows && nowMs - cachedAtMs < CACHE_TTL_MS) {
    return selectActiveAnnouncement(cachedRows, dismissedIds, nowMs);
  }

  const supabase = getSupabaseClient();
  if (!supabase) return null;

  try {
    const nowIso = new Date(nowMs).toISOString();
    const { data, error } = await supabase
      .from('announcements')
      .select('id, title, message, starts_at, ends_at, is_enabled, deleted_at, created_at')
      .is('deleted_at', null)
      .eq('is_enabled', true)
      .lte('starts_at', nowIso)
      .order('starts_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(5);

    if (error || !Array.isArray(data)) {
      return null;
    }

    const mapped: ActiveAnnouncement[] = data.map((row) => ({
      id: String(row.id),
      title: String(row.title ?? ''),
      message: String(row.message ?? ''),
      startsAt: String(row.starts_at ?? nowIso),
      endsAt: row.ends_at ? String(row.ends_at) : null,
      isEnabled: Boolean(row.is_enabled),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      createdAt: row.created_at ? String(row.created_at) : undefined,
    }));

    cachedRows = mapped;
    cachedAtMs = nowMs;

    return selectActiveAnnouncement(mapped, dismissedIds, nowMs);
  } catch {
    return null;
  }
}
