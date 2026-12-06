import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDuelTime,
  generateSeededDuelBoard,
  minPlausibleSolveMs,
  validateSolvedSubmission,
  verifyDuelMoveSequence,
} from '../seededDuel';
import { isSolvable } from '../solvability';
import { createSolvedBoard, isSolved, slideTile } from '../puzzleEngine';
import { getNextHint } from '../hintSolver';

describe('Online Duel Seeded Shuffling & Validation', () => {
  it('generates identical solvable boards for both players across 3x3, 4x4, and 5x5', () => {
    for (const size of [3, 4, 5] as const) {
      const seed = 987654321 + size * 1337;
      const hostBoard = generateSeededDuelBoard(size, seed);
      const guestBoard = generateSeededDuelBoard(size, seed);
      assert.deepEqual(hostBoard, guestBoard);
      assert.equal(isSolvable(hostBoard, size), true);
      assert.equal(isSolved(hostBoard), false);
    }
  });

  it('produces distinct boards for different seeds', () => {
    const a = generateSeededDuelBoard(4, 1001);
    const b = generateSeededDuelBoard(4, 2002);
    assert.notDeepEqual(a, b);
  });

  it('validates canonical solved boards and rejects tampered boards or move counts', () => {
    const solved3 = createSolvedBoard(3);
    assert.equal(validateSolvedSubmission(solved3, 3, 12).valid, true);
    assert.equal(validateSolvedSubmission([1, 2, 3, 4, 5, 6, 7, 0, 8], 3, 12).valid, false);
    assert.equal(validateSolvedSubmission(solved3, 3, 0).valid, false);
    assert.equal(validateSolvedSubmission(solved3, 4, 12).valid, false);
  });

  it('formats competitive durations cleanly as MM:SS.d', () => {
    assert.equal(formatDuelTime(0), '00:00.0');
    assert.equal(formatDuelTime(74350), '01:14.3');
    assert.equal(formatDuelTime(null), '—');
  });

  it('enforces realistic minimum plausible duel solve times (F7: 4s / 12s / 30s)', () => {
    assert.equal(minPlausibleSolveMs(3), 4000);
    assert.equal(minPlausibleSolveMs(4), 12000);
    assert.equal(minPlausibleSolveMs(5), 30000);
  });

  it('verifies a real move sequence against the race seed and rejects wins without real moves (F7)', () => {
    const seed = 424242;
    let board = generateSeededDuelBoard(3, seed);
    const solved3 = createSolvedBoard(3);

    // Reject missing, empty, or forged move sequences
    assert.equal(verifyDuelMoveSequence(3, seed, [], solved3, 1).valid, false);
    assert.equal(verifyDuelMoveSequence(3, seed, null, solved3, 1).valid, false);
    assert.equal(verifyDuelMoveSequence(3, seed, [0, 1, 2], solved3, 3).valid, false);

    // Solve the seeded 3x3 board with real legal moves via A* hint solver
    const moveHistory: number[] = [];
    for (let step = 0; step < 80 && !isSolved(board); step++) {
      const hint = getNextHint(board, 3);
      assert.ok(hint, 'Hint solver must find a legal next move');
      const res = slideTile(board, hint.tileIndex, 3);
      assert.equal(res.moved, true);
      board = res.board;
      moveHistory.push(hint.tileIndex);
    }
    assert.equal(isSolved(board), true);
    assert.equal(
      verifyDuelMoveSequence(3, seed, moveHistory, board, moveHistory.length).valid,
      true
    );
    // Tampering move count must be rejected
    assert.equal(
      verifyDuelMoveSequence(3, seed, moveHistory, board, moveHistory.length - 1).valid,
      false
    );
  });
});
