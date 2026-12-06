import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MarketplacePuzzle, PuzzleCategory } from '../types/marketplace';
import type { GridSize } from '../types/puzzle';
import {
  formatCompactDuration,
  formatShortDailyDate,
  type DailyLeaderboardData,
} from '../utils/dailyPuzzleUtils';
import { fetchDailyLeaderboard } from '../services/dailyPuzzleService';
import { ReportPuzzleSheet } from './ReportPuzzleSheet';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

export interface DailyReportTarget {
  puzzleId: string;
  title: string;
  imageUrl: string;
  authorName: string;
  category?: string;
  gridSize: GridSize;
}

interface DailyLeaderboardModalProps {
  visible: boolean;
  dateKey: string;
  puzzleTitle?: string | null;
  reportTarget?: DailyReportTarget | null;
  onClose: () => void;
}

function toReportableMarketplacePuzzle(
  target: DailyReportTarget
): MarketplacePuzzle {
  const validCategories: PuzzleCategory[] = [
    'Art',
    'Nature',
    'Pets',
    'Retro',
    'Travel',
    'Abstract',
    'Other',
  ];
  const category = validCategories.includes(target.category as PuzzleCategory)
    ? (target.category as PuzzleCategory)
    : 'Other';
  return {
    id: target.puzzleId,
    authorId: 'daily',
    authorName: target.authorName || 'Community',
    title: target.title || 'Daily Puzzle',
    category,
    imageUrl: target.imageUrl,
    storagePath: '',
    recommendedGridSize: target.gridSize,
    coinPrice: 0,
    downloadCount: 0,
    flagCount: 0,
    moderationStatus: 'approved',
    createdAt: new Date().toISOString(),
  };
}

/**
 * Top 20 fastest Daily Puzzle solves today (Africa/Lagos) plus the player's own rank,
 * and a Report Picture action reusing the existing ReportPuzzleSheet flow.
 */
export const DailyLeaderboardModal: React.FC<DailyLeaderboardModalProps> = ({
  visible,
  dateKey,
  puzzleTitle,
  reportTarget,
  onClose,
}) => {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<DailyLeaderboardData | null>(null);
  const [reportSheetOpen, setReportSheetOpen] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setLoading(true);
    fetchDailyLeaderboard(dateKey)
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [visible, dateKey]);

  useEffect(() => {
    if (!visible || reportSheetOpen || Platform.OS !== 'web' || typeof window === 'undefined') {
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
  }, [visible, reportSheetOpen, onClose]);

  const shortDate = formatShortDailyDate(dateKey);
  const entries = data?.entries ?? [];
  const myEntry = data?.myEntry ?? null;
  const totalPlayers = data?.totalPlayers ?? entries.length;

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
            testID="daily-leaderboard-modal"
            role="dialog"
            aria-modal={true}
            aria-label="Daily Puzzle Leaderboard"
            style={styles.card}
          >
            {/* Header */}
            <View style={styles.headerRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.eyebrow}>
                  DAILY LEADERBOARD · {shortDate.toUpperCase()}
                </Text>
                <Text style={styles.title} numberOfLines={1}>
                  {puzzleTitle ? puzzleTitle.toUpperCase() : 'TOP 20 FASTEST'}
                </Text>
              </View>
              <Pressable
                testID="daily-leaderboard-close"
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close daily leaderboard"
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              >
                <Ionicons name="close" size={20} color={COLORS.textPrimary} />
              </Pressable>
            </View>

            {/* Player's Own Rank Banner */}
            <View style={styles.myRankCard} testID="daily-leaderboard-my-rank">
              {myEntry ? (
                <>
                  <View style={styles.myRankLeft}>
                    <Text style={styles.myRankLabel}>YOUR RANK</Text>
                    <Text style={styles.myRankValue}>
                      #{myEntry.rank}
                      <Text style={styles.myRankOutOf}> / {totalPlayers}</Text>
                    </Text>
                  </View>
                  <View style={styles.myRankStats}>
                    <Text style={styles.myRankStatVal}>
                      {formatCompactDuration(myEntry.elapsedSeconds)}
                    </Text>
                    <Text style={styles.myRankStatSub}>
                      {myEntry.moves} moves · {myEntry.nickname}
                    </Text>
                  </View>
                </>
              ) : (
                <Text style={styles.myRankEmpty}>
                  Solve today&apos;s Daily Puzzle to claim your spot on the leaderboard.
                </Text>
              )}
            </View>

            {/* Leaderboard List */}
            {loading ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator color={PALETTE.arcadeOrange} size="small" />
                <Text style={styles.loadingText}>Loading today&apos;s rankings...</Text>
              </View>
            ) : entries.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Ionicons name="trophy-outline" size={28} color={COLORS.textSecondary} />
                <Text style={styles.emptyTitle}>No solves recorded yet today</Text>
                <Text style={styles.emptySub}>
                  Be the first to set today&apos;s fastest Lagos time!
                </Text>
              </View>
            ) : (
              <ScrollView
                style={styles.listScroll}
                contentContainerStyle={styles.listContent}
                showsVerticalScrollIndicator={false}
              >
                {entries.map((row) => {
                  const isTopThree = row.rank <= 3;
                  return (
                    <View
                      key={`${row.rank}-${row.nickname}-${row.completedAt}`}
                      testID={
                        row.isMe
                          ? 'daily-leaderboard-row-me'
                          : `daily-leaderboard-row-${row.rank}`
                      }
                      style={[
                        styles.row,
                        row.isMe && styles.rowMe,
                      ]}
                    >
                      <View
                        style={[
                          styles.rankBadge,
                          isTopThree && styles.rankBadgeTop,
                        ]}
                      >
                        <Text
                          style={[
                            styles.rankText,
                            isTopThree && styles.rankTextTop,
                          ]}
                        >
                          #{row.rank}
                        </Text>
                      </View>
                      <View style={styles.rowNameWrap}>
                        <View style={styles.rowNameLine}>
                          <Text style={styles.rowName} numberOfLines={1}>
                            {row.nickname}
                          </Text>
                          {row.isMe ? (
                            <View style={styles.youTag}>
                              <Text style={styles.youTagText}>YOU</Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.rowMeta}>
                          {row.moves} moves · {'★'.repeat(row.stars)}
                        </Text>
                      </View>
                      <Text style={styles.rowTime}>
                        {formatCompactDuration(row.elapsedSeconds)}
                      </Text>
                    </View>
                  );
                })}
              </ScrollView>
            )}

            {/* Footer */}
            <View style={styles.footerRow}>
              <Text style={styles.footerMeta}>
                {totalPlayers} {totalPlayers === 1 ? 'solver' : 'solvers'} today · Africa/Lagos
              </Text>
              {reportTarget ? (
                <Pressable
                  testID="daily-leaderboard-report-btn"
                  onPress={() => setReportSheetOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Report today's daily picture"
                  style={({ pressed }) => [styles.reportBtn, pressed && styles.pressed]}
                >
                  <Ionicons name="flag-outline" size={14} color={COLORS.textSecondary} />
                  <Text style={styles.reportBtnText}>Report picture</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      </Modal>

      <ReportPuzzleSheet
        puzzle={
          reportSheetOpen && reportTarget
            ? toReportableMarketplacePuzzle(reportTarget)
            : null
        }
        onClose={() => setReportSheetOpen(false)}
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
    maxWidth: 420,
    maxHeight: '88%',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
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
  myRankCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: PALETTE.arcadeOrange,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  myRankLeft: {
    gap: 2,
  },
  myRankLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 11,
    letterSpacing: 0.7,
  },
  myRankValue: {
    fontFamily: FONTS.display,
    color: PALETTE.arcadeOrange,
    fontSize: 18,
  },
  myRankOutOf: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
  },
  myRankStats: {
    alignItems: 'flex-end',
    gap: 2,
  },
  myRankStatVal: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  myRankStatSub: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  myRankEmpty: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  loadingWrap: {
    alignItems: 'center',
    paddingVertical: 28,
    gap: 8,
  },
  loadingText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyWrap: {
    alignItems: 'center',
    paddingVertical: 24,
    gap: 6,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  emptySub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textAlign: 'center',
  },
  listScroll: {
    maxHeight: 340,
  },
  listContent: {
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.background,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 10,
  },
  rowMe: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: '#241F1A',
  },
  rankBadge: {
    minWidth: 34,
    height: 28,
    borderRadius: 5,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  rankBadgeTop: {
    backgroundColor: PALETTE.cream,
    borderColor: PALETTE.ink,
  },
  rankText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  rankTextTop: {
    color: PALETTE.ink,
  },
  rowNameWrap: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  rowNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowName: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  youTag: {
    backgroundColor: PALETTE.arcadeOrange,
    borderRadius: 3,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  youTagText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  rowMeta: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  rowTime: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 17,
    fontVariant: ['tabular-nums'],
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  footerMeta: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  reportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  reportBtnText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.88,
    transform: [{ scale: 0.98 }],
  },
});
