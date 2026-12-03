import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSmallThumbnailUrl,
  COMMUNITY_THUMB_MAX_PX,
  getCommunityThumbnailCandidates,
  markSupabaseTransformUnavailable,
  resetThumbnailSupportCache,
} from '../thumbnailUrl';

describe('Community Picks Thumbnail URL Builder', () => {
  it('builds a <=256px WebP Supabase render URL with automatic original fallback', () => {
    resetThumbnailSupportCache();
    const orig =
      'https://example.supabase.co/storage/v1/object/public/puzzle-images/u1/1234.jpg';

    const thumb = buildSmallThumbnailUrl(orig, { maxPx: 512, preferWebP: true });
    assert.ok(thumb);
    assert.ok(thumb.includes('/storage/v1/render/image/public/puzzle-images/u1/1234.jpg'));
    assert.ok(thumb.includes(`width=${COMMUNITY_THUMB_MAX_PX}`));
    assert.ok(thumb.includes(`height=${COMMUNITY_THUMB_MAX_PX}`));
    assert.ok(thumb.includes('format=webp'));

    const candidates = getCommunityThumbnailCandidates(orig);
    assert.equal(candidates.length, 2);
    assert.equal(candidates[1], orig);
  });

  it('skips Supabase transform URLs immediately once marked unavailable for the session', () => {
    resetThumbnailSupportCache();
    const orig =
      'https://example.supabase.co/storage/v1/object/public/puzzle-images/u1/5678.jpg';
    markSupabaseTransformUnavailable();

    assert.equal(buildSmallThumbnailUrl(orig), null);
    assert.deepEqual(getCommunityThumbnailCandidates(orig), [orig]);
    resetThumbnailSupportCache();
  });
});
