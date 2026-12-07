import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  BLANK_TILE,
  type Board,
  type HintRecommendation,
  type MoveDirection,
} from '../types/puzzle';
import {
  canSlideTile,
  countCorrectTiles,
  indexToPosition,
  isSolved,
  positionToIndex,
  slideTile,
} from '../engine/puzzleEngine';
import { getNextHint } from '../engine/hintSolver';
import {
  formatDuelTime,
  generateSeededDuelBoard,
} from '../engine/seededDuel';
import {
  getOpponentPlayer,
  useOnlineDuelStore,
} from '../store/useOnlineDuelStore';
import { useAppStore } from '../store/useAppStore';
import { showAppDialog } from '../store/useDialogStore';
import { subscribeDuelSession } from '../services/onlineDuelService';
import { PuzzleTile } from '../components/PuzzleTile';
import { SponsorBadgeBar } from '../components/SponsorBadgeBar';
import { TrophyOverlay } from '../components/TrophyOverlay';
import { useSponsorsStore } from '../store/useSponsorsStore';
import { findActiveSponsorById } from '../utils/sponsorUtils';
import { COLORS, FONTS, PALETTE, PHOTO_GRAPHITE_TRAY } from '../theme/tokens';

const FRAME_PADDING = 10;
const CAVITY_PADDING = 5;
const PHOTO_TILE_GAP = 4;
const TROPHY_AUTO_ADVANCE_MS = 4000;

const ARROW_KEY_TO_DIRECTION: Record<string, MoveDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

/**
 * Competitive Head-to-Head Single-Size Photo Race Screen.
 * - Completely isolated from solo usePuzzleStore.
 * - Both players get the exact same server-seeded solvable board at the chosen size (3/4/5).
 * - Slim top progress bar: "You" on left, friend's nickname on right, showing tiles placed
 *   correctly (e.g. 5/8) without ever revealing the opponent's board.
 * - First player to finish wins; board freezes on BOTH screens and TrophyOverlay pops up
 *   simultaneously for ~4 seconds before advancing to the side-by-side Result Card.
 * - Fits 375×667 without scrolling and centers on desktop.
 */
export const OnlinePlayScreen: React.FC = () => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const session = useOnlineDuelStore((s) => s.session);
  const localPhotoUri = useOnlineDuelStore((s) => s.localPhotoUri);
  const serverOffsetMs = useOnlineDuelStore((s) => s.serverOffsetMs);
  const liveAnnouncement = useOnlineDuelStore((s) => s.liveAnnouncement);
  const lastRacePersonalBest = useOnlineDuelStore((s) => s.lastRacePersonalBest);
  const lastError = useOnlineDuelStore((s) => s.lastError);
  const refreshSession = useOnlineDuelStore((s) => s.refreshSession);
  const pushProgress = useOnlineDuelStore((s) => s.pushProgress);
  const submitFinish = useOnlineDuelStore((s) => s.submitFinish);
  const leaveDuel = useOnlineDuelStore((s) => s.leaveDuel);

  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);
  const sponsors = useSponsorsStore((s) => s.sponsors);
  const loadSponsors = useSponsorsStore((s) => s.loadSponsors);

  useEffect(() => {
    loadSponsors().catch(() => {});
  }, [loadSponsors]);

  const gridSize = session?.gridSize ?? 3;
  const raceNumber = session?.race.raceNumber ?? 1;
  const raceSeed = session?.race.seed ?? 1;
  const totalTiles = gridSize * gridSize - 1;

  const [board, setBoard] = useState<Board>(() =>
    generateSeededDuelBoard(gridSize, raceSeed)
  );
  const [moves, setMoves] = useState(0);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [activeHint, setActiveHint] = useState<HintRecommendation | null>(null);
  const [showNumbers, setShowNumbers] = useState(true);
  const [peekVisible, setPeekVisible] = useState(false);
  const [boardFocused, setBoardFocused] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const boardDomRef = useRef<View | null>(null);
  const initializedRaceKeyRef = useRef<string>('');
  const finishSubmittedRef = useRef<string>('');
  const lastReportedCorrectRef = useRef<number>(-1);
  const moveHistoryRef = useRef<number[]>([]);
  const trophyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isRaceFrozen = Boolean(session?.race.winnerRole) || session?.status === 'ended';

  // Reset board cleanly whenever a new session or Play Again race starts
  useEffect(() => {
    if (!session) return;
    const key = `${session.id}:r${raceNumber}:${raceSeed}`;
    if (initializedRaceKeyRef.current === key) return;
    initializedRaceKeyRef.current = key;
    finishSubmittedRef.current = '';
    moveHistoryRef.current = [];
    const freshBoard = generateSeededDuelBoard(gridSize, raceSeed);
    setBoard(freshBoard);
    setMoves(0);
    setHintsUsed(0);
    setActiveHint(null);
    setSubmitError(null);
    const initialCorrect = countCorrectTiles(freshBoard);
    lastReportedCorrectRef.current = initialCorrect;
    pushProgress({
      raceNumber,
      tilesCorrect: initialCorrect,
      moves: 0,
      hintsUsed: 0,
    }).catch(() => {});
  }, [session, gridSize, raceNumber, raceSeed, pushProgress]);

  // Fast live polling + Realtime subscription during active race so Trophy pops instantaneously on both screens
  useEffect(() => {
    if (!session?.id) return;
    return subscribeDuelSession(
      session.id,
      () => {
        refreshSession().catch(() => {});
      },
      500
    );
  }, [session?.id, refreshSession]);

  // Race clock anchored to server playStartsAt (freezes at winning time when race finishes)
  useEffect(() => {
    if (!session) return;
    if (session.race.winnerRole) {
      if (session.race.winningTimeMs !== null) {
        setElapsedMs(session.race.winningTimeMs);
      }
      return;
    }
    const startMs = session.race.playStartsAt
      ? new Date(session.race.playStartsAt).getTime()
      : Date.now() + serverOffsetMs;

    const tick = () => {
      const nowServer = Date.now() + serverOffsetMs;
      setElapsedMs(Math.max(0, nowServer - startMs));
    };
    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [session, serverOffsetMs]);

  // Auto-advance from simultaneous Trophy Overlay to Result Card after ~4 seconds
  useEffect(() => {
    if (!session?.race.winnerRole) {
      if (trophyTimerRef.current) {
        clearTimeout(trophyTimerRef.current);
        trophyTimerRef.current = null;
      }
      return;
    }
    trophyTimerRef.current = setTimeout(() => {
      navigate('online-results');
    }, TROPHY_AUTO_ADVANCE_MS);

    return () => {
      if (trophyTimerRef.current) {
        clearTimeout(trophyTimerRef.current);
        trophyTimerRef.current = null;
      }
    };
  }, [session?.race.winnerRole, session?.race.raceNumber, navigate]);

  const handleGoToResultsNow = useCallback(() => {
    if (trophyTimerRef.current) {
      clearTimeout(trophyTimerRef.current);
      trophyTimerRef.current = null;
    }
    navigate('online-results');
  }, [navigate]);

  // Submit solved board to server for authoritative first-to-finish winner resolution
  const handleBoardSolved = useCallback(
    async (solvedBoard: Board, totalMoves: number, totalHints: number) => {
      if (!session) return;
      const key = `${session.id}:r${raceNumber}`;
      if (finishSubmittedRef.current === key) return;
      finishSubmittedRef.current = key;
      setSubmitting(true);
      setSubmitError(null);

      const startMs = session.race.playStartsAt
        ? new Date(session.race.playStartsAt).getTime()
        : Date.now() + serverOffsetMs;
      const clientElapsed = Math.max(100, Date.now() + serverOffsetMs - startMs);

      const res = await submitFinish({
        raceNumber,
        moves: Math.max(1, totalMoves),
        hintsUsed: totalHints,
        finalBoard: solvedBoard,
        moveHistory: [...moveHistoryRef.current],
        clientElapsedMs: clientElapsed,
      });

      setSubmitting(false);
      if (!res.ok) {
        finishSubmittedRef.current = '';
        setSubmitError(res.message ?? 'Could not verify finish. Tap retry.');
      }
    },
    [session, raceNumber, serverOffsetMs, submitFinish]
  );

  const applySlide = useCallback(
    (tileIndex: number) => {
      if (isRaceFrozen || submitting || !session) return;
      const result = slideTile(board, tileIndex, gridSize);
      if (!result.moved) return;

      moveHistoryRef.current.push(tileIndex);
      const nextMoves = moves + 1;
      const nextCorrect = countCorrectTiles(result.board);
      setBoard(result.board);
      setMoves(nextMoves);
      setActiveHint(null);

      if (soundEnabled && Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }

      if (isSolved(result.board)) {
        handleBoardSolved(result.board, nextMoves, hintsUsed).catch(() => {});
        return;
      }

      if (nextCorrect !== lastReportedCorrectRef.current || nextMoves % 4 === 0) {
        lastReportedCorrectRef.current = nextCorrect;
        pushProgress({
          raceNumber,
          tilesCorrect: nextCorrect,
          moves: nextMoves,
          hintsUsed,
        }).catch(() => {});
      }
    },
    [
      isRaceFrozen,
      submitting,
      session,
      board,
      gridSize,
      moves,
      hintsUsed,
      soundEnabled,
      raceNumber,
      pushProgress,
      handleBoardSolved,
    ]
  );

  const slideByDirection = useCallback(
    (direction: MoveDirection) => {
      if (isRaceFrozen) return;
      const blankIdx = board.indexOf(BLANK_TILE);
      if (blankIdx < 0) return;
      const { row, col } = indexToPosition(blankIdx, gridSize);
      let sourceRow = row;
      let sourceCol = col;
      if (direction === 'up') sourceRow = row + 1;
      else if (direction === 'down') sourceRow = row - 1;
      else if (direction === 'left') sourceCol = col + 1;
      else if (direction === 'right') sourceCol = col - 1;

      if (
        sourceRow < 0 ||
        sourceRow >= gridSize ||
        sourceCol < 0 ||
        sourceCol >= gridSize
      ) {
        return;
      }
      applySlide(positionToIndex(sourceRow, sourceCol, gridSize));
    },
    [board, gridSize, isRaceFrozen, applySlide]
  );

  // Scoped Arrow-key play on web when board has focus
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const node = boardDomRef.current as unknown as HTMLElement | null;
    if (!node) return;
    node.tabIndex = 0;
    node.setAttribute('role', 'region');
    node.setAttribute(
      'aria-label',
      `Online race ${gridSize} by ${gridSize} board. Press Arrow keys or click tiles to slide.`
    );

    const onKeyDown = (event: KeyboardEvent) => {
      if (peekVisible || isRaceFrozen) return;
      const dir = ARROW_KEY_TO_DIRECTION[event.key];
      if (!dir) return;
      const activeEl = document.activeElement as HTMLElement | null;
      if (!activeEl || !node.contains(activeEl)) return;
      event.preventDefault();
      slideByDirection(dir);
    };
    const onFocusIn = () => setBoardFocused(true);
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (!next || !node.contains(next)) setBoardFocused(false);
    };

    node.addEventListener('keydown', onKeyDown);
    node.addEventListener('focusin', onFocusIn);
    node.addEventListener('focusout', onFocusOut);
    return () => {
      node.removeEventListener('keydown', onKeyDown);
      node.removeEventListener('focusin', onFocusIn);
      node.removeEventListener('focusout', onFocusOut);
    };
  }, [gridSize, slideByDirection, peekVisible, isRaceFrozen]);

  // Escape closes Peek modal
  useEffect(() => {
    if (!peekVisible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPeekVisible(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [peekVisible]);

  const handleRequestFreeHint = () => {
    if (isRaceFrozen || submitting || isSolved(board)) return;
    const rec = getNextHint(board, gridSize);
    if (!rec) return;
    const nextHints = hintsUsed + 1;
    setActiveHint(rec);
    setHintsUsed(nextHints);
    pushProgress({
      raceNumber,
      tilesCorrect: countCorrectTiles(board),
      moves,
      hintsUsed: nextHints,
    }).catch(() => {});
  };

  const handleLeavePress = () => {
    showAppDialog({
      title: 'Leave Race?',
      message:
        'You can rejoin with the same code for 10 minutes. If you stay away for more than 30 seconds mid-race, your friend wins this race.',
      actions: [
        { label: 'Keep Playing', style: 'cancel' },
        {
          label: 'Leave Race',
          style: 'destructive',
          onPress: () => {
            leaveDuel('drop').then(() => selectTab('more'));
          },
        },
      ],
    });
  };

  const { tileEntries, blankIndex } = useMemo(() => {
    const entries: Array<{ value: number; index: number }> = [];
    let gapIdx = -1;
    for (let i = 0; i < board.length; i++) {
      if (board[i] === BLANK_TILE) gapIdx = i;
      else entries.push({ value: board[i], index: i });
    }
    entries.sort((a, b) => a.value - b.value);
    return { tileEntries: entries, blankIndex: gapIdx };
  }, [board]);

  if (!session) {
    return null;
  }

  const opp = getOpponentPlayer(session);
  const myCorrectNow = countCorrectTiles(board);
  const oppCorrectNow = opp.tilesCorrect;
  const myPct = Math.round((myCorrectNow / totalTiles) * 100);
  const oppPct = Math.round((oppCorrectNow / totalTiles) * 100);

  const photoUri = localPhotoUri ?? session.photoUrl;
  const photoSponsor = findActiveSponsorById(sponsors, session.communitySponsorId);
  const outerBoardSize = Math.min(
    screenWidth - 28,
    Math.max(232, screenHeight - (photoSponsor ? 310 : 266)),
    388
  );
  const cavitySize = outerBoardSize - FRAME_PADDING * 2;
  const innerPlayfieldSize = cavitySize - CAVITY_PADDING * 2;
  const cellSize = innerPlayfieldSize / gridSize;
  const blankPos =
    blankIndex >= 0 ? indexToPosition(blankIndex, gridSize) : null;

  const isWinner = session.race.winnerRole === session.myRole;
  const winnerName =
    session.race.winnerRole === 'host'
      ? session.host.name
      : session.race.winnerRole === 'guest'
      ? session.guest.name
      : '';

  return (
    <View style={styles.root} testID="online-play-screen">
      {/* Screen-reader live region */}
      <View
        role="status"
        aria-live="polite"
        accessibilityLiveRegion="polite"
        style={styles.srOnly}
      >
        <Text>{liveAnnouncement}</Text>
      </View>

      {/* Slim Top Live Progress Bar: You (left) vs Friend (right) — tiles placed only */}
      <View style={styles.progressBar} testID="online-progress-bar">
        <View style={styles.progressCol}>
          <View style={styles.progressLabelRow}>
            <Text style={styles.progressName} numberOfLines={1}>
              YOU
            </Text>
            <Text style={styles.progressCount} testID="online-my-progress">
              {myCorrectNow}/{totalTiles}
            </Text>
          </View>
          <View style={styles.meterTrack}>
            <View
              style={[
                styles.meterFillMe,
                { width: `${Math.min(100, myPct)}%` },
              ]}
            />
          </View>
        </View>

        <View style={styles.clockCenter}>
          <Text style={styles.clockGrid}>
            {gridSize}×{gridSize}
          </Text>
          <Text style={styles.clockTime} testID="online-race-clock">
            {formatDuelTime(elapsedMs)}
          </Text>
        </View>

        <View style={styles.progressCol}>
          <View style={styles.progressLabelRow}>
            <Text style={styles.progressCount} testID="online-opp-progress">
              {opp.connected ? `${oppCorrectNow}/${totalTiles}` : 'Away'}
            </Text>
            <Text
              style={[styles.progressName, styles.textRight]}
              numberOfLines={1}
            >
              {opp.name}
            </Text>
          </View>
          <View style={styles.meterTrack}>
            <View
              style={[
                styles.meterFillOpp,
                { width: `${Math.min(100, oppPct)}%` },
              ]}
            />
          </View>
        </View>
      </View>

      {photoSponsor ? (
        <View style={{ width: '100%', maxWidth: 420 }}>
          <SponsorBadgeBar
            sponsor={photoSponsor}
            prefix="RACE PRESENTED BY"
            placement="race_room"
            compact
            testID="online-play-sponsor-bar"
          />
        </View>
      ) : null}

      {/* Main Board Area */}
      <View style={styles.boardWrap}>
        <View
          style={[styles.photoShell, boardFocused && styles.photoShellFocused]}
        >
          <View
            ref={boardDomRef}
            testID="online-puzzle-board"
            style={[
              styles.outerFrame,
              {
                width: outerBoardSize,
                height: outerBoardSize,
                backgroundColor: PHOTO_GRAPHITE_TRAY.frameOuter,
                borderColor: boardFocused
                  ? PALETTE.arcadeOrange
                  : PHOTO_GRAPHITE_TRAY.cavityBorder,
              },
            ]}
          >
            <View
              style={[
                styles.cavity,
                {
                  width: cavitySize,
                  height: cavitySize,
                  backgroundColor: PHOTO_GRAPHITE_TRAY.cavityBg,
                  borderColor: PHOTO_GRAPHITE_TRAY.cavityBorder,
                },
              ]}
            >
              <View
                style={{
                  width: innerPlayfieldSize,
                  height: innerPlayfieldSize,
                  position: 'relative',
                }}
              >
                {blankPos ? (
                  <View
                    pointerEvents="none"
                    style={[
                      styles.emptySlotWell,
                      {
                        left: blankPos.col * cellSize + PHOTO_TILE_GAP / 2,
                        top: blankPos.row * cellSize + PHOTO_TILE_GAP / 2,
                        width: cellSize - PHOTO_TILE_GAP,
                        height: cellSize - PHOTO_TILE_GAP,
                      },
                    ]}
                  />
                ) : null}

                {tileEntries.map(({ value, index }) => (
                  <PuzzleTile
                    key={`r${raceNumber}-${gridSize}-${value}`}
                    tileValue={value}
                    currentIndex={index}
                    gridSize={gridSize}
                    cellSize={cellSize}
                    tileGap={PHOTO_TILE_GAP}
                    boardInnerSize={innerPlayfieldSize}
                    isMovable={!isRaceFrozen && canSlideTile(board, index, gridSize)}
                    isHinted={activeHint?.tileValue === value}
                    isIntroSuggested={false}
                    hintDirection={
                      activeHint?.tileValue === value ? activeHint.direction : null
                    }
                    isSolvedBoard={isRaceFrozen || isSolved(board)}
                    imageUri={photoUri}
                    showTileNumbers={showNumbers}
                    onPress={applySlide}
                  />
                ))}
              </View>
            </View>
          </View>
        </View>

        {submitError || lastError ? (
          <View style={styles.errorBanner} role="alert">
            <Text style={styles.errorText}>
              {submitError ?? lastError?.message}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Bottom Compact Controls Row */}
      <View style={styles.controlsRow}>
        <Pressable
          testID="online-hint-btn"
          onPress={handleRequestFreeHint}
          disabled={isRaceFrozen || submitting}
          accessibilityRole="button"
          accessibilityLabel="Use free hint"
          style={({ pressed }) => [styles.controlBtn, pressed && styles.pressed]}
        >
          <Ionicons name="bulb-outline" size={16} color={PALETTE.arcadeOrange} />
          <Text style={styles.controlText}>
            HINT{hintsUsed > 0 ? ` (${hintsUsed})` : ''}
          </Text>
        </Pressable>

        <Pressable
          testID="online-peek-btn"
          onPress={() => setPeekVisible(true)}
          accessibilityRole="button"
          accessibilityLabel="Peek target photo"
          style={({ pressed }) => [styles.controlBtn, pressed && styles.pressed]}
        >
          <Ionicons name="eye-outline" size={16} color={COLORS.textPrimary} />
          <Text style={styles.controlText}>PEEK</Text>
        </Pressable>

        <Pressable
          testID="online-numbers-btn"
          onPress={() => setShowNumbers((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={`Tile numbers ${showNumbers ? 'on' : 'off'}`}
          style={({ pressed }) => [styles.controlBtn, pressed && styles.pressed]}
        >
          <Text style={styles.controlText}>
            {showNumbers ? '# ON' : '# OFF'}
          </Text>
        </Pressable>

        <Pressable
          testID="online-leave-btn"
          onPress={handleLeavePress}
          accessibilityRole="button"
          accessibilityLabel="Leave online race"
          style={({ pressed }) => [styles.leaveBtn, pressed && styles.pressed]}
        >
          <Text style={styles.leaveText}>LEAVE</Text>
        </Pressable>
      </View>

      {/* Simultaneous Trophy Moment on BOTH screens */}
      <TrophyOverlay
        visible={Boolean(session.race.winnerRole)}
        isWinner={isWinner}
        winnerName={winnerName}
        winningTimeMs={session.race.winningTimeMs}
        myTilesCorrect={myCorrectNow}
        totalTiles={totalTiles}
        winReason={session.race.winReason}
        isPersonalBest={lastRacePersonalBest}
        onContinue={handleGoToResultsNow}
      />

      {/* Peek Target Photo Modal */}
      <Modal
        visible={peekVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPeekVisible(false)}
      >
        <Pressable
          style={styles.overlayBackdrop}
          onPress={() => setPeekVisible(false)}
        >
          <View style={styles.peekCard}>
            <Text style={styles.peekTitle}>TARGET PHOTO</Text>
            {photoUri ? (
              <Image
                source={{ uri: photoUri }}
                style={styles.peekImage}
                resizeMode="cover"
              />
            ) : null}
            <Pressable
              onPress={() => setPeekVisible(false)}
              accessibilityRole="button"
              accessibilityLabel="Close target preview"
              style={styles.peekCloseBtn}
            >
              <Text style={styles.peekCloseText}>CLOSE</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    backgroundColor: COLORS.background,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 14,
    justifyContent: 'space-between',
    gap: 10,
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
  },
  progressBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 10,
  },
  progressCol: {
    flex: 1,
    gap: 5,
  },
  progressLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  progressName: {
    flex: 1,
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
  },
  textRight: {
    textAlign: 'right',
  },
  progressCount: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  meterTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    overflow: 'hidden',
  },
  meterFillMe: {
    height: '100%',
    backgroundColor: PALETTE.arcadeOrange,
  },
  meterFillOpp: {
    height: '100%',
    backgroundColor: PALETTE.cream,
  },
  clockCenter: {
    alignItems: 'center',
    minWidth: 68,
    gap: 1,
  },
  clockGrid: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  clockTime: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
    fontVariant: ['tabular-nums'],
  },
  boardWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  photoShell: {
    borderRadius: 12,
    padding: 1.5,
    backgroundColor: COLORS.border,
  },
  photoShellFocused: {
    backgroundColor: PALETTE.arcadeOrange,
  },
  outerFrame: {
    borderRadius: 10,
    padding: FRAME_PADDING,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cavity: {
    borderRadius: 8,
    padding: CAVITY_PADDING,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptySlotWell: {
    position: 'absolute',
    borderRadius: 6,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: '#7C8087',
    backgroundColor: '#141517',
  },
  errorBanner: {
    backgroundColor: '#2E1E1D',
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  errorText: {
    color: COLORS.textPrimary,
    fontSize: 12,
  },
  controlsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  controlBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
  },
  controlText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
  },
  leaveBtn: {
    minHeight: 46,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaveText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
  },
  overlayBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 11, 13, 0.84)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  peekCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
    alignItems: 'center',
    gap: 12,
  },
  peekTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
  },
  peekImage: {
    width: 240,
    height: 240,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.border,
  },
  peekCloseBtn: {
    width: '100%',
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peekCloseText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 16,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
