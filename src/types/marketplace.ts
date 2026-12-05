import type { GridSize } from './puzzle';

export type PuzzleCategory =
  | 'Art'
  | 'Nature'
  | 'Pets'
  | 'Retro'
  | 'Travel'
  | 'Abstract'
  | 'Other';

export const PUZZLE_CATEGORIES: PuzzleCategory[] = [
  'Art',
  'Nature',
  'Pets',
  'Retro',
  'Travel',
  'Abstract',
  'Other',
];

export type ModerationStatus = 'pending' | 'approved' | 'flagged' | 'rejected' | 'hidden';

export type ModerationOutcome = 'ALLOW' | 'REVIEW' | 'BLOCK';

export type ContentLabel = 'Mild cartoon action';

export type FlagReason =
  | 'copyright'
  | 'inappropriate'
  | 'other'
  | 'nsfw'
  | 'violence'
  | 'hate'
  | 'spam';

export type MarketplaceSort = 'trending' | 'newest' | 'lowest-price';

export interface ArtworkSignal {
  isIllustration: boolean;
  confidence: number;
  source: 'provider' | 'heuristic' | 'none';
}

export interface CreatorNotification {
  id: string;
  puzzleId: string | null;
  puzzleTitle: string;
  kind: 'moderation_approved' | 'moderation_rejected' | 'copyright_notice';
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface MarketplacePuzzle {
  id: string;
  authorId: string;
  authorName: string;
  title: string;
  category: PuzzleCategory;
  imageUrl: string;
  /** Optional 256px WebP sibling thumbnail URL for fast strip/card rendering. */
  thumbnailUrl?: string | null;
  storagePath: string;
  recommendedGridSize: GridSize;
  coinPrice: number;
  downloadCount: number;
  flagCount: number;
  moderationStatus: ModerationStatus;
  contentLabel?: ContentLabel | null;
  copyrightFlagged?: boolean;
  /** Optional photographer / artist credit name set via Admin Dashboard. */
  creditName?: string | null;
  /** Optional photographer / artist credit URL (Instagram or website). */
  creditLink?: string | null;
  /** Optional admin featured/pinned flag and Community Picks ordering. */
  isFeatured?: boolean;
  communityPickOrder?: number | null;
  /** Optional linked sponsor ID for Sponsored Pack / Featured Community Pick placements. */
  sponsorId?: string | null;
  createdAt: string;
  /** True when the current player owns or authored this puzzle. */
  isOwned?: boolean;
  /** True when the current player is the creator of this published puzzle. */
  isAuthor?: boolean;
}

export interface PublishPuzzlePayload {
  localImageUri: string;
  title: string;
  creatorName?: string;
  category: PuzzleCategory;
  recommendedGridSize: GridSize;
  coinPrice: number;
  copyrightConfirmed?: boolean;
  artworkSignal?: ArtworkSignal;
}

export interface PublishPuzzleResult {
  ok: boolean;
  outcome?: ModerationOutcome;
  puzzle?: MarketplacePuzzle;
  moderationStatus?: ModerationStatus;
  contentLabel?: ContentLabel | null;
  shortReason?: string | null;
  rateLimited?: boolean;
  message: string;
}

export interface DownloadPuzzleResult {
  ok: boolean;
  alreadyOwned?: boolean;
  coinsCharged?: number;
  newBalance?: number;
  error?: string;
}

export interface FlagPuzzleResult {
  ok: boolean;
  flagCount?: number;
  quarantined?: boolean;
  copyrightFlagged?: boolean;
  message: string;
}
