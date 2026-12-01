import type { Board, GridSize } from '../types/puzzle';
import { generateSolvableBoard, isSolved } from './puzzleEngine';

/**
 * Deterministic 32-bit Mulberry32 PRNG.
 * Guarantees identical float sequences across Node, Deno (Supabase Edge),
 * Chrome, Safari, and React Native engines given the same integer seed.
 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates the exact same mathematically solvable board for both players
 * in an online duel round using the server-issued seed.
 */
export function generateSeededDuelBoard(gridSize: GridSize, seed: number): Board {
  const rng = createSeededRng(seed);
  return generateSolvableBoard(gridSize, rng);
}

/**
 * Formats millisecond durations as `MM:SS.d` (e.g. `01:14.3`) for competitive timing.
 */
export function formatDuelTime(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  const totalTenths = Math.floor(ms / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

/**
 * Validates that a submitted final board matches the canonical solved state
 * for `gridSize` and that `moves` is plausible.
 */
export function validateSolvedSubmission(
  finalBoard: number[],
  gridSize: GridSize,
  moves: number
): { valid: boolean; reason?: string } {
  const expectedLen = gridSize * gridSize;
  if (!Array.isArray(finalBoard) || finalBoard.length !== expectedLen) {
    return { valid: false, reason: 'Invalid board size.' };
  }
  if (!isSolved(finalBoard)) {
    return { valid: false, reason: 'Submitted board is not solved.' };
  }
  if (!Number.isInteger(moves) || moves < 1 || moves > 50000) {
    return { valid: false, reason: 'Invalid move count.' };
  }
  return { valid: true };
}

/**
 * Computes minimum plausible human completion time (ms) for server-side
 * tamper rejection (prevents instant/negative/forged round completions).
 */
export function minPlausibleSolveMs(gridSize: GridSize): number {
  if (gridSize === 3) return 400;
  if (gridSize === 4) return 1000;
  return 2000;
}

export const DUEL_ROUND_ORDER: GridSize[] = [3, 4, 5];

export function getNextDuelGridSize(current: GridSize): GridSize | null {
  if (current === 3) return 4;
  if (current === 4) return 5;
  return null;
}
