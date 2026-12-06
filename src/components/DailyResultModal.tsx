import React, { useEffect, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { GridSize } from '../types/puzzle';
import {
  formatCompactDuration,
  formatCountdownToIso,
  formatShortDailyDate,
  getDailyPuzzleNumber,
} from '../utils/dailyPuzzleUtils';
import {
  copyDailyShareText,
  downloadDailyShareCardPng,
  renderDailyShareCardPng,
  shareDailyPuzzleResult,
} from '../utils/shareDailyResult';
import { useSponsorsStore } from '../store/useSponsorsStore';
import { findActiveSponsorById } from '../utils/sponsorUtils';
import {
  DailyLeaderboardModal,
  type DailyReportTarget,
} from './DailyLeaderboardModal';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

export interface DailyResultSummaryInput {
  dateKey: string;
  puzzleTitle: string;
  imageUri: string | null;
  gridSize: GridSize;
  moves: number;
  elapsedSeconds: number;
  stars: 1 | 2 | 3;
  rank?: number | null;
  usedStreakSave?: boolean;
  nextMidnightIso: string;
  serverOffsetMs?: number;
  sponsorId?: string | null;
  reportTarget?: DailyReportTarget | null;
}

interface DailyResultModalProps {
  visible: boolean;
  summary: DailyResultSummaryInput | null;
  currentStreak: number;
  bestStreak: number;
  onReplay: () => void;
  onClose: () => void;
}

/**
 * Arcade Graphite modal displayed when a player taps the Home Daily Puzzle card
 * after already solving today's puzzle. Shows score, rank, streak, best streak,
 * "Come back tomorrow" with live Africa/Lagos midnight countdown, 1080×1080
 * spoiler-free share card preview & controls, Leaderboard, and Practice Replay.
 */
export const DailyResultModal: React.FC<DailyResultModalProps> = ({
  visible,
  summary,
  currentStreak,
  bestStreak,
  onReplay,
  onClose,
}) => {
  const sponsors = useSponsorsStore((s) => s.sponsors);
  const linkedSponsor = findActiveSponsorById(sponsors, summary?.sponsorId);
  const [toast, setToast] = useState<string | null>(null);
  const [countdown, setCountdown] = useState('00:00:00');
  const [cardPreviewUrl, setCardPreviewUrl] = useState<string | null>(null);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);

  const offsetMs = summary?.serverOffsetMs ?? 0;

  useEffect(() => {
    if (!visible || !summary) return;
    const tick = () => {
      setCountdown(
        formatCountdownToIso(summary.nextMidnightIso, Date.now() + offsetMs)
      );
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [visible, summary?.nextMidnightIso, offsetMs]);

  useEffect(() => {
    if (!visible || !summary || Platform.OS !== 'web') return;
    let active = true;
    renderDailyShareCardPng({
      dateKey: summary.dateKey,
      gridSize: summary.gridSize,
      elapsedSeconds: summary.elapsedSeconds,
      moves: summary.moves,
      streak: Math.max(1, currentStreak),
      imageUri: summary.imageUri,
      featuredSponsorName: linkedSponsor?.name ?? null,
    })
      .then((res) => {
        if (active && res) setCardPreviewUrl(res.dataUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [
    visible,
    summary?.dateKey,
    summary?.gridSize,
    summary?.elapsedSeconds,
    summary?.moves,
    summary?.imageUri,
    currentStreak,
    linkedSponsor?.name,
  ]);

  useEffect(() => {
    if (!visible || leaderboardOpen || Platform.OS !== 'web' || typeof window === 'undefined') {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, leaderboardOpen, onClose]);

  if (!summary) return null;

  const puzzleNumber = getDailyPuzzleNumber(summary.dateKey);
  const shortDate = formatShortDailyDate(summary.dateKey);

  const sharePayload = {
    dateKey: summary.dateKey,
    gridSize: summary.gridSize,
    elapsedSeconds: summary.elapsedSeconds,
    moves: summary.moves,
    streak: Math.max(1, currentStreak),
    imageUri: summary.imageUri,
    featuredSponsorName: linkedSponsor?.name ?? null,
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const handleShare = async () => {
    const res = await shareDailyPuzzleResult(sharePayload);
    showToast(res.message);
  };

  const handleDownload = async () => {
    const res = await downloadDailyShareCardPng(sharePayload);
    showToast(res.message);
  };

  const handleCopyText = async () => {
    const res = await copyDailyShareText(sharePayload);
    showToast(res.message);
  };

  return (
    <>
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
            aria-label={`Daily Puzzle ${puzzleNumber} completed`}
            style={styles.card}
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.scrollContent}
            >
              <View style={styles.headerRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.eyebrow}>
                    DAILY #{puzzleNumber} · {shortDate.toUpperCase()}
                  </Text>
                  <Text style={styles.title} numberOfLines={1}>
                    {summary.puzzleTitle.toUpperCase()}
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

              <View style={styles.countdownBanner}>
                <View style={styles.solvedPill}>
                  <Ionicons name="checkmark-circle" size={14} color="#6CE0B8" />
                  <Text style={styles.solvedPillText}>COME BACK TOMORROW</Text>
                </View>
                <Text style={styles.countdownValue} testID="daily-result-countdown">
                  Next in {countdown}
                </Text>
              </View>

              {summary.usedStreakSave ? (
                <View style={styles.saveNotice}>
                  <Ionicons name="shield-checkmark" size={14} color={PALETTE.arcadeOrange} />
                  <Text style={styles.saveNoticeText}>
                    Free 7-day Streak Save automatically protected your streak!
                  </Text>
                </View>
              ) : null}

              {cardPreviewUrl ? (
                <View style={styles.cardPreviewWrap}>
                  <Image
                    testID="daily-result-share-preview"
                    source={{ uri: cardPreviewUrl }}
                    style={styles.cardPreviewImg}
                    resizeMode="contain"
                  />
                </View>
              ) : null}

              <View style={styles.statsRow}>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>TIME</Text>
                  <Text style={styles.statVal}>
                    {formatCompactDuration(summary.elapsedSeconds)}
                  </Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>MOVES</Text>
                  <Text style={styles.statVal}>{summary.moves}</Text>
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

                <View style={styles.splitRow}>
                  <Pressable
                    testID="daily-result-download-btn"
                    onPress={handleDownload}
                    accessibilityRole="button"
                    accessibilityLabel="Download 1080 by 1080 share card image"
                    style={({ pressed }) => [styles.splitBtn, pressed && styles.pressed]}
                  >
                    <Ionicons name="download-outline" size={15} color={COLORS.textPrimary} />
                    <Text style={styles.splitBtnText}>DOWNLOAD</Text>
                  </Pressable>
                  <Pressable
                    testID="daily-result-copy-btn"
                    onPress={handleCopyText}
                    accessibilityRole="button"
                    accessibilityLabel="Copy daily share text"
                    style={({ pressed }) => [styles.splitBtn, pressed && styles.pressed]}
                  >
                    <Ionicons name="copy-outline" size={15} color={COLORS.textPrimary} />
                    <Text style={styles.splitBtnText}>COPY TEXT</Text>
                  </Pressable>
                </View>

                <Pressable
                  testID="daily-result-leaderboard-btn"
                  onPress={() => setLeaderboardOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Open today's daily leaderboard"
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                >
                  <Ionicons name="trophy-outline" size={16} color={PALETTE.arcadeOrange} />
                  <Text style={styles.secondaryBtnText}>
                    {summary.rank ? `LEADERBOARD (#${summary.rank})` : 'DAILY LEADERBOARD'}
                  </Text>
                </Pressable>

                <Pressable
                  testID="daily-result-replay-btn"
                  onPress={onReplay}
                  accessibilityRole="button"
                  accessibilityLabel="Practice replay today's daily board"
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                >
                  <Ionicons name="refresh" size={16} color={COLORS.textSecondary} />
                  <Text style={styles.secondaryBtnText}>PRACTICE REPLAY</Text>
                </Pressable>
                <Text style={styles.practiceHint}>
                  Practice replays don&apos;t change your score or award extra coins.
                </Text>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <DailyLeaderboardModal
        visible={leaderboardOpen}
        dateKey={summary.dateKey}
        puzzleTitle={summary.puzzleTitle}
        reportTarget={summary.reportTarget}
        onClose={() => setLeaderboardOpen(false)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 11, 13, 0.84)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    maxHeight: '90%',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
  },
  scrollContent: {
    gap: 12,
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
    fontSize: 15,
    letterSpacing: 0.7,
    marginTop: 2,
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
  countdownBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  solvedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#152B24',
    borderWidth: 1,
    borderColor: COLORS.success,
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  solvedPillText: {
    fontFamily: FONTS.pixel,
    color: '#6CE0B8',
    fontSize: 11,
    letterSpacing: 0.5,
  },
  countdownValue: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  saveNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#241F1A',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: PALETTE.arcadeOrange,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  saveNoticeText: {
    flex: 1,
    color: PALETTE.cream,
    fontSize: 11,
    fontWeight: '600',
  },
  cardPreviewWrap: {
    alignItems: 'center',
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 8,
  },
  cardPreviewImg: {
    width: 210,
    height: 210,
    borderRadius: 6,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingVertical: 9,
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
    fontSize: 16,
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
    textAlign: 'center',
  },
  actions: {
    gap: 8,
  },
  primaryBtn: {
    height: 46,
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
  splitRow: {
    flexDirection: 'row',
    gap: 8,
  },
  splitBtn: {
    flex: 1,
    height: 40,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  splitBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 14,
    letterSpacing: 0.6,
  },
  secondaryBtn: {
    height: 42,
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
  practiceHint: {
    color: COLORS.textSecondary,
    fontSize: 11,
    textAlign: 'center',
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.9,
  },
});
