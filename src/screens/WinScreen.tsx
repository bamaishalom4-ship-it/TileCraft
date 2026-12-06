import React, { useEffect, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppStore } from '../store/useAppStore';
import { usePuzzleStore } from '../store/usePuzzleStore';
import { useCommunityPicksStore } from '../store/useCommunityPicksStore';
import { useSponsorsStore } from '../store/useSponsorsStore';
import { findActiveSponsorById } from '../utils/sponsorUtils';
import { showAppDialog } from '../store/useDialogStore';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { PublishPuzzleModal } from '../components/PublishPuzzleModal';
import { DailyLeaderboardModal } from '../components/DailyLeaderboardModal';
import { MadeByKuboFooter } from '../components/MadeByKuboFooter';
import { formatElapsedTime } from '../hooks/usePuzzleTimer';
import {
  formatTimeUntilNextDailyUtc,
  getLagosDateKey,
} from '../utils/dailyPuzzleUtils';
import {
  copyDailyShareText,
  downloadDailyShareCardPng,
  shareDailyPuzzleResult,
} from '../utils/shareDailyResult';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

/**
 * Celebratory Win Screen — Arcade Graphite refinement:
 * - Completed photo is the unmistakable centerpiece with a thin neutral outline (#55585C)
 * - Arcade Orange (#FF8A16) reserved strictly for PLAY AGAIN and small win accents (stars & reward)
 * - Share to Marketplace & Back to Home stay calm secondary neutral actions
 */
export const WinScreen: React.FC = () => {
  const isOnline = useOnlineStatus();
  const [publishOpen, setPublishOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [shareToast, setShareToast] = useState<string | null>(null);
  const summary = useAppStore((s) => s.lastWinSummary);
  const coins = useAppStore((s) => s.coins);
  const returnTab = useAppStore((s) => s.returnTab);
  const dailyServerOffsetMs = useAppStore((s) => s.dailyServerOffsetMs);
  const navigate = useAppStore((s) => s.navigate);
  const returnToOriginTab = useAppStore((s) => s.returnToOriginTab);
  const shuffle = usePuzzleStore((s) => s.shuffle);
  const invalidateCommunityPicksCache = useCommunityPicksStore(
    (s) => s.invalidateCache
  );
  const loadCommunityPicks = useCommunityPicksStore(
    (s) => s.loadCommunityPicks
  );
  const sponsors = useSponsorsStore((s) => s.sponsors);
  const loadSponsors = useSponsorsStore((s) => s.loadSponsors);

  useEffect(() => {
    if (summary?.isDailyPuzzle) {
      loadSponsors().catch(() => {});
    }
  }, [summary?.isDailyPuzzle, loadSponsors]);

  if (!summary) {
    return null;
  }

  const dailyDateKey =
    summary.dailyDateKey || getLagosDateKey(Date.now() + dailyServerOffsetMs);
  const linkedDailySponsor = findActiveSponsorById(
    sponsors,
    summary.dailySponsorId
  );

  const dailySharePayload = {
    dateKey: dailyDateKey,
    gridSize: summary.gridSize,
    elapsedSeconds: summary.elapsedSeconds,
    moves: summary.moves,
    streak: Math.max(1, summary.dailyStreak ?? 1),
    imageUri: summary.imageUri,
    featuredSponsorName: linkedDailySponsor?.name ?? null,
  };

  const showToast = (msg: string) => {
    setShareToast(msg);
    setTimeout(() => setShareToast(null), 2600);
  };

  const handlePlayAgain = () => {
    shuffle();
    navigate('game');
  };

  const handleShareDaily = async () => {
    const res = await shareDailyPuzzleResult(dailySharePayload);
    showToast(res.message);
  };

  const handleDownloadDailyCard = async () => {
    const res = await downloadDailyShareCardPng(dailySharePayload);
    showToast(res.message);
  };

  const handleCopyDailyText = async () => {
    const res = await copyDailyShareText(dailySharePayload);
    showToast(res.message);
  };

  const dailyReportTarget = summary.dailyPuzzleId
    ? {
        puzzleId: summary.dailyPuzzleId,
        title: summary.puzzleTitle,
        imageUrl: summary.imageUri ?? '',
        authorName: summary.dailyAuthorName ?? 'Community',
        category: summary.dailyCategory ?? 'Other',
        gridSize: summary.gridSize,
      }
    : null;

  const handlePublishTap = () => {
    if (!isOnline) {
      showAppDialog({
        title: 'Offline',
        message:
          'Connect to the internet to publish this photo publicly. It remains saved privately on your device.',
      });
      return;
    }

    setPublishOpen(true);
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.screen}
      showsVerticalScrollIndicator={false}
    >
      <View
        style={styles.starsRow}
        accessibilityLabel={`${summary.stars} out of 3 stars`}
      >
        {[1, 2, 3].map((starIndex) => {
          const earned = starIndex <= summary.stars;
          return (
            <View
              key={starIndex}
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <Ionicons
                name={earned ? 'star' : 'star-outline'}
                size={starIndex === 2 ? 42 : 30}
                color={earned ? PALETTE.arcadeOrange : COLORS.border}
                style={starIndex === 2 ? styles.centerStar : undefined}
              />
            </View>
          );
        })}
      </View>

      <Text style={styles.heading} accessibilityRole="header">
        PUZZLE SOLVED!
      </Text>
      <Text style={styles.subheading} numberOfLines={2}>
        {summary.puzzleTitle} · {summary.gridSize}×{summary.gridSize}
      </Text>

      {summary.isDailyPuzzle ? (
        <View style={styles.dailyStreakStack} testID="win-daily-streak-banner">
          <View style={styles.dailyStreakBanner}>
            <Text style={styles.dailyStreakText}>
              🔥 STREAK {summary.dailyStreak ?? 0} · BEST{' '}
              {summary.dailyBestStreak ?? summary.dailyStreak ?? 0}
              {summary.dailyRank ? ` · RANK #${summary.dailyRank}` : ''}
            </Text>
          </View>
          {summary.dailyUsedStreakSave ? (
            <View style={styles.streakSavePill} testID="win-streak-save-badge">
              <Ionicons name="shield-checkmark" size={13} color={PALETTE.arcadeOrange} />
              <Text style={styles.streakSaveText}>
                FREE 7-DAY STREAK SAVE USED
              </Text>
            </View>
          ) : null}
          <Text style={styles.dailyNextNote}>
            Come back tomorrow · Next in{' '}
            {formatTimeUntilNextDailyUtc(Date.now() + dailyServerOffsetMs)}
          </Text>
        </View>
      ) : null}

      {/* Centerpiece Completed Photo (thin neutral outline, unfiltered & unpixelated) */}
      {summary.imageUri ? (
        <View style={styles.photoShowcase} testID="win-photo-showcase">
          <Image
            source={{ uri: summary.imageUri }}
            style={[
              styles.completedImage,
              summary.isDailyPuzzle && styles.completedImageDaily,
            ]}
            accessibilityLabel={`Completed ${summary.puzzleTitle} image`}
          />
        </View>
      ) : (
        <View
          style={styles.trophyBox}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          <Ionicons name="trophy" size={48} color={PALETTE.arcadeOrange} />
        </View>
      )}

      <View style={styles.rewardCard}>
        <View style={styles.metricCol}>
          <Text style={styles.metricLabel}>MOVES</Text>
          <Text style={styles.metricValue}>{summary.moves}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.metricCol}>
          <Text style={styles.metricLabel}>TIME</Text>
          <Text style={styles.metricValue}>
            {formatElapsedTime(summary.elapsedSeconds)}
          </Text>
        </View>
        {!summary.wasAlreadyAtCap &&
        !(summary.dailyCapReached && summary.coinsEarned === 0) ? (
          <>
            <View style={styles.divider} />
            <View style={styles.metricCol}>
              <Text style={styles.metricLabel}>REWARD</Text>
              <Text
                testID="win-reward-value"
                style={[
                  styles.metricValue,
                  {
                    color:
                      summary.coinsEarned > 0
                        ? PALETTE.arcadeOrange
                        : COLORS.textSecondary,
                  },
                ]}
              >
                {summary.coinsEarned > 0 ? `+${summary.coinsEarned} ¢` : '0 ¢'}
              </Text>
            </View>
          </>
        ) : null}
      </View>

      {summary.isDailyPuzzle &&
      !summary.dailyWasReplay &&
      (summary.dailyStreakBonusCoins ?? 0) > 0 ? (
        <Text style={styles.streakBonusNote} testID="win-streak-bonus-note">
          Includes +{summary.dailyStreakBonusCoins} ¢ streak bonus (max +50 ¢/day)
        </Text>
      ) : null}

      {summary.isDailyPuzzle && summary.dailyWasReplay ? (
        <Text style={styles.capReachedNote} testID="win-daily-replay-note">
          Practice replay — today&apos;s scored time and coins are already recorded.
        </Text>
      ) : null}

      {summary.implausibleSolve ? (
        <Text style={styles.capReachedNote} testID="win-implausible-note">
          Solve was below minimum time — no coins or leaderboard entry recorded.
        </Text>
      ) : null}

      {summary.wasAlreadyAtCap || summary.dailyCapReached ? (
        <Text style={styles.capReachedNote} testID="win-daily-cap-message">
          Daily coin limit reached. Come back tomorrow.
        </Text>
      ) : null}

      <Text style={styles.balanceNote}>
        New Balance: {coins.toLocaleString()} coins
      </Text>

      {shareToast ? (
        <View style={styles.shareToast} testID="win-share-toast">
          <Text style={styles.shareToastText}>{shareToast}</Text>
        </View>
      ) : null}

      <View style={styles.actions}>
        {summary.isDailyPuzzle ? (
          <>
            <Pressable
              testID="win-share-daily-btn"
              onPress={handleShareDaily}
              accessibilityRole="button"
              accessibilityLabel="Share daily puzzle result"
              style={({ pressed }) => [
                styles.primaryBtn,
                pressed && styles.pressed,
              ]}
            >
              <View
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <Ionicons name="share-outline" size={18} color={PALETTE.ink} />
              </View>
              <Text style={styles.primaryBtnText}>SHARE RESULT</Text>
            </Pressable>

            <View style={styles.shareFallbackRow}>
              <Pressable
                testID="win-download-daily-btn"
                onPress={handleDownloadDailyCard}
                accessibilityRole="button"
                accessibilityLabel="Download 1080 by 1080 share card image"
                style={({ pressed }) => [
                  styles.splitBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name="download-outline"
                  size={15}
                  color={COLORS.textPrimary}
                />
                <Text style={styles.splitBtnText}>DOWNLOAD IMAGE</Text>
              </Pressable>
              <Pressable
                testID="win-copy-daily-btn"
                onPress={handleCopyDailyText}
                accessibilityRole="button"
                accessibilityLabel="Copy daily share text"
                style={({ pressed }) => [
                  styles.splitBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name="copy-outline"
                  size={15}
                  color={COLORS.textPrimary}
                />
                <Text style={styles.splitBtnText}>COPY TEXT</Text>
              </Pressable>
            </View>

            <Pressable
              testID="win-daily-leaderboard-btn"
              onPress={() => setLeaderboardOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="View today's daily leaderboard"
              style={({ pressed }) => [
                styles.secondaryBtn,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name="trophy-outline"
                size={17}
                color={PALETTE.arcadeOrange}
              />
              <Text style={styles.secondaryBtnText}>
                {summary.dailyRank
                  ? `DAILY LEADERBOARD (#${summary.dailyRank})`
                  : 'DAILY LEADERBOARD'}
              </Text>
            </Pressable>
          </>
        ) : null}

        <Pressable
          testID="win-play-again-btn"
          onPress={handlePlayAgain}
          accessibilityRole="button"
          accessibilityLabel={
            summary.isDailyPuzzle ? 'Practice replay daily board' : 'Play again'
          }
          style={({ pressed }) => [
            summary.isDailyPuzzle ? styles.secondaryBtn : styles.primaryBtn,
            pressed && styles.pressed,
          ]}
        >
          <View
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            <Ionicons
              name="refresh"
              size={18}
              color={summary.isDailyPuzzle ? COLORS.textPrimary : PALETTE.ink}
            />
          </View>
          <Text
            style={
              summary.isDailyPuzzle ? styles.secondaryBtnText : styles.primaryBtnText
            }
          >
            {summary.isDailyPuzzle ? 'PRACTICE REPLAY' : 'PLAY AGAIN'}
          </Text>
        </Pressable>

        {summary.isCustomPuzzle && summary.imageUri ? (
          <Pressable
            testID="win-publish-btn"
            onPress={handlePublishTap}
            accessibilityRole="button"
            accessibilityLabel="Publish this photo puzzle to Marketplace"
            style={({ pressed }) => [
              styles.secondaryBtn,
              pressed && styles.pressed,
            ]}
          >
            <View
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <Ionicons
                name="cloud-upload-outline"
                size={18}
                color={COLORS.textSecondary}
              />
            </View>
            <Text style={styles.secondaryBtnText}>PUBLISH</Text>
          </Pressable>
        ) : null}

        <Pressable
          onPress={returnToOriginTab}
          accessibilityRole="button"
          accessibilityLabel={
            returnTab === 'home'
              ? 'Back to Home'
              : `Back to ${returnTab}`
          }
          style={({ pressed }) => [
            styles.secondaryBtn,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.secondaryBtnText}>
            {returnTab === 'home'
              ? 'BACK TO HOME'
              : `BACK TO ${returnTab.toUpperCase()}`}
          </Text>
        </Pressable>
      </View>

      <MadeByKuboFooter variant="compact" />

      <PublishPuzzleModal
        visible={publishOpen}
        localImageUri={summary.imageUri}
        initialTitle={summary.puzzleTitle}
        initialGridSize={summary.gridSize}
        onClose={() => setPublishOpen(false)}
        onPublished={() => {
          invalidateCommunityPicksCache();
          loadCommunityPicks({ force: true }).catch(() => {});
        }}
      />

      {summary.isDailyPuzzle ? (
        <DailyLeaderboardModal
          visible={leaderboardOpen}
          dateKey={dailyDateKey}
          puzzleTitle={summary.puzzleTitle}
          reportTarget={dailyReportTarget}
          onClose={() => setLeaderboardOpen(false)}
        />
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    width: '100%',
    backgroundColor: COLORS.background,
  },
  screen: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 10,
  },
  starsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
  },
  centerStar: {
    marginBottom: 6,
  },
  heading: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 28,
    letterSpacing: 1.4,
  },
  subheading: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  photoShowcase: {
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    marginVertical: 4,
  },
  completedImage: {
    width: 224,
    height: 224,
  },
  completedImageDaily: {
    width: 156,
    height: 156,
  },
  trophyBox: {
    width: 96,
    height: 96,
    borderRadius: 10,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 6,
  },
  rewardCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 11,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  metricCol: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  metricLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.8,
  },
  metricValue: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  divider: {
    width: 1,
    height: 28,
    backgroundColor: COLORS.borderSubtle,
  },
  balanceNote: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  dailyStreakStack: {
    alignItems: 'center',
    gap: 5,
  },
  dailyStreakBanner: {
    backgroundColor: '#152B24',
    borderWidth: 1.5,
    borderColor: COLORS.success,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  dailyStreakText: {
    fontFamily: FONTS.pixel,
    color: '#6CE0B8',
    fontSize: 14,
    letterSpacing: 0.7,
    textAlign: 'center',
  },
  streakSavePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#241F1A',
    borderWidth: 1,
    borderColor: PALETTE.arcadeOrange,
    borderRadius: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  streakSaveText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.arcadeOrange,
    fontSize: 12,
    letterSpacing: 0.5,
  },
  dailyNextNote: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  streakBonusNote: {
    color: PALETTE.arcadeOrange,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  shareFallbackRow: {
    flexDirection: 'row',
    gap: 8,
  },
  splitBtn: {
    flex: 1,
    height: 40,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  splitBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 13,
    letterSpacing: 0.5,
  },
  shareToast: {
    backgroundColor: PALETTE.cream,
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  shareToastText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
  },
  capReachedNote: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  actions: {
    width: '100%',
    gap: 8,
    marginTop: 2,
  },
  primaryBtn: {
    height: 50,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 5,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 20,
    letterSpacing: 1,
  },
  secondaryBtn: {
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 0.8,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.9,
  },
});
