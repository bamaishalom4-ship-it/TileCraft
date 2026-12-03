import { Image, Platform } from 'react-native';
import { create } from 'zustand';
import type { MarketplacePuzzle } from '../types/marketplace';
import {
  fetchCommunityPicksFast,
  type MarketplaceFeedStatus,
} from '../services/marketplaceService';
import { getCommunityThumbnailCandidates } from '../utils/thumbnailUrl';

export const COMMUNITY_PICKS_MAX_ITEMS = 12;
export const COMMUNITY_PICKS_MIN_ITEMS = 4;
export const COMMUNITY_PICKS_PRELOAD_COUNT = 4;
export const COMMUNITY_PICKS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const COMMUNITY_PICKS_TIMEOUT_MS = 6000; // 6 seconds
export const COMMUNITY_PICKS_MAX_BG_RETRIES = 2;
const COMMUNITY_PICKS_BG_RETRY_DELAY_MS = 6000;

export type CommunityPicksLoadState = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

interface CommunityPicksStoreState {
  loadState: CommunityPicksLoadState;
  feedStatus: MarketplaceFeedStatus | null;
  items: MarketplacePuzzle[];
  /** Per-item resolved 256px WebP thumbnail URL (or fallback) that actually loaded. */
  resolvedThumbUrls: Record<string, string>;
  /** Per-item thumbnail load status ('loaded' | 'failed'). Cards render ONLY when 'loaded'. */
  thumbStatus: Record<string, 'loaded' | 'failed'>;
  /** True once the initial batch of 4 thumbnails has settled (or candidates exhausted). */
  preloadDone: boolean;
  canPublish: boolean;
  publishDisabledReason: string | null;
  errorMessage: string | null;
  lastFetchedAt: number | null;
  lastLoadDurationMs: number | null;
  refreshingInBackground: boolean;
  bgRetryCount: number;
  timedOut: boolean;

  /**
   * Loads approved Marketplace puzzles via the fast lean read query and immediately
   * preloads the first 4 256px WebP thumbnails, then quietly preloads the remaining
   * thumbnails so no Community Picks card ever renders with a blank frame.
   */
  loadCommunityPicks: (options?: { force?: boolean; quiet?: boolean }) => Promise<void>;
  scheduleQuietRetry: () => void;
  markThumbLoaded: (puzzleId: string, url: string) => void;
  markThumbFailed: (puzzleId: string) => void;
  markPuzzleOwned: (puzzleId: string) => void;
  markPuzzleCopyrightFlagged: (puzzleId: string) => void;
  removePuzzleById: (puzzleId: string) => void;
  invalidateCache: () => void;
}

let inFlightPromise: Promise<void> | null = null;
let bgRetryTimer: ReturnType<typeof setTimeout> | null = null;
let loadGeneration = 0;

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

function preloadSingleUrl(uri: string, timeoutMs = 4500): Promise<boolean> {
  if (!uri) return Promise.resolve(false);

  if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.Image === 'function') {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      const img = new window.Image();
      img.decoding = 'async';
      img.onload = () => finish(img.naturalWidth > 0 && img.naturalHeight > 0);
      img.onerror = () => finish(false);
      img.src = uri;
      if (img.complete) {
        finish(img.naturalWidth > 0 && img.naturalHeight > 0);
      }
    });
  }

  return Promise.race([
    Image.prefetch(uri).then(
      (ok) => Boolean(ok),
      () => false
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
  ]);
}

async function preloadPuzzleThumbnail(
  puzzle: MarketplacePuzzle,
  timeoutMs: number
): Promise<{ ok: boolean; url: string | null }> {
  const candidates = getCommunityThumbnailCandidates(
    puzzle.imageUrl,
    puzzle.thumbnailUrl
  );
  for (const url of candidates) {
    const ok = await preloadSingleUrl(url, timeoutMs);
    if (ok) {
      return { ok: true, url };
    }
  }
  return { ok: false, url: null };
}

/**
 * Preloads the first 4 valid thumbnails concurrently (pulling replacements if any fail)
 * right as soon as the puzzle list arrives, before the strip reveals.
 */
async function preloadFirstFourThumbnails(
  items: MarketplacePuzzle[],
  budgetMs: number
): Promise<{
  thumbStatus: Record<string, 'loaded' | 'failed'>;
  resolvedThumbUrls: Record<string, string>;
  nextCursor: number;
}> {
  const thumbStatus: Record<string, 'loaded' | 'failed'> = {};
  const resolvedThumbUrls: Record<string, string> = {};
  const deadline = Date.now() + budgetMs;

  let loadedCount = 0;
  let cursor = 0;

  while (
    loadedCount < COMMUNITY_PICKS_PRELOAD_COUNT &&
    cursor < items.length &&
    Date.now() < deadline
  ) {
    const needed = COMMUNITY_PICKS_PRELOAD_COUNT - loadedCount;
    const batch = items.slice(cursor, cursor + needed);
    cursor += batch.length;

    const remaining = Math.max(500, deadline - Date.now());
    const results = await Promise.all(
      batch.map(async (item) => ({
        id: item.id,
        ...(await preloadPuzzleThumbnail(item, remaining)),
      }))
    );

    for (const res of results) {
      if (res.ok && res.url) {
        thumbStatus[res.id] = 'loaded';
        resolvedThumbUrls[res.id] = res.url;
        loadedCount += 1;
      } else {
        thumbStatus[res.id] = 'failed';
      }
    }
  }

  return { thumbStatus, resolvedThumbUrls, nextCursor: cursor };
}

export const useCommunityPicksStore = create<CommunityPicksStoreState>((set, get) => ({
  loadState: 'idle',
  feedStatus: null,
  items: [],
  resolvedThumbUrls: {},
  thumbStatus: {},
  preloadDone: false,
  canPublish: false,
  publishDisabledReason: null,
  errorMessage: null,
  lastFetchedAt: null,
  lastLoadDurationMs: null,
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
      set({
        loadState: 'loading',
        preloadDone: false,
        errorMessage: null,
        timedOut: false,
      });
    }

    const myGeneration = ++loadGeneration;
    const startedAt = Date.now();

    const run = (async () => {
      try {
        const res = await fetchWithTimeout(
          fetchCommunityPicksFast(COMMUNITY_PICKS_MAX_ITEMS),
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
            preloadDone: true,
            canPublish: false,
            publishDisabledReason: res.publishDisabledReason ?? null,
            errorMessage: res.errorMessage ?? 'Community is unavailable right now',
            lastFetchedAt: Date.now(),
            lastLoadDurationMs: Date.now() - startedAt,
            refreshingInBackground: false,
          });
          get().scheduleQuietRetry();
          return;
        }

        const approved = res.puzzles
          .filter((p) => p.moderationStatus === 'approved')
          .slice(0, COMMUNITY_PICKS_MAX_ITEMS);

        if (approved.length < COMMUNITY_PICKS_MIN_ITEMS) {
          clearBgRetryTimer();
          set({
            loadState: approved.length > 0 ? 'ready' : 'empty',
            feedStatus: res.status,
            items: approved,
            preloadDone: true,
            canPublish: res.canPublish,
            publishDisabledReason: res.publishDisabledReason ?? null,
            errorMessage: null,
            lastFetchedAt: Date.now(),
            lastLoadDurationMs: Date.now() - startedAt,
            refreshingInBackground: false,
            timedOut: false,
          });
          return;
        }

        // Immediately preload ONLY the first 4 valid thumbnails within the 6-second budget
        const remainingBudget = Math.max(
          800,
          COMMUNITY_PICKS_TIMEOUT_MS - (Date.now() - startedAt)
        );
        const { thumbStatus, resolvedThumbUrls, nextCursor } =
          await preloadFirstFourThumbnails(approved, remainingBudget);

        if (myGeneration !== loadGeneration) return;

        clearBgRetryTimer();
        set((prev) => ({
          loadState: 'ready',
          feedStatus: res.status,
          items: approved,
          thumbStatus: { ...prev.thumbStatus, ...thumbStatus },
          resolvedThumbUrls: { ...prev.resolvedThumbUrls, ...resolvedThumbUrls },
          preloadDone: true,
          canPublish: res.canPublish,
          publishDisabledReason: res.publishDisabledReason ?? null,
          errorMessage: null,
          lastFetchedAt: Date.now(),
          lastLoadDurationMs: Date.now() - startedAt,
          refreshingInBackground: false,
          timedOut: false,
        }));

        // Silently preload remaining thumbnails in the background so each extra card appears ONLY once fully decoded (zero blank frames)
        const remainingItems = approved.slice(nextCursor);
        if (remainingItems.length > 0) {
          Promise.all(
            remainingItems.map(async (item) => {
              const outcome = await preloadPuzzleThumbnail(item, 5000);
              if (myGeneration !== loadGeneration) return;
              if (outcome.ok && outcome.url) {
                get().markThumbLoaded(item.id, outcome.url);
              } else {
                get().markThumbFailed(item.id);
              }
            })
          ).catch(() => {});
        }
      } catch (err) {
        const didTimeout =
          err instanceof Error && err.message === 'COMMUNITY_PICKS_TIMEOUT';
        set({
          loadState: 'error',
          feedStatus: didTimeout ? 'offline' : 'backend-error',
          items: [],
          preloadDone: true,
          canPublish: false,
          errorMessage: 'Community is unavailable right now',
          lastFetchedAt: Date.now(),
          lastLoadDurationMs: Date.now() - startedAt,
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

  markThumbLoaded: (puzzleId, url) =>
    set((state) => ({
      thumbStatus:
        state.thumbStatus[puzzleId] === 'loaded'
          ? state.thumbStatus
          : { ...state.thumbStatus, [puzzleId]: 'loaded' },
      resolvedThumbUrls:
        state.resolvedThumbUrls[puzzleId] === url
          ? state.resolvedThumbUrls
          : { ...state.resolvedThumbUrls, [puzzleId]: url },
    })),

  markThumbFailed: (puzzleId) =>
    set((state) => ({
      thumbStatus:
        state.thumbStatus[puzzleId] === 'failed'
          ? state.thumbStatus
          : { ...state.thumbStatus, [puzzleId]: 'failed' },
    })),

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
    set({
      lastFetchedAt: null,
      bgRetryCount: 0,
      timedOut: false,
      preloadDone: false,
    });
  },
}));
