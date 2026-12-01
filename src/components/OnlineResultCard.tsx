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
 * Reusable side-by-side 2-player Result Card shown on OnlineResultsScreen
 * and when reopening any saved match in Game History.
 */
export const OnlineResultCard: React.FC<OnlineResultCardProps> = ({
  entry,
  compact = false,
}) => {
  const outcomeTitle = entry.opponentLeft
    ? 'OPPONENT LEFT · YOU WIN'
    : entry.outcome === 'win'
    ? `WINNER: ${entry.myName.toUpperCase()}`
    : entry.outcome === 'loss'
    ? `WINNER: ${entry.opponentName.toUpperCase()}`
    : 'TIE GAME';

  return (
    <View style={styles.card} testID="online-side-by-side-card">
      {/* Top Row: Square Photo + Outcome Banner */}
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
          <Text style={styles.eyebrow}>DUEL RESULT</Text>
          <View
            style={[
              styles.outcomeBanner,
              entry.outcome === 'win' && styles.outcomeBannerWin,
            ]}
            testID="online-outcome-banner"
          >
            <Text
              style={[
                styles.outcomeText,
                entry.outcome === 'win' && styles.outcomeTextWin,
              ]}
              numberOfLines={2}
            >
              {outcomeTitle}
            </Text>
          </View>
          <Text style={styles.dateText}>
            {new Date(entry.playedAt).toLocaleDateString()} · Code {entry.code}
          </Text>
        </View>
      </View>

      {/* Column Headers */}
      <View style={styles.headerRow}>
        <Text style={[styles.colHeader, styles.colLeft]} numberOfLines={1}>
          {entry.myName.toUpperCase()}
        </Text>
        <Text style={styles.colMidHeader}>BOARD</Text>
        <Text style={[styles.colHeader, styles.colRight]} numberOfLines={1}>
          {entry.opponentName.toUpperCase()}
        </Text>
      </View>

      {/* Per-Round Rows: 3x3, 4x4, 5x5 */}
      <View style={styles.rowsWrap}>
        {entry.rounds.map((r) => (
          <View key={r.gridSize} style={styles.roundRow}>
            <View style={styles.sideCellLeft}>
              <Text
                style={[
                  styles.timeText,
                  r.roundWinner === 'me' && styles.timeTextWinner,
                ]}
              >
                {r.myTimeMs !== null ? formatDuelTime(r.myTimeMs) : '--:--.-'}
              </Text>
              <View style={styles.tagRow}>
                {r.isPersonalBest ? (
                  <Text style={styles.pbTag} testID={`pb-badge-${r.gridSize}`}>
                    PB
                  </Text>
                ) : null}
                {r.myHints > 0 ? (
                  <Text style={styles.hintTag}>
                    {r.myHints}h
                  </Text>
                ) : null}
              </View>
            </View>

            <View style={styles.gridBadge}>
              <Text style={styles.gridBadgeText}>
                {r.gridSize}×{r.gridSize}
              </Text>
            </View>

            <View style={styles.sideCellRight}>
              <Text
                style={[
                  styles.timeText,
                  r.roundWinner === 'opponent' && styles.timeTextWinner,
                ]}
              >
                {r.opponentTimeMs !== null
                  ? formatDuelTime(r.opponentTimeMs)
                  : '--:--.-'}
              </Text>
              {r.opponentHints > 0 ? (
                <Text style={styles.hintTag}>{r.opponentHints}h</Text>
              ) : null}
            </View>
          </View>
        ))}
      </View>

      {/* Total Row */}
      <View style={styles.totalRow}>
        <Text
          style={[
            styles.totalTime,
            entry.outcome === 'win' && styles.timeTextWinner,
          ]}
        >
          {entry.myTotalMs !== null ? formatDuelTime(entry.myTotalMs) : '--:--.-'}
        </Text>
        <Text style={styles.totalLabel}>TOTAL</Text>
        <Text
          style={[
            styles.totalTime,
            styles.totalTimeRight,
            entry.outcome === 'loss' && styles.timeTextWinner,
          ]}
        >
          {entry.opponentTotalMs !== null
            ? formatDuelTime(entry.opponentTotalMs)
            : '--:--.-'}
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
    width: 64,
    height: 64,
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
  eyebrow: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
    letterSpacing: 0.8,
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
    fontSize: 16,
    letterSpacing: 0.6,
  },
  outcomeTextWin: {
    color: PALETTE.ink,
  },
  dateText: {
    color: COLORS.textSecondary,
    fontSize: 11,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
    paddingBottom: 6,
  },
  colHeader: {
    flex: 1,
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 15,
  },
  colLeft: {
    textAlign: 'left',
  },
  colMidHeader: {
    width: 56,
    textAlign: 'center',
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  colRight: {
    textAlign: 'right',
  },
  rowsWrap: {
    gap: 6,
  },
  roundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.background,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  sideCellLeft: {
    flex: 1,
    alignItems: 'flex-start',
    gap: 2,
  },
  sideCellRight: {
    flex: 1,
    alignItems: 'flex-end',
    gap: 2,
  },
  timeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
    fontVariant: ['tabular-nums'],
  },
  timeTextWinner: {
    color: PALETTE.arcadeOrange,
  },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pbTag: {
    fontFamily: FONTS.pixel,
    backgroundColor: PALETTE.cream,
    color: PALETTE.ink,
    fontSize: 11,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
  },
  hintTag: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  gridBadge: {
    width: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridBadgeText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 16,
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surfaceDeep,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  totalTime: {
    flex: 1,
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 20,
    fontVariant: ['tabular-nums'],
  },
  totalTimeRight: {
    textAlign: 'right',
  },
  totalLabel: {
    width: 60,
    textAlign: 'center',
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
  },
});
