import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  isSafeHttpUrl,
  type ActiveSponsor,
  type SponsorPlacement,
} from '../utils/sponsorUtils';

const VALID_PLACEMENTS: SponsorPlacement[] = [
  'sponsored_pack',
  'featured_community_pick',
  'branded_race_room',
];

const LOCAL_PREVIEW_MODE =
  (process.env.EXPO_PUBLIC_ADMIN_API_MODE ?? '').trim().toLowerCase() === 'local';

export async function fetchActivePublicSponsors(): Promise<ActiveSponsor[]> {
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.onLine === 'boolean' &&
    !navigator.onLine
  ) {
    return [];
  }

  if (LOCAL_PREVIEW_MODE && typeof window !== 'undefined') {
    try {
      const res = await fetch(`${window.location.origin}/api/public/sponsors`);
      if (!res.ok) return [];
      const json = (await res.json()) as { sponsors?: ActiveSponsor[] };
      return Array.isArray(json.sponsors) ? json.sponsors : [];
    } catch {
      return [];
    }
  }

  if (!isSupabaseConfigured()) {
    return [];
  }

  const supabase = getSupabaseClient();
  if (!supabase) return [];

  try {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('sponsors')
      .select(
        'id, name, logo_url, credit_link, placement, starts_at, ends_at, is_active, notes, deleted_at, created_at'
      )
      .is('deleted_at', null)
      .eq('is_active', true)
      .lte('starts_at', nowIso)
      .order('starts_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(20);

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data
      .filter((row) =>
        VALID_PLACEMENTS.includes(String(row.placement) as SponsorPlacement)
      )
      .map((row) => ({
        id: String(row.id),
        name: String(row.name ?? '').trim(),
        logoUrl: isSafeHttpUrl(row.logo_url ? String(row.logo_url) : null)
          ? String(row.logo_url).trim()
          : null,
        creditLink: isSafeHttpUrl(row.credit_link ? String(row.credit_link) : null)
          ? String(row.credit_link).trim()
          : null,
        placement: String(row.placement) as SponsorPlacement,
        startsAt: String(row.starts_at ?? nowIso),
        endsAt: row.ends_at ? String(row.ends_at) : null,
        isActive: Boolean(row.is_active),
        notes: row.notes ? String(row.notes).trim() : null,
        deletedAt: row.deleted_at ? String(row.deleted_at) : null,
        createdAt: row.created_at ? String(row.created_at) : undefined,
      }));
  } catch {
    return [];
  }
}
