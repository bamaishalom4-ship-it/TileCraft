import type { Board, GridSize } from '../types/puzzle';
import { generateSolvableBoard, isSolved, slideTile } from './puzzleEngine';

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
 * tamper rejection (Audit F7: 4s for 3x3, 12s for 4x4, 30s for 5x5).
 */
export function minPlausibleSolveMs(gridSize: GridSize): number {
  if (gridSize === 3) return 4000;
  if (gridSize === 4) return 12000;
  return 30000;
}

/**
 * Replays a recorded sequence of tile indices from the deterministic server
 * race seed and verifies that every move is legal and reaches the solved board.
 */
export function verifyDuelMoveSequence(
  gridSize: GridSize,
  seed: number,
  moveHistory: unknown,
  finalBoard: number[],
  claimedMoves: number
): { valid: boolean; reason?: string } {
  if (!Array.isArray(moveHistory) || moveHistory.length < 1 || moveHistory.length > 50000) {
    return { valid: false, reason: 'A valid move sequence is required.' };
  }
  if (!Number.isInteger(claimedMoves) || claimedMoves !== moveHistory.length) {
    return { valid: false, reason: 'Move count does not match submitted move sequence.' };
  }
  let board = generateSeededDuelBoard(gridSize, seed);
  for (let i = 0; i < moveHistory.length; i++) {
    const tileIdx = Number(moveHistory[i]);
    if (!Number.isInteger(tileIdx)) {
      return { valid: false, reason: `Invalid move index at step ${i + 1}.` };
    }
    const res = slideTile(board, tileIdx, gridSize);
    if (!res.moved) {
      return { valid: false, reason: `Illegal move at step ${i + 1}.` };
    }
    board = res.board;
  }
  if (!isSolved(board)) {
    return { valid: false, reason: 'Move sequence does not reach solved state.' };
  }
  if (
    !Array.isArray(finalBoard) ||
    finalBoard.length !== board.length ||
    board.some((v, idx) => finalBoard[idx] !== v)
  ) {
    return { valid: false, reason: 'Final board does not match replayed moves.' };
  }
  return { valid: true };
}

export const DUEL_ROUND_ORDER: GridSize[] = [3, 4, 5];

export function getNextDuelGridSize(current: GridSize): GridSize | null {
  if (current === 3) return 4;
  if (current === 4) return 5;
  return null;
}
