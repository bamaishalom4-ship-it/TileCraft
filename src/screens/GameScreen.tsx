import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PuzzleBoard } from '../components/PuzzleBoard';
import { CoinBadge } from '../components/CoinBadge';
import { MadeByKuboFooter } from '../components/MadeByKuboFooter';
import { ReportPuzzleSheet } from '../components/ReportPuzzleSheet';
import type { MarketplacePuzzle, PuzzleCategory } from '../types/marketplace';
import {
  resolveActiveServerRunId,
  usePuzzleStore,
} from '../store/usePuzzleStore';
import { HINT_COIN_COST, useAppStore } from '../store/useAppStore';
import { showAppDialog } from '../store/useDialogStore';
import {
  countCorrectTiles,
  getAdjacentMovableIndices,
} from '../engine/puzzleEngine';
import { evaluateWinPerformance } from '../utils/imageCropUtils';
import { formatElapsedTime, usePuzzleTimer } from '../hooks/usePuzzleTimer';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

/**
 * Active Puzzle Gameplay Screen — Arcade Graphite refinement:
 * - Neutral #191A1C canvas & #26282B HUD panels so Classic cream tiles, tray skins,
 *   and uploaded photos remain the clear focal point
 * - Shuffle styled as a neutral secondary action so it doesn't compete with the board or Hint
 * - Target preview modal frames the unfiltered photo with a thin neutral outline
 * - Preserves tutorial banner, free intro hint, keyboard arrows, and Escape modal handling
 */
export const GameScreen: React.FC = () => {
  usePuzzleTimer();
  const [peekVisible, setPeekVisible] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const winTriggeredRunRef = useRef<string | null>(null);
  const peekOpenerRef = useRef<HTMLElement | null>(null);

  const runId = usePuzzleStore((s) => s.runId);
  const mode = usePuzzleStore((s) => s.mode);
  const dailyDateKey = usePuzzleStore((s) => s.dailyDateKey);
  const dailyPuzzleId = usePuzzleStore((s) => s.dailyPuzzleId);
  const runSponsorId = usePuzzleStore((s) => s.runSponsorId);
  const gridSize = usePuzzleStore((s) => s.gridSize);
  const board = usePuzzleStore((s) => s.board);
  const moves = usePuzzleStore((s) => s.moves);
  const elapsedSeconds = usePuzzleStore((s) => s.elapsedSeconds);
  const status = usePuzzleStore((s) => s.status);
  const imageUri = usePuzzleStore((s) => s.imageUri);
  const showTileNumbers = usePuzzleStore((s) => s.showTileNumbers);
  const shuffle = usePuzzleStore((s) => s.shuffle);
  const requestHint = usePuzzleStore((s) => s.requestHint);
  const toggleTileNumbers = usePuzzleStore((s) => s.toggleTileNumbers);
  const persistSnapshot = usePuzzleStore((s) => s.persistSnapshot);
  const ensureServerRunStarted = usePuzzleStore((s) => s.ensureServerRunStarted);

  // Ensure initial solo board also has a server-side puzzle run registered (Audit F1)
  useEffect(() => {
    if (mode !== 'daily' && status === 'idle' && moves === 0) {
      ensureServerRunStarted();
    }
  }, [mode, status, moves, ensureServerRunStarted]);

  const economyHydrated = useAppStore((s) => s.economyHydrated);
  const coins = useAppStore((s) => s.coins);
  const activePuzzleTitle = useAppStore((s) => s.activePuzzleTitle);
  const isCustomPuzzle = useAppStore((s) => s.isCustomPuzzle);
  const dailyToday = useAppStore((s) => s.dailyToday);
  const hasCompletedFirstNumberedGame = useAppStore(
    (s) => s.hasCompletedFirstNumberedGame
  );
  const freeIntroHintUsed = useAppStore((s) => s.freeIntroHintUsed);

  const navigate = useAppStore((s) => s.navigate);
  const returnToOriginTab = useAppStore((s) => s.returnToOriginTab);
  const spendHintCoins = useAppStore((s) => s.spendHintCoins);
  const consumeFreeIntroHint = useAppStore((s) => s.consumeFreeIntroHint);
  const recordWin = useAppStore((s) => s.recordWin);

  // Escape dismissal & focus restoration for Peek Target modal
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (peekVisible) {
      peekOpenerRef.current = document.activeElement as HTMLElement | null;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setPeekVisible(false);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    } else if (peekOpenerRef.current) {
      const el = peekOpenerRef.current;
      peekOpenerRef.current = null;
      if (typeof el.focus === 'function' && document.contains(el)) {
        setTimeout(() => el.focus(), 0);
      }
    }
  }, [peekVisible]);

  // Transition to Win Screen once per unique runId when solved
  useEffect(() => {
    if (status === 'solved' && winTriggeredRunRef.current !== runId) {
      winTriggeredRunRef.current = runId;
      const { stars, coinsEarned } = evaluateWinPerformance(
        gridSize,
        moves,
        elapsedSeconds
      );

      const timer = setTimeout(() => {
        void (async () => {
          const authoritativeRunId =
            mode === 'daily' ? runId : await resolveActiveServerRunId(runId);
          await recordWin({
            runId: authoritativeRunId,
            puzzleTitle: activePuzzleTitle,
            gridSize,
            moves,
            elapsedSeconds,
            stars,
            coinsEarned,
            imageUri,
            isCustomPuzzle,
            isDailyPuzzle: mode === 'daily',
            dailyDateKey: mode === 'daily' ? dailyDateKey : null,
            dailyPuzzleId:
              mode === 'daily'
                ? dailyPuzzleId ?? dailyToday?.puzzle.puzzleId ?? null
                : null,
            sponsorId: runSponsorId,
          });
        })();
      }, 380);

      return () => clearTimeout(timer);
    }
  }, [
    status,
    runId,
    mode,
    dailyDateKey,
    dailyPuzzleId,
    dailyToday?.puzzle.puzzleId,
    runSponsorId,
    gridSize,
    moves,
    elapsedSeconds,
    activePuzzleTitle,
    imageUri,
    isCustomPuzzle,
    recordWin,
  ]);

  const showFirstTimeGuide =
    !hasCompletedFirstNumberedGame && mode === 'classic' && !imageUri;

  // Highlight one legal move on move 0 for first-time numbered puzzle players
  const introSuggestedIndex = useMemo(() => {
    if (!showFirstTimeGuide || moves > 0 || status === 'solved') return null;
    const legal = getAdjacentMovableIndices(board, gridSize);
    return legal.length > 0 ? legal[0] : null;
  }, [showFirstTimeGuide, moves, status, board, gridSize]);

  const isFreeIntroHintAvailable = !freeIntroHintUsed;

  const handleBackToMenu = async () => {
    await persistSnapshot();
    returnToOriginTab();
  };

  const handleUseHint = async () => {
    if (status === 'solved') return;

    if (isFreeIntroHintAvailable) {
      await consumeFreeIntroHint();
      requestHint();
      return;
    }

    const paid = await spendHintCoins();
    if (!paid) {
      showAppDialog({
        title: 'Not Enough Coins',
        message: `Hints cost ${HINT_COIN_COST} coins. Visit the Shop to claim your daily reward or earn more coins!`,
        actions: [
          { label: 'Cancel', style: 'cancel' },
          {
            label: 'Open Shop',
            style: 'primary',
            onPress: () => {
              persistSnapshot().catch(() => {});
              navigate('shop');
            },
          },
        ],
      });
      return;
    }

    requestHint();
  };

  const handleShufflePress = () => {
    if (moves > 0 && status === 'playing') {
      const isDaily = mode === 'daily';
      showAppDialog({
        title: isDaily ? 'Reset Daily Board?' : 'Shuffle Board?',
        message: isDaily
          ? `You have made ${moves} ${moves === 1 ? 'move' : 'moves'} in ${formatElapsedTime(elapsedSeconds)}. Resetting returns to today's starting daily layout.`
          : `You have made ${moves} ${moves === 1 ? 'move' : 'moves'} in ${formatElapsedTime(elapsedSeconds)}. Shuffling will reset this puzzle and discard your current progress.`,
        actions: [
          { label: 'Keep Playing', style: 'cancel' },
          {
            label: isDaily ? 'Reset' : 'Shuffle',
            style: 'destructive',
            onPress: () => shuffle(),
          },
        ],
      });
      return;
    }

    shuffle();
  };

  const totalTiles = gridSize * gridSize - 1;
  const correctTiles = countCorrectTiles(board);

  return (
    <View style={styles.screen}>
      {/* Top Navigation Bar */}
      <View style={styles.navBar}>
        <Pressable
          onPress={handleBackToMenu}
          style={styles.iconBtn}
          accessibilityRole="button"
          accessibilityLabel="Back to Home"
        >
          <Ionicons name="chevron-back" size={20} color={COLORS.textPrimary} />
        </Pressable>

        <View style={styles.titleCenter}>
          <Text style={styles.puzzleTitle} numberOfLines={1}>
            {activePuzzleTitle.toUpperCase()}
          </Text>
          <Text style={styles.gridBadgeText}>
            {mode === 'daily'
              ? `DAILY · ${gridSize}×${gridSize}`
              : `${gridSize}×${gridSize} ${imageUri ? 'PHOTO' : 'CLASSIC'}`}
          </Text>
        </View>

        <CoinBadge
          coins={coins}
          loading={!economyHydrated}
          onPress={() => {
            persistSnapshot().catch(() => {});
            navigate('shop');
          }}
        />
      </View>

      {/* First-Time Numbered Puzzle Goal Guide (readable sans-serif) */}
      {showFirstTimeGuide ? (
        <View style={styles.guideBanner}>
          <View
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            <Ionicons name="sparkles" size={16} color={PALETTE.arcadeOrange} />
          </View>
          <Text style={styles.guideText}>
            Tap a tile next to the gap. Put the numbers in order, with the gap at the bottom right.
          </Text>
        </View>
      ) : null}

      {/* Neutral Arcade Graphite Stats Strip */}
      <View style={styles.statsRow}>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>MOVES</Text>
          <Text style={styles.statValue} testID="moves-value">
            {moves}
          </Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>TIME</Text>
          <Text style={styles.statValue} testID="time-value">
            {formatElapsedTime(elapsedSeconds)}
          </Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>PLACED</Text>
          <Text style={styles.statValue}>
            {correctTiles}/{totalTiles}
          </Text>
        </View>
      </View>

      {/* Core Animated Sliding Board */}
      <PuzzleBoard
        introSuggestedIndex={introSuggestedIndex}
        isOverlayOpen={peekVisible}
      />

      {/* Bottom Gameplay Controls */}
      <View style={styles.controlsWrap}>
        {imageUri ? (
          <View style={styles.photoToolsRow}>
            <Pressable
              onPress={() => setPeekVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="Peek at target image"
              style={({ pressed }) => [
                styles.toolChip,
                pressed && styles.pressedBtn,
              ]}
            >
              <View
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <Ionicons
                  name="eye-outline"
                  size={16}
                  color={COLORS.textSecondary}
                />
              </View>
              <Text style={styles.toolChipText}>PEEK TARGET</Text>
            </Pressable>

            <Pressable
              onPress={toggleTileNumbers}
              accessibilityRole="button"
              accessibilityLabel={`Tile numbers overlay, currently ${showTileNumbers ? 'on' : 'off'}`}
              accessibilityState={{ selected: showTileNumbers }}
              style={({ pressed }) => [
                styles.toolChip,
                pressed && styles.pressedBtn,
              ]}
            >
              <View
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <Ionicons
                  name={showTileNumbers ? 'pricetag' : 'pricetag-outline'}
                  size={15}
                  color={
                    showTileNumbers
                      ? PALETTE.arcadeOrange
                      : COLORS.textSecondary
                  }
                />
              </View>
              <Text style={styles.toolChipText}>
                NUMBERS: {showTileNumbers ? 'ON' : 'OFF'}
              </Text>
            </Pressable>

            {mode === 'daily' && (dailyPuzzleId || dailyToday?.puzzle.puzzleId) ? (
              <Pressable
                testID="game-daily-report-btn"
                onPress={() => setReportOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Report daily puzzle picture"
                style={({ pressed }) => [
                  styles.reportChip,
                  pressed && styles.pressedBtn,
                ]}
              >
                <Ionicons name="flag-outline" size={15} color={COLORS.textSecondary} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.actionsRow}>
          <Pressable
            onPress={handleUseHint}
            disabled={status === 'solved'}
            accessibilityRole="button"
            accessibilityLabel={
              isFreeIntroHintAvailable
                ? `Use free introductory hint. Normally ${HINT_COIN_COST} coins`
                : `Use hint for ${HINT_COIN_COST} coins`
            }
            accessibilityState={{ disabled: status === 'solved' }}
            style={({ pressed }) => [
              styles.actionBtn,
              styles.hintBtn,
              status === 'solved' && styles.disabledBtn,
              pressed && styles.pressedBtn,
            ]}
          >
            <View style={styles.hintRow}>
              <View
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <Ionicons name="bulb" size={16} color={PALETTE.arcadeOrange} />
              </View>
              <Text style={styles.hintBtnText}>
                {isFreeIntroHintAvailable ? 'FREE HINT' : 'HINT'}
              </Text>
            </View>
            <Text style={styles.hintCostText}>
              {isFreeIntroHintAvailable
                ? `1st free (then ${HINT_COIN_COST} ¢)`
                : `${HINT_COIN_COST} ¢`}
            </Text>
          </Pressable>

          {/* Neutral secondary Shuffle / Reset button so it never competes with the board or Hint */}
          <Pressable
            onPress={handleShufflePress}
            accessibilityRole="button"
            accessibilityLabel={mode === 'daily' ? 'Reset daily board' : 'Shuffle board'}
            style={({ pressed }) => [
              styles.actionBtn,
              styles.shuffleBtn,
              pressed && styles.pressedBtn,
            ]}
          >
            <View
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <Ionicons
                name={mode === 'daily' ? 'refresh' : 'shuffle'}
                size={18}
                color={COLORS.textPrimary}
              />
            </View>
            <Text style={styles.shuffleBtnText}>
              {mode === 'daily' ? 'RESET' : 'SHUFFLE'}
            </Text>
          </Pressable>
        </View>

        <MadeByKuboFooter variant="compact" />
      </View>

      {/* Neutral Arcade Graphite Reference Target Image Peek Modal */}
      <Modal
        visible={peekVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPeekVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setPeekVisible(false)}
          accessibilityViewIsModal
          accessibilityLabel="Close target image preview"
        >
          <View style={styles.peekCard}>
            <Text style={styles.peekTitle}>TARGET IMAGE</Text>
            {imageUri ? (
              <View style={styles.peekImageFrame}>
                <Image source={{ uri: imageUri }} style={styles.peekImage} />
              </View>
            ) : null}
            <Text style={styles.peekHint}>
              Tap anywhere or press Esc to return
            </Text>
          </View>
        </Pressable>
      </Modal>

      <ReportPuzzleSheet
        puzzle={
          reportOpen && (dailyPuzzleId || dailyToday?.puzzle.puzzleId)
            ? ({
                id: (dailyPuzzleId || dailyToday?.puzzle.puzzleId)!,
                authorId: 'daily',
                authorName: dailyToday?.puzzle.authorName ?? 'Community',
                title: dailyToday?.puzzle.title ?? activePuzzleTitle,
                category: (dailyToday?.puzzle.category as PuzzleCategory) ?? 'Other',
                imageUrl: imageUri ?? '',
                storagePath: '',
                recommendedGridSize: gridSize,
                coinPrice: 0,
                downloadCount: 0,
                flagCount: 0,
                moderationStatus: 'approved',
                createdAt: new Date().toISOString(),
              } as MarketplacePuzzle)
            : null
        }
        onClose={() => setReportOpen(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    backgroundColor: COLORS.background,
  },
  navBar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleCenter: {
    flex: 1,
    alignItems: 'center',
  },
  puzzleTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 19,
    letterSpacing: 0.8,
  },
  gridBadgeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.8,
  },
  guideBanner: {
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: PALETTE.cream,
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderWidth: 2,
    borderColor: PALETTE.ink,
  },
  guideText: {
    flex: 1,
    color: PALETTE.ink,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  statsRow: {
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    gap: 8,
  },
  statCard: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  statLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.8,
  },
  statValue: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '900',
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  controlsWrap: {
    width: '100%',
    maxWidth: 420,
    gap: 8,
  },
  photoToolsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  toolChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  toolChipText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
    letterSpacing: 0.6,
  },
  reportChip: {
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    height: 50,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: PALETTE.arcadeOrange,
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  hintBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 17,
    letterSpacing: 0.8,
  },
  hintCostText: {
    color: COLORS.textSecondary,
    fontSize: 10,
    fontWeight: '700',
  },
  shuffleBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    flexDirection: 'row',
    gap: 7,
  },
  shuffleBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 17,
    letterSpacing: 0.9,
  },
  disabledBtn: {
    opacity: 0.45,
  },
  pressedBtn: {
    transform: [{ scale: 0.97 }],
    opacity: 0.9,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(12, 13, 15, 0.86)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  peekCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    padding: 16,
    alignItems: 'center',
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  peekTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 1,
  },
  peekImageFrame: {
    borderRadius: 6,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
  },
  peekImage: {
    width: 280,
    height: 280,
  },
  peekHint: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
});
