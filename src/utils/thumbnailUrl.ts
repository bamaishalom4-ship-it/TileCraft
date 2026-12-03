export const COMMUNITY_THUMB_MAX_PX = 256;
export const THUMB_CACHE_CONTROL_SECONDS = '31536000'; // 1 year immutable cache

let cachedWebPSupport: boolean | null = null;

/**
 * Detects whether the current runtime supports decoding WebP thumbnails.
 */
export function supportsWebPThumbnails(): boolean {
  if (cachedWebPSupport !== null) return cachedWebPSupport;
  if (typeof document === 'undefined') {
    cachedWebPSupport = true;
    return true;
  }
  try {
    const canvas = document.createElement('canvas');
    if (typeof canvas.getContext === 'function') {
      cachedWebPSupport = canvas
        .toDataURL('image/webp')
        .startsWith('data:image/webp');
      return cachedWebPSupport;
    }
  } catch {
    // Fallback conservatively
  }
  cachedWebPSupport = false;
  return false;
}

export function resetThumbnailSupportCache(): void {
  cachedWebPSupport = null;
}

/**
 * Derives the deterministic sibling 256px WebP thumbnail storage path stored
 * right beside the original puzzle image (e.g. `uid/17123.jpg` -> `uid/17123_thumb.webp`).
 */
export function deriveSiblingThumbnailPath(
  storagePath: string,
  ext: 'webp' | 'jpg' = 'webp'
): string {
  const clean = storagePath.trim();
  if (!clean) return '';
  if (/_thumb\.(?:webp|jpe?g)$/i.test(clean)) return clean;
  const dotIdx = clean.lastIndexOf('.');
  const slashIdx = clean.lastIndexOf('/');
  if (dotIdx > slashIdx) {
    return `${clean.slice(0, dotIdx)}_thumb.${ext}`;
  }
  return `${clean}_thumb.${ext}`;
}

/**
 * Derives the deterministic public sibling `_thumb.webp` URL right beside an original
 * Supabase `puzzle-images` object URL.
 */
export function deriveSiblingThumbnailUrl(imageUrl: string): string | null {
  if (!imageUrl) return null;
  const marker = '/storage/v1/object/public/puzzle-images/';
  const idx = imageUrl.indexOf(marker);
  if (idx === -1) return null;

  const [withoutQuery] = imageUrl.split('?');
  const prefix = withoutQuery.slice(0, idx + marker.length);
  const relPath = withoutQuery.slice(idx + marker.length);
  if (!relPath || /_thumb\.(?:webp|jpe?g)$/i.test(relPath)) {
    return null;
  }

  return `${prefix}${deriveSiblingThumbnailPath(relPath, 'webp')}`;
}

/**
 * Returns the ordered candidate URLs for loading a 256px WebP Community thumbnail:
 * 1. Explicit `thumbnailUrl` column if present (populated on publish & backfill)
 * 2. Deterministic sibling `_thumb.webp` beside the original (works even before migration 007)
 * 3. Full `imageUrl` as automatic fallback so no item is ever broken
 */
export function getCommunityThumbnailCandidates(
  imageUrl: string,
  thumbnailUrl?: string | null
): string[] {
  const candidates: string[] = [];
  const pushUnique = (u: string | null | undefined) => {
    if (u && u.trim().length > 0 && !candidates.includes(u)) {
      candidates.push(u);
    }
  };

  if (thumbnailUrl && thumbnailUrl.trim().length > 0) {
    pushUnique(thumbnailUrl.trim());
  } else if (supportsWebPThumbnails()) {
    pushUnique(deriveSiblingThumbnailUrl(imageUrl));
  }

  pushUnique(imageUrl);
  return candidates;
}
