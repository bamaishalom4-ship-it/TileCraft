import type {
  MarketplacePuzzle,
  MarketplaceSort,
  PuzzleCategory,
} from '../types/marketplace';
import {
  checkMetadataPersonalData,
  MILD_CARTOON_ACTION_LABEL,
} from './moderationPolicy';

export const AUTO_QUARANTINE_FLAG_THRESHOLD = 3;

const CLIENT_BLOCKED_TERMS = [
  'nsfw',
  'nude',
  'naked',
  'porn',
  'xxx',
  'hentai',
  'gore',
  'explicit',
  'fuck',
  'shit',
  'bitch',
  'cunt',
  'dick',
  'cock',
  'pussy',
  'slut',
  'whore',
  'nazi',
  'hitler',
  'faggot',
  'nigger',
  'nigga',
  'rape',
];

const GENERATED_CRAFTER_NAME_RE = /^crafter_[a-f0-9]{4,}$/i;
const CREATOR_NAME_ALLOWED_RE = /^[A-Za-z0-9 _-]+$/;

/**
 * Formats a stored author_name for display:
 * - Auto-generated default names like "Crafter_c5ac37" render as "Community".
 * - Blank/missing names also fall back to "Community".
 */
export function formatDisplayCreatorName(rawName?: string | null): string {
  const trimmed = (rawName ?? '').trim();
  if (!trimmed || GENERATED_CRAFTER_NAME_RE.test(trimmed)) {
    return 'Community';
  }
  return trimmed;
}

/**
 * Truncates a creator display name at `maxChars` (default 12) with an ellipsis.
 */
export function truncateCreatorDisplayName(rawName?: string | null, maxChars = 12): string {
  const display = formatDisplayCreatorName(rawName);
  const chars = Array.from(display);
  if (chars.length <= maxChars) return display;
  return `${chars.slice(0, maxChars).join('')}…`;
}

/**
 * Validates the Publish Sheet "Creator name" field:
 * - 3 to 16 characters
 * - Letters, numbers, spaces, underscore (_), and dash (-)
 * - Screened against the basic profanity & safety word list and PII check
 */
export function validateCreatorName(name: string): {
  valid: boolean;
  cleaned: string;
  reason?: string;
} {
  const cleaned = name.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 3) {
    return {
      valid: false,
      cleaned,
      reason: 'Creator name must be at least 3 characters.',
    };
  }
  if (cleaned.length > 16) {
    return {
      valid: false,
      cleaned,
      reason: 'Creator name must be 16 characters or fewer.',
    };
  }
  if (!CREATOR_NAME_ALLOWED_RE.test(cleaned)) {
    return {
      valid: false,
      cleaned,
      reason: 'Use only letters, numbers, spaces, underscores, or dashes.',
    };
  }
  if (checkMetadataPersonalData(cleaned)) {
    return {
      valid: false,
      cleaned,
      reason: 'Please do not include personal information in your creator name.',
    };
  }
  const lower = cleaned.toLowerCase();
  for (const term of CLIENT_BLOCKED_TERMS) {
    const regex = new RegExp(`\\b${term}\\b`, 'i');
    if (regex.test(lower) || (term.length >= 4 && lower.replace(/[\s_-]+/g, '').includes(term))) {
      return {
        valid: false,
        cleaned,
        reason: 'Please choose a family-friendly creator name.',
      };
    }
  }
  return { valid: true, cleaned };
}

/**
 * Fast client-side title safety check executed before uploading bytes to Storage
 * (mirrored server-side inside the `moderate-puzzle` Supabase Edge Function).
 */
export function validatePuzzleTitleSafety(title: string): {
  valid: boolean;
  shortReason?: string;
  reason?: string;
} {
  const trimmed = title.trim();
  if (trimmed.length < 2) {
    return { valid: false, reason: 'Title must be at least 2 characters.' };
  }
  if (trimmed.length > 40) {
    return { valid: false, reason: 'Title must be 40 characters or fewer.' };
  }

  const piiReason = checkMetadataPersonalData(trimmed);
  if (piiReason) {
    return {
      valid: false,
      shortReason: piiReason,
      reason: `This image can't be published because it may contain ${piiReason}. You can still play it privately.`,
    };
  }

  const lower = trimmed.toLowerCase();
  for (const term of CLIENT_BLOCKED_TERMS) {
    const regex = new RegExp(`\\b${term}\\b`, 'i');
    if (regex.test(lower)) {
      const shortReason = term === 'gore' ? 'graphic violence' : 'sexual content';
      return {
        valid: false,
        shortReason,
        reason: `This image can't be published because it may contain ${shortReason}. You can still play it privately.`,
      };
    }
  }

  return { valid: true };
}

/**
 * Items flagged for copyright cannot be sold for coins.
 */
export function getEffectivePuzzlePrice(
  puzzle: Pick<MarketplacePuzzle, 'coinPrice' | 'copyrightFlagged'>
): number {
  if (puzzle.copyrightFlagged) return 0;
  return Math.max(0, puzzle.coinPrice);
}

/**
 * Calculates the creator royalty credited when another player unlocks a paid UGC puzzle.
 * Matches the PostgreSQL RPC `purchase_marketplace_puzzle`: 20% rounded up, min 5 coins.
 */
export function calculateCreatorRoyalty(coinPrice: number): number {
  if (coinPrice <= 0) return 0;
  return Math.max(5, Math.ceil(coinPrice * 0.2));
}

/**
 * Returns true if a puzzle has reached the community flag threshold for auto-quarantine.
 */
export function shouldAutoQuarantine(flagCount: number): boolean {
  return flagCount >= AUTO_QUARANTINE_FLAG_THRESHOLD;
}

/**
 * Filters approved puzzles by category, search query, and "Hide action art" preference,
 * then sorts for the Marketplace feed.
 */
export function filterAndSortMarketplace(
  puzzles: MarketplacePuzzle[],
  options: {
    category: PuzzleCategory | 'All';
    searchQuery: string;
    sort: MarketplaceSort;
    hideActionArt?: boolean;
  }
): MarketplacePuzzle[] {
  const q = options.searchQuery.trim().toLowerCase();

  const filtered = puzzles.filter((p) => {
    if (p.moderationStatus !== 'approved') return false;
    if (options.hideActionArt && p.contentLabel === MILD_CARTOON_ACTION_LABEL) {
      return false;
    }
    if (options.category !== 'All' && p.category !== options.category) return false;
    if (q.length > 0) {
      const hay = `${p.title} ${p.authorName} ${p.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    if (options.sort === 'trending') {
      return b.downloadCount - a.downloadCount;
    }
    if (options.sort === 'lowest-price') {
      return (
        getEffectivePuzzlePrice(a) - getEffectivePuzzlePrice(b) ||
        b.downloadCount - a.downloadCount
      );
    }
    // newest
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}
