import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Platform,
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
import { TabHeader } from '../components/TabHeader';
import { DailyResultModal } from '../components/DailyResultModal';
import { confirmStartIfActiveSave } from '../utils/gameLaunchHelpers';
import { formatElapsedTime } from '../hooks/usePuzzleTimer';
import {
  getActiveDailyStreak,
  getDailyCompletionForDate,
  getDailyPuzzleSpec,
  getUtcDateKey,
} from '../utils/dailyPuzzleUtils';
import { COLORS, FONTS, FRAME_THEMES, PALETTE } from '../theme/tokens';

const GRID_OPTIONS: Array<{ size: GridSize; label: string; sub: string; tiles: string }> = [
  { size: 3, label: '3×3', sub: 'Quick', tiles: '8 tiles' },
  { size: 4, label: '4×4', sub: 'Classic', tiles: '15 tiles' },
  { size: 5, label: '5×5', sub: 'Master', tiles: '24 tiles' },
];

const THEME_IDS: FrameThemeId[] = [
  'classic-black',
  'arcade-red',
  'retro-yellow',
  'cobalt-blue',
];

interface BoardsTabScreenProps {
  scrollTopSignal?: number;
}

/**
 * BOARDS Tab:
 * - "Choose a board" with 3×3, 4×4, and 5×5 (keeps lock & 150 ¢ price)
 * - One neutral graphite Play button for the selected size (not orange)
 * - "Tray frame" row with the four existing frame swatches (Gym Teal, Brick Red, Sunset Peach, Dusk Mauve)
 */
export const BoardsTabScreen: React.FC<BoardsTabScreenProps> = ({
  scrollTopSignal = 0,
}) => {
  const scrollRef = useRef<ScrollView | null>(null);
  const { width: screenWidth } = useWindowDimensions();
  const isWideDesktop = screenWidth >= 900;

  const gridSize = usePuzzleStore((s) => s.gridSize);
  const frameTheme = usePuzzleStore((s) => s.frameTheme);
  const setGridSize = usePuzzleStore((s) => s.setGridSize);
  const setFrameTheme = usePuzzleStore((s) => s.setFrameTheme);
  const startNewGame = usePuzzleStore((s) => s.startNewGame);

  const unlockedGridSizes = useAppStore((s) => s.unlockedGridSizes);
  const unlockedAllFrames = useAppStore((s) => s.unlockedAllFrames);
  const dailyProgress = useAppStore((s) => s.dailyProgress);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const selectTab = useAppStore((s) => s.selectTab);
  const navigate = useAppStore((s) => s.navigate);
  const setActivePuzzleMeta = useAppStore((s) => s.setActivePuzzleMeta);

  const [dailyFocused, setDailyFocused] = useState(false);
  const [dailyModalOpen, setDailyModalOpen] = useState(false);

  const todayKey = getUtcDateKey();
  const dailySpec = useMemo(() => getDailyPuzzleSpec(todayKey), [todayKey]);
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

  useEffect(() => {
    if (scrollTopSignal > 0) {
      scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
    }
  }, [scrollTopSignal, reducedMotion]);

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
            onPress: () => selectTab('shop'),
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
            onPress: () => selectTab('shop'),
          },
        ],
      });
      return;
    }
    setFrameTheme(id);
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

  const activeTheme = FRAME_THEMES[frameTheme];
  const selectedGridMeta = GRID_OPTIONS.find((g) => g.size === gridSize)!;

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
      <TabHeader
        title="BOARDS"
        subtitle="Play today's daily board, classic grids, and tray skins"
      />

      {/* Daily Puzzle Card */}
      <Pressable
        testID="boards-daily-puzzle-card"
        onPress={handleDailyCardPress}
        onFocus={() => setDailyFocused(true)}
        onBlur={() => setDailyFocused(false)}
        role="button"
        accessibilityRole="button"
        aria-label={`Daily Puzzle number ${dailySpec.puzzleNumber}, ${dailySpec.gridSize} by ${dailySpec.gridSize}, ${dailySpec.theme.title}${todayDailyCompletion ? ', solved today' : ''}`}
        accessibilityLabel={`Daily Puzzle number ${dailySpec.puzzleNumber}, ${dailySpec.gridSize} by ${dailySpec.gridSize}, ${dailySpec.theme.title}${todayDailyCompletion ? ', solved today' : ''}`}
        style={({ pressed }) => [
          styles.dailyRow,
          dailyFocused && styles.dailyRowFocused,
          pressed && styles.pressedScale,
        ]}
      >
        <Image
          source={{ uri: dailySpec.imageUri }}
          style={styles.dailyCardThumb}
          resizeMode="cover"
        />
        <View style={styles.dailyTextWrap}>
          <View style={styles.dailyTitleRow}>
            <Text style={styles.dailyTitle} numberOfLines={1}>
              DAILY #{dailySpec.puzzleNumber}
            </Text>
            <View style={styles.dailySizePill}>
              <Text style={styles.dailySizePillText}>
                {dailySpec.gridSize}×{dailySpec.gridSize}
              </Text>
            </View>
            {activeDailyStreak > 0 ? (
              <View style={styles.dailyStreakPill} testID="boards-daily-streak-pill">
                <Text style={styles.dailyStreakText}>
                  🔥 {activeDailyStreak}
                </Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.dailySub} numberOfLines={1}>
            {todayDailyCompletion
              ? `Solved · ${todayDailyCompletion.moves} moves · ${formatElapsedTime(todayDailyCompletion.elapsedSeconds)}`
              : `${dailySpec.theme.title} · Same board for everyone`}
          </Text>
        </View>
        {todayDailyCompletion ? (
          <View style={styles.dailySolvedPill} testID="boards-daily-solved-badge">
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

      <View style={[styles.bodyGrid, isWideDesktop && styles.bodyGridDesktop]}>
        {/* Choose a Board Panel */}
        <View
          style={[styles.panelCard, isWideDesktop && styles.desktopColMain]}
          testID="choose-board-panel"
        >
          <View style={styles.panelHeaderRow}>
            <Text style={styles.sectionEyebrow}>CHOOSE A BOARD</Text>
            <Text style={styles.sectionHint}>{selectedGridMeta.tiles}</Text>
          </View>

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

          {/* Neutral graphite Play CTA (strictly not orange) */}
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

        {/* Tray Frame Swatch Panel */}
        <View
          style={[styles.panelCard, isWideDesktop && styles.desktopColSide]}
          testID="tray-frame-panel"
        >
          <View style={styles.panelHeaderRow}>
            <Text style={styles.sectionEyebrow}>TRAY FRAME</Text>
            <Text style={styles.sectionHint}>{activeTheme.label}</Text>
          </View>

          <View style={styles.trayRow} accessibilityRole="radiogroup">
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
                  style={({ pressed }) => [
                    styles.swatchTile,
                    selected && styles.swatchTileSelected,
                    pressed && styles.pressedScale,
                  ]}
                >
                  <View
                    style={[
                      styles.frameSwatch,
                      {
                        backgroundColor: t.frameOuter,
                        borderTopColor: t.frameBevelLight,
                        borderLeftColor: t.frameBevelLight,
                        borderBottomColor: t.frameBevelDark,
                        borderRightColor: t.frameBevelDark,
                      },
                    ]}
                  >
                    {locked ? (
                      <Ionicons
                        name="lock-closed"
                        size={14}
                        color={PALETTE.cream}
                      />
                    ) : (
                      <View style={styles.miniPreviewTile} />
                    )}
                  </View>
                  <Text
                    style={[
                      styles.swatchLabel,
                      selected && styles.swatchLabelSelected,
                    ]}
                    numberOfLines={1}
                  >
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {!unlockedAllFrames ? (
            <Text style={styles.unlockHint}>
              Unlock all 3 extra vintage trays in Shop for 100 ¢.
            </Text>
          ) : null}
        </View>
      </View>

      <DailyResultModal
        visible={dailyModalOpen}
        spec={dailySpec}
        completion={todayDailyCompletion}
        currentStreak={activeDailyStreak}
        bestStreak={dailyProgress.bestStreak}
        onReplay={launchDailyBoard}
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
    paddingTop: 12,
    paddingBottom: 64,
    gap: 14,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  containerDesktop: {
    maxWidth: 920,
    paddingHorizontal: 28,
    paddingTop: 20,
    gap: 18,
  },
  bodyGrid: {
    width: '100%',
    gap: 14,
  },
  bodyGridDesktop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
  },
  desktopColMain: {
    flex: 1.15,
  },
  desktopColSide: {
    flex: 1,
  },
  panelCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 14,
    gap: 12,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  panelHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionEyebrow: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 1,
  },
  sectionHint: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  gridRow: {
    flexDirection: 'row',
    gap: 8,
  },
  gridOption: {
    flex: 1,
    backgroundColor: COLORS.background,
    borderRadius: 6,
    paddingVertical: 12,
    alignItems: 'center',
    gap: 2,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
  },
  gridOptionActive: {
    backgroundColor: PALETTE.cream,
    borderColor: PALETTE.ink,
    borderWidth: 2,
  },
  gridOptionLocked: {
    opacity: 0.8,
  },
  gridOptionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  gridOptionTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 21,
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
    minHeight: 48,
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
  },
  playSelectedBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 1.2,
  },
  trayRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  swatchTile: {
    width: '48%',
    backgroundColor: COLORS.background,
    borderRadius: 7,
    padding: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
  },
  swatchTileSelected: {
    borderColor: COLORS.textPrimary,
    backgroundColor: COLORS.surfaceElevated,
  },
  frameSwatch: {
    width: 32,
    height: 32,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniPreviewTile: {
    width: 12,
    height: 12,
    borderRadius: 2,
    backgroundColor: PALETTE.cream,
    borderWidth: 1,
    borderColor: PALETTE.ink,
  },
  swatchLabel: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  swatchLabelSelected: {
    color: COLORS.textPrimary,
  },
  unlockHint: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  dailyRow: {
    width: '100%',
    minHeight: 56,
    backgroundColor: '#26282B',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 2,
    borderColor: '#BBC0C4',
  },
  dailyRowFocused:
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
  dailyCardThumb: {
    width: 38,
    height: 38,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.background,
    flexShrink: 0,
  },
  dailyTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  dailyTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dailyTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 16,
    letterSpacing: 0.8,
  },
  dailySub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '600',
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
  pressedScale: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
