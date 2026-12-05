import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  selectActiveAnnouncement,
  type ActiveAnnouncement,
} from '../announcementUtils';

const NOW = Date.parse('2026-12-05T18:00:00Z');

describe('In-Game Active Announcement Selection', () => {
  it('returns the newest active, enabled, undismissed announcement inside its date window', () => {
    const rows: ActiveAnnouncement[] = [
      {
        id: 'older',
        title: 'Older Event',
        message: 'Still active but older',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: '2026-12-10T00:00:00Z',
        isEnabled: true,
      },
      {
        id: 'newest',
        title: 'Weekend Photo Challenge',
        message: 'GET READY',
        startsAt: '2026-12-05T00:00:00Z',
        endsAt: '2026-12-07T00:00:00Z',
        isEnabled: true,
      },
    ];

    const picked = selectActiveAnnouncement(rows, new Set(), NOW);
    assert.equal(picked?.id, 'newest');
  });

  it('excludes disabled, deleted, scheduled future, expired, and dismissed announcements', () => {
    const rows: ActiveAnnouncement[] = [
      {
        id: 'disabled',
        title: 'Disabled',
        message: 'Nope',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: null,
        isEnabled: false,
      },
      {
        id: 'deleted',
        title: 'Deleted',
        message: 'Nope',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: null,
        isEnabled: true,
        deletedAt: '2026-12-04T00:00:00Z',
      },
      {
        id: 'future',
        title: 'Future',
        message: 'Not yet',
        startsAt: '2026-12-06T00:00:00Z',
        endsAt: null,
        isEnabled: true,
      },
      {
        id: 'expired',
        title: 'Expired',
        message: 'Too late',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: '2026-12-04T23:59:59Z',
        isEnabled: true,
      },
      {
        id: 'dismissed',
        title: 'Already Seen',
        message: 'Dismissed by player',
        startsAt: '2026-12-05T00:00:00Z',
        endsAt: null,
        isEnabled: true,
      },
    ];

    const picked = selectActiveAnnouncement(rows, new Set(['dismissed']), NOW);
    assert.equal(picked, null);
  });
});
