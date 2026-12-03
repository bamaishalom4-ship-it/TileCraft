import type { GridSize } from '../types/puzzle';

/**
 * Solo puzzle coin reward cap configuration — single place to tune.
 * Note: Client-side cap backed by existing local wallet storage acts as a
 * fair-play deterrent rather than cryptographic server security.
 */
export const SOLO_DAILY_COIN_CAP = 150;
export const SOLO_FULL_REWARD_WINS = 5;
export const SOLO_SCALED_MULTIPLIER = 0.5;

/**
 * Simple minimum plausible solve thresholds per grid size.
 * Solves below either minimum still show stars/moves/time on WinScreen
 * but award 0 solo coins so rapid trivial refreshes cannot farm coins.
 */
export const SOLO_MIN_PLAUSIBLE_SECONDS: Record<GridSize, number> = {
  3: 8,
  4: 20,
  5: 45,
};

export const SOLO_MIN_PLAUSIBLE_MOVES: Record<GridSize, number> = {
  3: 6,
  4: 15,
  5: 30,
};

export interface SoloRewardProgress {
  soloCoinsEarnedToday: number;
  soloWinsToday: number;
  soloRewardDate: string | null;
  soloRewardHighWaterDate: string | null;
}

export interface SoloWinCapEvaluation {
  coinsToAward: number;
  scaleApplied: 'full' | 'half' | 'capped' | 'implausible';
  dailyCapReached: boolean;
  wasAlreadyAtCap: boolean;
  implausibleSolve: boolean;
  nextProgress: SoloRewardProgress;
}

/**
 * Formats a Date into local calendar date string `YYYY-MM-DD` (resets at local midnight).
 */
export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Resolves today's solo reward counters with clock-tampering guard:
 * - Resets at local midnight ONLY when local date advances strictly past the highest date seen.
 * - If device clock moves backwards (`today < highWaterDate`), counters DO NOT reset.
 */
export function resolveSoloRewardProgress(
  stored: Partial<SoloRewardProgress>,
  now: Date = new Date()
): SoloRewardProgress {
  const today = getLocalDateKey(now);
  const prevDate = stored.soloRewardDate ?? null;
  const highWater = stored.soloRewardHighWaterDate ?? prevDate;
  const prevCoins = Math.max(0, Math.floor(stored.soloCoinsEarnedToday ?? 0));
  const prevWins = Math.max(0, Math.floor(stored.soloWinsToday ?? 0));

  if (!highWater) {
    return {
      soloCoinsEarnedToday: prevCoins,
      soloWinsToday: prevWins,
      soloRewardDate: today,
      soloRewardHighWaterDate: today,
    };
  }

  // Clock moved backwards — refuse to reset counters
  if (today < highWater) {
    return {
      soloCoinsEarnedToday: prevCoins,
      soloWinsToday: prevWins,
      soloRewardDate: prevDate ?? highWater,
      soloRewardHighWaterDate: highWater,
    };
  }

  // Normal new local day past local midnight — reset daily counters
  if (today > highWater) {
    return {
      soloCoinsEarnedToday: 0,
      soloWinsToday: 0,
      soloRewardDate: today,
      soloRewardHighWaterDate: today,
    };
  }

  // Same calendar day
  return {
    soloCoinsEarnedToday: prevCoins,
    soloWinsToday: prevWins,
    soloRewardDate: today,
    soloRewardHighWaterDate: highWater,
  };
}

export function isPlausibleSoloSolve(
  gridSize: GridSize,
  moves: number,
  elapsedSeconds: number
): boolean {
  const minSeconds = SOLO_MIN_PLAUSIBLE_SECONDS[gridSize] ?? 8;
  const minMoves = SOLO_MIN_PLAUSIBLE_MOVES[gridSize] ?? 6;
  return elapsedSeconds >= minSeconds && moves >= minMoves;
}

/**
 * Evaluates a solo puzzle win against:
 * 1) Daily cap (`SOLO_DAILY_COIN_CAP` = 150 coins/day, local midnight reset + clock guard)
 * 2) Plausible minimum solve time & moves
 * 3) Per-win repeat scaling (100% for first 5 wins, 50% after, 0 at cap)
 */
export function evaluateCappedSoloWinReward(input: {
  baseCoins: number;
  gridSize: GridSize;
  moves: number;
  elapsedSeconds: number;
  storedProgress: Partial<SoloRewardProgress>;
  now?: Date;
}): SoloWinCapEvaluation {
  const current = resolveSoloRewardProgress(input.storedProgress, input.now);
  const remaining = Math.max(0, SOLO_DAILY_COIN_CAP - current.soloCoinsEarnedToday);

  if (remaining <= 0) {
    return {
      coinsToAward: 0,
      scaleApplied: 'capped',
      dailyCapReached: true,
      wasAlreadyAtCap: true,
      implausibleSolve: false,
      nextProgress: current,
    };
  }

  if (!isPlausibleSoloSolve(input.gridSize, input.moves, input.elapsedSeconds)) {
    return {
      coinsToAward: 0,
      scaleApplied: 'implausible',
      dailyCapReached: false,
      wasAlreadyAtCap: false,
      implausibleSolve: true,
      nextProgress: current,
    };
  }

  const safeBase = Math.max(0, Math.floor(input.baseCoins));
  const isFullRate = current.soloWinsToday < SOLO_FULL_REWARD_WINS;
  const scaled = isFullRate
    ? safeBase
    : Math.floor(safeBase * SOLO_SCALED_MULTIPLIER);
  const coinsToAward = Math.min(remaining, Math.max(0, scaled));
  const nextCoinsToday = current.soloCoinsEarnedToday + coinsToAward;

  return {
    coinsToAward,
    scaleApplied: isFullRate ? 'full' : 'half',
    dailyCapReached: nextCoinsToday >= SOLO_DAILY_COIN_CAP,
    wasAlreadyAtCap: false,
    implausibleSolve: false,
    nextProgress: {
      soloCoinsEarnedToday: nextCoinsToday,
      soloWinsToday: current.soloWinsToday + 1,
      soloRewardDate: current.soloRewardDate,
      soloRewardHighWaterDate: current.soloRewardHighWaterDate,
    },
  };
}
