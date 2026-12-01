import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { DuelHistoryEntry } from '../types/onlineDuel';
import { formatDuelTime } from '../engine/seededDuel';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

interface OnlineResultCardProps {
  entry: DuelHistoryEntry;
  compact?: boolean;
}

/**
 * Reusable side-by-side Result Card for a single-size head-to-head race.
 * Shows: photo thumbnail, size badge, winner marker, winning time,
 * other player's tiles placed (e.g. 6/8 placed), hints used, PERSONAL BEST badge,
 * and running session score ("You 2 - 1 Maya").
 */
export const OnlineResultCard: React.FC<OnlineResultCardProps> = ({
  entry,
  compact = false,
}) => {
  const iWon = entry.outcome === 'win';
  const myStat =
    iWon && entry.winningTimeMs !== null
      ? formatDuelTime(entry.winningTimeMs)
      : `${entry.myTilesCorrect}/${entry.totalTiles} placed`;
  const oppStat =
    !iWon && entry.winningTimeMs !== null
      ? formatDuelTime(entry.winningTimeMs)
      : `${entry.opponentTilesCorrect}/${entry.totalTiles} placed`;

  return (
    <View style={styles.card} testID="online-side-by-side-card">
      {/* Top Row: Square Photo + Size + Winner Banner */}
      <View style={styles.heroRow}>
        {entry.photoThumbUri ? (
          <Image
            source={{ uri: entry.photoThumbUri }}
            style={[styles.photoThumb, compact && styles.photoThumbCompact]}
            resizeMode="cover"
          />
        ) : (
          <View
            style={[
              styles.photoPlaceholder,
              compact && styles.photoThumbCompact,
            ]}
          >
            <Text style={styles.photoPlaceholderText}>PHOTO</Text>
          </View>
        )}

        <View style={styles.heroMeta}>
          <View style={styles.topTagRow}>
            <View style={styles.sizeBadge}>
              <Text style={styles.sizeBadgeText}>
                {entry.gridSize}×{entry.gridSize} RACE
              </Text>
            </View>
            {entry.isPersonalBest && iWon ? (
              <View style={styles.pbBadge} testID="result-personal-best">
                <Text style={styles.pbBadgeText}>PERSONAL BEST</Text>
              </View>
            ) : null}
          </View>

          <View
            style={[styles.outcomeBanner, iWon && styles.outcomeBannerWin]}
            testID="online-outcome-banner"
          >
            <Text
              style={[styles.outcomeText, iWon && styles.outcomeTextWin]}
              numberOfLines={1}
            >
              {entry.winnerName.toUpperCase()} WINS
            </Text>
          </View>

          <Text style={styles.dateText}>
            {new Date(entry.playedAt).toLocaleDateString()} · Code {entry.code}
            {entry.winReason === 'opponent_disconnected'
              ? ' · Disconnect forfeit'
              : ''}
          </Text>
        </View>
      </View>

      {/* Side-by-side Player Panels */}
      <View style={styles.versusRow}>
        <View style={[styles.playerCol, iWon && styles.playerColWinner]}>
          <Text style={[styles.roleTag, iWon && styles.roleTagWinner]}>
            {iWon ? '★ WINNER' : 'YOU'}
          </Text>
          <Text style={styles.playerName} numberOfLines={1}>
            {entry.myName}
          </Text>
          <Text
            testID="result-my-stat"
            style={[styles.primaryStat, iWon && styles.primaryStatWinner]}
          >
            {myStat}
          </Text>
          <Text style={styles.hintMeta} testID="result-my-hints">
            {entry.myHintsUsed > 0
              ? `${entry.myHintsUsed} hint${entry.myHintsUsed === 1 ? '' : 's'} used`
              : 'No hints'}
          </Text>
        </View>

        <View style={[styles.playerCol, !iWon && styles.playerColWinner]}>
          <Text style={[styles.roleTag, !iWon && styles.roleTagWinner]}>
            {!iWon ? '★ WINNER' : 'FRIEND'}
          </Text>
          <Text style={styles.playerName} numberOfLines={1}>
            {entry.opponentName}
          </Text>
          <Text
            testID="result-opp-stat"
            style={[styles.primaryStat, !iWon && styles.primaryStatWinner]}
          >
            {oppStat}
          </Text>
          <Text style={styles.hintMeta} testID="result-opp-hints">
            {entry.opponentHintsUsed > 0
              ? `${entry.opponentHintsUsed} hint${entry.opponentHintsUsed === 1 ? '' : 's'} used`
              : 'No hints'}
          </Text>
        </View>
      </View>

      {/* Running Session Score */}
      <View style={styles.scoreStrip} testID="result-session-score">
        <Text style={styles.scoreLabel}>SESSION SCORE</Text>
        <Text style={styles.scoreValue}>
          You {entry.mySessionScore} - {entry.opponentSessionScore}{' '}
          {entry.opponentName}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    width: '100%',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 12,
    gap: 10,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  photoThumb: {
    width: 78,
    height: 78,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.border,
  },
  photoThumbCompact: {
    width: 68,
    height: 68,
  },
  photoPlaceholder: {
    width: 78,
    height: 78,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoPlaceholderText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  heroMeta: {
    flex: 1,
    gap: 5,
  },
  topTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  sizeBadge: {
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  sizeBadgeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  pbBadge: {
    backgroundColor: PALETTE.cream,
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  pbBadgeText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 12,
  },
  outcomeBanner: {
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 6,
    paddingHorizontal: 9,
    paddingVertical: 5,
    alignSelf: 'flex-start',
  },
  outcomeBannerWin: {
    backgroundColor: PALETTE.arcadeOrange,
    borderColor: PALETTE.ink,
  },
  outcomeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 17,
    letterSpacing: 0.6,
  },
  outcomeTextWin: {
    color: PALETTE.ink,
  },
  dateText: {
    color: COLORS.textSecondary,
    fontSize: 11,
  },
  versusRow: {
    flexDirection: 'row',
    gap: 8,
  },
  playerCol: {
    flex: 1,
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    padding: 10,
    alignItems: 'center',
    gap: 4,
  },
  playerColWinner: {
    borderColor: PALETTE.arcadeOrange,
  },
  roleTag: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 12,
    letterSpacing: 0.6,
  },
  roleTagWinner: {
    color: PALETTE.arcadeOrange,
  },
  playerName: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
  },
  primaryStat: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 22,
    fontVariant: ['tabular-nums'],
    marginVertical: 2,
  },
  primaryStatWinner: {
    color: PALETTE.arcadeOrange,
  },
  hintMeta: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  scoreStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surfaceDeep,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 8,
  },
  scoreLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  scoreValue: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 17,
  },
});
