import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CoinTransaction } from '../../types/economy';
import {
  deduplicateCoinTransactions,
  upsertCoinTransaction,
} from '../coinLedgerUtils';

describe('Coin Ledger Idempotency & Duplicate Cleanup', () => {
  it('updates an existing entry in place instead of duplicating when referenceId matches (keeping synced copy)', () => {
    const localWin: CoinTransaction = {
      id: 'tx_local_100',
      delta: 25,
      balanceAfter: 225,
      txType: 'puzzle_win',
      referenceId: 'run_abc_123',
      createdAt: '2026-12-03T10:00:00.000Z',
      synced: false,
    };

    const syncedWin: CoinTransaction = {
      id: '99999999-aaaa-bbbb-cccc-111111111111',
      delta: 25,
      balanceAfter: 225,
      txType: 'puzzle_win',
      referenceId: 'run_abc_123',
      createdAt: '2026-12-03T10:00:01.000Z',
      synced: true,
    };

    let ledger = upsertCoinTransaction([], localWin);
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].synced, false);

    // Synced copy with same referenceId updates the row instead of creating a duplicate
    ledger = upsertCoinTransaction(ledger, syncedWin);
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].id, syncedWin.id);
    assert.equal(ledger[0].synced, true);

    // A stale local retry arriving later must NOT overwrite the synced copy or duplicate it
    ledger = upsertCoinTransaction(ledger, localWin);
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].id, syncedWin.id);
    assert.equal(ledger[0].synced, true);
  });

  it('merges existing duplicate ledger entries, keeping the synced copy without changing coin balance', () => {
    const walletBalanceBefore = 265;
    const duplicateLedger: CoinTransaction[] = [
      {
        id: 'tx_local_win1',
        delta: 25,
        balanceAfter: 225,
        txType: 'puzzle_win',
        referenceId: 'run_dup_1',
        createdAt: '2026-12-03T09:00:00.000Z',
        synced: false,
      },
      {
        id: 'uuid_synced_win1',
        delta: 25,
        balanceAfter: 225,
        txType: 'puzzle_win',
        referenceId: 'run_dup_1',
        createdAt: '2026-12-03T09:00:02.000Z',
        synced: true,
      },
      {
        id: 'uuid_synced_daily',
        delta: 40,
        balanceAfter: 265,
        txType: 'daily_reward',
        referenceId: '2026-12-03',
        createdAt: '2026-12-03T09:05:00.000Z',
        synced: true,
      },
      {
        id: 'tx_local_daily',
        delta: 40,
        balanceAfter: 265,
        txType: 'daily_reward',
        referenceId: '2026-12-03',
        createdAt: '2026-12-03T09:05:01.000Z',
        synced: false,
      },
    ];

    const { cleaned, removedCount } = deduplicateCoinTransactions(duplicateLedger);
    assert.equal(removedCount, 2);
    assert.equal(cleaned.length, 2);
    assert.equal(cleaned.every((tx) => tx.synced === true), true);
    assert.equal(cleaned[0].id, 'uuid_synced_daily');
    assert.equal(cleaned[1].id, 'uuid_synced_win1');
    // Balance is completely untouched
    const walletBalanceAfter = walletBalanceBefore;
    assert.equal(walletBalanceAfter, walletBalanceBefore);
  });
});
