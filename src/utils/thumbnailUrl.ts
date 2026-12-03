export const COMMUNITY_THUMB_MAX_PX = 256;
export const THUMB_CACHE_CONTROL_SECONDS = '31536000'; // 1 year immutable cache

let cachedWebPSupport: boolean | null = null;
let supabaseTransformAvailable: boolean | null = null;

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

/**
 * Marks Supabase Storage Image Transformation (`/storage/v1/render/image/...`)
 * as unavailable for the current session (e.g. Supabase Free plan) so subsequent
 * thumbnails skip the transform URL with zero wasted latency.
 */
export function markSupabaseTransformUnavailable(): void {
  supabaseTransformAvailable = false;
}

export function isSupabaseTransformUnavailable(): boolean {
  return supabaseTransformAvailable === false;
}

export function resetThumbnailSupportCache(): void {
  cachedWebPSupport = null;
  supabaseTransformAvailable = null;
}

/**
 * Builds an optimized <=256px WebP thumbnail URL for Supabase Storage public objects
 * when Image Transformations are available, returning null if the URL isn't transformable
 * or transforms were already detected as unavailable.
 */
export function buildSmallThumbnailUrl(
  imageUrl: string,
  options?: { maxPx?: number; preferWebP?: boolean; forceTransform?: boolean }
): string | null {
  if (!imageUrl || (!options?.forceTransform && supabaseTransformAvailable === false)) {
    return null;
  }

  const marker = '/storage/v1/object/public/';
  const idx = imageUrl.indexOf(marker);
  if (idx === -1) return null;

  const maxPx = Math.min(COMMUNITY_THUMB_MAX_PX, Math.max(64, options?.maxPx ?? COMMUNITY_THUMB_MAX_PX));
  const useWebP = options?.preferWebP ?? supportsWebPThumbnails();
  const base = imageUrl.slice(0, idx);
  const rest = imageUrl.slice(idx + marker.length).split('?')[0];
  const params = new URLSearchParams({
    width: String(maxPx),
    height: String(maxPx),
    resize: 'cover',
    quality: '75',
  });
  if (useWebP) {
    params.set('format', 'webp');
  }
  return `${base}/storage/v1/render/image/public/${rest}?${params.toString()}`;
}

/**
 * Returns the ordered candidate URLs for loading a Community Picks thumbnail:
 * 1. Small 256px WebP Supabase render URL (when applicable and not marked unavailable)
 * 2. Original public image URL as automatic fallback
 */
export function getCommunityThumbnailCandidates(imageUrl: string): string[] {
  const candidates: string[] = [];
  const small = buildSmallThumbnailUrl(imageUrl);
  if (small && small !== imageUrl) {
    candidates.push(small);
  }
  if (imageUrl) {
    candidates.push(imageUrl);
  }
  return candidates;
}
