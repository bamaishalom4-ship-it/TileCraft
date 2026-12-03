import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  COIN_PACKS,
  SHOP_UPGRADES,
  useAppStore,
} from '../store/useAppStore';
import { showAppDialog } from '../store/useDialogStore';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  evaluateDailyStreak,
  formatTxLabel,
  getUtcDateKey,
  MAX_REWARDED_ADS_PER_DAY,
  REWARDED_AD_COINS,
} from '../utils/economyUtils';
import {
  resolveSoloRewardProgress,
  SOLO_DAILY_COIN_CAP,
} from '../utils/soloRewardCap';
import { restoreStorePurchases } from '../services/iapService';
import { DailyRewardModal } from '../components/DailyRewardModal';
import { TabHeader } from '../components/TabHeader';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface ShopScreenProps {
  scrollTopSignal?: number;
}

/**
 * TileCraft SHOP Tab:
 * - Coin balance in the shared header
 * - Daily reward & 7-day streak with primary orange CLAIM button
 * - Unlocks (5×5 Master Grid, Retro Arcade Frames)
 * - Coin packs + Watch Ad option + recent wallet ledger
 * - Two-column layout on screens >= 900px
 */
export const ShopScreen: React.FC<ShopScreenProps> = ({
  scrollTopSignal = 0,
}) => {
  const scrollRef = useRef<ScrollView | null>(null);
  const { width: screenWidth } = useWindowDimensions();
  const isWideDesktop = screenWidth >= 900;

  const isOnline = useOnlineStatus();
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [claimingDaily, setClaimingDaily] = useState(false);
  const [watchingAd, setWatchingAd] = useState(false);
  const [busyPackId, setBusyPackId] = useState<string | null>(null);
  const [busyUpgradeId, setBusyUpgradeId] = useState<string | null>(null);

  const syncedWithCloud = useAppStore((s) => s.syncedWithCloud);
  const dailyStreak = useAppStore((s) => s.dailyStreak);
  const lastDailyClaimDate = useAppStore((s) => s.lastDailyClaimDate);
  const rewardedAdsWatchedToday = useAppStore((s) => s.rewardedAdsWatchedToday);
  const rewardedAdsDate = useAppStore((s) => s.rewardedAdsDate);
  const soloCoinsEarnedToday = useAppStore((s) => s.soloCoinsEarnedToday);
  const soloWinsToday = useAppStore((s) => s.soloWinsToday);
  const soloRewardDate = useAppStore((s) => s.soloRewardDate);
  const soloRewardHighWaterDate = useAppStore((s) => s.soloRewardHighWaterDate);
  const unlockedGridSizes = useAppStore((s) => s.unlockedGridSizes);
  const unlockedAllFrames = useAppStore((s) => s.unlockedAllFrames);
  const transactions = useAppStore((s) => s.transactions);
  const reducedMotion = useAppStore((s) => s.reducedMotion);

  const claimDailyReward = useAppStore((s) => s.claimDailyReward);
  const watchRewardedAd = useAppStore((s) => s.watchRewardedAd);
  const buyUpgrade = useAppStore((s) => s.buyUpgrade);
  const buyCoinPack = useAppStore((s) => s.buyCoinPack);

  const streak = evaluateDailyStreak(lastDailyClaimDate, dailyStreak);
  const todayKey = getUtcDateKey();
  const adsToday = rewardedAdsDate === todayKey ? rewardedAdsWatchedToday : 0;
  const adsRemaining = Math.max(0, MAX_REWARDED_ADS_PER_DAY - adsToday);
  const soloToday = resolveSoloRewardProgress({
    soloCoinsEarnedToday,
    soloWinsToday,
    soloRewardDate,
    soloRewardHighWaterDate,
  });

  useEffect(() => {
    if (scrollTopSignal > 0) {
      scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
    }
  }, [scrollTopSignal, reducedMotion]);

  const handleQuickClaimDaily = async () => {
    if (claimingDaily || !streak.canClaimToday) return;
    setClaimingDaily(true);
    try {
      const res = await claimDailyReward();
      if (res.ok) {
        showAppDialog({
          title: `Day ${streak.nextClaimDay} Claimed!`,
          message: `+${res.coinsAwarded} coins added to your TileCraft wallet.`,
          actions: [{ label: 'Nice!', style: 'primary' }],
        });
      } else {
        showAppDialog({
          title: 'Already Claimed',
          message: res.error ?? 'Come back tomorrow!',
        });
      }
    } finally {
      setClaimingDaily(false);
    }
  };

  const handleWatchAd = async () => {
    if (!isOnline) {
      showAppDialog({
        title: 'Offline',
        message:
          'Rewarded video ads require an internet connection. Your local Classic and Photo puzzles still play offline!',
      });
      return;
    }

    if (watchingAd) return;
    setWatchingAd(true);
    try {
      const res = await watchRewardedAd();
      if (res.ok) {
        showAppDialog({
          title: 'Reward Earned!',
          message: `+${res.coinsAwarded} coins credited to your wallet${
            res.adMode === 'expo-preview' ? ' (Preview Mode)' : ''
          }.`,
        });
      } else {
        showAppDialog({
          title: 'Ad Unavailable',
          message: res.error ?? 'Could not complete rewarded ad.',
        });
      }
    } finally {
      setWatchingAd(false);
    }
  };

  const handleBuyUpgrade = async (
    id: 'unlock_5x5' | 'frame_pack',
    title: string,
    cost: number
  ) => {
    if (busyUpgradeId) return;
    setBusyUpgradeId(id);
    try {
      const res = await buyUpgrade(id);
      if (res.ok) {
        showAppDialog({
          title: 'Unlocked!',
          message: `${title} is now active across TileCraft.`,
        });
      } else {
        showAppDialog({
          title: 'Unable to Unlock',
          message:
            res.error === 'Not enough coins'
              ? `You need ${cost} coins to unlock ${title}.`
              : res.error ?? 'Could not unlock upgrade.',
        });
      }
    } finally {
      setBusyUpgradeId(null);
    }
  };

  const handleBuyPack = async (pack: (typeof COIN_PACKS)[number]) => {
    if (!isOnline) {
      showAppDialog({
        title: 'Offline',
        message: 'Connect to the internet to purchase coin packs.',
      });
      return;
    }
    if (busyPackId) return;
    setBusyPackId(pack.id);
    try {
      const res = await buyCoinPack(pack);
      if (res.cancelled) return;
      if (res.ok) {
        showAppDialog({
          title: 'Purchase Complete!',
          message: `+${res.coinsAwarded.toLocaleString()} coins added to your wallet${
            res.mode === 'sandbox-simulator' ? ' (Preview Simulator)' : ''
          }.`,
        });
      } else {
        showAppDialog({
          title: 'Purchase Failed',
          message: res.error ?? 'Unable to complete purchase.',
        });
      }
    } finally {
      setBusyPackId(null);
    }
  };

  const handleRestore = async () => {
    const res = await restoreStorePurchases();
    showAppDialog({
      title: res.ok ? 'Restore Complete' : 'Restore Failed',
      message: res.message,
    });
  };

  const walletTag = !isOnline
    ? '○ Offline · Local Wallet'
    : syncedWithCloud
    ? '● Cloud & Local Synced'
    : '● Local Device Wallet';

  const leftCol = (
    <View style={styles.colStack}>
      {/* Daily Reward & Streak */}
      <Text style={styles.sectionTitle}>DAILY REWARD & STREAK</Text>
      <View style={styles.dailyCard} testID="shop-daily-reward-card">
        <View style={styles.dailyTopRow}>
          <View style={styles.dailyTitleRow}>
            <Ionicons
              name={streak.canClaimToday ? 'flame' : 'checkmark-circle'}
              size={22}
              color={streak.canClaimToday ? PALETTE.arcadeOrange : COLORS.success}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.dailyHeading}>
                {streak.canClaimToday
                  ? `DAY ${streak.nextClaimDay} REWARD READY`
                  : `DAY ${streak.currentStreak} CLAIMED`}
              </Text>
              <Text style={styles.dailySub}>
                {streak.canClaimToday
                  ? `Claim +${streak.nextRewardCoins} free coins today (Day 7 awards +200 ¢)`
                  : 'Come back tomorrow to continue your 7-day coin streak.'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.dailyActionsRow}>
          <Pressable
            testID="shop-claim-daily-btn"
            onPress={handleQuickClaimDaily}
            disabled={!streak.canClaimToday || claimingDaily}
            accessibilityRole="button"
            accessibilityLabel={
              streak.canClaimToday
                ? `Claim Day ${streak.nextClaimDay} daily reward of ${streak.nextRewardCoins} coins`
                : 'Daily reward already claimed today'
            }
            accessibilityState={{
              disabled: !streak.canClaimToday || claimingDaily,
            }}
            style={({ pressed }) => [
              styles.claimPrimaryBtn,
              !streak.canClaimToday && styles.claimPrimaryBtnDone,
              pressed && styles.pressed,
            ]}
          >
            {claimingDaily ? (
              <ActivityIndicator color={PALETTE.ink} size="small" />
            ) : (
              <Text
                style={[
                  styles.claimPrimaryText,
                  !streak.canClaimToday && styles.claimPrimaryTextDone,
                ]}
              >
                {streak.canClaimToday
                  ? `CLAIM +${streak.nextRewardCoins} ¢`
                  : 'CLAIMED TODAY'}
              </Text>
            )}
          </Pressable>

          <Pressable
            onPress={() => setDailyModalOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="View 7-day streak ladder"
            style={({ pressed }) => [
              styles.ladderBtn,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.ladderBtnText}>7-DAY LADDER</Text>
          </Pressable>
        </View>
      </View>

      <Text style={styles.soloCapLine} testID="shop-solo-rewards-today">
        Solo rewards today: {soloToday.soloCoinsEarnedToday} / {SOLO_DAILY_COIN_CAP}
      </Text>

      {/* Unlocks & Upgrades */}
      <Text style={styles.sectionTitle}>UNLOCKS</Text>
      <View style={styles.stack}>
        {SHOP_UPGRADES.map((upgrade) => {
          const owned =
            (upgrade.id === 'unlock_5x5' && unlockedGridSizes.includes(5)) ||
            (upgrade.id === 'frame_pack' && unlockedAllFrames);
          const isBusy = busyUpgradeId === upgrade.id;
          return (
            <View key={upgrade.id} style={styles.upgradeCard}>
              <View style={styles.upgradeText}>
                <Text style={styles.upgradeTitle}>
                  {upgrade.title.toUpperCase()}
                </Text>
                <Text style={styles.upgradeDesc}>{upgrade.description}</Text>
              </View>
              <Pressable
                disabled={owned || isBusy}
                onPress={() =>
                  handleBuyUpgrade(upgrade.id, upgrade.title, upgrade.coinCost)
                }
                accessibilityRole="button"
                accessibilityLabel={
                  owned
                    ? `${upgrade.title}, owned`
                    : `Unlock ${upgrade.title} for ${upgrade.coinCost} coins`
                }
                accessibilityState={{ disabled: owned || isBusy }}
                style={[styles.upgradeBtn, owned && styles.upgradeBtnOwned]}
              >
                {isBusy ? (
                  <ActivityIndicator color={PALETTE.ink} size="small" />
                ) : (
                  <Text
                    style={[
                      styles.upgradeBtnText,
                      owned && styles.upgradeBtnTextOwned,
                    ]}
                  >
                    {owned ? 'OWNED' : `${upgrade.coinCost} ¢`}
                  </Text>
                )}
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );

  const rightCol = (
    <View style={styles.colStack}>
      {/* Watch Ad Option */}
      <Text style={styles.sectionTitle}>FREE COINS</Text>
      <Pressable
        onPress={handleWatchAd}
        disabled={watchingAd || adsRemaining === 0}
        accessibilityRole="button"
        accessibilityLabel={`Watch rewarded ad for ${REWARDED_AD_COINS} coins. ${adsRemaining} remaining today`}
        style={({ pressed }) => [
          styles.adCard,
          (adsRemaining === 0 || !isOnline) && styles.disabledCard,
          pressed && styles.pressed,
        ]}
      >
        <View style={styles.adLeft}>
          {watchingAd ? (
            <ActivityIndicator color={PALETTE.arcadeOrange} size="small" />
          ) : (
            <Ionicons
              name="play-circle-outline"
              size={24}
              color={COLORS.textPrimary}
            />
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.upgradeTitle}>
              {watchingAd ? 'LOADING AD...' : 'WATCH REWARDED AD'}
            </Text>
            <Text style={styles.upgradeDesc}>
              {!isOnline
                ? 'Requires internet connection'
                : `+${REWARDED_AD_COINS} ¢ per video · ${adsRemaining}/${MAX_REWARDED_ADS_PER_DAY} left today`}
            </Text>
          </View>
        </View>
        <View style={styles.adPill}>
          <Text style={styles.adPillText}>+{REWARDED_AD_COINS} ¢</Text>
        </View>
      </Pressable>

      {/* Coin Packs */}
      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionTitle}>COIN PACKS</Text>
        <Pressable
          onPress={handleRestore}
          accessibilityRole="button"
          accessibilityLabel="Restore previous purchases"
        >
          <Text style={styles.restoreLink}>Restore Purchases</Text>
        </Pressable>
      </View>

      <View style={styles.stack}>
        {COIN_PACKS.map((pack) => {
          const isBusy = busyPackId === pack.id;
          return (
            <Pressable
              key={pack.id}
              disabled={isBusy}
              onPress={() => handleBuyPack(pack)}
              accessibilityRole="button"
              accessibilityLabel={`Buy ${pack.title}, ${pack.coins + pack.bonusCoins} coins for ${pack.priceDisplay}`}
              style={({ pressed }) => [
                styles.packCard,
                pack.badge && styles.packCardFeatured,
                !isOnline && styles.disabledCard,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.packLeft}>
                <View style={styles.packTitleRow}>
                  <Text style={styles.packTitle}>
                    {pack.title.toUpperCase()}
                  </Text>
                  {pack.badge ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>
                        {pack.badge.toUpperCase()}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.packCoins}>
                  {pack.coins.toLocaleString()} coins
                  {pack.bonusCoins > 0
                    ? `  +${pack.bonusCoins.toLocaleString()} bonus`
                    : ''}
                </Text>
              </View>

              <View style={styles.pricePill}>
                {isBusy ? (
                  <ActivityIndicator color={PALETTE.ink} size="small" />
                ) : (
                  <Text style={styles.priceText}>{pack.priceDisplay}</Text>
                )}
              </View>
            </Pressable>
          );
        })}
      </View>

      {transactions.length > 0 ? (
        <>
          <Text style={styles.sectionTitle}>RECENT WALLET ACTIVITY</Text>
          <View style={styles.ledgerCard}>
            {transactions.slice(0, 6).map((tx, idx) => (
              <View
                key={tx.id}
                style={[styles.ledgerRow, idx > 0 && styles.ledgerRowBorder]}
              >
                <View>
                  <Text style={styles.ledgerLabel}>
                    {formatTxLabel(tx.txType)}
                  </Text>
                  <Text style={styles.ledgerMeta}>
                    Bal: {tx.balanceAfter.toLocaleString()} ¢ ·{' '}
                    {tx.synced ? 'Synced' : 'Local'}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.ledgerDelta,
                    tx.delta > 0 ? styles.deltaPositive : styles.deltaNegative,
                  ]}
                >
                  {tx.delta > 0 ? `+${tx.delta}` : tx.delta} ¢
                </Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
    </View>
  );

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={[
        styles.content,
        isWideDesktop && styles.contentDesktop,
      ]}
      showsVerticalScrollIndicator={false}
    >
      <TabHeader title="SHOP" subtitle={walletTag} />

      {isWideDesktop ? (
        <View style={styles.desktopTwoCol}>
          <View style={styles.desktopCol}>{leftCol}</View>
          <View style={styles.desktopCol}>{rightCol}</View>
        </View>
      ) : (
        <View style={styles.colStack}>
          {leftCol}
          {rightCol}
        </View>
      )}

      <DailyRewardModal
        visible={dailyModalOpen}
        onClose={() => setDailyModalOpen(false)}
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    width: '100%',
    backgroundColor: COLORS.background,
  },
  content: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 64,
    gap: 12,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  contentDesktop: {
    maxWidth: 940,
    paddingHorizontal: 28,
    paddingTop: 20,
    gap: 18,
  },
  desktopTwoCol: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
    width: '100%',
  },
  desktopCol: {
    flex: 1,
  },
  colStack: {
    width: '100%',
    gap: 10,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  sectionTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    letterSpacing: 1,
    marginTop: 4,
  },
  restoreLink: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  dailyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 13,
    gap: 11,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  dailyTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dailyTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dailyHeading: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 17,
    letterSpacing: 0.6,
  },
  dailySub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  dailyActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  soloCapLine: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 2,
  },
  claimPrimaryBtn: {
    flex: 1.3,
    minHeight: 44,
    backgroundColor: PALETTE.arcadeOrange,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 4,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  claimPrimaryBtnDone: {
    backgroundColor: COLORS.background,
    borderColor: COLORS.borderSubtle,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.borderSubtle,
  },
  claimPrimaryText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 16,
    letterSpacing: 0.8,
  },
  claimPrimaryTextDone: {
    color: COLORS.textSecondary,
  },
  ladderBtn: {
    flex: 1,
    minHeight: 44,
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  ladderBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
    letterSpacing: 0.6,
  },
  adCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 13,
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  adLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  adPill: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  adPillText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
  },
  disabledCard: {
    opacity: 0.55,
  },
  stack: {
    gap: 10,
  },
  upgradeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 13,
    gap: 12,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  upgradeText: {
    flex: 1,
    gap: 3,
  },
  upgradeTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 0.5,
  },
  upgradeDesc: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  upgradeBtn: {
    minWidth: 76,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 7,
    backgroundColor: PALETTE.cream,
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
    alignItems: 'center',
  },
  upgradeBtnOwned: {
    backgroundColor: '#1E3C3B',
    borderColor: COLORS.success,
  },
  upgradeBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 15,
  },
  upgradeBtnTextOwned: {
    color: COLORS.textPrimary,
  },
  packCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 13,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  packCardFeatured: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: COLORS.surfaceElevated,
  },
  packLeft: {
    gap: 3,
  },
  packTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  packTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 0.5,
  },
  badge: {
    backgroundColor: PALETTE.cream,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: PALETTE.ink,
  },
  badgeText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 11,
  },
  packCoins: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  pricePill: {
    minWidth: 68,
    backgroundColor: PALETTE.cream,
    borderRadius: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
    alignItems: 'center',
  },
  priceText: {
    color: PALETTE.ink,
    fontSize: 14,
    fontWeight: '900',
  },
  ledgerCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingHorizontal: 14,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  ledgerRowBorder: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  ledgerLabel: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  ledgerMeta: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  ledgerDelta: {
    fontSize: 14,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  deltaPositive: {
    color: COLORS.success,
  },
  deltaNegative: {
    color: COLORS.textSecondary,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
