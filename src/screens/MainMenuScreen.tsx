import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MarketplacePuzzle } from '../types/marketplace';
import { usePuzzleStore } from '../store/usePuzzleStore';
import { useAppStore } from '../store/useAppStore';
import { useCommunityPicksStore } from '../store/useCommunityPicksStore';
import { showAppDialog } from '../store/useDialogStore';
import { formatElapsedTime } from '../hooks/usePuzzleTimer';
import { TileCraftWordmark } from '../components/TileCraftWordmark';
import { CityArcadeBackdrop } from '../components/CityArcadeBackdrop';
import { TabHeader } from '../components/TabHeader';
import { CommunityPicksStrip } from '../components/CommunityPicksStrip';
import { CommunityPickSheet } from '../components/CommunityPickSheet';
import { PublishPuzzleModal } from '../components/PublishPuzzleModal';
import { evaluateDailyStreak } from '../utils/economyUtils';
import {
  confirmStartIfActiveSave,
  pickPhotoAndOpenCropper,
  resumeSavedGameFromStore,
} from '../utils/gameLaunchHelpers';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface MainMenuScreenProps {
  scrollTopSignal?: number;
}

/**
 * TileCraft HOME Tab — Focused arcade landing:
 * - Slightly compressed pixel-city hero & oversized TILECRAFT wordmark
 * - START · QUICK 3×3 (first and most prominent orange button on Home)
 * - Resume card (shown only when a saved game exists)
 * - Make a Photo Puzzle (secondary cream-outlined graphite button)
 * - Community Picks read-only strip (sliding right-to-left when >= 5 approved items)
 * - Thin single-line Daily Streak chip (taps through to Shop)
 * - Fits cleanly without scrolling at 375×667 above the bottom tray
 */
export const MainMenuScreen: React.FC<MainMenuScreenProps> = ({
  scrollTopSignal = 0,
}) => {
  const scrollRef = useRef<ScrollView | null>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isWideDesktop = screenWidth >= 900;
  const isCompactPhone = screenWidth <= 390 || screenHeight <= 680;

  const [picking, setPicking] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [selectedCommunityPuzzle, setSelectedCommunityPuzzle] =
    useState<MarketplacePuzzle | null>(null);
  const [publishModalOpen, setPublishModalOpen] = useState(false);

  const startNewGame = usePuzzleStore((s) => s.startNewGame);

  const currentScreen = useAppStore((s) => s.currentScreen);
  const activeTab = useAppStore((s) => s.activeTab);
  const economyHydrated = useAppStore((s) => s.economyHydrated);
  const dailyStreak = useAppStore((s) => s.dailyStreak);
  const lastDailyClaimDate = useAppStore((s) => s.lastDailyClaimDate);
  const customPuzzles = useAppStore((s) => s.customPuzzles);
  const savedActiveGame = useAppStore((s) => s.savedActiveGame);
  const reducedMotion = useAppStore((s) => s.reducedMotion);

  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);
  const openPhotosCommunity = useAppStore((s) => s.openPhotosCommunity);
  const setActivePuzzleMeta = useAppStore((s) => s.setActivePuzzleMeta);

  const canPublish = useCommunityPicksStore((s) => s.canPublish);
  const publishDisabledReason = useCommunityPicksStore(
    (s) => s.publishDisabledReason
  );
  const loadCommunityPicks = useCommunityPicksStore((s) => s.loadCommunityPicks);

  const streakStatus = evaluateDailyStreak(lastDailyClaimDate, dailyStreak);
  const isHomeVisible = currentScreen === 'menu' && activeTab === 'home';

  useEffect(() => {
    if (scrollTopSignal > 0) {
      scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
    }
  }, [scrollTopSignal, reducedMotion]);

  const handlePlayQuick3x3 = () => {
    confirmStartIfActiveSave(() => {
      startNewGame({
        gridSize: 3,
        mode: 'classic',
        title: 'Quick 3×3',
        imageUri: null,
      });
      setActivePuzzleMeta('Quick 3×3', false);
      navigate('game');
    });
  };

  const handleResumeSavedGame = async () => {
    if (resuming) return;
    setResuming(true);
    try {
      await resumeSavedGameFromStore();
    } finally {
      setResuming(false);
    }
  };

  const handleCreateCustomPuzzle = async () => {
    if (picking) return;
    setPicking(true);
    try {
      await pickPhotoAndOpenCropper();
    } finally {
      setPicking(false);
    }
  };

  /**
   * Reuses the exact existing Marketplace publish flow without altering how publishing works.
   */
  const handleBeFirstToPublish = () => {
    if (!canPublish) {
      showAppDialog({
        title: 'Publishing Unavailable',
        message:
          publishDisabledReason ??
          'Public publishing is currently unavailable on this server. You can still craft private photo puzzles on your device.',
        actions: [
          { label: 'Close', style: 'cancel' },
          {
            label: 'Make Private Photo',
            style: 'primary',
            onPress: () => {
              handleCreateCustomPuzzle().catch(() => {});
            },
          },
        ],
      });
      return;
    }

    if (customPuzzles.length > 0) {
      setPublishModalOpen(true);
      return;
    }

    showAppDialog({
      title: 'Craft a Photo Puzzle First',
      message:
        'Pick and crop a photo into a square puzzle before publishing it. Your photos stay private on your device until you explicitly choose to publish.',
      actions: [
        { label: 'Cancel', style: 'cancel' },
        {
          label: 'Pick Photo',
          style: 'primary',
          onPress: () => {
            handleCreateCustomPuzzle().catch(() => {});
          },
        },
      ],
    });
  };

  const savedThumbUri =
    savedActiveGame?.mode === 'photo'
      ? customPuzzles.find((p) => p.id === savedActiveGame.craftedPuzzleId)
          ?.imageUri ?? null
      : savedActiveGame?.remoteImageUrl ?? null;

  const savedModeLabel =
    savedActiveGame?.mode === 'photo'
      ? 'Photo'
      : savedActiveGame?.mode === 'marketplace'
      ? 'Community'
      : 'Classic';

  const latestLocalPuzzle = customPuzzles[0] ?? null;

  // Compress hero slightly on compact phones so Home + Community Picks + Daily Chip fit 375×667 with zero scroll
  const sceneSpacerHeight = isWideDesktop
    ? 96
    : isCompactPhone && savedActiveGame
    ? 10
    : isCompactPhone
    ? 36
    : 56;

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={[
        styles.container,
        isCompactPhone && styles.containerCompact,
        isWideDesktop && styles.containerDesktop,
      ]}
      showsVerticalScrollIndicator={false}
    >
      <TabHeader title="SLIDING PUZZLE ARCADE" variant="home" />

      <View
        style={[
          styles.homeBody,
          isCompactPhone && styles.homeBodyCompact,
          isWideDesktop && styles.homeBodyDesktop,
        ]}
      >
        {/* Left / Main: Pixel-City Hero + START · QUICK 3×3 */}
        <View style={isWideDesktop ? styles.desktopHeroCol : styles.fullCol}>
          <View style={styles.cabinetOuter} testID="arcade-hero-cabinet">
            <View style={styles.cabinetInner}>
              <View
                style={[
                  styles.sceneStage,
                  isCompactPhone && styles.sceneStageCompact,
                  isCompactPhone && savedActiveGame && styles.sceneStageUltraCompact,
                ]}
              >
                <CityArcadeBackdrop />

                <View
                  style={styles.cabinetCornerRow}
                  pointerEvents="none"
                  importantForAccessibility="no-hide-descendants"
                  accessibilityElementsHidden
                >
                  <View style={styles.cornerPixel} />
                  <View style={styles.cornerLine} />
                  <View style={styles.cornerPixel} />
                </View>

                <View style={styles.wordmarkContainer}>
                  <TileCraftWordmark maxWidth={isCompactPhone ? 316 : 388} />
                </View>

                <View style={{ height: sceneSpacerHeight }} />
              </View>

              <View
                style={[
                  styles.cabinetFooter,
                  isCompactPhone && styles.cabinetFooterCompact,
                ]}
              >
                <Pressable
                  testID="start-quick-puzzle-btn"
                  onPress={handlePlayQuick3x3}
                  accessibilityRole="button"
                  accessibilityLabel="Start a quick 3 by 3 puzzle"
                  style={({ pressed }) => [
                    styles.startButton,
                    pressed && styles.pressedScale,
                  ]}
                >
                  <View
                    style={[
                      styles.startButtonInset,
                      isCompactPhone && styles.startButtonInsetCompact,
                    ]}
                  >
                    <Text
                      style={[
                        styles.startButtonLabel,
                        isCompactPhone && styles.startButtonLabelCompact,
                      ]}
                    >
                      START
                    </Text>
                    <View style={styles.startSubBadge}>
                      <Text style={styles.startSubText}>QUICK 3×3</Text>
                    </View>
                  </View>
                </Pressable>
              </View>
            </View>
          </View>
        </View>

        {/* Secondary Home Actions: Resume (if present), Make a Photo Puzzle, Community Picks, Thin Daily Streak Chip */}
        <View
          style={[
            isWideDesktop ? styles.desktopActionsCol : styles.fullCol,
            isCompactPhone && styles.fullColCompact,
          ]}
        >
          {savedActiveGame ? (
            <Pressable
              testID="resume-game-card"
              onPress={handleResumeSavedGame}
              disabled={resuming}
              accessibilityRole="button"
              accessibilityLabel={`Resume ${savedActiveGame.puzzleTitle}, ${savedModeLabel}, ${savedActiveGame.gridSize} by ${savedActiveGame.gridSize}, ${savedActiveGame.moves} moves`}
              style={({ pressed }) => [
                styles.resumeCard,
                isCompactPhone && styles.resumeCardCompact,
                pressed && styles.pressedScale,
              ]}
            >
              {savedThumbUri ? (
                <Image
                  source={{ uri: savedThumbUri }}
                  style={styles.resumeThumb}
                />
              ) : (
                <View
                  style={styles.resumeIconWrap}
                  importantForAccessibility="no-hide-descendants"
                  accessibilityElementsHidden
                >
                  <Ionicons name="play" size={16} color={PALETTE.arcadeOrange} />
                </View>
              )}
              <View style={styles.resumeTextWrap}>
                <Text style={styles.resumeTitle} numberOfLines={1}>
                  {savedActiveGame.puzzleTitle}
                </Text>
                <Text style={styles.resumeMeta} numberOfLines={1}>
                  {savedModeLabel} · {savedActiveGame.gridSize}×
                  {savedActiveGame.gridSize} · {savedActiveGame.moves}{' '}
                  {savedActiveGame.moves === 1 ? 'move' : 'moves'} ·{' '}
                  {formatElapsedTime(savedActiveGame.elapsedSeconds)}
                </Text>
              </View>
              <View style={styles.resumePill}>
                <Text style={styles.resumePillText}>
                  {resuming ? '...' : 'RESUME'}
                </Text>
              </View>
            </Pressable>
          ) : null}

          <View style={styles.photoActionBlock}>
            <Pressable
              testID="make-photo-puzzle-btn"
              onPress={handleCreateCustomPuzzle}
              disabled={picking}
              accessibilityRole="button"
              accessibilityLabel="Make a photo puzzle from your device"
              style={({ pressed }) => [
                styles.photoCta,
                isCompactPhone && styles.photoCtaCompact,
                pressed && styles.pressedScale,
              ]}
            >
              <View
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <Ionicons
                  name="images-outline"
                  size={18}
                  color={PALETTE.cream}
                />
              </View>
              <Text
                style={[
                  styles.photoCtaLabel,
                  isCompactPhone && styles.photoCtaLabelCompact,
                ]}
              >
                {picking ? 'OPENING PHOTOS...' : 'MAKE A PHOTO PUZZLE'}
              </Text>
            </Pressable>
            <Text style={styles.photoPrivacyNote}>
              Crop any photo into tiles. Stays private on your device.
            </Text>
          </View>

          {/* Community Picks Strip (between Make a Photo Puzzle and Daily Streak chip) */}
          <CommunityPicksStrip
            isHomeVisible={isHomeVisible}
            isOverlayOpen={Boolean(selectedCommunityPuzzle) || publishModalOpen}
            onSelectPuzzle={(puzzle) => setSelectedCommunityPuzzle(puzzle)}
            onPressSeeAll={openPhotosCommunity}
            onPressBeFirstToPublish={handleBeFirstToPublish}
          />

          {/* Thin Single-Line Daily Streak Chip — taps through to Shop */}
          {economyHydrated ? (
            <Pressable
              testID="home-daily-chip"
              onPress={() => selectTab('shop')}
              accessibilityRole="button"
              accessibilityLabel={
                streakStatus.canClaimToday
                  ? `Day ${streakStatus.nextClaimDay} daily reward of ${streakStatus.nextRewardCoins} coins ready. Open Shop`
                  : `Daily streak day ${streakStatus.currentStreak} claimed. Open Shop`
              }
              style={({ pressed }) => [
                styles.dailyChip,
                streakStatus.canClaimToday && styles.dailyChipReady,
                pressed && styles.pressedScale,
              ]}
            >
              <View style={styles.dailyChipLeft}>
                <Ionicons
                  name={
                    streakStatus.canClaimToday ? 'flame' : 'checkmark-circle'
                  }
                  size={14}
                  color={
                    streakStatus.canClaimToday
                      ? PALETTE.arcadeOrange
                      : COLORS.success
                  }
                />
                <Text style={styles.dailyChipText} numberOfLines={1}>
                  {streakStatus.canClaimToday
                    ? `DAY ${streakStatus.nextClaimDay} STREAK · +${streakStatus.nextRewardCoins} ¢`
                    : `DAILY STREAK · DAY ${streakStatus.currentStreak} CLAIMED`}
                </Text>
              </View>
              <Text
                style={[
                  styles.dailyChipLink,
                  streakStatus.canClaimToday && styles.dailyChipLinkReady,
                ]}
                numberOfLines={1}
              >
                {streakStatus.canClaimToday ? 'CLAIM →' : 'SHOP'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Bottom Sheet for Tapped Community Pick Card */}
      <CommunityPickSheet
        puzzle={selectedCommunityPuzzle}
        onClose={() => setSelectedCommunityPuzzle(null)}
      />

      {/* Existing Marketplace Publish Modal for "Be the first to publish" */}
      <PublishPuzzleModal
        visible={publishModalOpen}
        localImageUri={latestLocalPuzzle?.imageUri ?? null}
        initialTitle={latestLocalPuzzle?.title}
        initialGridSize={latestLocalPuzzle?.preferredGridSize}
        onClose={() => setPublishModalOpen(false)}
        onPublished={() => {
          loadCommunityPicks({ force: true }).catch(() => {});
        }}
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
  container: {
    flexGrow: 1,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 10,
    maxWidth: 460,
    width: '100%',
    alignSelf: 'center',
  },
  containerCompact: {
    paddingTop: 6,
    paddingBottom: 8,
    gap: 7,
  },
  containerDesktop: {
    maxWidth: 940,
    paddingHorizontal: 28,
    paddingTop: 20,
    paddingBottom: 28,
    gap: 18,
  },
  homeBody: {
    width: '100%',
    gap: 10,
  },
  homeBodyCompact: {
    gap: 7,
  },
  homeBodyDesktop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 24,
  },
  fullCol: {
    width: '100%',
    gap: 10,
  },
  fullColCompact: {
    gap: 7,
  },
  desktopHeroCol: {
    width: 420,
    flexShrink: 0,
  },
  desktopActionsCol: {
    flex: 1,
    minWidth: 0,
    gap: 12,
    paddingTop: 4,
  },

  /* Neutral Graphite Cabinet Border framing the Colorful Pixel-City Hero */
  cabinetOuter: {
    backgroundColor: COLORS.border,
    padding: 2,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.4,
    shadowRadius: 0,
    elevation: 6,
  },
  cabinetInner: {
    backgroundColor: PALETTE.ink,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
  },
  sceneStage: {
    position: 'relative',
    width: '100%',
    minHeight: 142,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 6,
    justifyContent: 'space-between',
    backgroundColor: PALETTE.cityTealDark,
  },
  sceneStageCompact: {
    minHeight: 112,
    paddingTop: 4,
    paddingBottom: 4,
  },
  sceneStageUltraCompact: {
    minHeight: 88,
    paddingTop: 3,
    paddingBottom: 3,
  },
  cabinetCornerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 1,
  },
  cornerPixel: {
    width: 5,
    height: 5,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 1,
    borderColor: PALETTE.ink,
  },
  cornerLine: {
    flex: 1,
    height: 2,
    backgroundColor: 'rgba(255, 240, 208, 0.3)',
  },
  wordmarkContainer: {
    width: '100%',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  cabinetFooter: {
    backgroundColor: PALETTE.graphiteDeep,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderTopWidth: 2,
    borderTopColor: COLORS.borderSubtle,
  },
  cabinetFooterCompact: {
    paddingVertical: 6,
  },
  startButton: {
    backgroundColor: PALETTE.arcadeOrange,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 4,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    padding: 2.5,
  },
  startButtonInset: {
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: PALETTE.cream,
    paddingVertical: 7,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  startButtonInsetCompact: {
    paddingVertical: 5,
  },
  startButtonLabel: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 26,
    lineHeight: 26,
    letterSpacing: 3,
    textShadowColor: PALETTE.ink,
    textShadowOffset: { width: 2, height: 2 },
    textShadowRadius: 0,
  },
  startButtonLabelCompact: {
    fontSize: 23,
    lineHeight: 23,
  },
  startSubBadge: {
    backgroundColor: PALETTE.ink,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: PALETTE.cream,
  },
  startSubText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 12,
    letterSpacing: 0.8,
  },

  /* Resume Active Game Card */
  resumeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderLeftWidth: 3.5,
    borderLeftColor: PALETTE.arcadeOrange,
  },
  resumeCardCompact: {
    paddingVertical: 5,
  },
  resumeThumb: {
    width: 34,
    height: 34,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  resumeIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resumeTextWrap: {
    flex: 1,
    gap: 1,
  },
  resumeTitle: {
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '800',
  },
  resumeMeta: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  resumePill: {
    backgroundColor: PALETTE.cream,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
  },
  resumePillText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 13,
    letterSpacing: 0.6,
  },

  /* Secondary Outlined Photo Button */
  photoActionBlock: {
    gap: 3,
  },
  photoCta: {
    width: '100%',
    minHeight: 46,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    borderWidth: 2,
    borderColor: PALETTE.cream,
    borderBottomWidth: 3.5,
    borderBottomColor: PALETTE.dustyCream,
  },
  photoCtaCompact: {
    minHeight: 44,
    paddingVertical: 6,
  },
  photoCtaLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 17,
    letterSpacing: 1,
  },
  photoCtaLabelCompact: {
    fontSize: 16,
  },
  photoPrivacyNote: {
    color: COLORS.textSecondary,
    fontSize: 11,
    lineHeight: 13,
    textAlign: 'center',
  },

  /* Thin Single-Line Daily Streak Chip */
  dailyChip: {
    width: '100%',
    minHeight: 34,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
  },
  dailyChipReady: {
    borderColor: COLORS.border,
  },
  dailyChipLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minWidth: 0,
  },
  dailyChipText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 13,
    letterSpacing: 0.5,
    flexShrink: 1,
  },
  dailyChipLink: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.6,
    flexShrink: 0,
  },
  dailyChipLinkReady: {
    color: PALETTE.arcadeOrange,
  },
  pressedScale: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
