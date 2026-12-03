import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMUNITY_THUMB_MAX_PX,
  deriveSiblingThumbnailPath,
  deriveSiblingThumbnailUrl,
  getCommunityThumbnailCandidates,
  resetThumbnailSupportCache,
  THUMB_CACHE_CONTROL_SECONDS,
} from '../thumbnailUrl';

describe('Community Picks 256px WebP Thumbnail Helpers', () => {
  it('derives deterministic sibling _thumb.webp storage paths', () => {
    assert.equal(COMMUNITY_THUMB_MAX_PX, 256);
    assert.equal(THUMB_CACHE_CONTROL_SECONDS, '31536000');
    assert.equal(
      deriveSiblingThumbnailPath('user-1/1712345678.jpg'),
      'user-1/1712345678_thumb.webp'
    );
    assert.equal(
      deriveSiblingThumbnailPath('user-1/1712345678.png', 'webp'),
      'user-1/1712345678_thumb.webp'
    );
    assert.equal(
      deriveSiblingThumbnailPath('user-1/1712345678_thumb.webp'),
      'user-1/1712345678_thumb.webp'
    );
  });

  it('derives sibling _thumb.webp public URLs right beside puzzle-images originals', () => {
    const orig =
      'https://example.supabase.co/storage/v1/object/public/puzzle-images/u1/1234.jpg';
    const expected =
      'https://example.supabase.co/storage/v1/object/public/puzzle-images/u1/1234_thumb.webp';

    assert.equal(deriveSiblingThumbnailUrl(orig), expected);
    assert.equal(deriveSiblingThumbnailUrl(expected), null);
    assert.equal(deriveSiblingThumbnailUrl('https://cdn.example.com/photo.jpg'), null);
  });

  it('prefers explicit thumbnailUrl when provided and falls back to full imageUrl', () => {
    resetThumbnailSupportCache();
    const orig =
      'https://example.supabase.co/storage/v1/object/public/puzzle-images/u1/5678.jpg';
    const explicitThumb =
      'https://example.supabase.co/storage/v1/object/public/puzzle-images/u1/5678_thumb.webp';

    assert.deepEqual(getCommunityThumbnailCandidates(orig, explicitThumb), [
      explicitThumb,
      orig,
    ]);
  });

  it('derives sibling _thumb.webp candidate automatically when thumbnailUrl is absent', () => {
    resetThumbnailSupportCache();
    const orig =
      'https://example.supabase.co/storage/v1/object/public/puzzle-images/u1/9012.jpg';
    const expectedSibling =
      'https://example.supabase.co/storage/v1/object/public/puzzle-images/u1/9012_thumb.webp';

    assert.deepEqual(getCommunityThumbnailCandidates(orig, null), [
      expectedSibling,
      orig,
    ]);
  });
});
