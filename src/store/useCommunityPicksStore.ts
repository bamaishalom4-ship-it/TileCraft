import { create } from 'zustand';
import type { MarketplacePuzzle } from '../types/marketplace';
import {
  fetchMarketplacePuzzles,
  type MarketplaceFeedStatus,
} from '../services/marketplaceService';

export const COMMUNITY_PICKS_MAX_ITEMS = 12;
export const COMMUNITY_PICKS_MIN_ITEMS = 4;
export const COMMUNITY_PICKS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const COMMUNITY_PICKS_TIMEOUT_MS = 6000; // 6 seconds
export const COMMUNITY_PICKS_MAX_BG_RETRIES = 2;
const COMMUNITY_PICKS_BG_RETRY_DELAY_MS = 6000;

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
  bgRetryCount: number;
  timedOut: boolean;

  /**
   * Loads approved Marketplace puzzles using the existing read endpoint.
   * Respects the 5-minute cache, enforces a 6-second timeout, and retries quietly
   * in the background up to 2 times on failure/timeout.
   */
  loadCommunityPicks: (options?: { force?: boolean; quiet?: boolean }) => Promise<void>;
  scheduleQuietRetry: () => void;
  markPuzzleOwned: (puzzleId: string) => void;
  markPuzzleCopyrightFlagged: (puzzleId: string) => void;
  removePuzzleById: (puzzleId: string) => void;
  invalidateCache: () => void;
}

let inFlightPromise: Promise<void> | null = null;
let bgRetryTimer: ReturnType<typeof setTimeout> | null = null;

function clearBgRetryTimer(): void {
  if (bgRetryTimer !== null) {
    clearTimeout(bgRetryTimer);
    bgRetryTimer = null;
  }
}

function fetchWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('COMMUNITY_PICKS_TIMEOUT'));
    }, timeoutMs);

    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export const useCommunityPicksStore = create<CommunityPicksStoreState>((set, get) => ({
  loadState: 'idle',
  feedStatus: null,
  items: [],
  canPublish: false,
  publishDisabledReason: null,
  errorMessage: null,
  lastFetchedAt: null,
  refreshingInBackground: false,
  bgRetryCount: 0,
  timedOut: false,

  scheduleQuietRetry: () => {
    const state = get();
    if (state.bgRetryCount >= COMMUNITY_PICKS_MAX_BG_RETRIES) return;
    if (bgRetryTimer !== null) return;

    const nextRetryIndex = state.bgRetryCount + 1;
    set({ bgRetryCount: nextRetryIndex });

    bgRetryTimer = setTimeout(() => {
      bgRetryTimer = null;
      get()
        .loadCommunityPicks({ force: true, quiet: true })
        .catch(() => {});
    }, COMMUNITY_PICKS_BG_RETRY_DELAY_MS);
  },

  loadCommunityPicks: async (options) => {
    const force = Boolean(options?.force);
    const quiet = Boolean(options?.quiet);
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

    if (force && !quiet) {
      clearBgRetryTimer();
      set({ bgRetryCount: 0, timedOut: false });
    }

    const hasExistingData = state.lastFetchedAt !== null && state.loadState !== 'idle';
    if (quiet || (hasExistingData && !force)) {
      set({ refreshingInBackground: true });
    } else {
      set({ loadState: 'loading', errorMessage: null, timedOut: false });
    }

    const run = (async () => {
      try {
        const res = await fetchWithTimeout(
          fetchMarketplacePuzzles(),
          COMMUNITY_PICKS_TIMEOUT_MS
        );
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
          get().scheduleQuietRetry();
          return;
        }

        // Defensively keep only approved items and cap at 12
        const approved = res.puzzles
          .filter((p) => p.moderationStatus === 'approved')
          .slice(0, COMMUNITY_PICKS_MAX_ITEMS);

        clearBgRetryTimer();
        set({
          loadState: approved.length > 0 ? 'ready' : 'empty',
          feedStatus: res.status,
          items: approved,
          canPublish: res.canPublish,
          publishDisabledReason: res.publishDisabledReason ?? null,
          errorMessage: null,
          lastFetchedAt: Date.now(),
          refreshingInBackground: false,
          timedOut: false,
        });
      } catch (err) {
        const didTimeout =
          err instanceof Error && err.message === 'COMMUNITY_PICKS_TIMEOUT';
        set({
          loadState: 'error',
          feedStatus: didTimeout ? 'offline' : 'backend-error',
          items: [],
          canPublish: false,
          errorMessage: 'Community is unavailable right now',
          lastFetchedAt: Date.now(),
          refreshingInBackground: false,
          timedOut: didTimeout,
        });
        get().scheduleQuietRetry();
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

  invalidateCache: () => {
    clearBgRetryTimer();
    set({ lastFetchedAt: null, bgRetryCount: 0, timedOut: false });
  },
}));
