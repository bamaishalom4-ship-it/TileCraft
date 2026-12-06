import React, { useEffect, useState } from 'react';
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
import type {
  DailyCompletionEntry,
  DailyPuzzleSpec,
} from '../utils/dailyPuzzleUtils';
import { formatTimeUntilNextDailyUtc } from '../utils/dailyPuzzleUtils';
import { shareDailyPuzzleResult } from '../utils/shareDailyResult';
import { formatElapsedTime } from '../hooks/usePuzzleTimer';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface DailyResultModalProps {
  visible: boolean;
  spec: DailyPuzzleSpec;
  completion: DailyCompletionEntry | null;
  currentStreak: number;
  bestStreak: number;
  onReplay: () => void;
  onClose: () => void;
}

/**
 * Arcade Graphite modal displayed when a player taps the Daily Puzzle card
 * on Home after already solving today's puzzle. Lets them view their score,
 * streak, UTC countdown, share their spoiler-free result, or replay the board.
 */
export const DailyResultModal: React.FC<DailyResultModalProps> = ({
  visible,
  spec,
  completion,
  currentStreak,
  bestStreak,
  onReplay,
  onClose,
}) => {
  const [toast, setToast] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(() => formatTimeUntilNextDailyUtc());

  useEffect(() => {
    if (!visible) return;
    setCountdown(formatTimeUntilNextDailyUtc());
    const id = setInterval(() => {
      setCountdown(formatTimeUntilNextDailyUtc());
    }, 30_000);
    return () => clearInterval(id);
  }, [visible]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, onClose]);

  if (!completion) return null;

  const handleShare = async () => {
    const res = await shareDailyPuzzleResult({
      puzzleNumber: spec.puzzleNumber,
      gridSize: completion.gridSize,
      moves: completion.moves,
      elapsedSeconds: completion.elapsedSeconds,
      stars: completion.stars,
      streak: currentStreak,
    });
    setToast(res.message);
    setTimeout(() => setToast(null), 2600);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View
          testID="daily-result-modal"
          role="dialog"
          aria-modal={true}
          aria-label={`Daily Puzzle ${spec.puzzleNumber} completed`}
          style={styles.card}
        >
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>DAILY PUZZLE #{spec.puzzleNumber}</Text>
              <Text style={styles.title} numberOfLines={1}>
                {spec.theme.title.toUpperCase()}
              </Text>
            </View>
            <Pressable
              testID="daily-result-close"
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close daily puzzle summary"
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <Ionicons name="close" size={20} color={COLORS.textPrimary} />
            </Pressable>
          </View>

          <View style={styles.artRow}>
            <Image
              source={{ uri: spec.imageUri }}
              style={styles.artThumb}
              resizeMode="cover"
            />
            <View style={styles.artMeta}>
              <View style={styles.solvedPill}>
                <Ionicons name="checkmark-circle" size={14} color="#6CE0B8" />
                <Text style={styles.solvedPillText}>SOLVED TODAY</Text>
              </View>
              <View style={styles.starsRow}>
                {[1, 2, 3].map((i) => (
                  <Ionicons
                    key={i}
                    name={i <= completion.stars ? 'star' : 'star-outline'}
                    size={20}
                    color={
                      i <= completion.stars ? PALETTE.arcadeOrange : COLORS.border
                    }
                  />
                ))}
              </View>
              <Text style={styles.countdownText}>
                Next puzzle in {countdown}
              </Text>
            </View>
          </View>

          <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>MOVES</Text>
              <Text style={styles.statVal}>{completion.moves}</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>TIME</Text>
              <Text style={styles.statVal}>
                {formatElapsedTime(completion.elapsedSeconds)}
              </Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>STREAK</Text>
              <Text style={[styles.statVal, { color: PALETTE.arcadeOrange }]}>
                {currentStreak}
              </Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>BEST</Text>
              <Text style={styles.statVal}>{bestStreak}</Text>
            </View>
          </View>

          {toast ? (
            <View style={styles.toast} testID="daily-result-toast">
              <Text style={styles.toastText}>{toast}</Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              testID="daily-result-share-btn"
              onPress={handleShare}
              accessibilityRole="button"
              accessibilityLabel="Share daily puzzle result"
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              <Ionicons name="share-outline" size={18} color={PALETTE.ink} />
              <Text style={styles.primaryBtnText}>SHARE RESULT</Text>
            </Pressable>

            <Pressable
              testID="daily-result-replay-btn"
              onPress={onReplay}
              accessibilityRole="button"
              accessibilityLabel="Replay today's daily board"
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <Ionicons name="refresh" size={16} color={COLORS.textPrimary} />
              <Text style={styles.secondaryBtnText}>REPLAY TODAY'S BOARD</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 11, 13, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  eyebrow: {
    fontFamily: FONTS.pixel,
    color: PALETTE.arcadeOrange,
    fontSize: 13,
    letterSpacing: 0.8,
  },
  title: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 16,
    letterSpacing: 0.8,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  artRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  artThumb: {
    width: 84,
    height: 84,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
  },
  artMeta: {
    flex: 1,
    gap: 6,
  },
  solvedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    backgroundColor: '#152B24',
    borderWidth: 1,
    borderColor: COLORS.success,
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  solvedPillText: {
    fontFamily: FONTS.pixel,
    color: '#6CE0B8',
    fontSize: 12,
    letterSpacing: 0.6,
  },
  starsRow: {
    flexDirection: 'row',
    gap: 4,
  },
  countdownText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingVertical: 10,
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  statVal: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statDivider: {
    width: 1,
    height: 24,
    backgroundColor: COLORS.borderSubtle,
  },
  toast: {
    backgroundColor: PALETTE.cream,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    alignItems: 'center',
  },
  toastText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 14,
  },
  actions: {
    gap: 8,
  },
  primaryBtn: {
    height: 48,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 5,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 18,
    letterSpacing: 0.9,
  },
  secondaryBtn: {
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 15,
    letterSpacing: 0.7,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.9,
  },
});
