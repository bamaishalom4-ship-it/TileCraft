import React, { useEffect, useRef, useState } from 'react';
import {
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
import { HomeDailyPuzzleCard } from '../components/HomeDailyPuzzleCard';
import { BoardRoomSection } from '../components/BoardRoomSection';
import { LiveRacesPill } from '../components/LiveRacesPill';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { DailyResultModal } from '../components/DailyResultModal';
import { DailyLeaderboardModal } from '../components/DailyLeaderboardModal';
import { confirmStartIfActiveSave } from '../utils/gameLaunchHelpers';
import {
  generateDailyBoardForDate,
  getActiveDailyStreak,
  getDailyCompletionForDate,
  getDailyPuzzleSpec,
  getLagosDateKey,
  getNextLagosMidnightIso,
} from '../utils/dailyPuzzleUtils';
import { getDailyPuzzleDisplayTitle } from '../services/dailyPuzzleService';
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

  const currentScreen = useAppStore((s) => s.currentScreen);
  const activeTab = useAppStore((s) => s.activeTab);
  const unlockedGridSizes = useAppStore((s) => s.unlockedGridSizes);
  const unlockedAllFrames = useAppStore((s) => s.unlockedAllFrames);
  const dailyProgress = useAppStore((s) => s.dailyProgress);
  const dailyToday = useAppStore((s) => s.dailyToday);
  const dailyServerOffsetMs = useAppStore((s) => s.dailyServerOffsetMs);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const selectTab = useAppStore((s) => s.selectTab);
  const navigate = useAppStore((s) => s.navigate);
  const setActivePuzzleMeta = useAppStore((s) => s.setActivePuzzleMeta);
  const refreshDailyToday = useAppStore((s) => s.refreshDailyToday);

  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [dailyLeaderboardOpen, setDailyLeaderboardOpen] = useState(false);

  const expiredPushBanner = useOnlineDuelStore((s) => s.expiredPushBanner);
  const clearExpiredPushBanner = useOnlineDuelStore((s) => s.clearExpiredPushBanner);

  const isBoardsVisible = currentScreen === 'menu' && activeTab === 'boards';

  useEffect(() => {
    if (isBoardsVisible) {
      refreshDailyToday().catch(() => {});
    }
  }, [isBoardsVisible, refreshDailyToday]);

  const todayKey =
    dailyToday?.date ?? getLagosDateKey(Date.now() + dailyServerOffsetMs);
  const dailyFallbackSpec = getDailyPuzzleSpec(todayKey);
  const activeDailyGridSize =
    dailyToday?.puzzle.gridSize ?? dailyFallbackSpec.gridSize;
  const activeDailyImageUri =
    dailyToday?.puzzle.imageUrl || dailyFallbackSpec.imageUri;
  const activeDailyTitle =
    dailyToday?.puzzle.title || dailyFallbackSpec.theme.title;
  const activeDailyDisplayTitle = getDailyPuzzleDisplayTitle(
    todayKey,
    activeDailyTitle
  );
  const activeDailyPuzzleId = dailyToday?.puzzle.puzzleId ?? null;
  const activeDailyNextMidnightIso =
    dailyToday?.nextMidnightIso ??
    getNextLagosMidnightIso(Date.now() + dailyServerOffsetMs);

  const dailyReportTarget = activeDailyPuzzleId
    ? {
        puzzleId: activeDailyPuzzleId,
        title: activeDailyTitle,
        imageUrl: activeDailyImageUri,
        authorName: dailyToday?.puzzle.authorName ?? 'Community',
        category: dailyToday?.puzzle.category ?? 'Other',
        gridSize: activeDailyGridSize,
      }
    : null;

  const solvedTodayCompletion =
    dailyToday?.date === todayKey && dailyToday.myCompletion
      ? {
          dateKey: todayKey,
          puzzleTitle: activeDailyTitle,
          imageUri: activeDailyImageUri,
          gridSize: dailyToday.myCompletion.gridSize,
          moves: dailyToday.myCompletion.moves,
          elapsedSeconds: dailyToday.myCompletion.elapsedSeconds,
          stars: dailyToday.myCompletion.stars,
          rank: dailyToday.myCompletion.rank,
          usedStreakSave: dailyToday.myCompletion.usedStreakSave,
          nextMidnightIso: activeDailyNextMidnightIso,
          serverOffsetMs: dailyServerOffsetMs,
          sponsorId: dailyToday.puzzle.sponsorId ?? null,
          reportTarget: dailyReportTarget,
        }
      : (() => {
          const localComp = getDailyCompletionForDate(dailyProgress, todayKey);
          if (!localComp) return null;
          return {
            dateKey: todayKey,
            puzzleTitle: activeDailyTitle,
            imageUri: activeDailyImageUri,
            gridSize: localComp.gridSize,
            moves: localComp.moves,
            elapsedSeconds: localComp.elapsedSeconds,
            stars: localComp.stars,
            rank: localComp.rank ?? null,
            usedStreakSave: localComp.usedStreakSave,
            nextMidnightIso: activeDailyNextMidnightIso,
            serverOffsetMs: dailyServerOffsetMs,
            sponsorId: dailyToday?.puzzle.sponsorId ?? null,
            reportTarget: dailyReportTarget,
          };
        })();

  const activeDailyCurrentStreak = dailyToday?.syncedWithServer
    ? dailyToday.streak.currentStreak
    : getActiveDailyStreak(dailyProgress, todayKey);
  const activeDailyBestStreak = dailyToday?.syncedWithServer
    ? Math.max(dailyToday.streak.bestStreak, dailyProgress.bestStreak)
    : dailyProgress.bestStreak;

  const launchDailyBoard = () => {
    setDailyModalOpen(false);
    confirmStartIfActiveSave(() => {
      const board = generateDailyBoardForDate(todayKey, activeDailyGridSize);
      startNewGame({
        gridSize: activeDailyGridSize,
        mode: 'daily',
        title: activeDailyDisplayTitle,
        imageUri: activeDailyImageUri,
        initialBoard: board,
        dailyDateKey: todayKey,
        dailyPuzzleId: activeDailyPuzzleId,
        sponsorId: dailyToday?.puzzle.sponsorId ?? null,
      });
      setActivePuzzleMeta(activeDailyDisplayTitle, false);
      navigate('game');
    });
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

      {expiredPushBanner ? (
        <View style={styles.expiredNotice} testID="expired-push-banner" role="alert">
          <Ionicons name="time-outline" size={16} color="#5EEAD4" />
          <Text style={styles.expiredNoticeText}>{expiredPushBanner}</Text>
          <Pressable
            onPress={clearExpiredPushBanner}
            accessibilityRole="button"
            accessibilityLabel="Dismiss notice"
            hitSlop={6}
          >
            <Ionicons name="close" size={16} color={COLORS.textSecondary} />
          </Pressable>
        </View>
      ) : null}

      <LiveRacesPill
        screen="boards"
        onOpenBoardRoom={() => scrollRef.current?.scrollTo({ y: 120, animated: !reducedMotion })}
      />

      {/* Server-backed Daily Puzzle Card (replaces v1 Daily in Boards) */}
      <HomeDailyPuzzleCard
        dailyToday={dailyToday}
        dailyProgress={dailyProgress}
        serverOffsetMs={dailyServerOffsetMs}
        onPressPlay={launchDailyBoard}
        onPressSolvedCard={() => setDailyModalOpen(true)}
        onPressLeaderboard={() => setDailyLeaderboardOpen(true)}
      />

      {/* Board Room: Open Live Races (hidden automatically if Kill Switch is off) */}
      <BoardRoomSection
        visible={isBoardsVisible}
        onPracticeSolo={handlePlaySelectedClassic}
      />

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
        summary={solvedTodayCompletion}
        currentStreak={activeDailyCurrentStreak}
        bestStreak={activeDailyBestStreak}
        onReplay={launchDailyBoard}
        onClose={() => setDailyModalOpen(false)}
      />

      <DailyLeaderboardModal
        visible={dailyLeaderboardOpen}
        dateKey={todayKey}
        puzzleTitle={activeDailyTitle}
        reportTarget={dailyReportTarget}
        onClose={() => setDailyLeaderboardOpen(false)}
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
  pressedScale: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
  expiredNotice: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#132627',
    borderWidth: 1.5,
    borderColor: '#2A6B6A',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  expiredNoticeText: {
    flex: 1,
    color: '#CCFBF1',
    fontSize: 13,
    fontWeight: '700',
  },
});
