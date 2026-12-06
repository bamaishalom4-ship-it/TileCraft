import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyShareText,
  EMPTY_DAILY_PROGRESS,
  formatTimeUntilNextDailyUtc,
  getActiveDailyStreak,
  getDailyGridSize,
  getDailyPuzzleNumber,
  getDailyPuzzleSpec,
  recordDailyCompletionInProgress,
} from '../dailyPuzzleUtils';
import { isSolvable, isValidBoardPermutation } from '../../engine/solvability';
import { isSolved } from '../../engine/puzzleEngine';

describe('Daily Puzzle Deterministic Engine & Streaks', () => {
  it('produces identical solvable boards for the same UTC date and distinct boards across dates', () => {
    const a1 = getDailyPuzzleSpec('2026-12-06');
    const a2 = getDailyPuzzleSpec('2026-12-06');
    const b = getDailyPuzzleSpec('2026-12-07');

    assert.deepEqual(a1.board, a2.board);
    assert.equal(a1.seed, a2.seed);
    assert.equal(a1.theme.id, a2.theme.id);
    assert.equal(a1.puzzleNumber, 6);
    assert.equal(b.puzzleNumber, 7);
    assert.notEqual(a1.seed, b.seed);

    for (const spec of [a1, b, getDailyPuzzleSpec('2026-12-08')]) {
      assert.equal(isValidBoardPermutation(spec.board, spec.gridSize), true);
      assert.equal(isSolvable(spec.board, spec.gridSize), true);
      assert.equal(isSolved(spec.board), false);
      assert.ok(spec.imageUri.startsWith('data:image/svg+xml;base64,'));
    }
  });

  it('schedules 3x3 on weekdays and 4x4 on weekends', () => {
    // 2026-12-07 is Monday, 2026-12-06 is Sunday, 2026-12-05 is Saturday
    assert.equal(getDailyGridSize('2026-12-05'), 4);
    assert.equal(getDailyGridSize('2026-12-06'), 4);
    assert.equal(getDailyGridSize('2026-12-07'), 3);
    assert.equal(getDailyGridSize('2026-12-08'), 3);
    assert.equal(getDailyPuzzleNumber('2026-12-01'), 1);
  });

  it('tracks consecutive day streaks, resets after missed day, and stays idempotent on replays', () => {
    let p = EMPTY_DAILY_PROGRESS;
    p = recordDailyCompletionInProgress(p, {
      dateKey: '2026-12-05',
      puzzleNumber: 5,
      gridSize: 4,
      moves: 52,
      elapsedSeconds: 80,
      stars: 2,
      completedAt: '2026-12-05T10:00:00Z',
    });
    assert.equal(p.currentStreak, 1);
    assert.equal(p.bestStreak, 1);

    // Next consecutive day -> streak = 2
    p = recordDailyCompletionInProgress(p, {
      dateKey: '2026-12-06',
      puzzleNumber: 6,
      gridSize: 4,
      moves: 44,
      elapsedSeconds: 65,
      stars: 3,
      completedAt: '2026-12-06T09:00:00Z',
    });
    assert.equal(p.currentStreak, 2);
    assert.equal(p.bestStreak, 2);

    // Replay same day with fewer moves -> keeps streak at 2, updates best score
    p = recordDailyCompletionInProgress(p, {
      dateKey: '2026-12-06',
      puzzleNumber: 6,
      gridSize: 4,
      moves: 36,
      elapsedSeconds: 51,
      stars: 3,
      completedAt: '2026-12-06T09:10:00Z',
    });
    assert.equal(p.currentStreak, 2);
    assert.equal(p.history.find((h) => h.dateKey === '2026-12-06')?.moves, 36);

    // Active streak is alive on today & tomorrow, drops to 0 if two days pass
    assert.equal(getActiveDailyStreak(p, '2026-12-06'), 2);
    assert.equal(getActiveDailyStreak(p, '2026-12-07'), 2);
    assert.equal(getActiveDailyStreak(p, '2026-12-08'), 0);

    // Completing after a missed day restarts streak at 1 while preserving bestStreak = 2
    p = recordDailyCompletionInProgress(p, {
      dateKey: '2026-12-08',
      puzzleNumber: 8,
      gridSize: 3,
      moves: 22,
      elapsedSeconds: 30,
      stars: 3,
      completedAt: '2026-12-08T12:00:00Z',
    });
    assert.equal(p.currentStreak, 1);
    assert.equal(p.bestStreak, 2);
  });

  it('formats spoiler-free daily share text and UTC reset countdown', () => {
    const share = buildDailyShareText({
      puzzleNumber: 6,
      gridSize: 3,
      moves: 24,
      elapsedSeconds: 47,
      stars: 3,
      streak: 4,
    });
    assert.match(share, /TileCraft Daily #6 \(3×3\) ★★★/);
    assert.match(share, /00:47 · 24 moves · 🔥 4-day streak/);
    assert.match(share, /🟧🟧⬛/);

    const countdown = formatTimeUntilNextDailyUtc(Date.UTC(2026, 11, 6, 10, 30, 0));
    assert.equal(countdown, '13h 30m');
  });
});
