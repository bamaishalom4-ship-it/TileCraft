import type { AdminSponsor, SponsorReportRange } from '../admin/types';

export interface LagosDateRange {
  range: SponsorReportRange;
  dateFrom: string; // YYYY-MM-DD in Africa/Lagos
  dateTo: string;   // YYYY-MM-DD in Africa/Lagos
  startIso: string; // Inclusive UTC ISO corresponding to 00:00:00+01:00
  endExclusiveIso: string; // Exclusive UTC ISO corresponding to next day 00:00:00+01:00
}

export interface SponsorBrandGroup {
  brandKey: string;
  brandName: string;
  primarySponsorId: string;
  sponsorIds: string[];
  sponsors: AdminSponsor[];
  activePlacementCount: number;
}

export type PhotoTrackingStatus = 'not_tracked' | 'partial' | 'tracked';

const LAGOS_OFFSET_MS = 60 * 60 * 1000; // Africa/Lagos is fixed WAT (UTC+1, no DST)

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatUtcDateKey(year: number, month1Based: number, day: number): string {
  return `${year}-${pad2(month1Based)}-${pad2(day)}`;
}

/**
 * Converts a UTC timestamp into its Africa/Lagos (WAT, UTC+1) YYYY-MM-DD calendar key.
 */
export function toLagosDateKey(tsMs: number): string {
  const shifted = new Date(tsMs + LAGOS_OFFSET_MS);
  return formatUtcDateKey(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate()
  );
}

/**
 * Adds whole calendar days to a YYYY-MM-DD key using pure UTC calendar math.
 */
export function addCalendarDays(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return formatUtcDateKey(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Converts an Africa/Lagos YYYY-MM-DD midnight into its exact UTC ISO string.
 */
export function lagosMidnightToUtcIso(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, 0, 0, 0) - LAGOS_OFFSET_MS;
  return new Date(utcMs).toISOString();
}

/**
 * Computes inclusive Africa/Lagos calendar date boundaries for Sponsor Reports.
 * Supported ranges: '7d', '30d', 'this_month', 'last_month', 'all'.
 */
export function computeLagosDateRange(
  range: SponsorReportRange,
  nowMs: number = Date.now(),
  earliestAllTimeDateKey?: string | null
): LagosDateRange {
  const todayKey = toLagosDateKey(nowMs);
  const [y, m] = todayKey.split('-').map(Number);

  let dateFrom: string;
  let dateTo: string;

  switch (range) {
    case '7d':
      dateFrom = addCalendarDays(todayKey, -6);
      dateTo = todayKey;
      break;
    case '30d':
      dateFrom = addCalendarDays(todayKey, -29);
      dateTo = todayKey;
      break;
    case 'this_month':
      dateFrom = formatUtcDateKey(y, m, 1);
      dateTo = todayKey;
      break;
    case 'last_month': {
      const firstOfThisMonth = new Date(Date.UTC(y, m - 1, 1));
      const lastOfPrevMonth = new Date(Date.UTC(y, m - 1, 0));
      const prevYear = lastOfPrevMonth.getUTCFullYear();
      const prevMonth = lastOfPrevMonth.getUTCMonth() + 1;
      const prevLastDay = lastOfPrevMonth.getUTCDate();
      void firstOfThisMonth;
      dateFrom = formatUtcDateKey(prevYear, prevMonth, 1);
      dateTo = formatUtcDateKey(prevYear, prevMonth, prevLastDay);
      break;
    }
    case 'all':
    default: {
      const candidate =
        earliestAllTimeDateKey && /^\d{4}-\d{2}-\d{2}$/.test(earliestAllTimeDateKey)
          ? earliestAllTimeDateKey <= todayKey
            ? earliestAllTimeDateKey
            : todayKey
          : addCalendarDays(todayKey, -29);
      dateFrom = candidate;
      dateTo = todayKey;
      break;
    }
  }

  return {
    range,
    dateFrom,
    dateTo,
    startIso: lagosMidnightToUtcIso(dateFrom),
    endExclusiveIso: lagosMidnightToUtcIso(addCalendarDays(dateTo, 1)),
  };
}

/**
 * Safe percentage rate calculation (CTR / completion rate).
 * Always returns `null` when denominator is <= 0 or inputs are non-finite.
 * Never produces NaN or Infinity.
 */
export function computeRatePercent(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
  decimals: number = 2
): number | null {
  if (
    typeof numerator !== 'number' ||
    typeof denominator !== 'number' ||
    !Number.isFinite(numerator) ||
    !Number.isFinite(denominator) ||
    denominator <= 0 ||
    numerator < 0
  ) {
    return null;
  }
  const factor = Math.pow(10, Math.max(0, Math.min(4, decimals)));
  return Math.round(((numerator * 100) / denominator) * factor) / factor;
}

/**
 * Formats a nullable percentage rate for UI and PDF.
 * Returns an em-dash ('—') when null/invalid so zero-denominator rates never show NaN.
 */
export function formatRatePercent(
  rate: number | null | undefined,
  decimals: number = 2
): string {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    return '—';
  }
  return `${rate.toFixed(decimals)}%`;
}

export type ClickRateStatus = 'ok' | 'empty' | 'insufficient_data';

export interface ClickRateResult {
  rate: number | null;
  status: ClickRateStatus;
  display: string;
}

/**
 * Computes click-through rate (CTR) safely for Sponsor Reports and PDF export.
 * - Normal case (`impressions > 0` and `clicks <= impressions`): returns `0.00%`–`100.00%`.
 * - Zero impressions and zero clicks: returns `'—'` (never NaN/Infinity).
 * - Clicks above impressions (including `clicks > 0` with `0` impressions): never returns > 100%;
 *   keeps real counts intact and returns `'Not enough data'`.
 */
export function computeClickRate(
  clicks: number | null | undefined,
  impressions: number | null | undefined,
  decimals: number = 2
): ClickRateResult {
  const safeClicks =
    typeof clicks === 'number' && Number.isFinite(clicks) && clicks >= 0 ? clicks : null;
  const safeImpressions =
    typeof impressions === 'number' && Number.isFinite(impressions) && impressions >= 0
      ? impressions
      : null;

  if (safeClicks === null || safeImpressions === null) {
    return { rate: null, status: 'empty', display: '—' };
  }

  if (safeImpressions === 0) {
    if (safeClicks > 0) {
      return { rate: null, status: 'insufficient_data', display: 'Not enough data' };
    }
    return { rate: null, status: 'empty', display: '—' };
  }

  if (safeClicks > safeImpressions) {
    return { rate: null, status: 'insufficient_data', display: 'Not enough data' };
  }

  const rate = computeRatePercent(safeClicks, safeImpressions, decimals);
  if (rate === null || rate > 100) {
    return { rate: null, status: 'insufficient_data', display: 'Not enough data' };
  }
  return {
    rate,
    status: 'ok',
    display: formatRatePercent(rate, decimals),
  };
}

export function formatClickRate(
  clicks: number | null | undefined,
  impressions: number | null | undefined,
  decimals: number = 2
): string {
  return computeClickRate(clicks, impressions, decimals).display;
}

export interface SponsorRaceRecord {
  raceId?: string | null;
  sessionId: string;
  raceNumber: number;
  playStartsAt?: string | null;
  finishedAt?: string | null;
  winnerRole?: 'host' | 'guest' | null;
}

/**
 * Counts sponsor-linked races ONCE per race (never once per player).
 * Deduplicates by `raceId` (or `sessionId:raceNumber`), ignores unjoined invite rooms
 * that never started a race, and strictly guarantees `finished <= started`.
 */
export function summarizeSponsorRaces(
  races: SponsorRaceRecord[]
): { started: number; finished: number } {
  const seen = new Map<string, { started: boolean; finished: boolean }>();

  for (const r of races) {
    const key =
      r.raceId && r.raceId.trim().length > 0
        ? `id:${r.raceId.trim()}`
        : `sr:${r.sessionId}:${r.raceNumber}`;
    const isFinished = Boolean(r.finishedAt || r.winnerRole);
    const isStarted = Boolean(r.playStartsAt || isFinished);
    if (!isStarted) continue;

    const prev = seen.get(key);
    if (prev) {
      prev.started = true;
      if (isFinished) prev.finished = true;
    } else {
      seen.set(key, { started: true, finished: isFinished });
    }
  }

  let started = 0;
  let finished = 0;
  for (const entry of seen.values()) {
    if (entry.started) started += 1;
    if (entry.started && entry.finished) finished += 1;
  }

  return {
    started,
    finished: Math.min(finished, started),
  };
}

/**
 * Determines whether sponsor-linked photo play metrics (`puzzle_start`/`puzzle_complete`
 * with `sponsor_id`) are fully tracked, partially tracked, or not tracked for a date range.
 */
export function classifyPhotoTrackingStatus(
  rangeFrom: string,
  rangeTo: string,
  trackedFromDate: string | null | undefined
): PhotoTrackingStatus {
  if (!trackedFromDate || !/^\d{4}-\d{2}-\d{2}$/.test(trackedFromDate)) {
    return 'not_tracked';
  }
  if (rangeTo < trackedFromDate) {
    return 'not_tracked';
  }
  if (rangeFrom < trackedFromDate) {
    return 'partial';
  }
  return 'tracked';
}

export function formatPhotoTrackingNote(
  status: PhotoTrackingStatus,
  trackedFromDate: string | null | undefined
): string {
  if (status === 'not_tracked' || !trackedFromDate) {
    return 'Not tracked in this date range.';
  }
  if (status === 'partial') {
    return `Tracked from ${trackedFromDate} (days before ${trackedFromDate} are not tracked).`;
  }
  return `Tracked from ${trackedFromDate}`;
}

/**
 * Groups `public.sponsors` rows (one row per placement) by brand name so the
 * Sponsor Reports page presents one consolidated report per sponsor brand.
 */
export function groupSponsorsByBrand(sponsors: AdminSponsor[]): SponsorBrandGroup[] {
  const map = new Map<string, SponsorBrandGroup>();

  for (const s of sponsors) {
    if (s.deletedAt) continue;
    const brandName = (s.name || 'Unnamed Sponsor').trim();
    const brandKey = brandName.toLowerCase();
    const existing = map.get(brandKey);
    if (existing) {
      existing.sponsorIds.push(s.id);
      existing.sponsors.push(s);
      if (s.isActive) existing.activePlacementCount += 1;
    } else {
      map.set(brandKey, {
        brandKey,
        brandName,
        primarySponsorId: s.id,
        sponsorIds: [s.id],
        sponsors: [s],
        activePlacementCount: s.isActive ? 1 : 0,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.brandName.localeCompare(b.brandName)
  );
}

/**
 * Formats a YYYY-MM-DD Lagos key as a crisp human date like "Dec 7, 2026".
 */
export function formatLagosHumanDate(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return `${months[monthIdx] ?? parts[1]} ${day}, ${year}`;
}
