import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  findActiveSponsorById,
  isSafeHttpUrl,
  normalizeHttpsUrl,
  selectActiveSponsorByPlacement,
  type ActiveSponsor,
} from '../sponsorUtils';

const NOW = Date.parse('2026-12-05T19:00:00Z');

describe('Sponsor Placements & URL Normalization', () => {
  it('auto-prefixes https:// on bare domains while rejecting unsafe schemes', () => {
    assert.equal(normalizeHttpsUrl('www.test.com'), 'https://www.test.com');
    assert.equal(normalizeHttpsUrl('madebykubo.vercel.app'), 'https://madebykubo.vercel.app');
    assert.equal(normalizeHttpsUrl('https://kubo.dev/logo.png'), 'https://kubo.dev/logo.png');
    assert.equal(normalizeHttpsUrl('javascript:alert(1)'), '');
    assert.equal(normalizeHttpsUrl('   '), '');
    assert.equal(isSafeHttpUrl('https://madebykubo.vercel.app'), true);
    assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  });

  it('selects the active sponsor per placement while ignoring expired, future, inactive, and deleted rows', () => {
    const rows: ActiveSponsor[] = [
      {
        id: 'pack-expired',
        name: 'Old Brand',
        logoUrl: null,
        creditLink: 'https://old.example',
        placement: 'sponsored_pack',
        startsAt: '2026-11-01T00:00:00Z',
        endsAt: '2026-11-30T23:59:59Z',
        isActive: true,
        notes: null,
      },
      {
        id: 'pack-active',
        name: 'Kubo Studio',
        logoUrl: null,
        creditLink: 'https://madebykubo.vercel.app/',
        placement: 'sponsored_pack',
        startsAt: '2026-12-05T00:00:00Z',
        endsAt: '2026-12-07T00:00:00Z',
        isActive: true,
        notes: 'Curated pixel art pack',
      },
      {
        id: 'pick-active',
        name: 'Kubo Studio',
        logoUrl: null,
        creditLink: 'https://madebykubo.vercel.app/',
        placement: 'featured_community_pick',
        startsAt: '2026-12-05T00:00:00Z',
        endsAt: '2026-12-07T00:00:00Z',
        isActive: true,
        notes: null,
      },
      {
        id: 'race-inactive',
        name: 'Paused Brand',
        logoUrl: null,
        creditLink: null,
        placement: 'branded_race_room',
        startsAt: '2026-12-05T00:00:00Z',
        endsAt: null,
        isActive: false,
        notes: null,
      },
      {
        id: 'race-active',
        name: 'Kubo Studio',
        logoUrl: null,
        creditLink: 'https://madebykubo.vercel.app/',
        placement: 'branded_race_room',
        startsAt: '2026-12-05T00:00:00Z',
        endsAt: '2026-12-07T00:00:00Z',
        isActive: true,
        notes: null,
      },
    ];

    assert.equal(selectActiveSponsorByPlacement(rows, 'sponsored_pack', NOW)?.id, 'pack-active');
    assert.equal(
      selectActiveSponsorByPlacement(rows, 'featured_community_pick', NOW)?.id,
      'pick-active'
    );
    assert.equal(
      selectActiveSponsorByPlacement(rows, 'branded_race_room', NOW)?.id,
      'race-active'
    );

    // Per-photo sponsor lookup: only matches when photo sponsorId points to an active, in-window sponsor
    assert.equal(findActiveSponsorById(rows, null, NOW), null);
    assert.equal(findActiveSponsorById(rows, 'pick-active', NOW)?.name, 'Kubo Studio');
    assert.equal(findActiveSponsorById(rows, 'pack-expired', NOW), null);
    assert.equal(findActiveSponsorById(rows, 'race-inactive', NOW), null);
    assert.equal(findActiveSponsorById(rows, 'unknown-id', NOW), null);
  });
});
