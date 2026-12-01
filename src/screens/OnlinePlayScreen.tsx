import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
  type GridSize,
  type HintRecommendation,
  type MoveDirection,
} from '../types/puzzle';
import {
  canSlideTile,
  indexToPosition,
  isSolved,
  positionToIndex,
  slideTile,
} from '../engine/puzzleEngine';
import { getNextHint } from '../engine/hintSolver';
import {
  formatDuelTime,
  generateSeededDuelBoard,
  getNextDuelGridSize,
} from '../engine/seededDuel';
import {
  getMyPlayer,
  getOpponentPlayer,
  useOnlineDuelStore,
} from '../store/useOnlineDuelStore';
import { useAppStore } from '../store/useAppStore';
import { showAppDialog } from '../store/useDialogStore';
import { subscribeDuelSession } from '../services/onlineDuelService';
import { PuzzleTile } from '../components/PuzzleTile';
import { COLORS, FONTS, PALETTE, PHOTO_GRAPHITE_TRAY } from '../theme/tokens';

const FRAME_PADDING = 10;
const CAVITY_PADDING = 5;
const PHOTO_TILE_GAP = 4;

const ARROW_KEY_TO_DIRECTION: Record<string, MoveDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

function formatOpponentStatus(
  opp: ReturnType<typeof getOpponentPlayer>
): string {
  if (!opp.connected && !opp.finished) return 'Left';
  if (opp.finished) return 'All done';
  const cur = opp.currentRound;
  if (cur === 3) return '3×3 playing';
  if (cur === 4) return '3×3 done · 4×4';
  if (cur === 5) return '4×4 done · 5×5';
  return 'Done';
}

/**
 * Competitive 3-Round Online Duel Gameplay Screen (3×3 → 4×4 → 5×5).
 * - Completely isolated from solo usePuzzleStore active game state.
 * - Uses deterministic server seeds so both players solve the exact same shuffles.
 * - 5×5 works for both players regardless of solo unlock status.
 * - Pause-proof timer anchored to server round.startedAt.
 * - Free Hint enabled (increments round hint count).
 * - Brief 3-second "Round complete" intermission card between rounds.
 * - Fits 375×667 without scrolling and centers on 1280×800.
 */
export const OnlinePlayScreen: React.FC = () => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const session = useOnlineDuelStore((s) => s.session);
  const localPhotoUri = useOnlineDuelStore((s) => s.localPhotoUri);
  const serverOffsetMs = useOnlineDuelStore((s) => s.serverOffsetMs);
  const liveAnnouncement = useOnlineDuelStore((s) => s.liveAnnouncement);
  const refreshSession = useOnlineDuelStore((s) => s.refreshSession);
  const submitRound = useOnlineDuelStore((s) => s.submitRound);
  const leaveDuel = useOnlineDuelStore((s) => s.leaveDuel);

  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);

  const me = session ? getMyPlayer(session) : null;
  const opp = session ? getOpponentPlayer(session) : null;

  const initialGrid: GridSize =
    me && me.currentRound !== 'done' ? me.currentRound : 3;

  const [activeGrid, setActiveGrid] = useState<GridSize>(initialGrid);
  const [board, setBoard] = useState<Board>(() =>
    session ? generateSeededDuelBoard(initialGrid, session.seeds[initialGrid]) : []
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
  const [intermission, setIntermission] = useState<{
    completedGrid: GridSize;
    nextGrid: GridSize | null;
    verifiedMs: number;
    isPersonalBest: boolean;
    readyAtMs: number;
  } | null>(null);

  const boardDomRef = useRef<View | null>(null);
  const initializedRoundKeyRef = useRef<string>('');
  const solvedSubmittedRef = useRef<string>('');

  // Keep session synced live
  useEffect(() => {
    if (!session?.id) return;
    return subscribeDuelSession(
      session.id,
      () => {
        refreshSession().catch(() => {});
      },
      1000
    );
  }, [session?.id, refreshSession]);

  // Redirect to results if player already finished all 3 rounds or duel finished
  useEffect(() => {
    if (!session || !me) return;
    if (!intermission && (me.finished || session.status === 'finished')) {
      navigate('online-results');
    }
  }, [session, me, intermission, navigate]);

  // Initialize board whenever activeGrid or session changes
  useEffect(() => {
    if (!session) return;
    const key = `${session.id}:${activeGrid}`;
    if (initializedRoundKeyRef.current === key) return;
    initializedRoundKeyRef.current = key;
    setBoard(generateSeededDuelBoard(activeGrid, session.seeds[activeGrid]));
    setMoves(0);
    setHintsUsed(0);
    setActiveHint(null);
    setSubmitError(null);
  }, [session, activeGrid]);

  // Pause-proof round timer synced to server round.startedAt
  useEffect(() => {
    if (!session || !me || intermission) return;
    const roundRow = me.rounds[activeGrid];
    const startMs = roundRow?.startedAt
      ? new Date(roundRow.startedAt).getTime()
      : session.playStartsAt
      ? new Date(session.playStartsAt).getTime()
      : Date.now() + serverOffsetMs;

    const tick = () => {
      const nowServer = Date.now() + serverOffsetMs;
      setElapsedMs(Math.max(0, nowServer - startMs));
    };
    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [session, me, activeGrid, serverOffsetMs, intermission]);

  // Intermission countdown between rounds (brief 3-second "Round complete" card)
  useEffect(() => {
    if (!intermission) return;
    const check = () => {
      const nowServer = Date.now() + serverOffsetMs;
      if (nowServer >= intermission.readyAtMs) {
        const nextGrid = intermission.nextGrid;
        setIntermission(null);
        if (nextGrid) {
          setActiveGrid(nextGrid);
        } else {
          navigate('online-results');
        }
      }
    };
    check();
    const id = setInterval(check, 100);
    return () => clearInterval(id);
  }, [intermission, serverOffsetMs, navigate]);

  // Handle round completion submission
  const handleRoundSolved = useCallback(
    async (solvedBoard: Board, totalMoves: number, totalHints: number) => {
      if (!session || !me) return;
      const submitKey = `${session.id}:${activeGrid}`;
      if (solvedSubmittedRef.current === submitKey) return;
      solvedSubmittedRef.current = submitKey;
      setSubmitting(true);
      setSubmitError(null);

      const roundRow = me.rounds[activeGrid];
      const startMs = roundRow?.startedAt
        ? new Date(roundRow.startedAt).getTime()
        : Date.now() + serverOffsetMs;
      const clientElapsed = Math.max(100, Date.now() + serverOffsetMs - startMs);

      const res = await submitRound({
        gridSize: activeGrid,
        moves: Math.max(1, totalMoves),
        hintsUsed: totalHints,
        finalBoard: solvedBoard,
        clientElapsedMs: clientElapsed,
      });

      setSubmitting(false);

      if (!res.ok || !res.session) {
        solvedSubmittedRef.current = '';
        setSubmitError(res.message ?? 'Could not submit round. Retrying…');
        return;
      }

      const updatedMe = getMyPlayer(res.session);
      const completedRound = updatedMe.rounds[activeGrid];
      const verifiedMs = completedRound?.elapsedMs ?? clientElapsed;
      const nextGrid = getNextDuelGridSize(activeGrid);
      const nextRoundStartMs = nextGrid
        ? updatedMe.rounds[nextGrid]?.startedAt
          ? new Date(updatedMe.rounds[nextGrid]!.startedAt).getTime()
          : Date.now() + serverOffsetMs + 3000
        : Date.now() + serverOffsetMs + 1400;

      setIntermission({
        completedGrid: activeGrid,
        nextGrid,
        verifiedMs,
        isPersonalBest: Boolean(res.isPersonalBest),
        readyAtMs: nextRoundStartMs,
      });
    },
    [session, me, activeGrid, serverOffsetMs, submitRound]
  );

  const applySlide = useCallback(
    (tileIndex: number) => {
      if (intermission || submitting || !session) return;
      const result = slideTile(board, tileIndex, activeGrid);
      if (!result.moved) return;

      const nextMoves = moves + 1;
      setBoard(result.board);
      setMoves(nextMoves);
      setActiveHint(null);

      if (soundEnabled && Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }

      if (isSolved(result.board)) {
        handleRoundSolved(result.board, nextMoves, hintsUsed).catch(() => {});
      }
    },
    [
      intermission,
      submitting,
      session,
      board,
      activeGrid,
      moves,
      hintsUsed,
      soundEnabled,
      handleRoundSolved,
    ]
  );

  const slideByDirection = useCallback(
    (direction: MoveDirection) => {
      const blankIdx = board.indexOf(BLANK_TILE);
      if (blankIdx < 0) return;
      const { row, col } = indexToPosition(blankIdx, activeGrid);
      let sourceRow = row;
      let sourceCol = col;
      if (direction === 'up') sourceRow = row + 1;
      else if (direction === 'down') sourceRow = row - 1;
      else if (direction === 'left') sourceCol = col + 1;
      else if (direction === 'right') sourceCol = col - 1;

      if (
        sourceRow < 0 ||
        sourceRow >= activeGrid ||
        sourceCol < 0 ||
        sourceCol >= activeGrid
      ) {
        return;
      }
      applySlide(positionToIndex(sourceRow, sourceCol, activeGrid));
    },
    [board, activeGrid, applySlide]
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
      `Online duel ${activeGrid} by ${activeGrid} puzzle board. Use Arrow keys or tap tiles to slide.`
    );

    const onKeyDown = (event: KeyboardEvent) => {
      if (peekVisible || intermission) return;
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
  }, [activeGrid, slideByDirection, peekVisible, intermission]);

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
    if (intermission || submitting || isSolved(board)) return;
    const rec = getNextHint(board, activeGrid);
    if (!rec) return;
    setActiveHint(rec);
    setHintsUsed((c) => c + 1);
  };

  const handleLeavePress = () => {
    showAppDialog({
      title: 'Leave Online Duel?',
      message:
        'Your timer keeps running while you are away. You can rejoin with the same 6-digit code within 10 minutes.',
      actions: [
        { label: 'Keep Playing', style: 'cancel' },
        {
          label: 'Leave Duel',
          style: 'destructive',
          onPress: () => {
            leaveDuel().then(() => selectTab('more'));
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

  if (!session || !me || !opp) {
    return null;
  }

  const photoUri = localPhotoUri ?? session.photoUrl;
  const outerBoardSize = Math.min(
    screenWidth - 28,
    Math.max(244, screenHeight - 270),
    388
  );
  const cavitySize = outerBoardSize - FRAME_PADDING * 2;
  const innerPlayfieldSize = cavitySize - CAVITY_PADDING * 2;
  const cellSize = innerPlayfieldSize / activeGrid;
  const blankPos =
    blankIndex >= 0 ? indexToPosition(blankIndex, activeGrid) : null;

  return (
    <View style={styles.root} testID="online-play-screen">
      {/* Screen reader live region */}
      <View
        role="status"
        aria-live="polite"
        accessibilityLiveRegion="polite"
        style={styles.srOnly}
      >
        <Text>{liveAnnouncement}</Text>
      </View>

      {/* Slim Top Progress Bar: You vs Friend (never shows opponent's board) */}
      <View style={styles.progressBar} testID="online-progress-bar">
        <View style={styles.progressCol}>
          <Text style={styles.progressName} numberOfLines={1}>
            YOU ({me.name})
          </Text>
          <Text style={styles.progressStatus} testID="online-my-round">
            {activeGrid}×{activeGrid} · {formatDuelTime(elapsedMs)}
          </Text>
        </View>

        <View style={styles.roundPips}>
          {([3, 4, 5] as GridSize[]).map((sz) => {
            const done = Boolean(me.rounds[sz]?.completedAt);
            const current = sz === activeGrid && !done;
            return (
              <View
                key={sz}
                style={[
                  styles.roundPip,
                  done && styles.roundPipDone,
                  current && styles.roundPipCurrent,
                ]}
              >
                <Text
                  style={[
                    styles.roundPipText,
                    (done || current) && styles.roundPipTextActive,
                  ]}
                >
                  {sz}
                </Text>
              </View>
            );
          })}
        </View>

        <View style={[styles.progressCol, styles.progressColRight]}>
          <Text style={styles.progressName} numberOfLines={1}>
            {opp.name}
          </Text>
          <Text style={styles.progressStatus} testID="online-opp-status">
            {formatOpponentStatus(opp)}
          </Text>
        </View>
      </View>

      {/* Main Board Area */}
      <View style={styles.boardWrap}>
        <View
          style={[
            styles.photoShell,
            boardFocused && styles.photoShellFocused,
          ]}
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
                    key={`${activeGrid}-${value}`}
                    tileValue={value}
                    currentIndex={index}
                    gridSize={activeGrid}
                    cellSize={cellSize}
                    tileGap={PHOTO_TILE_GAP}
                    boardInnerSize={innerPlayfieldSize}
                    isMovable={canSlideTile(board, index, activeGrid)}
                    isHinted={activeHint?.tileValue === value}
                    isIntroSuggested={false}
                    hintDirection={
                      activeHint?.tileValue === value ? activeHint.direction : null
                    }
                    isSolvedBoard={isSolved(board)}
                    imageUri={photoUri}
                    showTileNumbers={showNumbers}
                    onPress={applySlide}
                  />
                ))}
              </View>
            </View>
          </View>
        </View>

        {submitError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{submitError}</Text>
          </View>
        ) : null}
      </View>

      {/* Bottom Compact Controls Row */}
      <View style={styles.controlsRow}>
        <Pressable
          testID="online-hint-btn"
          onPress={handleRequestFreeHint}
          disabled={Boolean(intermission) || submitting}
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
          accessibilityLabel="Leave online duel"
          style={({ pressed }) => [styles.leaveBtn, pressed && styles.pressed]}
        >
          <Text style={styles.leaveText}>LEAVE</Text>
        </Pressable>
      </View>

      {/* Brief 3-second Round Complete Overlay */}
      <Modal visible={Boolean(intermission)} transparent animationType="fade">
        <View style={styles.overlayBackdrop}>
          <View style={styles.roundCard} testID="online-round-complete-card">
            <Text style={styles.roundCardTitle}>ROUND COMPLETE</Text>
            <Text style={styles.roundCardGrid}>
              {intermission?.completedGrid}×{intermission?.completedGrid} SOLVED
            </Text>
            <Text style={styles.roundCardTime}>
              {intermission ? formatDuelTime(intermission.verifiedMs) : ''}
            </Text>
            {intermission?.isPersonalBest ? (
              <View style={styles.pbBadge}>
                <Text style={styles.pbBadgeText}>PERSONAL BEST</Text>
              </View>
            ) : null}
            <Text style={styles.roundCardNext}>
              {intermission?.nextGrid
                ? `Get ready for ${intermission.nextGrid}×${intermission.nextGrid}...`
                : 'Loading results...'}
            </Text>
            {submitting ? <ActivityIndicator color={PALETTE.arcadeOrange} /> : null}
          </View>
        </View>
      </Modal>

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
    gap: 8,
  },
  progressCol: {
    flex: 1,
    gap: 2,
  },
  progressColRight: {
    alignItems: 'flex-end',
  },
  progressName: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
  },
  progressStatus: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  roundPips: {
    flexDirection: 'row',
    gap: 4,
  },
  roundPip: {
    width: 24,
    height: 24,
    borderRadius: 4,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundPipDone: {
    backgroundColor: '#1E3A30',
    borderColor: COLORS.success,
  },
  roundPipCurrent: {
    backgroundColor: PALETTE.arcadeOrange,
    borderColor: PALETTE.ink,
  },
  roundPipText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  roundPipTextActive: {
    color: PALETTE.ink,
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
  roundCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 20,
    alignItems: 'center',
    gap: 10,
  },
  roundCardTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 1,
  },
  roundCardGrid: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 18,
  },
  roundCardTime: {
    fontFamily: FONTS.display,
    color: PALETTE.arcadeOrange,
    fontSize: 30,
  },
  pbBadge: {
    backgroundColor: PALETTE.arcadeOrange,
    borderRadius: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pbBadgeText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
    letterSpacing: 0.8,
  },
  roundCardNext: {
    color: COLORS.textSecondary,
    fontSize: 13,
    textAlign: 'center',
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
