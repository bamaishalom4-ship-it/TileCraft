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
});
