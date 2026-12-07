import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapPuzzleModeToAnalyticsSource,
  mapSponsorPlacementToAnalytics,
  sanitizeAnalyticsEvent,
} from '../analyticsSanitizer';

describe('Privacy-Safe Analytics Sanitizer', () => {
  it('strips all personal data, nicknames, emails, photos, and free text', () => {
    const clean = sanitizeAnalyticsEvent('puzzle_complete', {
      size: 4,
      source: 'custom',
      seconds: 42.6,
      moves: 31,
      coins_awarded: 35,
      nickname: 'Shalom',
      email: 'user@example.com',
      photoUrl: 'https://secret/photo.jpg',
      freeText: 'my personal photo title',
      ip: '1.2.3.4',
    });

    assert.deepEqual(clean, {
      name: 'puzzle_complete',
      props: {
        size: 4,
        source: 'custom',
        seconds: 43,
        moves: 31,
        coins_awarded: 35,
      },
    });
  });

  it('rejects unknown event names and malformed sponsor events', () => {
    assert.equal(sanitizeAnalyticsEvent('track_user_email', { email: 'a@b.com' }), null);
    assert.equal(
      sanitizeAnalyticsEvent('sponsor_impression', { sponsor_id: '', placement: 'pack' }),
      null
    );
    assert.equal(
      sanitizeAnalyticsEvent('sponsor_click', { sponsor_id: 'sp-1', placement: 'invalid' }),
      null
    );
  });

  it('validates sponsor, duel, coin, and app_open events strictly', () => {
    assert.deepEqual(
      sanitizeAnalyticsEvent('app_open', { first_open: true, install_mode: 'installed' }),
      { name: 'app_open', props: { first_open: true, install_mode: 'installed' } }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('sponsor_click', {
        sponsor_id: 'sp-pack-1',
        placement: 'pack',
        extra: 'stripped',
      }),
      {
        name: 'sponsor_click',
        props: { sponsor_id: 'sp-pack-1', placement: 'pack' },
      }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('coins_spent', { reason: 'hint', amount: 25 }),
      { name: 'coins_spent', props: { reason: 'hint' } }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('duel_finished', { winner: true, opponentName: 'Alice' }),
      { name: 'duel_finished', props: { winner: true } }
    );
    assert.equal(mapPuzzleModeToAnalyticsSource('marketplace'), 'community');
    assert.equal(mapPuzzleModeToAnalyticsSource('photo'), 'custom');
    assert.equal(mapPuzzleModeToAnalyticsSource('classic'), 'quick');
    assert.equal(mapSponsorPlacementToAnalytics('sponsored_pack'), 'pack');
    assert.equal(mapSponsorPlacementToAnalytics('featured_community_pick'), 'featured');
    assert.equal(mapSponsorPlacementToAnalytics('branded_race_room'), 'race_room');
  });

  it('Option B: allowlists optional valid UUID sponsor_id on puzzle_start & puzzle_complete only', () => {
    const validUpper = '50000000-0000-4000-8000-00000000000A';
    const validLower = validUpper.toLowerCase();

    // Valid UUID accepted & normalized lowercase
    assert.deepEqual(
      sanitizeAnalyticsEvent('puzzle_start', {
        size: 4,
        source: 'community',
        sponsor_id: ` ${validUpper} `,
      }),
      {
        name: 'puzzle_start',
        props: { size: 4, source: 'community', sponsor_id: validLower },
      }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('puzzle_complete', {
        size: 3,
        source: 'daily',
        seconds: 28,
        moves: 20,
        coins_awarded: 35,
        sponsor_id: validLower,
      }),
      {
        name: 'puzzle_complete',
        props: {
          size: 3,
          source: 'daily',
          seconds: 28,
          moves: 20,
          coins_awarded: 35,
          sponsor_id: validLower,
        },
      }
    );

    // Malformed sponsor_id is silently dropped without rejecting the event
    assert.deepEqual(
      sanitizeAnalyticsEvent('puzzle_start', {
        size: 4,
        source: 'community',
        sponsor_id: 'not-a-uuid-at-all',
      }),
      {
        name: 'puzzle_start',
        props: { size: 4, source: 'community' },
      }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('puzzle_complete', {
        size: 3,
        source: 'quick',
        seconds: 22,
        moves: 18,
        coins_awarded: 20,
        sponsor_id: 'Kubo Studio <script>',
      }),
      {
        name: 'puzzle_complete',
        props: {
          size: 3,
          source: 'quick',
          seconds: 22,
          moves: 18,
          coins_awarded: 20,
        },
      }
    );

    // Events without sponsor_id continue to pass identically
    assert.deepEqual(
      sanitizeAnalyticsEvent('puzzle_start', { size: 5, source: 'quick' }),
      { name: 'puzzle_start', props: { size: 5, source: 'quick' } }
    );

    // Non-eligible events (e.g. puzzle_abandon) must strip sponsor_id silently
    assert.deepEqual(
      sanitizeAnalyticsEvent('puzzle_abandon', {
        size: 4,
        source: 'community',
        seconds: 15,
        sponsor_id: validLower,
      }),
      { name: 'puzzle_abandon', props: { size: 4, source: 'community', seconds: 15 } }
    );
  });

  it('Migration 020: allowlists optional UUID sponsor_id on duel_* and share_clicked (incl. duel_invite)', () => {
    const validUpper = '50000000-0000-4000-8000-000000000001';
    const validLower = validUpper.toLowerCase();

    // Valid UUID accepted on duel_created, duel_joined, duel_finished, duel_abandoned
    assert.deepEqual(
      sanitizeAnalyticsEvent('duel_created', { sponsor_id: ` ${validUpper} ` }),
      { name: 'duel_created', props: { sponsor_id: validLower } }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('duel_joined', { sponsor_id: validLower }),
      { name: 'duel_joined', props: { sponsor_id: validLower } }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('duel_finished', { winner: true, sponsor_id: validLower }),
      { name: 'duel_finished', props: { winner: true, sponsor_id: validLower } }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('duel_abandoned', { sponsor_id: validLower }),
      { name: 'duel_abandoned', props: { sponsor_id: validLower } }
    );

    // Malformed sponsor_id dropped silently without rejecting event
    assert.deepEqual(
      sanitizeAnalyticsEvent('duel_created', { sponsor_id: 'bad-id-not-uuid' }),
      { name: 'duel_created', props: {} }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('duel_finished', { winner: false, sponsor_id: 'Kubo Studio' }),
      { name: 'duel_finished', props: { winner: false } }
    );

    // Events without sponsor_id behave identically
    assert.deepEqual(sanitizeAnalyticsEvent('duel_created'), {
      name: 'duel_created',
      props: {},
    });

    // share_clicked supports duel_invite, result_card, daily + optional UUID sponsor_id
    assert.deepEqual(
      sanitizeAnalyticsEvent('share_clicked', { type: 'duel_invite', sponsor_id: validUpper }),
      { name: 'share_clicked', props: { type: 'duel_invite', sponsor_id: validLower } }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('share_clicked', { type: 'result_card', sponsor_id: 'malformed' }),
      { name: 'share_clicked', props: { type: 'result_card' } }
    );
    assert.deepEqual(
      sanitizeAnalyticsEvent('share_clicked', { type: 'daily' }),
      { name: 'share_clicked', props: { type: 'daily' } }
    );
  });
});
