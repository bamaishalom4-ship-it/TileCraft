import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBoardAcceptanceRate,
  formatBoardAcceptanceRate,
  formatBoardAge,
  formatBoardCountdown,
  validateAndSanitizeBoardNickname,
} from '../boardRoomUtils';
import { sanitizeAnalyticsEvent } from '../analyticsSanitizer';

describe('Board Room Utilities, Nickname Filter & Analytics Allowlist', () => {
  it('sanitizes links & social handles and rejects offensive or empty nicknames', () => {
    // Valid clean nickname
    const clean = validateAndSanitizeBoardNickname('  Pixel   Racer  ');
    assert.equal(clean.ok, true);
    assert.equal(clean.nickname, 'Pixel Racer');

    // Strips URLs and @handles embedded alongside a real nickname
    const withLink = validateAndSanitizeBoardNickname('Kubo https://spam.io @badhandle');
    assert.equal(withLink.ok, true);
    assert.equal(withLink.nickname, 'Kubo');

    // Rejects link-only / handle-only nicknames
    assert.equal(validateAndSanitizeBoardNickname('https://evil.com').ok, false);
    assert.equal(validateAndSanitizeBoardNickname('@myhandle').ok, false);
    assert.equal(validateAndSanitizeBoardNickname('join.gg/free').ok, false);

    // Rejects offensive terms & leetspeak obfuscations
    assert.equal(validateAndSanitizeBoardNickname('fuckyou').ok, false);
    assert.equal(validateAndSanitizeBoardNickname('sh1thead').ok, false);
    assert.equal(validateAndSanitizeBoardNickname('f u c k').ok, false);
    assert.equal(validateAndSanitizeBoardNickname('TelegramScam').ok, false);

    // Enforces length bounds (min 2, max 18)
    assert.equal(validateAndSanitizeBoardNickname('A').ok, false);
    const longNick = validateAndSanitizeBoardNickname('SuperLongNicknameExceeds18Chars');
    assert.equal(longNick.ok, true);
    assert.ok(longNick.nickname.length <= 18);
  });

  it('formats relative age and M:SS countdown timers cleanly', () => {
    const now = Date.parse('2026-12-07T20:00:00.000Z');
    assert.equal(formatBoardAge('2026-12-07T19:59:50.000Z', now), 'Just now');
    assert.equal(formatBoardAge('2026-12-07T19:59:15.000Z', now), '45s ago');
    assert.equal(formatBoardAge('2026-12-07T19:56:00.000Z', now), '4m ago');

    assert.equal(formatBoardCountdown('2026-12-07T20:04:52.000Z', now), '4:52');
    assert.equal(formatBoardCountdown('2026-12-07T20:00:05.000Z', now), '0:05');
    assert.equal(formatBoardCountdown('2026-12-07T19:59:00.000Z', now), '0:00');
  });

  it('computes Board Room funnel acceptance rate safely with dash on zero denominator', () => {
    assert.equal(computeBoardAcceptanceRate(0, 0), null);
    assert.equal(formatBoardAcceptanceRate(null), '-');
    assert.equal(formatBoardAcceptanceRate(Number.NaN), '-');
    assert.equal(computeBoardAcceptanceRate(3, 4), 75);
    assert.equal(formatBoardAcceptanceRate(75), '75.0%');
  });

  it('allowlists all 5 Board Room analytics events with UUID sponsor_id and drops malformed or PII fields', () => {
    const validUuid = '50000000-0000-4000-8000-000000000001';

    const created = sanitizeAnalyticsEvent('board_listing_created', {
      grid_size: 4,
      photo_source: 'community',
      sponsor_id: validUuid,
      nickname: 'ShouldBeStripped',
      email: 'no@pii.com',
    });
    assert.deepEqual(created, {
      name: 'board_listing_created',
      props: { grid_size: 4, photo_source: 'community', sponsor_id: validUuid },
    });

    // Malformed sponsor_id is dropped silently without rejecting event
    const reqBadSponsor = sanitizeAnalyticsEvent('board_join_requested', {
      grid_size: 3,
      sponsor_id: 'not-a-uuid',
    });
    assert.deepEqual(reqBadSponsor, {
      name: 'board_join_requested',
      props: { grid_size: 3 },
    });

    const accepted = sanitizeAnalyticsEvent('board_join_accepted', {
      grid_size: 5,
      sponsor_id: validUuid,
    });
    assert.deepEqual(accepted, {
      name: 'board_join_accepted',
      props: { grid_size: 5, sponsor_id: validUuid },
    });

    const rejected = sanitizeAnalyticsEvent('board_join_rejected', {
      grid_size: 3,
      reason: 'expired',
    });
    assert.deepEqual(rejected, {
      name: 'board_join_rejected',
      props: { grid_size: 3, reason: 'expired' },
    });

    const expired = sanitizeAnalyticsEvent('board_listing_expired', {
      grid_size: 4,
    });
    assert.deepEqual(expired, {
      name: 'board_listing_expired',
      props: { grid_size: 4 },
    });
  });
});
