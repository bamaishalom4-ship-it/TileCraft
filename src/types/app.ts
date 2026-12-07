import type { GridSize } from './puzzle';

export type TabId = 'photos' | 'boards' | 'home' | 'shop' | 'more';

export type ScreenName =
  | 'menu'
  | 'game'
  | 'win'
  | 'shop'
  | 'cropper'
  | 'marketplace'
  | 'online-cropper'
  | 'online-lobby'
  | 'online-code'
  | 'online-play'
  | 'online-results'
  | 'online-history'
  | 'privacy'
  | 'terms';

export type LegalAnchor = 'copyright' | null;

export interface CustomPuzzleItem {
  id: string;
  title: string;
  imageUri: string;
  preferredGridSize: GridSize;
  createdAt: string;
  /** True when created locally on device (eligible to publish in Phase 3). */
  isLocalUpload: boolean;
}

export interface PickedImageAsset {
  uri: string;
  width: number;
  height: number;
}

export interface WinSummary {
  puzzleTitle: string;
  gridSize: GridSize;
  moves: number;
  elapsedSeconds: number;
  stars: 1 | 2 | 3;
  coinsEarned: number;
  imageUri: string | null;
  isCustomPuzzle: boolean;
  isDailyPuzzle?: boolean;
  dailyDateKey?: string | null;
  dailyPuzzleNumber?: number | null;
  dailyStreak?: number;
  dailyBestStreak?: number;
  dailyStreakBonusCoins?: number;
  dailyUsedStreakSave?: boolean;
  dailyWasReplay?: boolean;
  dailyRank?: number | null;
  dailyPuzzleId?: string | null;
  dailyAuthorName?: string | null;
  dailyCategory?: string | null;
  dailySponsorId?: string | null;
  /** Run-scoped sponsor UUID carried from puzzle_start to puzzle_complete (analytics only). */
  sponsorId?: string | null;
  /** True when the 150-coin daily solo cap was already reached before this win (or hit on this win). */
  dailyCapReached?: boolean;
  wasAlreadyAtCap?: boolean;
  implausibleSolve?: boolean;
}

export interface CoinPack {
  id: string;
  sku: string;
  title: string;
  coins: number;
  bonusCoins: number;
  priceDisplay: string;
  badge?: string;
}

export interface ShopUpgrade {
  id: 'unlock_5x5' | 'frame_pack';
  title: string;
  description: string;
  coinCost: number;
}
