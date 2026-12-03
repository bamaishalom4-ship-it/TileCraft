import type { CoinTransaction } from '../types/economy';

/**
 * Computes a stable deduplication key for a coin ledger entry.
 * Transactions with a non-empty `referenceId` (such as a puzzle win `runId`,
 * daily reward date key, rewarded ad session ID, or IAP transaction ID)
 * deduplicate by `(txType, referenceId)` so local + synced copies merge into one row.
 */
export function getTransactionDedupKey(tx: Pick<CoinTransaction, 'id' | 'txType' | 'referenceId'>): string {
  const ref = typeof tx.referenceId === 'string' ? tx.referenceId.trim() : '';
  if (ref.length > 0) {
    return `ref:${tx.txType}:${ref}`;
  }
  return `id:${tx.id}`;
}

function choosePreferredCopy(
  existing: CoinTransaction,
  incoming: CoinTransaction
): CoinTransaction {
  // Always keep the synced copy when merging a local copy with a synced copy
  if (incoming.synced && !existing.synced) {
    return { ...existing, ...incoming, synced: true };
  }
  if (existing.synced && !incoming.synced) {
    return existing;
  }
  // Same sync state: prefer the newer timestamp (or incoming if equal)
  const existingTime = Date.parse(existing.createdAt) || 0;
  const incomingTime = Date.parse(incoming.createdAt) || 0;
  return incomingTime >= existingTime ? incoming : existing;
}

/**
 * Idempotently inserts or updates a transaction in a ledger array by `referenceId`
 * (or `id` when `referenceId` is null). Never creates a duplicate for the same reference.
 */
export function upsertCoinTransaction(
  existing: CoinTransaction[],
  incoming: CoinTransaction,
  limit = 50
): CoinTransaction[] {
  const incomingKey = getTransactionDedupKey(incoming);
  let matched = false;

  const merged = existing.map((item) => {
    if (item.id === incoming.id || getTransactionDedupKey(item) === incomingKey) {
      matched = true;
      return choosePreferredCopy(item, incoming);
    }
    return item;
  });

  if (!matched) {
    merged.unshift(incoming);
  }

  return merged
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    .slice(0, limit);
}

/**
 * Merges any duplicate entries in an existing ledger by `referenceId`,
 * always keeping the synced copy when present. Never modifies coin balances.
 */
export function deduplicateCoinTransactions(
  transactions: CoinTransaction[]
): { cleaned: CoinTransaction[]; removedCount: number } {
  const byKey = new Map<string, CoinTransaction>();

  for (const tx of transactions) {
    const key = getTransactionDedupKey(tx);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, tx);
    } else {
      byKey.set(key, choosePreferredCopy(prev, tx));
    }
  }

  const cleaned = Array.from(byKey.values()).sort(
    (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
  );

  return {
    cleaned,
    removedCount: Math.max(0, transactions.length - cleaned.length),
  };
}
