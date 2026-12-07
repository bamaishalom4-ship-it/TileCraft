import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPhotoTrackingStatus,
  computeClickRate,
  computeLagosDateRange,
  computeRatePercent,
  formatClickRate,
  formatPhotoTrackingNote,
  formatRatePercent,
  groupSponsorsByBrand,
  summarizeSponsorRaces,
  toLagosDateKey,
} from '../sponsorReportUtils';
import { findActiveSponsorById, type ActiveSponsor } from '../sponsorUtils';
import { sanitizeAnalyticsEvent } from '../analyticsSanitizer';
import { buildSponsorReportPdfHtml } from '../../admin/utils/sponsorReportPdf';
import type { AdminSponsor, SponsorReportData } from '../../admin/types';

describe('Sponsor Report Math, Africa/Lagos Boundaries & Option B Carry-Through', () => {
  it('computes CTR / completion rate safely and returns dash (never NaN) on zero denominator', () => {
    assert.equal(computeRatePercent(0, 0), null);
    assert.equal(computeRatePercent(5, 0), null);
    assert.equal(computeRatePercent(5, -10), null);
    assert.equal(computeRatePercent(Number.NaN, 100), null);
    assert.equal(formatRatePercent(null), '—');
    assert.equal(formatRatePercent(undefined), '—');
    assert.equal(formatRatePercent(Number.NaN), '—');

    assert.equal(computeRatePercent(7, 200, 2), 3.5);
    assert.equal(formatRatePercent(3.5, 2), '3.50%');
    assert.equal(computeRatePercent(3, 4, 1), 75);
    assert.equal(formatRatePercent(75, 1), '75.0%');
  });

  it('computes exact Africa/Lagos (UTC+1) calendar boundaries for all 5 ranges', () => {
    // 2026-12-06T23:30:00Z is ALREADY 2026-12-07 00:30 WAT in Africa/Lagos!
    const lagosRolloverMs = Date.parse('2026-12-06T23:30:00.000Z');
    assert.equal(toLagosDateKey(lagosRolloverMs), '2026-12-07');

    const r7 = computeLagosDateRange('7d', lagosRolloverMs);
    assert.equal(r7.dateFrom, '2026-12-01');
    assert.equal(r7.dateTo, '2026-12-07');
    assert.equal(r7.startIso, '2026-11-30T23:00:00.000Z');
    assert.equal(r7.endExclusiveIso, '2026-12-07T23:00:00.000Z');

    const r30 = computeLagosDateRange('30d', lagosRolloverMs);
    assert.equal(r30.dateFrom, '2026-11-08');
    assert.equal(r30.dateTo, '2026-12-07');

    const rThis = computeLagosDateRange('this_month', lagosRolloverMs);
    assert.equal(rThis.dateFrom, '2026-12-01');
    assert.equal(rThis.dateTo, '2026-12-07');

    const rLast = computeLagosDateRange('last_month', lagosRolloverMs);
    assert.equal(rLast.dateFrom, '2026-11-01');
    assert.equal(rLast.dateTo, '2026-11-30');

    // Year rollover: Jan 5, 2027 in Lagos -> last_month must be Dec 1-31, 2026
    const jan2027Ms = Date.parse('2027-01-05T10:00:00.000Z');
    const rLastYearRollover = computeLagosDateRange('last_month', jan2027Ms);
    assert.equal(rLastYearRollover.dateFrom, '2026-12-01');
    assert.equal(rLastYearRollover.dateTo, '2026-12-31');

    // All time respects earliest known Lagos date
    const rAll = computeLagosDateRange('all', lagosRolloverMs, '2026-10-15');
    assert.equal(rAll.dateFrom, '2026-10-15');
    assert.equal(rAll.dateTo, '2026-12-07');
  });

  it('classifies pre-tracking, partial, and tracked photo play windows accurately', () => {
    // No tracking data yet
    assert.equal(classifyPhotoTrackingStatus('2026-12-01', '2026-12-07', null), 'not_tracked');
    // Entire range ends before first tracked date -> Not tracked (never 0)
    assert.equal(
      classifyPhotoTrackingStatus('2026-11-01', '2026-11-30', '2026-12-05'),
      'not_tracked'
    );
    assert.match(
      formatPhotoTrackingNote('not_tracked', '2026-12-05'),
      /Not tracked/i
    );
    // Straddling range -> partial with explicit Tracked from date
    assert.equal(
      classifyPhotoTrackingStatus('2026-11-08', '2026-12-07', '2026-12-05'),
      'partial'
    );
    assert.match(
      formatPhotoTrackingNote('partial', '2026-12-05'),
      /Tracked from 2026-12-05/
    );
    // Fully inside tracked window
    assert.equal(
      classifyPhotoTrackingStatus('2026-12-05', '2026-12-07', '2026-12-05'),
      'tracked'
    );
    assert.equal(
      formatPhotoTrackingNote('tracked', '2026-12-05'),
      'Tracked from 2026-12-05'
    );
  });

  it('groups multi-placement sponsor rows by brand name and skips deleted rows', () => {
    const rows: AdminSponsor[] = [
      {
        id: '50000000-0000-4000-8000-000000000001',
        name: 'Kubo Studio',
        logoUrl: null,
        creditLink: null,
        placement: 'featured_community_pick',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: null,
        isActive: true,
        notes: null,
        deletedAt: null,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: '50000000-0000-4000-8000-000000000002',
        name: 'Kubo Studio',
        logoUrl: null,
        creditLink: null,
        placement: 'sponsored_pack',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: null,
        isActive: true,
        notes: null,
        deletedAt: null,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: '50000000-0000-4000-8000-000000000099',
        name: 'Deleted Brand',
        logoUrl: null,
        creditLink: null,
        placement: 'sponsored_pack',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: null,
        isActive: false,
        notes: null,
        deletedAt: '2026-12-02T00:00:00Z',
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];
    const groups = groupSponsorsByBrand(rows);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].brandName, 'Kubo Studio');
    assert.equal(groups[0].sponsorIds.length, 2);
    assert.equal(groups[0].activePlacementCount, 2);
  });

  it('carries the exact same sponsor_id from puzzle_start to puzzle_complete even if sponsor turns off mid-run', () => {
    const sponsorId = '50000000-0000-4000-8000-000000000002';
    const startMs = Date.parse('2026-12-07T10:00:00.000Z');
    const activeSponsorsAtStart: ActiveSponsor[] = [
      {
        id: sponsorId,
        name: 'Kubo Studio',
        logoUrl: null,
        creditLink: null,
        placement: 'sponsored_pack',
        startsAt: '2026-12-01T00:00:00.000Z',
        endsAt: '2026-12-31T00:00:00.000Z',
        isActive: true,
        notes: null,
      },
    ];

    // 1. Lock in sponsor_id at run start
    const lockedRunSponsorId =
      findActiveSponsorById(activeSponsorsAtStart, sponsorId, startMs)?.id ?? null;
    assert.equal(lockedRunSponsorId, sponsorId);

    const startEv = sanitizeAnalyticsEvent('puzzle_start', {
      size: 4,
      source: 'community',
      ...(lockedRunSponsorId ? { sponsor_id: lockedRunSponsorId } : {}),
    });

    // 2. Sponsor is switched off mid-run before the player solves the board
    const sponsorsAtComplete: ActiveSponsor[] = [
      { ...activeSponsorsAtStart[0], isActive: false },
    ];
    assert.equal(findActiveSponsorById(sponsorsAtComplete, sponsorId, startMs + 60_000), null);

    // 3. puzzle_complete still carries the run's locked sponsor_id
    const completeEv = sanitizeAnalyticsEvent('puzzle_complete', {
      size: 4,
      source: 'community',
      seconds: 60,
      moves: 45,
      coins_awarded: 35,
      ...(lockedRunSponsorId ? { sponsor_id: lockedRunSponsorId } : {}),
    });

    assert.equal(startEv?.props.sponsor_id, sponsorId);
    assert.equal(completeEv?.props.sponsor_id, sponsorId);
  });

  it('renders a one-page A4 PDF HTML with exact footer, zero NaN, and honest Not tracked labels', () => {
    const mockReport: SponsorReportData = {
      sponsorName: 'Kubo Studio',
      sponsorIds: ['50000000-0000-4000-8000-000000000001'],
      range: '30d',
      timezone: 'Africa/Lagos',
      dateFrom: '2026-11-08',
      dateTo: '2026-12-07',
      generatedAt: '2026-12-07T12:00:00.000Z',
      placements: [],
      totals: { impressions: 0, clicks: 0, ctr: null },
      placementBreakdown: [
        {
          placement: 'pack',
          label: 'Sponsored Pack',
          configured: true,
          notTracked: false,
          impressions: 0,
          clicks: 0,
          ctr: null,
        },
        {
          placement: 'daily_share',
          label: 'Daily Share Card',
          configured: false,
          notTracked: true,
          impressions: null,
          clicks: null,
          ctr: null,
        },
      ],
      photoEngagement: {
        status: 'partial',
        trackedFromDate: '2026-12-05',
        starts: 4,
        solves: 3,
        completionRate: 75,
        byPlacement: [],
      },
      duelsOnSponsorPhotos: {
        notTracked: false,
        status: 'partial',
        trackedFromDate: '2026-12-06',
        created: 2,
        finished: 2,
        races: 2,
      },
      sponsorShares: {
        status: 'partial',
        trackedFromDate: '2026-12-06',
        total: 4,
        byType: [
          { type: 'duel_invite', label: 'Duel Invite Shares', shares: 2 },
          { type: 'result_card', label: 'Duel Result Shares', shares: 2 },
        ],
      },
      dailyShares: { shares: 3, linkedDays: 1 },
      dailyTrend: [{ day: '2026-12-07', impressions: 0, clicks: 0 }],
    };

    const html = buildSponsorReportPdfHtml(mockReport, 'Kubo Studio', {
      instagramShares: '18',
      instagramSaves: '9',
      notes: 'Strong Daily Puzzle share engagement.',
    });

    assert.match(html, /@page\s*\{\s*size:\s*A4 portrait/i);
    assert.match(html, /Report by TileCraft, a game by MadeByKubo/);
    assert.match(html, /Tracked from 2026-12-05/);
    assert.match(html, /Tracked from 2026-12-06/);
    assert.match(html, /Races started \(sponsor photos\)/);
    assert.match(html, /Races finished \(sponsor photos\)/);
    assert.match(html, /Duel Invite Shares/);
    assert.match(html, /IG Shares<\/span>\s*<span class="ig-box-val">18<\/span>/);
    assert.match(html, /IG Saves<\/span>\s*<span class="ig-box-val">9<\/span>/);
    assert.ok(!/18\s*\/\s*9/.test(html), 'Instagram shares/saves must not be combined into a wrapping slash cell');
    assert.match(html, /Not tracked/);
    assert.match(html, /Strong Daily Puzzle share engagement\./);
    assert.ok(!/NaN|Infinity/.test(html), 'PDF HTML must never contain NaN or Infinity');
  });

  it('click rate helper handles 0 impressions, clicks above impressions, and normal cases without ever exceeding 100%', () => {
    // 0 impressions, 0 clicks -> clean em-dash (never NaN/Infinity)
    const zeroEmpty = computeClickRate(0, 0);
    assert.equal(zeroEmpty.rate, null);
    assert.equal(zeroEmpty.status, 'empty');
    assert.equal(zeroEmpty.display, '—');

    // 0 impressions, clicks > 0 -> Not enough data (never Infinity or > 100%)
    const zeroImpWithClicks = computeClickRate(2, 0);
    assert.equal(zeroImpWithClicks.rate, null);
    assert.equal(zeroImpWithClicks.status, 'insufficient_data');
    assert.equal(zeroImpWithClicks.display, 'Not enough data');

    // Clicks above impressions (e.g. 5 impressions, 6 clicks -> never 120%)
    const above100 = computeClickRate(6, 5);
    assert.equal(above100.rate, null);
    assert.equal(above100.status, 'insufficient_data');
    assert.equal(above100.display, 'Not enough data');
    assert.equal(formatClickRate(6, 5), 'Not enough data');

    // Normal cases (0%, partial, 100%)
    const zeroClicks = computeClickRate(0, 5);
    assert.equal(zeroClicks.rate, 0);
    assert.equal(zeroClicks.status, 'ok');
    assert.equal(zeroClicks.display, '0.00%');

    const normal = computeClickRate(3, 20);
    assert.equal(normal.rate, 15);
    assert.equal(normal.status, 'ok');
    assert.equal(normal.display, '15.00%');

    const full = computeClickRate(5, 5);
    assert.equal(full.rate, 100);
    assert.equal(full.status, 'ok');
    assert.equal(full.display, '100.00%');
  });

  it('race counting counts each two-player race once and never lets finished exceed started', () => {
    // A single 2-player race reported/referenced twice (e.g. host + guest) still counts ONCE
    const twoPlayerSingleRace = summarizeSponsorRaces([
      {
        raceId: 'race-001',
        sessionId: 'sess-001',
        raceNumber: 1,
        playStartsAt: '2026-12-07T14:00:00Z',
        finishedAt: '2026-12-07T14:01:20Z',
        winnerRole: 'host',
      },
      {
        raceId: 'race-001',
        sessionId: 'sess-001',
        raceNumber: 1,
        playStartsAt: '2026-12-07T14:00:00Z',
        finishedAt: '2026-12-07T14:01:20Z',
        winnerRole: 'host',
      },
    ]);
    assert.deepEqual(twoPlayerSingleRace, { started: 1, finished: 1 });

    // Multi-race session (rematch) + unjoined waiting room + unfinished in-progress race
    const mixed = summarizeSponsorRaces([
      // Unjoined invite code (never started) -> ignored
      {
        raceId: 'race-unjoined',
        sessionId: 'sess-unjoined',
        raceNumber: 1,
        playStartsAt: null,
        finishedAt: null,
        winnerRole: null,
      },
      // Completed Race 1
      {
        raceId: 'race-101',
        sessionId: 'sess-100',
        raceNumber: 1,
        playStartsAt: '2026-12-07T14:00:00Z',
        finishedAt: '2026-12-07T14:00:45Z',
        winnerRole: 'host',
      },
      // Play Again Race 2 (started, not finished)
      {
        raceId: 'race-102',
        sessionId: 'sess-100',
        raceNumber: 2,
        playStartsAt: '2026-12-07T14:02:00Z',
        finishedAt: null,
        winnerRole: null,
      },
    ]);
    assert.deepEqual(mixed, { started: 2, finished: 1 });
    assert.ok(mixed.finished <= mixed.started);
  });

  it('renders Not enough data in PDF totals and placement row when clicks exceed impressions', () => {
    const anomalyReport: SponsorReportData = {
      sponsorName: 'Kubo Studio',
      sponsorIds: ['50000000-0000-4000-8000-000000000001'],
      range: '7d',
      timezone: 'Africa/Lagos',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-07',
      generatedAt: '2026-12-07T19:00:00.000Z',
      placements: [],
      totals: { impressions: 5, clicks: 6, ctr: 120 },
      placementBreakdown: [
        {
          placement: 'featured',
          label: 'Featured Community Pick',
          configured: true,
          notTracked: false,
          impressions: 5,
          clicks: 6,
          ctr: 120,
        },
      ],
      photoEngagement: {
        status: 'tracked',
        trackedFromDate: '2026-12-07',
        starts: 4,
        solves: 3,
        completionRate: 75,
        byPlacement: [],
      },
      duelsOnSponsorPhotos: {
        notTracked: false,
        status: 'tracked',
        trackedFromDate: '2026-12-07',
        started: 1,
        created: 1,
        finished: 2, // intentionally bad legacy input to verify defensive clamp
        races: 2,
      },
      sponsorShares: {
        status: 'tracked',
        trackedFromDate: '2026-12-07',
        total: 2,
        byType: [{ type: 'result_card', label: 'Duel Result Shares', shares: 2 }],
      },
      dailyShares: { shares: 1, linkedDays: 1 },
      dailyTrend: [{ day: '2026-12-07', impressions: 5, clicks: 6 }],
    };

    const html = buildSponsorReportPdfHtml(anomalyReport, 'Kubo Studio', {
      instagramShares: '20',
      instagramSaves: '10',
      notes: 'Anomaly test note.',
    });

    assert.ok(!/120(\.00)?%/.test(html), 'PDF must never display a click rate above 100%');
    assert.match(html, /Not enough data/);
    assert.match(html, /Races started \(sponsor photos\)<\/td>\s*<td[^>]*><strong>1<\/strong>/);
    assert.match(html, /Races finished \(sponsor photos\)<\/td>\s*<td[^>]*><strong>1<\/strong>/);
    assert.match(html, /IG Shares<\/span>\s*<span class="ig-box-val">20<\/span>/);
    assert.match(html, /IG Saves<\/span>\s*<span class="ig-box-val">10<\/span>/);
  });
});
