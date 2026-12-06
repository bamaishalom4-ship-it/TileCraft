import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyShareText,
  computeDailyStreakBonusCoins,
  EMPTY_DAILY_PROGRESS,
  evaluateDailyWinCoins,
  generateDailyBoardForDate,
  getActiveDailyStreak,
  getDailyPuzzleSpec,
  getLagosDateKey,
  getNextLagosMidnightIso,
  getRotatedFallbackGridSize,
  recordDailyCompletionInProgress,
} from '../dailyPuzzleUtils';
import { isSolvable, isValidBoardPermutation } from '../../engine/solvability';
import { isSolved } from '../../engine/puzzleEngine';

describe('Daily Puzzle Africa/Lagos Engine, Streaks, Streak Save & Coin Cap', () => {
  it('computes Africa/Lagos (UTC+1) calendar days and exact midnight boundary', () => {
    // 2026-12-05 22:59:59 UTC is 23:59:59 Africa/Lagos -> still Dec 5
    assert.equal(getLagosDateKey(Date.UTC(2026, 11, 5, 22, 59, 59)), '2026-12-05');
    // 2026-12-05 23:00:00 UTC is 00:00:00 Africa/Lagos -> rolls to Dec 6!
    assert.equal(getLagosDateKey(Date.UTC(2026, 11, 5, 23, 0, 0)), '2026-12-06');
    // Next Lagos midnight from Dec 6 00:00 WAT is Dec 6 23:00 UTC (= Dec 7 00:00 WAT)
    assert.equal(
      getNextLagosMidnightIso(Date.UTC(2026, 11, 5, 23, 0, 0)),
      '2026-12-06T23:00:00.000Z'
    );
  });

  it('produces identical solvable boards for the same date+size and rotates fallback sizes 3/4/5', () => {
    const b1 = generateDailyBoardForDate('2026-12-06', 3);
    const b2 = generateDailyBoardForDate('2026-12-06', 3);
    const b3 = generateDailyBoardForDate('2026-12-07', 3);
    assert.deepEqual(b1, b2);
    assert.notDeepEqual(b1, b3);
    assert.equal(isValidBoardPermutation(b1, 3), true);
    assert.equal(isSolvable(b1, 3), true);
    assert.equal(isSolved(b1), false);

    // Fallback size rotation across 3 consecutive days covers 3, 4, 5
    const sizes = [
      getRotatedFallbackGridSize('2026-12-01'),
      getRotatedFallbackGridSize('2026-12-02'),
      getRotatedFallbackGridSize('2026-12-03'),
    ];
    assert.deepEqual(sizes, [3, 4, 5]);

    const spec = getDailyPuzzleSpec('2026-12-06');
    assert.ok(spec.imageUri.startsWith('data:image/svg+xml;base64,'));
  });

  it('tracks streaks, applies 1 free streak save per 7 days, resets on second miss, and blocks replay score changes', () => {
    let state = EMPTY_DAILY_PROGRESS;

    // Day 1 (Dec 1) -> streak 1, bonus +10
    let res = recordDailyCompletionInProgress(state, {
      dateKey: '2026-12-01',
      puzzleNumber: 1,
      gridSize: 3,
      moves: 24,
      elapsedSeconds: 35,
      stars: 3,
      completedAt: '2026-12-01T10:00:00Z',
    });
    state = res.progress;
    assert.equal(res.alreadyCompletedToday, false);
    assert.equal(res.usedStreakSave, false);
    assert.equal(res.streakBonusCoins, 10);
    assert.equal(state.currentStreak, 1);

    // Same-day replay (Dec 1) -> practice only, 0 bonus, original score preserved!
    const replay = recordDailyCompletionInProgress(state, {
      dateKey: '2026-12-01',
      puzzleNumber: 1,
      gridSize: 3,
      moves: 15,
      elapsedSeconds: 18,
      stars: 3,
      completedAt: '2026-12-01T11:00:00Z',
    });
    assert.equal(replay.alreadyCompletedToday, true);
    assert.equal(replay.streakBonusCoins, 0);
    assert.equal(replay.progress.history[0].moves, 24);

    // Day 2 (Dec 2) -> consecutive -> streak 2, bonus +20
    res = recordDailyCompletionInProgress(state, {
      dateKey: '2026-12-02',
      puzzleNumber: 2,
      gridSize: 4,
      moves: 40,
      elapsedSeconds: 50,
      stars: 3,
      completedAt: '2026-12-02T10:00:00Z',
    });
    state = res.progress;
    assert.equal(state.currentStreak, 2);
    assert.equal(res.streakBonusCoins, 20);

    // Miss Dec 3, play Dec 4 -> 1 free streak save kicks in automatically! Streak -> 3!
    assert.equal(getActiveDailyStreak(state, '2026-12-04'), 2);
    res = recordDailyCompletionInProgress(state, {
      dateKey: '2026-12-04',
      puzzleNumber: 4,
      gridSize: 3,
      moves: 22,
      elapsedSeconds: 30,
      stars: 3,
      completedAt: '2026-12-04T10:00:00Z',
    });
    state = res.progress;
    assert.equal(res.usedStreakSave, true);
    assert.equal(state.currentStreak, 3);
    assert.equal(state.bestStreak, 3);
    assert.equal(state.lastStreakSaveDate, '2026-12-04');

    // Miss Dec 5, check Dec 6 (only 2 days since save -> cooldown active -> resets to 0!)
    assert.equal(getActiveDailyStreak(state, '2026-12-06'), 0);
    res = recordDailyCompletionInProgress(state, {
      dateKey: '2026-12-06',
      puzzleNumber: 6,
      gridSize: 5,
      moves: 90,
      elapsedSeconds: 120,
      stars: 3,
      completedAt: '2026-12-06T10:00:00Z',
    });
    state = res.progress;
    assert.equal(res.usedStreakSave, false);
    assert.equal(state.currentStreak, 1);
    assert.equal(state.bestStreak, 3);

    // Streak bonus caps at 50 coins
    assert.equal(computeDailyStreakBonusCoins(5), 50);
    assert.equal(computeDailyStreakBonusCoins(12), 50);
  });

  it('obeys the 150/day coin cap, minimum-time rule, and 0-coin replay rule', () => {
    const today = new Date(2026, 11, 6, 12, 0, 0);
    // Normal 3x3 solve (+35 base + 20 streak bonus = 55)
    const win = evaluateDailyWinCoins({
      baseCoins: 35,
      streakBonusCoins: 20,
      alreadyCompletedToday: false,
      gridSize: 3,
      moves: 21,
      elapsedSeconds: 42,
      storedProgress: { soloCoinsEarnedToday: 0, soloWinsToday: 0, soloRewardDate: '2026-12-06' },
      now: today,
    });
    assert.equal(win.coinsToAward, 55);
    assert.equal(win.bonusCoinsAwarded, 20);

    // Capped at 150/day when player already earned 130 today -> max +20 remaining
    const capped = evaluateDailyWinCoins({
      baseCoins: 35,
      streakBonusCoins: 30,
      alreadyCompletedToday: false,
      gridSize: 3,
      moves: 21,
      elapsedSeconds: 42,
      storedProgress: { soloCoinsEarnedToday: 130, soloWinsToday: 4, soloRewardDate: '2026-12-06' },
      now: today,
    });
    assert.equal(capped.coinsToAward, 20);
    assert.equal(capped.dailyCapReached, true);

    // Minimum-time rule rejects impossible 3s solve on 3x3
    const fast = evaluateDailyWinCoins({
      baseCoins: 35,
      streakBonusCoins: 20,
      alreadyCompletedToday: false,
      gridSize: 3,
      moves: 21,
      elapsedSeconds: 3,
      storedProgress: { soloCoinsEarnedToday: 0, soloWinsToday: 0, soloRewardDate: '2026-12-06' },
      now: today,
    });
    assert.equal(fast.coinsToAward, 0);
    assert.equal(fast.implausibleSolve, true);

    // Practice replay awards 0 coins
    const replay = evaluateDailyWinCoins({
      baseCoins: 35,
      streakBonusCoins: 20,
      alreadyCompletedToday: true,
      gridSize: 3,
      moves: 21,
      elapsedSeconds: 42,
      storedProgress: { soloCoinsEarnedToday: 0, soloWinsToday: 0, soloRewardDate: '2026-12-06' },
      now: today,
    });
    assert.equal(replay.coinsToAward, 0);
  });

  it('formats spoiler-free daily share text without nicknames or personal data', () => {
    const text = buildDailyShareText({
      dateKey: '2026-12-06',
      elapsedSeconds: 42,
      moves: 21,
      streak: 5,
    });
    assert.equal(
      text,
      'TileCraft Daily 06 Dec: 0:42, 21 moves, streak 5. tilecraft-five.vercel.app'
    );
  });
});
