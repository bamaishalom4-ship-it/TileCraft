import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  type LayoutChangeEvent,
  Platform,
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
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { showAppDialog } from '../store/useDialogStore';
import { formatElapsedTime } from '../hooks/usePuzzleTimer';
import { TileCraftWordmark } from '../components/TileCraftWordmark';
import { CityArcadeBackdrop } from '../components/CityArcadeBackdrop';
import { TabHeader } from '../components/TabHeader';
import { LEFT_RAIL_WIDTH } from '../components/NavigationTray';
import { OnlineIcon } from '../components/OnlineIcons';
import { CommunityPicksStrip } from '../components/CommunityPicksStrip';
import { CommunityPickSheet } from '../components/CommunityPickSheet';
import { PublishPuzzleModal } from '../components/PublishPuzzleModal';
import { AnnouncementBannerModal } from '../components/AnnouncementBannerModal';
import { DailyResultModal } from '../components/DailyResultModal';
import {
  getActiveDailyStreak,
  getDailyCompletionForDate,
  getDailyPuzzleSpec,
  getUtcDateKey,
} from '../utils/dailyPuzzleUtils';
import {
  dismissAnnouncement,
  fetchActivePlayerAnnouncement,
} from '../services/announcementService';
import type { ActiveAnnouncement } from '../utils/announcementUtils';
import {
  confirmStartIfActiveSave,
  pickPhotoAndOpenCropper,
  resumeSavedGameFromStore,
} from '../utils/gameLaunchHelpers';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

/** Single spacing scale used for all Home inter-block gaps and padding. */
const SPACE = {
  xs: 8,
  sm: 12,
  md: 16,
  lg: 24,
} as const;

const HOME_COLUMN_MAX_WIDTH = 480;

interface MainMenuScreenProps {
  scrollTopSignal?: number;
}

/**
 * TileCraft HOME Tab — Centered single-column arcade landing:
 * - Single centered column (max-width 480px, 16px horizontal padding, 12px below 340px)
 * - Every full-width block shares exact left and right edges
 * - Flex column filling the space between the top row and the tray (justify-content: space-between, min gap 12px)
 * - Groups: Hero card -> Action buttons (START, optional Resume, Make a Photo Puzzle + caption)
 *           -> Community Picks strip -> Play Online row
 */
export const MainMenuScreen: React.FC<MainMenuScreenProps> = ({
  scrollTopSignal = 0,
}) => {
  const scrollRef = useRef<ScrollView | null>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isWideDesktop = screenWidth >= 900;
  const isNarrowPhone = screenWidth < 340;
  const isCompactHeight = screenHeight <= 680;
  const horizontalPad = isNarrowPhone ? SPACE.sm : SPACE.md;

  const fallbackViewportWidth = isWideDesktop
    ? Math.max(0, screenWidth - LEFT_RAIL_WIDTH)
    : screenWidth;
  const [viewportWidth, setViewportWidth] = useState<number>(fallbackViewportWidth);

  useEffect(() => {
    setViewportWidth(fallbackViewportWidth);
  }, [fallbackViewportWidth]);

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured > 0 && measured !== viewportWidth) {
      setViewportWidth(measured);
    }
  };

  const [picking, setPicking] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [onlineFocused, setOnlineFocused] = useState(false);
  const [dailyFocused, setDailyFocused] = useState(false);
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [selectedCommunityPuzzle, setSelectedCommunityPuzzle] =
    useState<MarketplacePuzzle | null>(null);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [activeAnnouncement, setActiveAnnouncement] =
    useState<ActiveAnnouncement | null>(null);

  const startNewGame = usePuzzleStore((s) => s.startNewGame);

  const currentScreen = useAppStore((s) => s.currentScreen);
  const activeTab = useAppStore((s) => s.activeTab);
  const customPuzzles = useAppStore((s) => s.customPuzzles);
  const savedActiveGame = useAppStore((s) => s.savedActiveGame);
  const dailyProgress = useAppStore((s) => s.dailyProgress);
  const reducedMotion = useAppStore((s) => s.reducedMotion);

  const navigate = useAppStore((s) => s.navigate);
  const openPhotosCommunity = useAppStore((s) => s.openPhotosCommunity);
  const setActivePuzzleMeta = useAppStore((s) => s.setActivePuzzleMeta);

  const openOnlineModal = useOnlineDuelStore((s) => s.openOnlineModal);
  const onlineModalOpen = useOnlineDuelStore((s) => s.onlineModalOpen);

  const canPublish = useCommunityPicksStore((s) => s.canPublish);
  const publishDisabledReason = useCommunityPicksStore(
    (s) => s.publishDisabledReason
  );
  const loadCommunityPicks = useCommunityPicksStore((s) => s.loadCommunityPicks);

  const isHomeVisible = currentScreen === 'menu' && activeTab === 'home';

  useEffect(() => {
    if (scrollTopSignal > 0) {
      scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
    }
  }, [scrollTopSignal, reducedMotion]);

  useEffect(() => {
    if (!isHomeVisible) return;
    let mounted = true;
    fetchActivePlayerAnnouncement()
      .then((item) => {
        if (mounted && item) {
          setActiveAnnouncement(item);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [isHomeVisible]);

  const handleDismissAnnouncement = () => {
    if (!activeAnnouncement) return;
    const id = activeAnnouncement.id;
    setActiveAnnouncement(null);
    dismissAnnouncement(id).catch(() => {});
  };

  const todayKey = getUtcDateKey();
  const dailySpec = React.useMemo(() => getDailyPuzzleSpec(todayKey), [todayKey]);
  const todayDailyCompletion = getDailyCompletionForDate(dailyProgress, todayKey);
  const activeDailyStreak = getActiveDailyStreak(dailyProgress, todayKey);

  const launchDailyBoard = () => {
    setDailyModalOpen(false);
    confirmStartIfActiveSave(() => {
      startNewGame({
        gridSize: dailySpec.gridSize,
        mode: 'daily',
        title: dailySpec.title,
        imageUri: dailySpec.imageUri,
        initialBoard: dailySpec.board,
        dailyDateKey: dailySpec.dateKey,
      });
      setActivePuzzleMeta(dailySpec.title, false);
      navigate('game');
    });
  };

  const handleDailyCardPress = () => {
    if (todayDailyCompletion) {
      setDailyModalOpen(true);
      return;
    }
    launchDailyBoard();
  };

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
      : savedActiveGame?.mode === 'daily'
      ? getDailyPuzzleSpec(savedActiveGame.dailyDateKey ?? todayKey).imageUri
      : savedActiveGame?.remoteImageUrl ?? null;

  const savedModeLabel =
    savedActiveGame?.mode === 'photo'
      ? 'Photo'
      : savedActiveGame?.mode === 'marketplace'
      ? 'Community'
      : savedActiveGame?.mode === 'daily'
      ? 'Daily'
      : 'Classic';

  const latestLocalPuzzle = customPuzzles[0] ?? null;

  // Compute exact horizontal bleed from the centered column edges to the content viewport edges
  // so Community Picks cards start on the shared column left edge at rest and slide past both edges.
  const colOuterWidth = Math.min(viewportWidth, HOME_COLUMN_MAX_WIDTH);
  const colInnerWidth = Math.max(0, colOuterWidth - horizontalPad * 2);
  const columnBleedX = Math.max(0, (viewportWidth - colInnerWidth) / 2);

  // Fixed hero heights so tall screens distribute space between groups instead of stretching the hero
  const sceneSpacerHeight =
    isCompactHeight && savedActiveGame
      ? 12
      : isCompactHeight
      ? 24
      : 48;

  const webBottomSafeStyle =
    isWideDesktop && Platform.OS === 'web'
      ? ({ paddingBottom: 'calc(16px + env(safe-area-inset-bottom, 0px))' } as unknown as object)
      : undefined;

  return (
    <ScrollView
      ref={scrollRef}
      onLayout={handleViewportLayout}
      style={styles.scroll}
      contentContainerStyle={[
        styles.container,
        {
          paddingHorizontal: horizontalPad,
          paddingTop: isCompactHeight ? SPACE.sm : SPACE.md,
          paddingBottom: isCompactHeight ? SPACE.sm : SPACE.md,
          gap: isCompactHeight ? SPACE.sm : SPACE.md,
        },
        webBottomSafeStyle,
      ]}
      showsVerticalScrollIndicator={false}
    >
      {/* Top Row: SLIDING PUZZLE ARCADE pill (left) + Coin balance (right) */}
      <View style={styles.fullWidthBlock} testID="home-top-row">
        <TabHeader title="SLIDING PUZZLE ARCADE" variant="home" />
      </View>

      {/* Flex Column filling the space between Top Row and Bottom Tray */}
      <View style={styles.homeBody} testID="home-flex-body">
        {/* Group 1: Pixel-City Hero Card */}
        <View style={styles.cabinetOuter} testID="arcade-hero-cabinet">
          <View style={styles.cabinetInner}>
            <View
              style={[
                styles.sceneStage,
                isCompactHeight && styles.sceneStageCompact,
                isCompactHeight && savedActiveGame && styles.sceneStageUltraCompact,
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
                <TileCraftWordmark maxWidth={isCompactHeight ? 308 : 376} />
              </View>

              <View style={{ height: sceneSpacerHeight }} />
            </View>
          </View>
        </View>

        {/* Group 2: Action Buttons (START, optional Resume, Make a Photo Puzzle + centered caption) */}
        <View
          testID="home-actions-group"
          style={[
            styles.actionsGroup,
            isCompactHeight && savedActiveGame && styles.actionsGroupCompact,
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
                isCompactHeight && styles.startButtonInsetCompact,
              ]}
            >
              <Text
                style={[
                  styles.startButtonLabel,
                  isCompactHeight && styles.startButtonLabelCompact,
                ]}
              >
                START
              </Text>
              <View style={styles.startSubBadge}>
                <Text style={styles.startSubText}>QUICK 3×3</Text>
              </View>
            </View>
          </Pressable>

          {savedActiveGame ? (
            <Pressable
              testID="resume-game-card"
              onPress={handleResumeSavedGame}
              disabled={resuming}
              accessibilityRole="button"
              accessibilityLabel={`Resume ${savedActiveGame.puzzleTitle}, ${savedModeLabel}, ${savedActiveGame.gridSize} by ${savedActiveGame.gridSize}, ${savedActiveGame.moves} moves`}
              style={({ pressed }) => [
                styles.resumeCard,
                isCompactHeight && styles.resumeCardCompact,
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
                isCompactHeight && styles.photoCtaCompact,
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
                  isCompactHeight && styles.photoCtaLabelCompact,
                ]}
              >
                {picking ? 'OPENING PHOTOS...' : 'MAKE A PHOTO PUZZLE'}
              </Text>
            </Pressable>
            <Text testID="home-photo-caption" style={styles.photoPrivacyNote}>
              Crop any photo into tiles. Stays private on your device.
            </Text>
          </View>
        </View>

        {/* Group 3: Community Picks Strip */}
        <CommunityPicksStrip
          isHomeVisible={isHomeVisible}
          isOverlayOpen={
            Boolean(selectedCommunityPuzzle) ||
            publishModalOpen ||
            onlineModalOpen ||
            dailyModalOpen ||
            Boolean(activeAnnouncement)
          }
          viewportWidth={viewportWidth}
          columnBleedX={columnBleedX}
          onSelectPuzzle={(puzzle) => setSelectedCommunityPuzzle(puzzle)}
          onPressSeeAll={openPhotosCommunity}
          onPressBeFirstToPublish={handleBeFirstToPublish}
        />

        {/* Group 4: Daily Puzzle + Play Online Rows (neutral graphite — START stays only orange CTA) */}
        <View style={styles.secondaryRowsStack}>
          <Pressable
            testID="home-daily-puzzle-card"
            onPress={handleDailyCardPress}
            onFocus={() => setDailyFocused(true)}
            onBlur={() => setDailyFocused(false)}
            role="button"
            accessibilityRole="button"
            aria-label={`Daily Puzzle number ${dailySpec.puzzleNumber}, ${dailySpec.gridSize} by ${dailySpec.gridSize}, ${dailySpec.theme.title}${todayDailyCompletion ? ', solved today' : ''}`}
            accessibilityLabel={`Daily Puzzle number ${dailySpec.puzzleNumber}, ${dailySpec.gridSize} by ${dailySpec.gridSize}, ${dailySpec.theme.title}${todayDailyCompletion ? ', solved today' : ''}`}
            style={({ pressed }) => [
              styles.playOnlineRow,
              dailyFocused && styles.playOnlineRowFocused,
              pressed && styles.pressedScale,
            ]}
          >
            <Image
              source={{ uri: dailySpec.imageUri }}
              style={styles.dailyCardThumb}
              resizeMode="cover"
            />
            <View style={styles.playOnlineTextWrap}>
              <View style={styles.dailyTitleRow}>
                <Text style={styles.playOnlineTitle} numberOfLines={1}>
                  DAILY #{dailySpec.puzzleNumber}
                </Text>
                <View style={styles.dailySizePill}>
                  <Text style={styles.dailySizePillText}>
                    {dailySpec.gridSize}×{dailySpec.gridSize}
                  </Text>
                </View>
                {activeDailyStreak > 0 ? (
                  <View style={styles.dailyStreakPill} testID="home-daily-streak-pill">
                    <Text style={styles.dailyStreakText}>
                      🔥 {activeDailyStreak}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.playOnlineSub} numberOfLines={1}>
                {todayDailyCompletion
                  ? `Solved · ${todayDailyCompletion.moves} moves · ${formatElapsedTime(todayDailyCompletion.elapsedSeconds)}`
                  : `${dailySpec.theme.title} · Same board for everyone`}
              </Text>
            </View>
            {todayDailyCompletion ? (
              <View style={styles.dailySolvedPill} testID="home-daily-solved-badge">
                <Text style={styles.dailySolvedText}>SOLVED</Text>
              </View>
            ) : (
              <View
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={COLORS.textSecondary}
                />
              </View>
            )}
          </Pressable>

          <Pressable
            testID="home-play-online-row"
            onPress={openOnlineModal}
            onFocus={() => setOnlineFocused(true)}
            onBlur={() => setOnlineFocused(false)}
            role="button"
            accessibilityRole="button"
            aria-label="Play online with a friend"
            accessibilityLabel="Play online with a friend"
            style={({ pressed }) => [
              styles.playOnlineRow,
              onlineFocused && styles.playOnlineRowFocused,
              pressed && styles.pressedScale,
            ]}
          >
            <View
              style={styles.playOnlineIconBox}
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <OnlineIcon
                name="linked-players"
                color={COLORS.textPrimary}
                size={20}
              />
            </View>
            <View style={styles.playOnlineTextWrap}>
              <Text style={styles.playOnlineTitle} numberOfLines={1}>
                PLAY ONLINE
              </Text>
              <Text style={styles.playOnlineSub} numberOfLines={1}>
                Race a friend
              </Text>
            </View>
            <View
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <Ionicons
                name="chevron-forward"
                size={18}
                color={COLORS.textSecondary}
              />
            </View>
          </Pressable>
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

      {/* Daily Completed Summary & Share Modal */}
      <DailyResultModal
        visible={dailyModalOpen}
        spec={dailySpec}
        completion={todayDailyCompletion}
        currentStreak={activeDailyStreak}
        bestStreak={dailyProgress.bestStreak}
        onReplay={launchDailyBoard}
        onClose={() => setDailyModalOpen(false)}
      />

      {/* One-time Dismissible Active In-Game Announcement Modal */}
      <AnnouncementBannerModal
        announcement={
          isHomeVisible &&
          !selectedCommunityPuzzle &&
          !publishModalOpen &&
          !onlineModalOpen &&
          !dailyModalOpen
            ? activeAnnouncement
            : null
        }
        onDismiss={handleDismissAnnouncement}
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    width: '100%',
    backgroundColor: COLORS.background,
    ...(Platform.OS === 'web'
      ? ({ overflowX: 'hidden' } as unknown as object)
      : {}),
  },
  container: {
    flexGrow: 1,
    maxWidth: HOME_COLUMN_MAX_WIDTH,
    width: '100%',
    alignSelf: 'center',
    ...(Platform.OS === 'web'
      ? ({ marginLeft: 'auto', marginRight: 'auto' } as unknown as object)
      : {}),
  },
  fullWidthBlock: {
    width: '100%',
  },
  homeBody: {
    flex: 1,
    width: '100%',
    justifyContent: 'space-between',
    gap: SPACE.sm,
  },
  actionsGroup: {
    width: '100%',
    gap: SPACE.sm,
  },
  actionsGroupCompact: {
    gap: SPACE.xs,
  },

  /* Neutral Graphite Cabinet Border framing the Colorful Pixel-City Hero */
  cabinetOuter: {
    width: '100%',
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
    minHeight: 148,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    justifyContent: 'space-between',
    backgroundColor: PALETTE.cityTealDark,
  },
  sceneStageCompact: {
    minHeight: 112,
    paddingTop: 6,
    paddingBottom: 6,
  },
  sceneStageUltraCompact: {
    minHeight: 88,
    paddingTop: 4,
    paddingBottom: 4,
  },
  cabinetCornerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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

  /* Primary Orange START CTA (full column width, matching shared edges) */
  startButton: {
    width: '100%',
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
    paddingVertical: 8,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  startButtonInsetCompact: {
    paddingVertical: 6,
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
    fontSize: 24,
    lineHeight: 24,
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
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderLeftWidth: 3.5,
    borderLeftColor: PALETTE.arcadeOrange,
  },
  resumeCardCompact: {
    paddingVertical: 6,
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

  /* Secondary Outlined Photo Button + Centered Caption with Equal Spacing */
  photoActionBlock: {
    width: '100%',
    gap: SPACE.xs,
  },
  photoCta: {
    width: '100%',
    minHeight: 46,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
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
    lineHeight: 16,
    textAlign: 'center',
  },

  /* Neutral Graphite Daily Puzzle + Play Online Rows (Zero orange — START stays only orange CTA) */
  secondaryRowsStack: {
    width: '100%',
    gap: SPACE.xs,
  },
  dailyCardThumb: {
    width: 34,
    height: 34,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.background,
    flexShrink: 0,
  },
  dailyTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dailySizePill: {
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  dailySizePillText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 11,
  },
  dailyStreakPill: {
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  dailyStreakText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 11,
  },
  dailySolvedPill: {
    backgroundColor: '#152B24',
    borderWidth: 1,
    borderColor: COLORS.success,
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  dailySolvedText: {
    fontFamily: FONTS.pixel,
    color: '#6CE0B8',
    fontSize: 11,
    letterSpacing: 0.6,
  },
  playOnlineRow: {
    width: '100%',
    minHeight: 52,
    backgroundColor: '#26282B',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 2,
    borderColor: '#BBC0C4',
  },
  playOnlineRowFocused:
    Platform.OS === 'web'
      ? ({
          borderColor: PALETTE.cream,
          outlineStyle: 'solid',
          outlineWidth: 2,
          outlineColor: PALETTE.cream,
          outlineOffset: 2,
        } as unknown as object)
      : {
          borderColor: PALETTE.cream,
        },
  playOnlineIconBox: {
    width: 34,
    height: 34,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  playOnlineTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  playOnlineTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 16,
    letterSpacing: 0.8,
  },
  playOnlineSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '600',
  },
  pressedScale: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
