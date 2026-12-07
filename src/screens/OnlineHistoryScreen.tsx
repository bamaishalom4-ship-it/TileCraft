import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { formatDuelTime } from '../engine/seededDuel';
import { shareDuelResultCard } from '../utils/shareDuelCard';
import { trackEvent } from '../services/analyticsService';
import { OnlineResultCard } from '../components/OnlineResultCard';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

/**
 * Game History Screen (opened from MORE → Game History).
 * Lists the latest 50 saved head-to-head races (each Play Again race saved individually).
 * Tapping any entry reopens its Result Card with SHARE available.
 */
export const OnlineHistoryScreen: React.FC = () => {
  const history = useOnlineDuelStore((s) => s.history);
  const inspected = useOnlineDuelStore((s) => s.inspectedHistoryEntry);
  const openHistoryDetail = useOnlineDuelStore((s) => s.openHistoryDetail);
  const closeHistoryDetail = useOnlineDuelStore((s) => s.closeHistoryDetail);
  const openOnlineModal = useOnlineDuelStore((s) => s.openOnlineModal);
  const selectTab = useAppStore((s) => s.selectTab);

  const [sharing, setSharing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const handleShare = async () => {
    if (!inspected || sharing) return;
    trackEvent(
      'share_clicked',
      inspected.sponsorId
        ? { type: 'result_card', sponsor_id: inspected.sponsorId }
        : { type: 'result_card' }
    );
    setSharing(true);
    try {
      const res = await shareDuelResultCard(inspected);
      setToast(res.message);
      setTimeout(() => setToast(null), 2400);
    } finally {
      setSharing(false);
    }
  };

  return (
    <View style={styles.root} testID="online-history-screen">
      {/* Top Bar */}
      <View style={styles.topBar}>
        <Pressable
          testID="online-history-back"
          onPress={() => selectTab('more')}
          accessibilityRole="button"
          accessibilityLabel="Back to More tab"
          style={styles.backBtn}
        >
          <Ionicons name="chevron-back" size={20} color={COLORS.textPrimary} />
        </Pressable>
        <Text style={styles.screenTitle}>GAME HISTORY</Text>
        <View style={styles.countChip}>
          <Text style={styles.countText}>{history.length}/50</Text>
        </View>
      </View>

      {history.length === 0 ? (
        <View style={styles.emptyCard} testID="online-history-empty">
          <Ionicons name="time-outline" size={34} color={COLORS.textSecondary} />
          <Text style={styles.emptyTitle}>NO RACES YET</Text>
          <Text style={styles.emptyDesc}>
            Finished head-to-head photo races are saved here automatically so you can revisit and share any result card.
          </Text>
          <Pressable
            onPress={() => {
              selectTab('more');
              setTimeout(() => openOnlineModal(), 50);
            }}
            accessibilityRole="button"
            accessibilityLabel="Start an online race"
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryBtnText}>PLAY ONLINE</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        >
          {history.map((entry) => {
            const isWin = entry.outcome === 'win';
            const badgeText = isWin ? 'WIN' : 'LOSS';
            const winTime =
              entry.winningTimeMs !== null
                ? formatDuelTime(entry.winningTimeMs)
                : '--:--.-';
            const detailLine = isWin
              ? `${entry.gridSize}×${entry.gridSize} · Won in ${winTime} (${entry.opponentName}: ${entry.opponentTilesCorrect}/${entry.totalTiles})`
              : `${entry.gridSize}×${entry.gridSize} · ${entry.winnerName} won in ${winTime} (You: ${entry.myTilesCorrect}/${entry.totalTiles})`;

            return (
              <Pressable
                key={entry.id}
                testID={`history-item-${entry.code}-r${entry.raceNumber}`}
                onPress={() => openHistoryDetail(entry)}
                accessibilityRole="button"
                accessibilityLabel={`${entry.gridSize} by ${entry.gridSize} race against ${entry.opponentName}, ${badgeText}`}
                style={({ pressed }) => [
                  styles.entryCard,
                  pressed && styles.pressed,
                ]}
              >
                {entry.photoThumbUri ? (
                  <Image
                    source={{ uri: entry.photoThumbUri }}
                    style={styles.thumb}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={styles.thumbFallback}>
                    <Ionicons
                      name="image-outline"
                      size={20}
                      color={COLORS.textSecondary}
                    />
                  </View>
                )}

                <View style={styles.entryBody}>
                  <View style={styles.entryTopRow}>
                    <Text style={styles.entryOpponent} numberOfLines={1}>
                      vs {entry.opponentName}
                    </Text>
                    <View
                      style={[styles.outcomeBadge, isWin && styles.outcomeWin]}
                    >
                      <Text
                        style={[
                          styles.outcomeBadgeText,
                          isWin && styles.outcomeWinText,
                        ]}
                      >
                        {badgeText}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.entryTimes} numberOfLines={1}>
                    {detailLine}
                  </Text>

                  <Text style={styles.entryDate}>
                    Score {entry.mySessionScore}-{entry.opponentSessionScore} ·{' '}
                    {new Date(entry.playedAt).toLocaleDateString()}
                  </Text>
                </View>

                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={COLORS.textSecondary}
                />
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Detail Side-by-Side Result Card Modal */}
      <Modal
        visible={Boolean(inspected)}
        transparent
        animationType="fade"
        onRequestClose={closeHistoryDetail}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.detailWrap} testID="online-history-detail-modal">
            {inspected ? <OnlineResultCard entry={inspected} compact /> : null}

            {toast ? (
              <View style={styles.toast}>
                <Text style={styles.toastText}>{toast}</Text>
              </View>
            ) : null}

            <Pressable
              testID="online-history-detail-share"
              onPress={handleShare}
              disabled={sharing}
              accessibilityRole="button"
              accessibilityLabel="Share saved result card"
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              {sharing ? (
                <ActivityIndicator color={PALETTE.ink} />
              ) : (
                <>
                  <Ionicons name="share-outline" size={18} color={PALETTE.ink} />
                  <Text style={styles.primaryBtnText}>SHARE</Text>
                </>
              )}
            </Pressable>

            <Pressable
              testID="online-history-detail-close"
              onPress={closeHistoryDetail}
              accessibilityRole="button"
              accessibilityLabel="Close result card"
              style={styles.closeBtn}
            >
              <Text style={styles.closeBtnText}>CLOSE</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    backgroundColor: COLORS.background,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 14,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 1.2,
  },
  countChip: {
    minWidth: 48,
    height: 32,
    borderRadius: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  countText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  emptyCard: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 24,
    gap: 12,
  },
  emptyTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 22,
  },
  emptyDesc: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  scroll: {
    flex: 1,
  },
  listContent: {
    gap: 10,
    paddingBottom: 20,
  },
  entryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 10,
    minHeight: 74,
  },
  thumb: {
    width: 54,
    height: 54,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  thumbFallback: {
    width: 54,
    height: 54,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryBody: {
    flex: 1,
    gap: 3,
  },
  entryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  entryOpponent: {
    flex: 1,
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
  },
  outcomeBadge: {
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  outcomeWin: {
    backgroundColor: PALETTE.arcadeOrange,
    borderColor: PALETTE.ink,
  },
  outcomeBadgeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 12,
  },
  outcomeWinText: {
    color: PALETTE.ink,
  },
  entryTimes: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  entryDate: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 11, 13, 0.86)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  detailWrap: {
    width: '100%',
    maxWidth: 420,
    gap: 10,
    alignItems: 'center',
  },
  toast: {
    backgroundColor: PALETTE.cream,
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  toastText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 15,
  },
  primaryBtn: {
    width: '100%',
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
    letterSpacing: 1,
  },
  closeBtn: {
    width: '100%',
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 16,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
