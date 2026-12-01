import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDuelTime,
  generateSeededDuelBoard,
  validateSolvedSubmission,
} from '../seededDuel';
import { isSolvable } from '../solvability';
import { createSolvedBoard, isSolved } from '../puzzleEngine';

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
});
