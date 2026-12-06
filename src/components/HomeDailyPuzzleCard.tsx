import React, { useEffect, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  formatCompactDuration,
  formatCountdownToIso,
  getActiveDailyStreak,
  getDailyCompletionForDate,
  getDailyPuzzleNumber,
  getDailyPuzzleSpec,
  getLagosDateKey,
  getNextLagosMidnightIso,
  type DailyProgressState,
  type DailyTodayPayload,
} from '../utils/dailyPuzzleUtils';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface HomeDailyPuzzleCardProps {
  dailyToday: DailyTodayPayload | null;
  dailyProgress: DailyProgressState;
  serverOffsetMs: number;
  onPressPlay: () => void;
  onPressSolvedCard: () => void;
  onPressLeaderboard: () => void;
}

/**
 * Daily Puzzle card displayed on Home directly above Community Picks.
 * - Before solving: today's picture, size, current & best streak, and "Play".
 * - After solving: player's time, current & best streak, "Come back tomorrow",
 *   and a live countdown to midnight Africa/Lagos.
 */
export const HomeDailyPuzzleCard: React.FC<HomeDailyPuzzleCardProps> = ({
  dailyToday,
  dailyProgress,
  serverOffsetMs,
  onPressPlay,
  onPressSolvedCard,
  onPressLeaderboard,
}) => {
  const [focused, setFocused] = useState(false);

  const dateKey = dailyToday?.date ?? getLagosDateKey(Date.now() + serverOffsetMs);
  const fallbackSpec = getDailyPuzzleSpec(dateKey);
  const gridSize = dailyToday?.puzzle.gridSize ?? fallbackSpec.gridSize;
  const title = dailyToday?.puzzle.title || fallbackSpec.theme.title;
  const imageUri =
    dailyToday?.puzzle.thumbnailUrl ||
    dailyToday?.puzzle.imageUrl ||
    fallbackSpec.imageUri;
  const puzzleNumber = getDailyPuzzleNumber(dateKey);
  const nextMidnightIso =
    dailyToday?.nextMidnightIso ??
    getNextLagosMidnightIso(Date.now() + serverOffsetMs);

  const serverCompletion =
    dailyToday?.date === dateKey ? dailyToday.myCompletion : null;
  const localCompletion = getDailyCompletionForDate(dailyProgress, dateKey);
  const solvedEntry = serverCompletion
    ? {
        elapsedSeconds: serverCompletion.elapsedSeconds,
        moves: serverCompletion.moves,
        rank: serverCompletion.rank,
      }
    : localCompletion
    ? {
        elapsedSeconds: localCompletion.elapsedSeconds,
        moves: localCompletion.moves,
        rank: localCompletion.rank ?? null,
      }
    : null;

  const currentStreak = dailyToday?.syncedWithServer
    ? dailyToday.streak.currentStreak
    : getActiveDailyStreak(dailyProgress, dateKey);
  const bestStreak = dailyToday?.syncedWithServer
    ? Math.max(dailyToday.streak.bestStreak, dailyProgress.bestStreak)
    : dailyProgress.bestStreak;

  const [countdown, setCountdown] = useState(() =>
    formatCountdownToIso(nextMidnightIso, Date.now() + serverOffsetMs)
  );

  useEffect(() => {
    if (!solvedEntry) return;
    const tick = () => {
      setCountdown(
        formatCountdownToIso(nextMidnightIso, Date.now() + serverOffsetMs)
      );
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [solvedEntry, nextMidnightIso, serverOffsetMs]);

  return (
    <View
      style={[styles.cardShell, focused && styles.cardFocused]}
      testID="home-daily-puzzle-card"
    >
      <Pressable
        testID="home-daily-card-main"
        onPress={solvedEntry ? onPressSolvedCard : onPressPlay}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        role="button"
        accessibilityRole="button"
        aria-label={
          solvedEntry
            ? `Daily Puzzle ${title}, solved in ${formatCompactDuration(solvedEntry.elapsedSeconds)}, streak ${currentStreak}, best ${bestStreak}. Come back tomorrow in ${countdown}`
            : `Daily Puzzle ${title}, ${gridSize} by ${gridSize}, streak ${currentStreak}, best ${bestStreak}. Play`
        }
        accessibilityLabel={
          solvedEntry
            ? `Daily Puzzle ${title}, solved in ${formatCompactDuration(solvedEntry.elapsedSeconds)}, streak ${currentStreak}, best ${bestStreak}. Come back tomorrow`
            : `Daily Puzzle ${title}, ${gridSize} by ${gridSize}, streak ${currentStreak}, best ${bestStreak}. Play`
        }
        style={({ pressed }) => [styles.mainArea, pressed && styles.pressed]}
      >
        <Image
          source={{ uri: imageUri }}
          style={styles.thumb}
          resizeMode="cover"
        />

        <View style={styles.textWrap}>
          <View style={styles.topRow}>
            <Text style={styles.title} numberOfLines={1}>
              DAILY PUZZLE
            </Text>
            <View style={styles.sizePill} testID="home-daily-size-pill">
              <Text style={styles.sizePillText}>
                {gridSize}×{gridSize}
              </Text>
            </View>
          </View>

          {solvedEntry ? (
            <>
              <Text
                style={styles.solvedLine}
                numberOfLines={1}
                testID="home-daily-solved-time"
              >
                Solved in {formatCompactDuration(solvedEntry.elapsedSeconds)}
                {solvedEntry.rank ? ` · #${solvedEntry.rank}` : ''} · {title}
              </Text>
              <Text
                style={styles.countdownLine}
                numberOfLines={1}
                testID="home-daily-countdown"
              >
                Come back tomorrow · {countdown}
              </Text>
            </>
          ) : (
            <Text style={styles.subLine} numberOfLines={1}>
              {title} · Daily #{puzzleNumber}
            </Text>
          )}

          <View style={styles.streakRow} testID="home-daily-streak-row">
            <Text style={styles.streakText}>
              🔥 Streak {currentStreak} · Best {bestStreak}
            </Text>
          </View>
        </View>

        <View style={styles.rightCol}>
          {solvedEntry ? (
            <View style={styles.solvedBadge} testID="home-daily-solved-badge">
              <Text style={styles.solvedBadgeText}>VIEW</Text>
            </View>
          ) : (
            <View style={styles.playPill} testID="home-daily-play-btn">
              <Text style={styles.playPillText}>PLAY</Text>
            </View>
          )}
        </View>
      </Pressable>

      <Pressable
        testID="home-daily-leaderboard-btn"
        onPress={onPressLeaderboard}
        accessibilityRole="button"
        accessibilityLabel="Open today's daily puzzle leaderboard"
        style={({ pressed }) => [styles.lbBtn, pressed && styles.pressed]}
      >
        <Ionicons name="trophy-outline" size={16} color={PALETTE.arcadeOrange} />
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  cardShell: {
    width: '100%',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#BBC0C4',
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  cardFocused:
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
  mainArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 10,
    minWidth: 0,
  },
  thumb: {
    width: 52,
    height: 52,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.background,
    flexShrink: 0,
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 15,
    letterSpacing: 0.6,
  },
  sizePill: {
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  sizePillText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 11,
  },
  subLine: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '600',
  },
  solvedLine: {
    color: '#6CE0B8',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
  },
  countdownLine: {
    color: COLORS.textSecondary,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  streakRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 1,
  },
  streakText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 12,
    letterSpacing: 0.4,
  },
  rightCol: {
    flexShrink: 0,
    alignItems: 'flex-end',
  },
  playPill: {
    backgroundColor: PALETTE.cream,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: PALETTE.ink,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  playPillText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
    letterSpacing: 0.7,
  },
  solvedBadge: {
    backgroundColor: '#152B24',
    borderWidth: 1.5,
    borderColor: COLORS.success,
    borderRadius: 6,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  solvedBadgeText: {
    fontFamily: FONTS.pixel,
    color: '#6CE0B8',
    fontSize: 13,
    letterSpacing: 0.6,
  },
  lbBtn: {
    width: 40,
    alignSelf: 'stretch',
    borderLeftWidth: 1.5,
    borderLeftColor: COLORS.borderSubtle,
    backgroundColor: COLORS.surfaceDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.88,
  },
});
