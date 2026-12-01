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
import { usePuzzleStore } from '../store/usePuzzleStore';
import { useAppStore } from '../store/useAppStore';
import { formatElapsedTime } from '../hooks/usePuzzleTimer';
import { TileCraftWordmark } from '../components/TileCraftWordmark';
import { CityArcadeBackdrop } from '../components/CityArcadeBackdrop';
import { TabHeader } from '../components/TabHeader';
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
 * TileCraft HOME Tab — Focused, uncluttered arcade landing:
 * - Pixel-city hero & oversized TILECRAFT wordmark
 * - START · QUICK 3×3 (the one orange action button on Home)
 * - Resume card (shown only when a saved game exists)
 * - Make a Photo Puzzle (secondary cream-outlined graphite button)
 * - Small daily reward chip (taps through to Shop)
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

  const startNewGame = usePuzzleStore((s) => s.startNewGame);

  const economyHydrated = useAppStore((s) => s.economyHydrated);
  const dailyStreak = useAppStore((s) => s.dailyStreak);
  const lastDailyClaimDate = useAppStore((s) => s.lastDailyClaimDate);
  const customPuzzles = useAppStore((s) => s.customPuzzles);
  const savedActiveGame = useAppStore((s) => s.savedActiveGame);
  const reducedMotion = useAppStore((s) => s.reducedMotion);

  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);
  const setActivePuzzleMeta = useAppStore((s) => s.setActivePuzzleMeta);

  const streakStatus = evaluateDailyStreak(lastDailyClaimDate, dailyStreak);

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

  // Keep the entire Home screen comfortably above the bottom tray without scrolling at 375×667
  const sceneSpacerHeight = isWideDesktop
    ? 112
    : isCompactPhone && savedActiveGame
    ? 52
    : isCompactPhone
    ? 92
    : 100;

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={[
        styles.container,
        isWideDesktop && styles.containerDesktop,
      ]}
      showsVerticalScrollIndicator={false}
    >
      <TabHeader title="SLIDING PUZZLE ARCADE" variant="home" />

      <View
        style={[
          styles.homeBody,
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
                  isCompactPhone && savedActiveGame && styles.sceneStageCompact,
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
                  <TileCraftWordmark maxWidth={388} />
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
                  <View style={styles.startButtonInset}>
                    <Text style={styles.startButtonLabel}>START</Text>
                    <View style={styles.startSubBadge}>
                      <Text style={styles.startSubText}>QUICK 3×3</Text>
                    </View>
                  </View>
                </Pressable>
              </View>
            </View>
          </View>
        </View>

        {/* Secondary Home Actions: Resume (if present), Make a Photo Puzzle, Daily Reward Chip */}
        <View style={isWideDesktop ? styles.desktopActionsCol : styles.fullCol}>
          {savedActiveGame ? (
            <Pressable
              testID="resume-game-card"
              onPress={handleResumeSavedGame}
              disabled={resuming}
              accessibilityRole="button"
              accessibilityLabel={`Resume ${savedActiveGame.puzzleTitle}, ${savedModeLabel}, ${savedActiveGame.gridSize} by ${savedActiveGame.gridSize}, ${savedActiveGame.moves} moves`}
              style={({ pressed }) => [
                styles.resumeCard,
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
                  <Ionicons name="play" size={18} color={PALETTE.arcadeOrange} />
                </View>
              )}
              <View style={styles.resumeTextWrap}>
                <Text style={styles.resumeTitle} numberOfLines={2}>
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
                pressed && styles.pressedScale,
              ]}
            >
              <View
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <Ionicons
                  name="images-outline"
                  size={20}
                  color={PALETTE.cream}
                />
              </View>
              <Text style={styles.photoCtaLabel}>
                {picking ? 'OPENING PHOTOS...' : 'MAKE A PHOTO PUZZLE'}
              </Text>
            </Pressable>
            <Text style={styles.photoPrivacyNote}>
              Crop any photo into tiles. Stays private on your device.
            </Text>
          </View>

          {/* Compact Daily Reward Chip — taps through to Shop */}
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
                  size={16}
                  color={
                    streakStatus.canClaimToday
                      ? PALETTE.arcadeOrange
                      : COLORS.success
                  }
                />
                <Text style={styles.dailyChipText}>
                  {streakStatus.canClaimToday
                    ? `DAY ${streakStatus.nextClaimDay} DAILY REWARD · +${streakStatus.nextRewardCoins} ¢`
                    : `DAILY STREAK · DAY ${streakStatus.currentStreak} CLAIMED`}
                </Text>
              </View>
              <View style={styles.dailyChipRight}>
                <Text
                  style={[
                    styles.dailyChipLink,
                    streakStatus.canClaimToday && styles.dailyChipLinkReady,
                  ]}
                >
                  {streakStatus.canClaimToday ? 'SHOP →' : 'VIEW'}
                </Text>
              </View>
            </Pressable>
          ) : null}
        </View>
      </View>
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
    paddingBottom: 14,
    gap: 10,
    maxWidth: 460,
    width: '100%',
    alignSelf: 'center',
  },
  containerDesktop: {
    maxWidth: 920,
    paddingHorizontal: 28,
    paddingTop: 20,
    paddingBottom: 28,
    gap: 18,
  },
  homeBody: {
    width: '100%',
    gap: 10,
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
  desktopHeroCol: {
    width: 440,
    flexShrink: 0,
  },
  desktopActionsCol: {
    flex: 1,
    minWidth: 300,
    gap: 14,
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
    minHeight: 168,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 8,
    justifyContent: 'space-between',
    backgroundColor: PALETTE.cityTealDark,
  },
  sceneStageCompact: {
    minHeight: 132,
    paddingTop: 4,
    paddingBottom: 5,
  },
  cabinetCornerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  cornerPixel: {
    width: 6,
    height: 6,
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
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderTopWidth: 2,
    borderTopColor: COLORS.borderSubtle,
  },
  cabinetFooterCompact: {
    paddingVertical: 8,
  },
  startButton: {
    backgroundColor: PALETTE.arcadeOrange,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 5,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    padding: 3,
  },
  startButtonInset: {
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: PALETTE.cream,
    paddingVertical: 8,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  startButtonLabel: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 27,
    lineHeight: 27,
    letterSpacing: 3,
    textShadowColor: PALETTE.ink,
    textShadowOffset: { width: 2, height: 2 },
    textShadowRadius: 0,
  },
  startSubBadge: {
    backgroundColor: PALETTE.ink,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: PALETTE.cream,
  },
  startSubText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 13,
    letterSpacing: 0.8,
  },

  /* Resume Active Game Card */
  resumeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderLeftWidth: 3.5,
    borderLeftColor: PALETTE.arcadeOrange,
  },
  resumeThumb: {
    width: 40,
    height: 40,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  resumeIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resumeTextWrap: {
    flex: 1,
    gap: 2,
  },
  resumeTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    lineHeight: 17,
    fontWeight: '800',
  },
  resumeMeta: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  resumePill: {
    backgroundColor: PALETTE.cream,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
  },
  resumePillText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
    letterSpacing: 0.6,
  },

  /* Secondary Outlined Photo Button */
  photoActionBlock: {
    gap: 4,
  },
  photoCta: {
    width: '100%',
    minHeight: 48,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderWidth: 2,
    borderColor: PALETTE.cream,
    borderBottomWidth: 4,
    borderBottomColor: PALETTE.dustyCream,
  },
  photoCtaLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 1,
  },
  photoPrivacyNote: {
    color: COLORS.textSecondary,
    fontSize: 11,
    lineHeight: 14,
    textAlign: 'center',
  },

  /* Small Daily Reward Chip */
  dailyChip: {
    width: '100%',
    minHeight: 40,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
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
    gap: 8,
  },
  dailyChipText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
    letterSpacing: 0.6,
    flexShrink: 1,
  },
  dailyChipRight: {
    paddingLeft: 6,
  },
  dailyChipLink: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.6,
  },
  dailyChipLinkReady: {
    color: PALETTE.arcadeOrange,
  },
  pressedScale: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
