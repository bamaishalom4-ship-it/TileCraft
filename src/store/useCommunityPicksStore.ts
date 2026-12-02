import { create } from 'zustand';
import type { MarketplacePuzzle } from '../types/marketplace';
import {
  fetchMarketplacePuzzles,
  type MarketplaceFeedStatus,
} from '../services/marketplaceService';

export const COMMUNITY_PICKS_MAX_ITEMS = 12;
export const COMMUNITY_PICKS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export type CommunityPicksLoadState = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

interface CommunityPicksStoreState {
  loadState: CommunityPicksLoadState;
  feedStatus: MarketplaceFeedStatus | null;
  items: MarketplacePuzzle[];
  canPublish: boolean;
  publishDisabledReason: string | null;
  errorMessage: string | null;
  lastFetchedAt: number | null;
  refreshingInBackground: boolean;

  /**
   * Loads approved Marketplace puzzles using the existing read endpoint.
   * Respects the 5-minute cache; when stale, refreshes silently in the background
   * unless `force: true` is requested (e.g. Retry button).
   */
  loadCommunityPicks: (options?: { force?: boolean }) => Promise<void>;
  markPuzzleOwned: (puzzleId: string) => void;
  markPuzzleCopyrightFlagged: (puzzleId: string) => void;
  removePuzzleById: (puzzleId: string) => void;
  invalidateCache: () => void;
}

let inFlightPromise: Promise<void> | null = null;

export const useCommunityPicksStore = create<CommunityPicksStoreState>((set, get) => ({
  loadState: 'idle',
  feedStatus: null,
  items: [],
  canPublish: false,
  publishDisabledReason: null,
  errorMessage: null,
  lastFetchedAt: null,
  refreshingInBackground: false,

  loadCommunityPicks: async (options) => {
    const force = Boolean(options?.force);
    const state = get();
    const now = Date.now();
    const isFresh =
      state.lastFetchedAt !== null &&
      now - state.lastFetchedAt < COMMUNITY_PICKS_CACHE_TTL_MS;

    if (!force && isFresh && state.loadState !== 'idle') {
      return;
    }

    if (inFlightPromise && !force) {
      return inFlightPromise;
    }

    const hasExistingData = state.lastFetchedAt !== null && state.loadState !== 'idle';
    if (hasExistingData && !force) {
      set({ refreshingInBackground: true });
    } else {
      set({ loadState: 'loading', errorMessage: null });
    }

    const run = (async () => {
      try {
        const res = await fetchMarketplacePuzzles();
        const isOfflineOrError =
          res.status === 'offline' ||
          res.status === 'backend-error' ||
          res.status === 'unconfigured';

        if (isOfflineOrError) {
          set({
            loadState: 'error',
            feedStatus: res.status,
            items: [],
            canPublish: false,
            publishDisabledReason: res.publishDisabledReason ?? null,
            errorMessage: res.errorMessage ?? 'Community is unavailable right now',
            lastFetchedAt: Date.now(),
            refreshingInBackground: false,
          });
          return;
        }

        // Defensively keep only approved items and cap at 12
        const approved = res.puzzles
          .filter((p) => p.moderationStatus === 'approved')
          .slice(0, COMMUNITY_PICKS_MAX_ITEMS);

        set({
          loadState: approved.length > 0 ? 'ready' : 'empty',
          feedStatus: res.status,
          items: approved,
          canPublish: res.canPublish,
          publishDisabledReason: res.publishDisabledReason ?? null,
          errorMessage: null,
          lastFetchedAt: Date.now(),
          refreshingInBackground: false,
        });
      } catch {
        set({
          loadState: 'error',
          feedStatus: 'backend-error',
          items: [],
          canPublish: false,
          errorMessage: 'Community is unavailable right now',
          lastFetchedAt: Date.now(),
          refreshingInBackground: false,
        });
      } finally {
        inFlightPromise = null;
      }
    })();

    inFlightPromise = run;
    return run;
  },

  markPuzzleOwned: (puzzleId) =>
    set((state) => ({
      items: state.items.map((item) =>
        item.id === puzzleId
          ? { ...item, isOwned: true, downloadCount: item.downloadCount + 1 }
          : item
      ),
    })),

  markPuzzleCopyrightFlagged: (puzzleId) =>
    set((state) => ({
      items: state.items.map((item) =>
        item.id === puzzleId
          ? { ...item, copyrightFlagged: true, coinPrice: 0 }
          : item
      ),
    })),

  removePuzzleById: (puzzleId) =>
    set((state) => {
      const next = state.items.filter((item) => item.id !== puzzleId);
      return {
        items: next,
        loadState: next.length > 0 ? 'ready' : 'empty',
      };
    }),

  invalidateCache: () => set({ lastFetchedAt: null }),
}));
