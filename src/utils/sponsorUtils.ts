export type SponsorPlacement =
  | 'sponsored_pack'
  | 'featured_community_pick'
  | 'branded_race_room';

export interface ActiveSponsor {
  id: string;
  name: string;
  logoUrl: string | null;
  creditLink: string | null;
  placement: SponsorPlacement;
  startsAt: string;
  endsAt: string | null;
  isActive: boolean;
  notes: string | null;
  deletedAt?: string | null;
  createdAt?: string;
}

/**
 * Normalizes user-entered web URLs (e.g. "www.example.com" -> "https://www.example.com")
 * so admin inputs always satisfy the Postgres `^https?://` check constraint.
 */
export function normalizeHttpsUrl(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    // Reject non-http(s) schemes like javascript: or data:
    return '';
  }
  return `https://${trimmed}`;
}

export function isSafeHttpUrl(url: string | null | undefined): url is string {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

/**
 * Pure filter returning the most recent active, non-deleted sponsor for a given placement
 * whose `startsAt`..`endsAt` window includes `nowMs`.
 */
export function selectActiveSponsorByPlacement(
  sponsors: ActiveSponsor[],
  placement: SponsorPlacement,
  nowMs: number = Date.now()
): ActiveSponsor | null {
  const eligible = sponsors.filter((s) => {
    if (!s || !s.id || s.placement !== placement) return false;
    if (!s.isActive || s.deletedAt) return false;

    const startMs = Date.parse(s.startsAt);
    if (Number.isNaN(startMs) || startMs > nowMs) return false;

    if (s.endsAt) {
      const endMs = Date.parse(s.endsAt);
      if (Number.isNaN(endMs) || endMs < nowMs) return false;
    }

    return s.name.trim().length > 0;
  });

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    const startDiff = Date.parse(b.startsAt) - Date.parse(a.startsAt);
    if (startDiff !== 0) return startDiff;
    const ca = a.createdAt ? Date.parse(a.createdAt) : 0;
    const cb = b.createdAt ? Date.parse(b.createdAt) : 0;
    return cb - ca;
  });

  return eligible[0];
}

/**
 * Resolves an active, non-deleted, in-window sponsor strictly matching a puzzle's `sponsorId`.
 * Returns `null` when the puzzle is unlinked (`sponsorId` is empty) or the sponsor is inactive/expired.
 */
export function findActiveSponsorById(
  sponsors: ActiveSponsor[],
  sponsorId: string | null | undefined,
  nowMs: number = Date.now()
): ActiveSponsor | null {
  const cleanId = (sponsorId ?? '').trim();
  if (!cleanId) return null;
  const match = sponsors.find((s) => s && s.id === cleanId);
  if (!match || !match.isActive || match.deletedAt) return null;

  const startMs = Date.parse(match.startsAt);
  if (Number.isNaN(startMs) || startMs > nowMs) return null;

  if (match.endsAt) {
    const endMs = Date.parse(match.endsAt);
    if (Number.isNaN(endMs) || endMs < nowMs) return null;
  }

  return match.name.trim().length > 0 ? match : null;
}
