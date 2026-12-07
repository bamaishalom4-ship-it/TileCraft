import { create } from 'zustand';
import type {
  Board,
  FrameThemeId,
  GameStatus,
  GridSize,
  HintRecommendation,
  MoveDirection,
} from '../types/puzzle';
import {
  generateSolvableBoard,
  getTileIndexForArrowKey,
  isSolved,
  slideTile,
} from '../engine/puzzleEngine';
import { getNextHint } from '../engine/hintSolver';
import {
  clearActiveGame,
  saveActiveGame,
  type PuzzleMode,
  type SavedActiveGame,
} from '../services/activeGameStorage';
import { trackEvent } from '../services/analyticsService';
import { mapPuzzleModeToAnalyticsSource } from '../utils/analyticsSanitizer';
import {
  generateDailyBoardForDate,
  getLagosDateKey,
} from '../utils/dailyPuzzleUtils';
import {
  SERVER_RUN_UUID_RE,
  startServerPuzzleRun,
} from '../services/economyService';
import { startDailyPuzzleAttempt } from '../services/dailyPuzzleService';
import { useSponsorsStore } from './useSponsorsStore';
import { findActiveSponsorById } from '../utils/sponsorUtils';

function createRunId(): string {
  return `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// Tracks an in-flight `start_puzzle_run` RPC for the current solo run so win
// submission never races ahead of server run creation (Audit F1).
let pendingServerRun: {
  localRunId: string;
  promise: Promise<string | null>;
} | null = null;

export async function resolveActiveServerRunId(currentRunId: string): Promise<string> {
  if (SERVER_RUN_UUID_RE.test(currentRunId)) {
    return currentRunId;
  }
  if (pendingServerRun && pendingServerRun.localRunId === currentRunId) {
    try {
      const resolved = await pendingServerRun.promise;
      if (resolved && SERVER_RUN_UUID_RE.test(resolved)) {
        return resolved;
      }
    } catch {
      // Fallback to local runId when offline
    }
  }
  return currentRunId;
}

export interface StartNewGameOptions {
  gridSize: GridSize;
  mode: PuzzleMode;
  title: string;
  imageUri: string | null;
  craftedPuzzleId?: string | null;
  initialBoard?: Board;
  dailyDateKey?: string | null;
  dailyPuzzleId?: string | null;
  /** Optional linked public.sponsors UUID from the puzzle (resolved against active sponsors on run start). */
  sponsorId?: string | null;
}

export interface PuzzleStoreState {
  runId: string;
  mode: PuzzleMode;
  puzzleTitle: string;
  gridSize: GridSize;
  board: Board;
  moves: number;
  elapsedSeconds: number;
  status: GameStatus;
  activeHint: HintRecommendation | null;
  frameTheme: FrameThemeId;
  imageUri: string | null;
  craftedPuzzleId: string | null;
  dailyDateKey: string | null;
  dailyPuzzleId: string | null;
  /** Raw sponsor UUID linked to the current puzzle (used if the user reshuffles). */
  rawSponsorId: string | null;
  /** Active sponsor UUID locked in at puzzle_start and carried unchanged to puzzle_complete. */
  runSponsorId: string | null;
  showTileNumbers: boolean;

  // Actions
  setGridSize: (size: GridSize) => void;
  startNewGame: (opts: StartNewGameOptions) => void;
  ensureServerRunStarted: () => void;
  restoreSavedGame: (saved: SavedActiveGame, resolvedImageUri: string | null) => void;
  tapTile: (tileIndex: number) => boolean;
  slideByDirection: (direction: MoveDirection) => boolean;
  shuffle: () => void;
  requestHint: () => HintRecommendation | null;
  clearHint: () => void;
  tickTimer: () => void;
  persistSnapshot: () => Promise<boolean>;
  setFrameTheme: (theme: FrameThemeId) => void;
  setImageUri: (uri: string | null) => void;
  toggleTileNumbers: () => void;
}

const DEFAULT_GRID_SIZE: GridSize = 4;

function buildSnapshot(state: PuzzleStoreState): SavedActiveGame {
  return {
    version: 1,
    runId: state.runId,
    mode: state.mode,
    puzzleTitle: state.puzzleTitle,
    gridSize: state.gridSize,
    board: state.board,
    moves: state.moves,
    elapsedSeconds: state.elapsedSeconds,
    status: state.status,
    frameTheme: state.frameTheme,
    craftedPuzzleId: state.craftedPuzzleId,
    remoteImageUrl:
      (state.mode === 'marketplace' || state.mode === 'daily') &&
      state.imageUri?.startsWith('http')
        ? state.imageUri
        : null,
    dailyDateKey: state.mode === 'daily' ? state.dailyDateKey : null,
    showTileNumbers: state.showTileNumbers,
    savedAt: new Date().toISOString(),
  };
}

export const usePuzzleStore = create<PuzzleStoreState>((set, get) => ({
  runId: createRunId(),
  mode: 'classic',
  puzzleTitle: 'Classic 4×4',
  gridSize: DEFAULT_GRID_SIZE,
  board: generateSolvableBoard(DEFAULT_GRID_SIZE),
  moves: 0,
  elapsedSeconds: 0,
  status: 'idle',
  activeHint: null,
  frameTheme: 'classic-black',
  imageUri: null,
  craftedPuzzleId: null,
  dailyDateKey: null,
  dailyPuzzleId: null,
  rawSponsorId: null,
  runSponsorId: null,
  showTileNumbers: true,

  setGridSize: (size: GridSize) => {
    set({
      gridSize: size,
    });
  },

  startNewGame: ({
    gridSize,
    mode,
    title,
    imageUri,
    craftedPuzzleId = null,
    initialBoard,
    dailyDateKey = null,
    dailyPuzzleId = null,
    sponsorId = null,
  }) => {
    const nextRunId = createRunId();
    const nextBoard = initialBoard ? [...initialBoard] : generateSolvableBoard(gridSize);
    const activeSponsor = findActiveSponsorById(
      useSponsorsStore.getState().sponsors,
      sponsorId
    );
    const resolvedRunSponsorId = activeSponsor?.id ?? null;
    set({
      runId: nextRunId,
      mode,
      puzzleTitle: title,
      gridSize,
      board: nextBoard,
      moves: 0,
      elapsedSeconds: 0,
      status: 'idle',
      activeHint: null,
      imageUri,
      craftedPuzzleId,
      dailyDateKey: mode === 'daily' ? dailyDateKey : null,
      dailyPuzzleId: mode === 'daily' ? dailyPuzzleId : null,
      rawSponsorId: sponsorId ?? null,
      runSponsorId: resolvedRunSponsorId,
    });
    const startProps: Record<string, unknown> = {
      size: gridSize,
      source: mapPuzzleModeToAnalyticsSource(mode),
    };
    if (resolvedRunSponsorId) {
      startProps.sponsor_id = resolvedRunSponsorId;
    }
    trackEvent('puzzle_start', startProps);
    saveActiveGame(buildSnapshot(get())).catch(() => {});

    // Audit F1 & F6: register authoritative server-side run/attempt before play begins
    if (mode !== 'daily') {
      const promise = startServerPuzzleRun(gridSize).then((serverRunId) => {
        if (serverRunId && get().runId === nextRunId && get().status !== 'solved') {
          set({ runId: serverRunId });
          saveActiveGame(buildSnapshot(get())).catch(() => {});
        }
        return serverRunId;
      });
      pendingServerRun = { localRunId: nextRunId, promise };
    } else {
      pendingServerRun = null;
      startDailyPuzzleAttempt().catch(() => {});
    }
  },

  ensureServerRunStarted: () => {
    const state = get();
    if (
      state.mode === 'daily' ||
      state.status === 'solved' ||
      SERVER_RUN_UUID_RE.test(state.runId)
    ) {
      return;
    }
    if (pendingServerRun && pendingServerRun.localRunId === state.runId) {
      return;
    }
    const localRunId = state.runId;
    const promise = startServerPuzzleRun(state.gridSize).then((serverRunId) => {
      if (serverRunId && get().runId === localRunId && get().status !== 'solved') {
        set({ runId: serverRunId });
        saveActiveGame(buildSnapshot(get())).catch(() => {});
      }
      return serverRunId;
    });
    pendingServerRun = { localRunId, promise };
  },

  restoreSavedGame: (saved, resolvedImageUri) => {
    set({
      runId: saved.runId,
      mode: saved.mode,
      puzzleTitle: saved.puzzleTitle,
      gridSize: saved.gridSize,
      board: [...saved.board],
      moves: saved.moves,
      elapsedSeconds: saved.elapsedSeconds,
      status: saved.status,
      activeHint: null,
      frameTheme: saved.frameTheme,
      imageUri: resolvedImageUri,
      craftedPuzzleId: saved.craftedPuzzleId,
      dailyDateKey: saved.dailyDateKey ?? null,
      dailyPuzzleId: null,
      rawSponsorId: null,
      runSponsorId: null,
      showTileNumbers: saved.showTileNumbers,
    });
  },

  tapTile: (tileIndex: number) => {
    const { board, gridSize, status, moves } = get();
    if (status === 'solved') {
      return false;
    }

    const result = slideTile(board, tileIndex, gridSize);
    if (!result.moved) {
      return false;
    }

    const solvedNow = isSolved(result.board);

    set({
      board: result.board,
      moves: moves + 1,
      status: solvedNow ? 'solved' : 'playing',
      activeHint: null,
    });

    if (solvedNow) {
      clearActiveGame().catch(() => {});
    } else {
      saveActiveGame(buildSnapshot(get())).catch(() => {});
    }

    return true;
  },

  slideByDirection: (direction: MoveDirection) => {
    const { board, gridSize, status } = get();
    if (status === 'solved') return false;
    const tileIndex = getTileIndexForArrowKey(board, gridSize, direction);
    if (tileIndex === null) return false;
    return get().tapTile(tileIndex);
  },

  shuffle: () => {
    const { gridSize, mode, dailyDateKey, rawSponsorId, status, moves, elapsedSeconds } = get();
    if (status === 'playing' && moves > 0) {
      trackEvent('puzzle_abandon', {
        size: gridSize,
        source: mapPuzzleModeToAnalyticsSource(mode),
        seconds: elapsedSeconds,
      });
    }
    const nextBoard =
      mode === 'daily'
        ? generateDailyBoardForDate(dailyDateKey ?? getLagosDateKey(), gridSize)
        : generateSolvableBoard(gridSize);
    const nextRunId = createRunId();
    const activeSponsor = findActiveSponsorById(
      useSponsorsStore.getState().sponsors,
      rawSponsorId
    );
    const resolvedRunSponsorId = activeSponsor?.id ?? null;
    set({
      runId: nextRunId,
      board: nextBoard,
      moves: 0,
      elapsedSeconds: 0,
      status: 'idle',
      activeHint: null,
      runSponsorId: resolvedRunSponsorId,
    });
    const startProps: Record<string, unknown> = {
      size: gridSize,
      source: mapPuzzleModeToAnalyticsSource(mode),
    };
    if (resolvedRunSponsorId) {
      startProps.sponsor_id = resolvedRunSponsorId;
    }
    trackEvent('puzzle_start', startProps);
    saveActiveGame(buildSnapshot(get())).catch(() => {});

    // Audit F1: register a fresh server run on solo shuffle
    if (mode !== 'daily') {
      const promise = startServerPuzzleRun(gridSize).then((serverRunId) => {
        if (serverRunId && get().runId === nextRunId && get().status !== 'solved') {
          set({ runId: serverRunId });
          saveActiveGame(buildSnapshot(get())).catch(() => {});
        }
        return serverRunId;
      });
      pendingServerRun = { localRunId: nextRunId, promise };
    } else {
      pendingServerRun = null;
    }
  },

  requestHint: () => {
    const { board, gridSize, status } = get();
    if (status === 'solved') {
      return null;
    }
    const hint = getNextHint(board, gridSize);
    set({ activeHint: hint });
    return hint;
  },

  clearHint: () => set({ activeHint: null }),

  tickTimer: () => {
    const { status, elapsedSeconds } = get();
    if (status === 'playing') {
      const nextSeconds = elapsedSeconds + 1;
      set({ elapsedSeconds: nextSeconds });
      // Persist periodically every 5 seconds of active play without thrashing storage
      if (nextSeconds % 5 === 0) {
        saveActiveGame(buildSnapshot(get())).catch(() => {});
      }
    }
  },

  persistSnapshot: async () => {
    const state = get();
    if (state.status === 'solved') {
      await clearActiveGame();
      return true;
    }
    return await saveActiveGame(buildSnapshot(state));
  },

  setFrameTheme: (frameTheme: FrameThemeId) => {
    set({ frameTheme });
    const state = get();
    if (state.status !== 'solved' && state.moves > 0) {
      saveActiveGame(buildSnapshot(state)).catch(() => {});
    }
  },

  setImageUri: (imageUri: string | null) => set({ imageUri }),

  toggleTileNumbers: () => {
    set((state) => ({ showTileNumbers: !state.showTileNumbers }));
    const state = get();
    if (state.status !== 'solved') {
      saveActiveGame(buildSnapshot(state)).catch(() => {});
    }
  },
}));
