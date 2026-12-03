import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCappedSoloWinReward,
  getLocalDateKey,
  isPlausibleSoloSolve,
  resolveSoloRewardProgress,
  SOLO_DAILY_COIN_CAP,
  type SoloRewardProgress,
} from '../soloRewardCap';

describe('Solo Coin Reward Cap', () => {
  it('pays full reward for the first 5 plausible wins, 50% after, and 0 once the 150-coin cap is reached', () => {
    const today = new Date(2026, 11, 3, 12, 0, 0); // Dec 3 2026 local
    let progress: SoloRewardProgress = {
      soloCoinsEarnedToday: 0,
      soloWinsToday: 0,
      soloRewardDate: null,
      soloRewardHighWaterDate: null,
    };

    const awardedPerWin: number[] = [];
    // Simulate 9 plausible 3-star 4x4 wins (base 25 coins each):
    // Wins 1..5 -> 25 each (total 125)
    // Win 6 -> floor(25 * 0.5) = 12 (total 137)
    // Win 7 -> floor(25 * 0.5) = 12 (total 149)
    // Win 8 -> min(12, remaining 1) = 1 (total 150, dailyCapReached!)
    // Win 9 -> 0 (wasAlreadyAtCap!)
    for (let i = 0; i < 9; i++) {
      const res = evaluateCappedSoloWinReward({
        gridSize: 4,
        moves: 40,
        elapsedSeconds: 45,
        baseCoins: 25,
        storedProgress: progress,
        now: today,
      });
      awardedPerWin.push(res.coinsToAward);
      progress = res.nextProgress;

      if (i < 5) {
        assert.equal(res.scaleApplied, 'full');
        assert.equal(res.dailyCapReached, false);
      } else if (i === 5 || i === 6) {
        assert.equal(res.scaleApplied, 'half');
        assert.equal(res.dailyCapReached, false);
      } else if (i === 7) {
        assert.equal(res.dailyCapReached, true);
        assert.equal(res.wasAlreadyAtCap, false);
      } else if (i === 8) {
        assert.equal(res.scaleApplied, 'capped');
        assert.equal(res.dailyCapReached, true);
        assert.equal(res.wasAlreadyAtCap, true);
      }
    }

    assert.deepEqual(awardedPerWin, [25, 25, 25, 25, 25, 12, 12, 1, 0]);
    assert.equal(progress.soloCoinsEarnedToday, SOLO_DAILY_COIN_CAP);
    assert.equal(progress.soloWinsToday, 8);
  });

  it('pays 0 coins for implausibly fast or too-few-move solves without consuming cap', () => {
    assert.equal(isPlausibleSoloSolve(3, 4, 15), false); // too few moves
    assert.equal(isPlausibleSoloSolve(3, 12, 5), false); // too fast (< 8s)
    assert.equal(isPlausibleSoloSolve(3, 6, 8), true);
    assert.equal(isPlausibleSoloSolve(4, 15, 20), true);
    assert.equal(isPlausibleSoloSolve(4, 14, 30), false);
    assert.equal(isPlausibleSoloSolve(5, 30, 45), true);
    assert.equal(isPlausibleSoloSolve(5, 40, 20), false);

    const today = new Date(2026, 11, 3, 12, 0, 0);
    const res = evaluateCappedSoloWinReward({
      gridSize: 3,
      moves: 3,
      elapsedSeconds: 4,
      baseCoins: 20,
      storedProgress: {
        soloCoinsEarnedToday: 0,
        soloWinsToday: 0,
        soloRewardDate: null,
        soloRewardHighWaterDate: null,
      },
      now: today,
    });

    assert.equal(res.coinsToAward, 0);
    assert.equal(res.implausibleSolve, true);
    assert.equal(res.scaleApplied, 'implausible');
    assert.equal(res.nextProgress.soloCoinsEarnedToday, 0);
    assert.equal(res.nextProgress.soloWinsToday, 0);
  });

  it('resets at local midnight when date advances, and refuses to reset when clock moves backwards', () => {
    const day1 = new Date(2026, 11, 3, 23, 55, 0);
    const day2 = new Date(2026, 11, 4, 0, 5, 0);
    const tamperedPast = new Date(2026, 11, 2, 10, 0, 0);

    const cappedOnDay1: SoloRewardProgress = {
      soloCoinsEarnedToday: 150,
      soloWinsToday: 8,
      soloRewardDate: getLocalDateKey(day1),
      soloRewardHighWaterDate: getLocalDateKey(day1),
    };

    // Moving clock backwards to Dec 2 must NOT reset the counter!
    const afterBackwardsClock = resolveSoloRewardProgress(cappedOnDay1, tamperedPast);
    assert.equal(afterBackwardsClock.soloCoinsEarnedToday, 150);
    assert.equal(afterBackwardsClock.soloWinsToday, 8);
    assert.equal(afterBackwardsClock.soloRewardHighWaterDate, getLocalDateKey(day1));

    // Moving forward past local midnight to Dec 4 DOES reset cleanly
    const afterMidnight = resolveSoloRewardProgress(cappedOnDay1, day2);
    assert.equal(afterMidnight.soloCoinsEarnedToday, 0);
    assert.equal(afterMidnight.soloWinsToday, 0);
    assert.equal(afterMidnight.soloRewardDate, getLocalDateKey(day2));
    assert.equal(afterMidnight.soloRewardHighWaterDate, getLocalDateKey(day2));
  });
});
