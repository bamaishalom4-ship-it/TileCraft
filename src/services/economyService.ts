import type { CoinPack, ShopUpgrade } from '../types/app';
import type {
  CoinTransaction,
  CoinTxType,
  LocalWalletSnapshot,
} from '../types/economy';
import type { GridSize } from '../types/puzzle';
import {
  appendLocalTransaction,
  deduplicateLocalTransactionsOnce,
  loadLocalTransactions,
  loadLocalWallet,
  saveLocalWallet,
} from './localWalletDb';
import { upsertCoinTransaction } from '../utils/coinLedgerUtils';
import {
  ensureAuthenticatedUser,
  getExistingSessionUserId,
  getSupabaseClient,
  isSupabaseConfigured,
} from './supabaseClient';
import {
  evaluateDailyStreak,
  getUtcDateKey,
  isProductionPreviewGrantBlocked,
  MAX_REWARDED_ADS_PER_DAY,
  REWARDED_AD_COINS,
} from '../utils/economyUtils';
import { showRewardedAd } from './adMobService';
import { purchaseCoinPackIap } from './iapService';

const LOCAL_PREVIEW_MODE =
  (process.env.EXPO_PUBLIC_ADMIN_API_MODE ?? '').trim().toLowerCase() === 'local';

function getLocalSoloApiBaseUrl(): string {
  const configured = (process.env.EXPO_PUBLIC_ADMIN_LOCAL_API_URL ?? '').trim();
  if (configured) {
    return `${configured.replace(/\/api\/admin\/?$/, '')}/api/solo`;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/api/solo`;
  }
  return 'http://127.0.0.1:4173/api/solo';
}

export const SERVER_RUN_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Registers a server-side puzzle run before solo play begins (`start_puzzle_run` RPC).
 * Returns the server-issued UUID run ID when online, or `null` when offline/unconfigured.
 */
export async function startServerPuzzleRun(
  gridSize: GridSize
): Promise<string | null> {
  if (LOCAL_PREVIEW_MODE) {
    try {
      const res = await fetch(`${getLocalSoloApiBaseUrl()}/start-run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gridSize }),
      });
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; runId?: string };
        if (data.ok && typeof data.runId === 'string' && SERVER_RUN_UUID_RE.test(data.runId)) {
          return data.runId;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const supabase = getSupabaseClient()!;
    const auth = await ensureAuthenticatedUser();
    if (!auth.ok) return null;

    const { data, error } = await supabase.rpc('start_puzzle_run', {
      p_grid_size: gridSize,
    });
    if (
      !error &&
      data &&
      typeof data === 'object' &&
      (data as { ok?: boolean }).ok &&
      typeof (data as { runId?: unknown }).runId === 'string'
    ) {
      return (data as { runId: string }).runId;
    }
  } catch {
    // Offline or migration 017 not yet applied — client falls back cleanly
  }

  return null;
}

export interface HydratedEconomy {
  wallet: LocalWalletSnapshot;
  transactions: CoinTransaction[];
  syncedWithCloud: boolean;
}

/**
 * Hydrates wallet instantly from local SQLite/AsyncStorage, then reconciles
 * authoritative balance, unlocks, streak, and recent ledger from Supabase when online.
 */
export async function hydrateAndSyncEconomy(): Promise<HydratedEconomy> {
  let wallet = await loadLocalWallet();
  // One-time duplicate cleanup on existing local ledger (keeps synced copy, never alters wallet.coins)
  await deduplicateLocalTransactionsOnce();
  let transactions = await loadLocalTransactions(30);
  let syncedWithCloud = false;

  if (!isSupabaseConfigured()) {
    return { wallet, transactions, syncedWithCloud };
  }

  try {
    const supabase = getSupabaseClient()!;
    // Only sync with cloud on boot if a session already exists (avoids background 422 signup spam)
    const existingUserId = await getExistingSessionUserId();
    if (!existingUserId) {
      return { wallet, transactions, syncedWithCloud };
    }

    const [{ data: profile }, { data: remoteTxs }] = await Promise.all([
      supabase
        .from('profiles')
        .select(
          'coins, unlocked_grid_sizes, unlocked_all_frames, daily_streak, last_daily_claim_at'
        )
        .eq('id', existingUserId)
        .single(),
      supabase
        .from('coin_transactions')
        .select('id, delta, balance_after, tx_type, reference_id, created_at')
        .eq('user_id', existingUserId)
        .order('created_at', { ascending: false })
        .limit(30),
    ]);

    if (profile) {
      const todayKey = getUtcDateKey();
      const cloudLastClaimDate = profile.last_daily_claim_at
        ? getUtcDateKey(new Date(profile.last_daily_claim_at))
        : null;

      wallet = {
        ...wallet,
        coins: profile.coins,
        unlockedGridSizes: (profile.unlocked_grid_sizes as GridSize[]) ?? [3, 4],
        unlockedAllFrames: Boolean(profile.unlocked_all_frames),
        dailyStreak: profile.daily_streak ?? 0,
        lastDailyClaimDate: cloudLastClaimDate,
        rewardedAdsWatchedToday:
          wallet.rewardedAdsDate === todayKey ? wallet.rewardedAdsWatchedToday : 0,
        rewardedAdsDate: todayKey,
        updatedAt: new Date().toISOString(),
      };
      await saveLocalWallet(wallet);
      syncedWithCloud = true;
    }

    if (remoteTxs && remoteTxs.length > 0) {
      const mappedRemote: CoinTransaction[] = remoteTxs.map((tx) => ({
        id: tx.id,
        delta: tx.delta,
        balanceAfter: tx.balance_after,
        txType: tx.tx_type as CoinTxType,
        referenceId: tx.reference_id,
        createdAt: tx.created_at,
        synced: true,
      }));
      let merged = [...transactions];
      for (const tx of mappedRemote.slice(0, 30)) {
        merged = upsertCoinTransaction(merged, tx, 30);
        await appendLocalTransaction(tx);
      }
      transactions = merged;
    }
  } catch {
    // Offline or migration 002 not yet applied — local SQLite wallet remains active
  }

  return { wallet, transactions, syncedWithCloud };
}

async function recordLocalAndPersist(
  wallet: LocalWalletSnapshot,
  tx: Omit<CoinTransaction, 'id' | 'createdAt'>
): Promise<{ wallet: LocalWalletSnapshot; tx: CoinTransaction }> {
  const fullTx: CoinTransaction = {
    ...tx,
    id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };

  await Promise.all([saveLocalWallet(wallet), appendLocalTransaction(fullTx)]);
  return { wallet, tx: fullTx };
}

/**
 * Claims the player's 7-day escalating daily login reward (Supabase RPC + SQLite cache).
 */
export async function claimDailyLoginReward(
  currentWallet: LocalWalletSnapshot
): Promise<{
  ok: boolean;
  coinsAwarded: number;
  wallet: LocalWalletSnapshot;
  tx?: CoinTransaction;
  error?: string;
}> {
  const localEval = evaluateDailyStreak(
    currentWallet.lastDailyClaimDate,
    currentWallet.dailyStreak
  );

  if (!localEval.canClaimToday) {
    return {
      ok: false,
      coinsAwarded: 0,
      wallet: currentWallet,
      error: 'You already claimed today’s daily streak reward. Come back tomorrow!',
    };
  }

  const today = getUtcDateKey();

  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient()!;
      const auth = await ensureAuthenticatedUser();
      if (auth.ok) {
        const { data, error } = await supabase.rpc('claim_daily_login_reward');

        if (!error && data) {
          if (!data.ok) {
            return {
              ok: false,
              coinsAwarded: 0,
              wallet: {
                ...currentWallet,
                coins: Number(data.newBalance ?? currentWallet.coins),
                dailyStreak: Number(data.streak ?? currentWallet.dailyStreak),
                lastDailyClaimDate: today,
              },
              error: data.error ?? 'Already claimed today.',
            };
          }

          const nextWallet: LocalWalletSnapshot = {
            ...currentWallet,
            coins: Number(data.newBalance),
            dailyStreak: Number(data.streak),
            lastDailyClaimDate: today,
            updatedAt: new Date().toISOString(),
          };

          const { tx } = await recordLocalAndPersist(nextWallet, {
            delta: Number(data.coinsAwarded),
            balanceAfter: nextWallet.coins,
            txType: 'daily_reward',
            referenceId: today,
            synced: true,
          });

          return { ok: true, coinsAwarded: Number(data.coinsAwarded), wallet: nextWallet, tx };
        }
      }
    } catch {
      // Fallback to local grant if offline
    }
  }

  const nextWallet: LocalWalletSnapshot = {
    ...currentWallet,
    coins: currentWallet.coins + localEval.nextRewardCoins,
    dailyStreak: localEval.nextClaimDay,
    lastDailyClaimDate: today,
    updatedAt: new Date().toISOString(),
  };

  const { tx } = await recordLocalAndPersist(nextWallet, {
    delta: localEval.nextRewardCoins,
    balanceAfter: nextWallet.coins,
    txType: 'daily_reward',
    referenceId: today,
    synced: false,
  });

  return { ok: true, coinsAwarded: localEval.nextRewardCoins, wallet: nextWallet, tx };
}

/**
 * Plays a Rewarded Video Ad (AdMob or Expo preview) and credits coins atomically.
 */
export async function watchRewardedAdForCoins(
  currentWallet: LocalWalletSnapshot
): Promise<{
  ok: boolean;
  coinsAwarded: number;
  wallet: LocalWalletSnapshot;
  tx?: CoinTransaction;
  adMode?: 'admob-native' | 'expo-preview';
  error?: string;
}> {
  const today = getUtcDateKey();
  const watchedToday =
    currentWallet.rewardedAdsDate === today ? currentWallet.rewardedAdsWatchedToday : 0;

  if (watchedToday >= MAX_REWARDED_ADS_PER_DAY) {
    return {
      ok: false,
      coinsAwarded: 0,
      wallet: currentWallet,
      error: `Daily rewarded ad limit reached (${MAX_REWARDED_ADS_PER_DAY}/day).`,
    };
  }

  const adOutcome = await showRewardedAd();
  if (!adOutcome.earned) {
    return {
      ok: false,
      coinsAwarded: 0,
      wallet: currentWallet,
      adMode: adOutcome.mode,
      error: adOutcome.error ?? 'Watch the full video to earn your coins.',
    };
  }

  // Audit F2: `grant_rewarded_ad_coins` is revoked from client roles and may only
  // be called by a service_role Edge Function after AdMob SSV verification.
  // Until SSV verification is wired, preview/unverified ad completions MUST grant
  // nothing in production.
  if (isProductionPreviewGrantBlocked()) {
    return {
      ok: false,
      coinsAwarded: 0,
      wallet: currentWallet,
      adMode: adOutcome.mode,
      error:
        'Rewarded ads are currently in preview mode and cannot grant coins until server verification is enabled.',
    };
  }

  const nextWallet: LocalWalletSnapshot = {
    ...currentWallet,
    coins: currentWallet.coins + REWARDED_AD_COINS,
    rewardedAdsWatchedToday: watchedToday + 1,
    rewardedAdsDate: today,
    updatedAt: new Date().toISOString(),
  };

  const { tx } = await recordLocalAndPersist(nextWallet, {
    delta: REWARDED_AD_COINS,
    balanceAfter: nextWallet.coins,
    txType: 'rewarded_ad',
    referenceId: adOutcome.adSessionId,
    synced: false,
  });

  return {
    ok: true,
    coinsAwarded: REWARDED_AD_COINS,
    wallet: nextWallet,
    tx,
    adMode: adOutcome.mode,
  };
}

/**
 * Spends coins for an in-game Hint (atomic Supabase RPC + SQLite cache).
 */
export async function spendCoinsForHint(
  currentWallet: LocalWalletSnapshot,
  hintCost: number
): Promise<{
  ok: boolean;
  wallet: LocalWalletSnapshot;
  tx?: CoinTransaction;
  error?: string;
}> {
  if (currentWallet.coins < hintCost) {
    return { ok: false, wallet: currentWallet, error: 'Not enough coins' };
  }

  const refId = `hint_${Date.now()}`;

  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient()!;
      const auth = await ensureAuthenticatedUser();
      if (auth.ok) {
        const { data, error } = await supabase.rpc('spend_coins', {
          p_amount: hintCost,
          p_tx_type: 'hint',
          p_reference_id: refId,
        });

        if (!error && data) {
          if (!data.ok) {
            return { ok: false, wallet: currentWallet, error: data.error };
          }
          const nextWallet: LocalWalletSnapshot = {
            ...currentWallet,
            coins: Number(data.newBalance),
            updatedAt: new Date().toISOString(),
          };
          const { tx } = await recordLocalAndPersist(nextWallet, {
            delta: -hintCost,
            balanceAfter: nextWallet.coins,
            txType: 'hint',
            referenceId: refId,
            synced: true,
          });
          return { ok: true, wallet: nextWallet, tx };
        }
      }
    } catch {
      // Offline local deduction fallback
    }
  }

  const nextWallet: LocalWalletSnapshot = {
    ...currentWallet,
    coins: currentWallet.coins - hintCost,
    updatedAt: new Date().toISOString(),
  };

  const { tx } = await recordLocalAndPersist(nextWallet, {
    delta: -hintCost,
    balanceAfter: nextWallet.coins,
    txType: 'hint',
    referenceId: refId,
    synced: false,
  });

  return { ok: true, wallet: nextWallet, tx };
}

/**
 * Unlocks a Shop upgrade (`unlock_5x5` or `frame_pack`) atomically on backend + local SQLite.
 */
export async function unlockUpgradeSynced(
  currentWallet: LocalWalletSnapshot,
  upgrade: ShopUpgrade
): Promise<{
  ok: boolean;
  wallet: LocalWalletSnapshot;
  tx?: CoinTransaction;
  error?: string;
}> {
  if (
    (upgrade.id === 'unlock_5x5' && currentWallet.unlockedGridSizes.includes(5)) ||
    (upgrade.id === 'frame_pack' && currentWallet.unlockedAllFrames)
  ) {
    return { ok: false, wallet: currentWallet, error: 'Already owned' };
  }

  if (currentWallet.coins < upgrade.coinCost) {
    return { ok: false, wallet: currentWallet, error: 'Not enough coins' };
  }

  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient()!;
      const auth = await ensureAuthenticatedUser();
      if (auth.ok) {
        const { data, error } = await supabase.rpc('unlock_shop_upgrade', {
          p_upgrade_id: upgrade.id,
        });

        if (!error && data) {
          if (!data.ok) {
            return { ok: false, wallet: currentWallet, error: data.error };
          }
          const nextWallet: LocalWalletSnapshot = {
            ...currentWallet,
            coins: Number(data.newBalance),
            unlockedGridSizes:
              upgrade.id === 'unlock_5x5'
                ? Array.from(new Set([...currentWallet.unlockedGridSizes, 5])) as GridSize[]
                : currentWallet.unlockedGridSizes,
            unlockedAllFrames:
              upgrade.id === 'frame_pack' ? true : currentWallet.unlockedAllFrames,
            updatedAt: new Date().toISOString(),
          };
          const { tx } = await recordLocalAndPersist(nextWallet, {
            delta: -upgrade.coinCost,
            balanceAfter: nextWallet.coins,
            txType: 'upgrade_unlock',
            referenceId: upgrade.id,
            synced: true,
          });
          return { ok: true, wallet: nextWallet, tx };
        }
      }
    } catch {
      // Offline fallback
    }
  }

  const nextWallet: LocalWalletSnapshot = {
    ...currentWallet,
    coins: currentWallet.coins - upgrade.coinCost,
    unlockedGridSizes:
      upgrade.id === 'unlock_5x5'
        ? Array.from(new Set([...currentWallet.unlockedGridSizes, 5])) as GridSize[]
        : currentWallet.unlockedGridSizes,
    unlockedAllFrames:
      upgrade.id === 'frame_pack' ? true : currentWallet.unlockedAllFrames,
    updatedAt: new Date().toISOString(),
  };

  const { tx } = await recordLocalAndPersist(nextWallet, {
    delta: -upgrade.coinCost,
    balanceAfter: nextWallet.coins,
    txType: 'upgrade_unlock',
    referenceId: upgrade.id,
    synced: false,
  });

  return { ok: true, wallet: nextWallet, tx };
}

/**
 * Credits a Puzzle Win reward via server-validated `grant_puzzle_win_reward`
 * (Audit F1: derives grid size & elapsed time from `puzzle_runs`, enforces
 * minimum solve times, 5-win scaling, and the 150/day Africa/Lagos cap) + local SQLite.
 */
export async function creditPuzzleWinSynced(
  currentWallet: LocalWalletSnapshot,
  gridSize: GridSize,
  stars: 1 | 2 | 3,
  fallbackCoins: number,
  runId: string,
  options?: { isScaledOrCapped?: boolean; isDailyPuzzle?: boolean }
): Promise<{
  wallet: LocalWalletSnapshot;
  tx?: CoinTransaction;
  coinsAwarded: number;
  serverAuthoritative?: boolean;
  serverRejected?: boolean;
  dailyCapReached?: boolean;
  wasAlreadyAtCap?: boolean;
  implausibleSolve?: boolean;
}> {
  const applyServerWinResult = async (data: Record<string, unknown>) => {
    const serverCoinsToday =
      typeof data.coinsToday === 'number'
        ? data.coinsToday
        : currentWallet.soloCoinsEarnedToday;
    const serverWinsToday =
      typeof data.winsToday === 'number'
        ? data.winsToday
        : currentWallet.soloWinsToday;
    const serverBalance =
      typeof data.newBalance === 'number'
        ? Number(data.newBalance)
        : currentWallet.coins;

    if (data.ok === false) {
      const nextWallet: LocalWalletSnapshot = {
        ...currentWallet,
        coins: serverBalance,
        soloCoinsEarnedToday: serverCoinsToday,
        soloWinsToday: serverWinsToday,
        updatedAt: new Date().toISOString(),
      };
      await saveLocalWallet(nextWallet);
      return {
        wallet: nextWallet,
        coinsAwarded: 0,
        serverAuthoritative: true,
        serverRejected: true,
        implausibleSolve: Boolean(data.implausibleSolve),
        dailyCapReached: Boolean(data.dailyCapReached),
        wasAlreadyAtCap: Boolean(data.wasAlreadyAtCap),
      };
    }

    const awarded = Math.max(0, Number(data.coinsAwarded ?? 0));
    const nextWallet: LocalWalletSnapshot = {
      ...currentWallet,
      coins: serverBalance,
      soloCoinsEarnedToday: serverCoinsToday,
      soloWinsToday: serverWinsToday,
      updatedAt: new Date().toISOString(),
    };

    if (awarded > 0) {
      const { tx } = await recordLocalAndPersist(nextWallet, {
        delta: awarded,
        balanceAfter: nextWallet.coins,
        txType: 'puzzle_win',
        referenceId: runId,
        synced: true,
      });
      return {
        wallet: nextWallet,
        tx,
        coinsAwarded: awarded,
        serverAuthoritative: true,
        dailyCapReached: Boolean(data.dailyCapReached),
        wasAlreadyAtCap: Boolean(data.wasAlreadyAtCap),
        implausibleSolve: false,
      };
    }

    await saveLocalWallet(nextWallet);
    return {
      wallet: nextWallet,
      coinsAwarded: 0,
      serverAuthoritative: true,
      dailyCapReached: Boolean(data.dailyCapReached),
      wasAlreadyAtCap: Boolean(data.wasAlreadyAtCap),
      implausibleSolve: false,
    };
  };

  if (!options?.isDailyPuzzle && LOCAL_PREVIEW_MODE) {
    try {
      const res = await fetch(`${getLocalSoloApiBaseUrl()}/win-reward`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gridSize, stars, runId }),
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (data && typeof data === 'object' && 'ok' in data) {
        return await applyServerWinResult(data);
      }
    } catch {
      // Fallback below if local server unreachable
    }
  } else if (!options?.isDailyPuzzle && isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseClient()!;
      const auth = await ensureAuthenticatedUser();
      if (auth.ok) {
        const { data, error } = await supabase.rpc('grant_puzzle_win_reward', {
          p_grid_size: gridSize,
          p_stars: stars,
          p_run_id: runId,
        });

        if (!error && data && typeof data === 'object') {
          return await applyServerWinResult(data as Record<string, unknown>);
        }
      }
    } catch {
      // Offline fallback below
    }
  }

  const safeFallback = Math.max(0, Math.floor(fallbackCoins));
  const nextWallet: LocalWalletSnapshot = {
    ...currentWallet,
    coins: currentWallet.coins + safeFallback,
    updatedAt: new Date().toISOString(),
  };

  if (safeFallback > 0) {
    const { wallet, tx } = await recordLocalAndPersist(nextWallet, {
      delta: safeFallback,
      balanceAfter: nextWallet.coins,
      txType: 'puzzle_win',
      referenceId: runId,
      synced: false,
    });
    return { wallet, tx, coinsAwarded: safeFallback };
  }

  await saveLocalWallet(nextWallet);
  return { wallet: nextWallet, coinsAwarded: 0 };
}

/**
 * Executes a real-money IAP coin pack purchase (RevenueCat / Sandbox).
 * Audit F2: `credit_iap_coin_pack` is revoked from client roles and may only be
 * invoked by a service_role Edge Function after store/RevenueCat receipt verification.
 * Preview/sandbox simulator grants 0 coins in production.
 */
export async function buyCoinPackSynced(
  currentWallet: LocalWalletSnapshot,
  pack: CoinPack
): Promise<{
  ok: boolean;
  coinsAwarded: number;
  wallet: LocalWalletSnapshot;
  tx?: CoinTransaction;
  mode?: 'revenuecat-native' | 'sandbox-simulator';
  cancelled?: boolean;
  error?: string;
}> {
  const iapOutcome = await purchaseCoinPackIap(pack);
  if (!iapOutcome.ok) {
    return {
      ok: false,
      coinsAwarded: 0,
      wallet: currentWallet,
      mode: iapOutcome.mode,
      cancelled: iapOutcome.cancelled,
      error: iapOutcome.error,
    };
  }

  // Audit F2: Until a server-side receipt verification Edge Function is wired,
  // preview/sandbox paths MUST grant nothing in production.
  if (isProductionPreviewGrantBlocked()) {
    return {
      ok: false,
      coinsAwarded: 0,
      wallet: currentWallet,
      mode: iapOutcome.mode,
      error:
        'Coin packs are currently in preview mode and cannot grant coins until server receipt verification is enabled.',
    };
  }

  const totalCoins = pack.coins + pack.bonusCoins;
  const txId = iapOutcome.transactionId ?? `iap_${Date.now()}`;

  const nextWallet: LocalWalletSnapshot = {
    ...currentWallet,
    coins: currentWallet.coins + totalCoins,
    updatedAt: new Date().toISOString(),
  };

  const { tx } = await recordLocalAndPersist(nextWallet, {
    delta: totalCoins,
    balanceAfter: nextWallet.coins,
    txType: 'iap_pack',
    referenceId: txId,
    synced: false,
  });

  return {
    ok: true,
    coinsAwarded: totalCoins,
    wallet: nextWallet,
    tx,
    mode: iapOutcome.mode,
  };
}
