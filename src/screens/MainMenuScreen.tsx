import React, { useState } from 'react';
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
import type { FrameThemeId, GridSize } from '../types/puzzle';
import { usePuzzleStore } from '../store/usePuzzleStore';
import { useAppStore } from '../store/useAppStore';
import { showAppDialog } from '../store/useDialogStore';
import { pickImageFromGallery } from '../services/imageService';
import { formatElapsedTime } from '../hooks/usePuzzleTimer';
import { CoinBadge } from '../components/CoinBadge';
import { DailyRewardModal } from '../components/DailyRewardModal';
import { InstallPwaBanner } from '../components/InstallPwaBanner';
import { MadeByKuboFooter } from '../components/MadeByKuboFooter';
import { TileCraftWordmark } from '../components/TileCraftWordmark';
import { CityArcadeBackdrop } from '../components/CityArcadeBackdrop';
import { evaluateDailyStreak } from '../utils/economyUtils';
import { COLORS, FONTS, FRAME_THEMES, PALETTE } from '../theme/tokens';

const GRID_OPTIONS: Array<{ size: GridSize; label: string; sub: string }> = [
  { size: 3, label: '3×3', sub: 'Quick' },
  { size: 4, label: '4×4', sub: 'Classic' },
  { size: 5, label: '5×5', sub: 'Master' },
];

const THEME_IDS: FrameThemeId[] = [
  'classic-black',
  'arcade-red',
  'retro-yellow',
  'cobalt-blue',
];

/**
 * TileCraft Home Screen — Arcade Graphite layout & hierarchy refinement:
 * - Preserves pixel-city hero, oversized TILECRAFT wordmark, and orange START · QUICK 3×3
 * - Neutral graphite panels (#26282B) on #191A1C background so city art & photos stand out
 * - Resume sits directly below hero when present (2-line title + quiet metadata line)
 * - Full-width graphite MAKE A PHOTO PUZZLE play button with crisp cream outline + privacy note
 * - Separate CHOOSE A BOARD panel (with neutral Play X×X CTA below) & compact CUSTOMIZE TRAY row
 * - Responsive two-column desktop layout (>= 900px) & tight one-column mobile (375×667 / 320×568)
 */
export const MainMenuScreen: React.FC = () => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isWideDesktop = screenWidth >= 900;
  const isCompactPhone = screenWidth <= 390 || screenHeight <= 680;

  const [picking, setPicking] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [dailyModalOpen, setDailyModalOpen] = useState(false);

  const gridSize = usePuzzleStore((s) => s.gridSize);
  const frameTheme = usePuzzleStore((s) => s.frameTheme);
  const setGridSize = usePuzzleStore((s) => s.setGridSize);
  const setFrameTheme = usePuzzleStore((s) => s.setFrameTheme);
  const startNewGame = usePuzzleStore((s) => s.startNewGame);
  const restoreSavedGame = usePuzzleStore((s) => s.restoreSavedGame);

  const economyHydrated = useAppStore((s) => s.economyHydrated);
  const coins = useAppStore((s) => s.coins);
  const dailyStreak = useAppStore((s) => s.dailyStreak);
  const lastDailyClaimDate = useAppStore((s) => s.lastDailyClaimDate);
  const unlockedGridSizes = useAppStore((s) => s.unlockedGridSizes);
  const unlockedAllFrames = useAppStore((s) => s.unlockedAllFrames);
  const customPuzzles = useAppStore((s) => s.customPuzzles);
  const storageWarning = useAppStore((s) => s.storageWarning);
  const savedActiveGame = useAppStore((s) => s.savedActiveGame);

  const navigate = useAppStore((s) => s.navigate);
  const openCropperWithAsset = useAppStore((s) => s.openCropperWithAsset);
  const setActivePuzzleMeta = useAppStore((s) => s.setActivePuzzleMeta);
  const resolveImageForSavedGame = useAppStore((s) => s.resolveImageForSavedGame);
  const clearSavedActiveGame = useAppStore((s) => s.clearSavedActiveGame);

  const streakStatus = evaluateDailyStreak(lastDailyClaimDate, dailyStreak);

  /**
   * Protects an in-progress saved game from being silently overwritten.
   */
  const confirmStartIfActiveSave = (onConfirmNew: () => void) => {
    if (savedActiveGame && savedActiveGame.moves > 0) {
      showAppDialog({
        title: 'Replace Unfinished Game?',
        message: `You have "${savedActiveGame.puzzleTitle}" (${savedActiveGame.gridSize}×${savedActiveGame.gridSize}, ${savedActiveGame.moves} moves, ${formatElapsedTime(savedActiveGame.elapsedSeconds)}) saved. Starting a new puzzle will replace it.`,
        actions: [
          {
            label: 'Resume Saved',
            style: 'default',
            onPress: () => {
              handleResumeSavedGame();
            },
          },
          {
            label: 'Start New',
            style: 'primary',
            onPress: () => {
              clearSavedActiveGame().catch(() => {});
              onConfirmNew();
            },
          },
        ],
      });
      return;
    }
    onConfirmNew();
  };

  const handleResumeSavedGame = async () => {
    if (!savedActiveGame || resuming) return;
    setResuming(true);
    try {
      const resolvedUri = await resolveImageForSavedGame(savedActiveGame);
      if (savedActiveGame.mode === 'photo' && !resolvedUri) {
        showAppDialog({
          title: 'Saved Photo Missing',
          message:
            'The saved photo for this puzzle could not be restored from device storage. You can start a fresh puzzle instead.',
          actions: [
            {
              label: 'Clear Save',
              style: 'primary',
              onPress: () => {
                clearSavedActiveGame().catch(() => {});
              },
            },
          ],
        });
        return;
      }

      restoreSavedGame(savedActiveGame, resolvedUri);
      setActivePuzzleMeta(
        savedActiveGame.puzzleTitle,
        savedActiveGame.mode === 'photo'
      );
      navigate('game');
    } finally {
      setResuming(false);
    }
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

  const handlePlaySelectedClassic = () => {
    confirmStartIfActiveSave(() => {
      const label =
        gridSize === 3
          ? 'Quick 3×3'
          : gridSize === 4
          ? 'Classic 4×4'
          : 'Master 5×5';
      startNewGame({
        gridSize,
        mode: 'classic',
        title: label,
        imageUri: null,
      });
      setActivePuzzleMeta(label, false);
      navigate('game');
    });
  };

  const handleSelectGridSize = (size: GridSize) => {
    if (!unlockedGridSizes.includes(size)) {
      showAppDialog({
        title: '5×5 Master Grid Locked',
        message: 'Unlock the 5×5 Master Grid in the Shop for 150 coins!',
        actions: [
          { label: 'Not Now', style: 'cancel' },
          {
            label: 'Open Shop',
            style: 'primary',
            onPress: () => navigate('shop'),
          },
        ],
      });
      return;
    }
    setGridSize(size);
  };

  const handleSelectFrame = (id: FrameThemeId) => {
    if (id !== 'classic-black' && !unlockedAllFrames) {
      showAppDialog({
        title: 'Retro Frame Pack Locked',
        message:
          'Unlock Brick Red, Sunset Peach, and Dusk Mauve trays in the Shop for 100 coins!',
        actions: [
          { label: 'Cancel', style: 'cancel' },
          {
            label: 'Open Shop',
            style: 'primary',
            onPress: () => navigate('shop'),
          },
        ],
      });
      return;
    }
    setFrameTheme(id);
  };

  const handleCreateCustomPuzzle = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const result = await pickImageFromGallery();
      if (result.status === 'denied') {
        showAppDialog({
          title: 'Photo Permission Needed',
          message:
            'Please allow photo library access so you can turn a photo into a sliding puzzle.',
        });
      } else if (result.status === 'picked' && result.asset) {
        openCropperWithAsset(result.asset);
      }
    } catch {
      showAppDialog({
        title: 'Could Not Open Photos',
        message: 'Please try selecting an image again.',
      });
    } finally {
      setPicking(false);
    }
  };

  const handlePlaySavedCustom = (
    id: string,
    title: string,
    imageUri: string,
    preferredSize: GridSize
  ) => {
    confirmStartIfActiveSave(() => {
      const sizeToUse = unlockedGridSizes.includes(preferredSize)
        ? preferredSize
        : 4;
      startNewGame({
        gridSize: sizeToUse,
        mode: 'photo',
        title,
        imageUri,
        craftedPuzzleId: id,
      });
      setActivePuzzleMeta(title, true);
      navigate('game');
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

  // Trim decorative scene height slightly on compact phones when Resume is visible
  // so Start, Resume, and Make a Photo Puzzle stay visible above the fold without shrinking controls.
  const sceneSpacerHeight = isWideDesktop
    ? 106
    : isCompactPhone && savedActiveGame
    ? 58
    : isCompactPhone
    ? 82
    : 96;

  const primaryColumnContent = (
    <View style={styles.columnStack}>
      {/* 16-Bit City Arcade Cabinet Hero */}
      <View style={styles.cabinetOuter} testID="arcade-hero-cabinet">
        <View style={styles.cabinetInner}>
          {/* Pixel-Art City Street Scene */}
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

          {/* Arcade Marquee Bar with Strongest Action: START · QUICK 3×3 */}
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

      {/* Resume Active Game (Directly beneath hero, before photo action) */}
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
            <Image source={{ uri: savedThumbUri }} style={styles.resumeThumb} />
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

      {/* Second Way to Play: Full-width Graphite Button with Visible Cream Outline */}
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
            style={styles.photoIconWrap}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            <Ionicons name="images-outline" size={20} color={PALETTE.cream} />
          </View>
          <Text style={styles.photoCtaLabel}>
            {picking ? 'OPENING PHOTOS...' : 'MAKE A PHOTO PUZZLE'}
          </Text>
        </Pressable>
        <Text style={styles.photoPrivacyNote}>
          Crop any photo into tiles. Stays private on your device.
        </Text>
      </View>
    </View>
  );

  const secondaryColumnContent = (
    <View style={styles.columnStack}>
      {/* CHOOSE A BOARD Panel (Neutral Graphite + Secondary Play CTA below options) */}
      <View style={styles.panelCard} testID="choose-board-panel">
        <Text style={styles.sectionEyebrow}>CHOOSE A BOARD</Text>

        <View style={styles.gridRow} accessibilityRole="radiogroup">
          {GRID_OPTIONS.map((opt) => {
            const unlocked = unlockedGridSizes.includes(opt.size);
            const selected = gridSize === opt.size;
            return (
              <Pressable
                key={opt.size}
                onPress={() => handleSelectGridSize(opt.size)}
                accessibilityRole="radio"
                accessibilityLabel={
                  unlocked
                    ? `${opt.label} ${opt.sub} board`
                    : `${opt.label} Master board, locked, 150 coins`
                }
                accessibilityState={{ selected, disabled: !unlocked }}
                style={[
                  styles.gridOption,
                  selected && styles.gridOptionActive,
                  !unlocked && styles.gridOptionLocked,
                ]}
              >
                <View style={styles.gridOptionHeader}>
                  <Text
                    style={[
                      styles.gridOptionTitle,
                      selected && styles.gridOptionTitleActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                  {!unlocked && (
                    <View
                      importantForAccessibility="no-hide-descendants"
                      accessibilityElementsHidden
                    >
                      <Ionicons
                        name="lock-closed"
                        size={12}
                        color={PALETTE.arcadeOrange}
                      />
                    </View>
                  )}
                </View>
                <Text
                  style={[
                    styles.gridOptionSub,
                    selected && styles.gridOptionSubActive,
                  ]}
                >
                  {unlocked ? opt.sub.toUpperCase() : '150 ¢'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Pressable
          testID="play-selected-board-btn"
          onPress={handlePlaySelectedClassic}
          accessibilityRole="button"
          accessibilityLabel={`Play ${gridSize} by ${gridSize} board`}
          style={({ pressed }) => [
            styles.playSelectedBtn,
            pressed && styles.pressedScale,
          ]}
        >
          <Text style={styles.playSelectedBtnText}>
            PLAY {gridSize}×{gridSize}
          </Text>
        </Pressable>
      </View>

      {/* Compact CUSTOMIZE TRAY Row (moved out of Choose a Board) */}
      <View style={styles.trayRowCard} testID="customize-tray-row">
        <Text style={styles.trayRowLabel}>CUSTOMIZE TRAY</Text>
        <View style={styles.frameSwatches} accessibilityRole="radiogroup">
          {THEME_IDS.map((id) => {
            const t = FRAME_THEMES[id];
            const locked = id !== 'classic-black' && !unlockedAllFrames;
            const selected = frameTheme === id;
            return (
              <Pressable
                key={id}
                onPress={() => handleSelectFrame(id)}
                accessibilityRole="radio"
                accessibilityLabel={
                  locked ? `${t.label} tray, locked` : `${t.label} tray`
                }
                accessibilityState={{ selected, disabled: locked }}
                style={[
                  styles.frameSwatch,
                  { backgroundColor: t.frameOuter },
                  selected && styles.frameSwatchSelected,
                ]}
              >
                {locked && (
                  <View
                    importantForAccessibility="no-hide-descendants"
                    accessibilityElementsHidden
                  >
                    <Ionicons
                      name="lock-closed"
                      size={11}
                      color={PALETTE.cream}
                    />
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Storage Warning (if browser IndexedDB failed) */}
      {storageWarning ? (
        <View style={styles.warningCard} accessibilityRole="alert">
          <Ionicons
            name="warning-outline"
            size={16}
            color={PALETTE.arcadeOrange}
          />
          <Text style={styles.warningText}>{storageWarning}</Text>
        </View>
      ) : null}

      {/* Saved Crafted Photo Puzzles — Cream Card Stock Grid (Wraps cleanly, 2-line titles) */}
      {customPuzzles.length > 0 && (
        <View style={styles.librarySection} testID="crafted-puzzles-section">
          <View style={styles.libraryHeader}>
            <Text style={styles.sectionEyebrow}>YOUR CRAFTED PUZZLES</Text>
            <Text style={styles.libraryCount}>
              {customPuzzles.length} saved locally
            </Text>
          </View>
          <View style={styles.libraryGrid}>
            {customPuzzles.map((item) => (
              <Pressable
                key={item.id}
                onPress={() =>
                  handlePlaySavedCustom(
                    item.id,
                    item.title,
                    item.imageUri,
                    item.preferredGridSize
                  )
                }
                accessibilityRole="button"
                accessibilityLabel={`Play saved photo puzzle ${item.title}, ${item.preferredGridSize} by ${item.preferredGridSize}`}
                style={({ pressed }) => [
                  styles.customCardStock,
                  pressed && styles.pressedScale,
                ]}
              >
                <View style={styles.customCardHeader}>
                  <Text style={styles.customCardTitle} numberOfLines={2}>
                    {item.title.toUpperCase()}
                  </Text>
                </View>
                <View style={styles.customThumbFrame}>
                  <Image
                    source={{ uri: item.imageUri }}
                    style={styles.customThumbImg}
                  />
                </View>
                <View style={styles.customCardFooter}>
                  <View style={styles.customSizePill}>
                    <Text style={styles.customSizePillText}>
                      {item.preferredGridSize}×{item.preferredGridSize}
                    </Text>
                  </View>
                  <Text style={styles.customPlayTag}>PLAY</Text>
                </View>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {/* Lower-Weight Secondary Destinations: Coin Shop & Marketplace */}
      <View style={styles.dualRow}>
        <Pressable
          onPress={() => navigate('shop')}
          accessibilityRole="button"
          accessibilityLabel="Open Coin Shop for upgrades, daily rewards, and packs"
          style={({ pressed }) => [
            styles.utilityCard,
            pressed && styles.pressedScale,
          ]}
        >
          <View
            style={styles.utilityIconRow}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            <Ionicons name="cart-outline" size={16} color={COLORS.textSecondary} />
            <Text style={styles.utilityTitle}>COIN SHOP</Text>
          </View>
          <Text style={styles.utilitySub}>Unlocks & daily coins</Text>
        </Pressable>

        <Pressable
          onPress={() => navigate('marketplace')}
          accessibilityRole="button"
          accessibilityLabel="Open Community Marketplace"
          style={({ pressed }) => [
            styles.utilityCard,
            pressed && styles.pressedScale,
          ]}
        >
          <View
            style={styles.utilityIconRow}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            <Ionicons
              name="globe-outline"
              size={16}
              color={COLORS.textSecondary}
            />
            <Text style={styles.utilityTitle}>MARKETPLACE</Text>
          </View>
          <Text style={styles.utilitySub}>Community puzzles</Text>
        </Pressable>
      </View>

      {/* Daily Streak Banner (Quiet graphite with subtle orange accent) */}
      {economyHydrated && streakStatus.canClaimToday ? (
        <Pressable
          onPress={() => setDailyModalOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={`Claim Day ${streakStatus.nextClaimDay} daily reward of ${streakStatus.nextRewardCoins} coins`}
          style={({ pressed }) => [
            styles.dailyBanner,
            pressed && styles.pressedScale,
          ]}
        >
          <View style={styles.dailyBannerLeft}>
            <View
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <Ionicons name="flame" size={18} color={PALETTE.arcadeOrange} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.dailyBannerTitle}>
                DAY {streakStatus.nextClaimDay} DAILY REWARD
              </Text>
              <Text style={styles.dailyBannerSub}>
                Claim +{streakStatus.nextRewardCoins} free coins
              </Text>
            </View>
          </View>
          <View style={styles.claimPill}>
            <Text style={styles.claimPillText}>CLAIM</Text>
          </View>
        </Pressable>
      ) : null}

      <InstallPwaBanner />
    </View>
  );

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.container,
        isWideDesktop && styles.containerDesktop,
      ]}
      showsVerticalScrollIndicator={false}
    >
      {/* Compact Arcade Status Bar */}
      <View style={styles.topUtilityBar}>
        <View style={styles.arcadeTag}>
          <View style={styles.arcadeTagDot} />
          <Text style={styles.arcadeTagText}>SLIDING PUZZLE ARCADE</Text>
        </View>

        <CoinBadge
          coins={coins}
          loading={!economyHydrated}
          onPress={() => navigate('shop')}
        />
      </View>

      {/* Responsive Body: Two Columns on Wide Desktop, Single Column on Mobile/Tablet */}
      {isWideDesktop ? (
        <View style={styles.desktopColumns} testID="desktop-two-column-home">
          <View style={styles.desktopLeftCol}>{primaryColumnContent}</View>
          <View style={styles.desktopRightCol}>{secondaryColumnContent}</View>
        </View>
      ) : (
        <View style={styles.mobileSingleCol}>
          {primaryColumnContent}
          {secondaryColumnContent}
        </View>
      )}

      <MadeByKuboFooter variant="full" />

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
  container: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 26,
    gap: 10,
    maxWidth: 460,
    width: '100%',
    alignSelf: 'center',
  },
  containerDesktop: {
    maxWidth: 960,
    paddingHorizontal: 24,
    paddingTop: 18,
    gap: 16,
  },
  desktopColumns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 24,
    width: '100%',
  },
  desktopLeftCol: {
    width: 440,
    flexShrink: 0,
  },
  desktopRightCol: {
    flex: 1,
    minWidth: 340,
  },
  mobileSingleCol: {
    width: '100%',
    gap: 10,
  },
  columnStack: {
    width: '100%',
    gap: 10,
  },
  topUtilityBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  arcadeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
  },
  arcadeTagDot: {
    width: 7,
    height: 7,
    backgroundColor: PALETTE.arcadeOrange,
  },
  arcadeTagText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 13,
    letterSpacing: 0.8,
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
    minHeight: 176,
    paddingHorizontal: 10,
    paddingTop: 7,
    paddingBottom: 8,
    justifyContent: 'space-between',
    backgroundColor: PALETTE.cityTealDark,
  },
  sceneStageCompact: {
    minHeight: 142,
    paddingTop: 5,
    paddingBottom: 6,
  },
  cabinetCornerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 3,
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
    paddingVertical: 9,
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

  /* Resume Active Game Card (Directly below Hero, 2-line title + quiet metadata) */
  resumeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 10,
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderLeftWidth: 3.5,
    borderLeftColor: PALETTE.arcadeOrange,
  },
  resumeThumb: {
    width: 42,
    height: 42,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  resumeIconWrap: {
    width: 40,
    height: 40,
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
    paddingVertical: 7,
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

  /* Second Way to Play: Full-width Graphite Button with Visible Cream Outline */
  photoActionBlock: {
    gap: 5,
  },
  photoCta: {
    width: '100%',
    minHeight: 50,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 10,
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
  photoIconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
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
    lineHeight: 15,
    textAlign: 'center',
  },

  /* Neutral Graphite Panel: CHOOSE A BOARD */
  panelCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 12,
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  sectionEyebrow: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 15,
    letterSpacing: 1,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 8,
  },
  gridOption: {
    flex: 1,
    backgroundColor: COLORS.background,
    borderRadius: 6,
    paddingVertical: 9,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
  },
  gridOptionActive: {
    backgroundColor: PALETTE.cream,
    borderColor: PALETTE.ink,
    borderWidth: 2,
  },
  gridOptionLocked: {
    opacity: 0.78,
  },
  gridOptionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  gridOptionTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 19,
  },
  gridOptionTitleActive: {
    color: PALETTE.ink,
  },
  gridOptionSub: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 12,
    letterSpacing: 0.5,
  },
  gridOptionSubActive: {
    color: '#3D3B36',
  },
  playSelectedBtn: {
    width: '100%',
    minHeight: 42,
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  playSelectedBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 1,
  },

  /* Separate Compact CUSTOMIZE TRAY Row */
  trayRowCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  trayRowLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    letterSpacing: 0.8,
  },
  frameSwatches: {
    flexDirection: 'row',
    gap: 9,
  },
  frameSwatch: {
    width: 30,
    height: 30,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  frameSwatchSelected: {
    borderWidth: 2.5,
    borderColor: PALETTE.arcadeOrange,
    transform: [{ scale: 1.08 }],
  },

  /* Storage Warning */
  warningCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 10,
    borderWidth: 1.5,
    borderColor: PALETTE.arcadeOrange,
  },
  warningText: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 16,
  },

  /* Saved Crafted Photo Puzzles — Cream Card Stock Responsive Wrap Grid */
  librarySection: {
    gap: 8,
  },
  libraryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  libraryCount: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  libraryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  customCardStock: {
    width: '48%',
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: COLORS.cardStock,
    borderRadius: 8,
    padding: 7,
    gap: 6,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 4,
  },
  customCardHeader: {
    borderBottomWidth: 1.5,
    borderBottomColor: PALETTE.ink,
    paddingBottom: 4,
    minHeight: 34,
    justifyContent: 'center',
  },
  customCardTitle: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
    lineHeight: 15,
    letterSpacing: 0.4,
  },
  customThumbFrame: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 4,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
    backgroundColor: PALETTE.graphiteDeep,
  },
  customThumbImg: {
    width: '100%',
    height: '100%',
  },
  customCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 1,
  },
  customSizePill: {
    backgroundColor: PALETTE.ink,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  customSizePillText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 13,
  },
  customPlayTag: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
    letterSpacing: 0.6,
  },

  /* Lower Visual Weight Secondary Destinations (Coin Shop & Marketplace) */
  dualRow: {
    flexDirection: 'row',
    gap: 10,
  },
  utilityCard: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 11,
    gap: 3,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  utilityIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  utilityTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 15,
    letterSpacing: 0.6,
  },
  utilitySub: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '500',
  },

  /* Daily Reward Banner */
  dailyBanner: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  dailyBannerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  dailyBannerTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 15,
    letterSpacing: 0.5,
  },
  dailyBannerSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '500',
  },
  claimPill: {
    backgroundColor: COLORS.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: PALETTE.arcadeOrange,
  },
  claimPillText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.arcadeOrange,
    fontSize: 14,
    letterSpacing: 0.6,
  },
  pressedScale: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
