import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  SOLO_DAILY_COIN_CAP,
  SOLO_FULL_REWARD_WINS,
  SOLO_MIN_PLAUSIBLE_MOVES,
  SOLO_MIN_PLAUSIBLE_SECONDS,
} from '../../utils/soloRewardCap';
import { fetchAdminCoinTransactions } from '../adminApi';
import type { AdminCoinTransaction } from '../types';
import {
  AdminButton,
  EmptyBox,
  ErrorBanner,
  formatShortDate,
  LoadingBox,
  SectionHeader,
  StatusPill,
} from '../components/AdminPrimitives';
import { COLORS, FONTS, PALETTE } from '../../theme/tokens';

export const CoinsSection: React.FC = () => {
  const [txs, setTxs] = useState<AdminCoinTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [outliersOnly, setOutliersOnly] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAdminCoinTransactions();
      setTxs(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load coin transactions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const outlierCount = txs.filter((t) => t.isOutlier).length;
  const visibleTxs = outliersOnly ? txs.filter((t) => t.isOutlier) : txs;

  return (
    <View testID="admin-section-coins">
      <SectionHeader
        title="COINS & REWARDS"
        subtitle="Read-only view of current coin economy rules and ledger transactions with outlier flagging."
        right={<AdminButton label="Refresh" onPress={load} compact />}
      />

      {/* Read-Only Coin Rules Card */}
      <View style={styles.rulesCard}>
        <View style={styles.rulesHeader}>
          <Text style={styles.cardHeading}>ECONOMY RULES</Text>
          <StatusPill label="READ-ONLY" tone="neutral" />
        </View>
        <View style={styles.rulesGrid}>
          <View style={styles.ruleItem}>
            <Text style={styles.ruleLabel}>3×3 Win Reward (3★ max)</Text>
            <Text style={styles.ruleValue}>+35 coins</Text>
            <Text style={styles.ruleHint}>Base +15 + 3★ bonus +20 (4×4: +50 max, 5×5: +80 max)</Text>
          </View>
          <View style={styles.ruleItem}>
            <Text style={styles.ruleLabel}>Daily Solo Cap</Text>
            <Text style={styles.ruleValue}>{SOLO_DAILY_COIN_CAP} coins / day</Text>
            <Text style={styles.ruleHint}>
              Full rate for first {SOLO_FULL_REWARD_WINS} wins, then 50% until cap
            </Text>
          </View>
          <View style={styles.ruleItem}>
            <Text style={styles.ruleLabel}>Minimum-Time & Move Rule</Text>
            <Text style={styles.ruleValue}>
              3×3: {SOLO_MIN_PLAUSIBLE_SECONDS[3]}s · 4×4: {SOLO_MIN_PLAUSIBLE_SECONDS[4]}s · 5×5:{' '}
              {SOLO_MIN_PLAUSIBLE_SECONDS[5]}s
            </Text>
            <Text style={styles.ruleHint}>
              Min moves — 3×3: {SOLO_MIN_PLAUSIBLE_MOVES[3]}, 4×4: {SOLO_MIN_PLAUSIBLE_MOVES[4]},
              5×5: {SOLO_MIN_PLAUSIBLE_MOVES[5]}
            </Text>
          </View>
        </View>
      </View>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      <View style={styles.filterRow}>
        <Pressable
          onPress={() => setOutliersOnly(false)}
          style={[styles.filterBtn, !outliersOnly && styles.filterBtnActive]}
        >
          <Text style={[styles.filterText, !outliersOnly && styles.filterTextActive]}>
            All Transactions ({txs.length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setOutliersOnly(true)}
          style={[styles.filterBtn, outliersOnly && styles.filterBtnActive]}
        >
          <Text style={[styles.filterText, outliersOnly && styles.filterTextActive]}>
            Flagged Outliers ({outlierCount})
          </Text>
        </Pressable>
      </View>

      {loading && txs.length === 0 ? (
        <LoadingBox message="Loading transactions…" />
      ) : visibleTxs.length === 0 ? (
        <EmptyBox
          title="NO TRANSACTIONS"
          subtitle={
            outliersOnly
              ? 'No coin ledger outliers detected.'
              : 'No coin transactions recorded yet.'
          }
        />
      ) : (
        <View style={styles.tableCard}>
          {visibleTxs.map((tx) => (
            <View
              key={tx.id}
              style={[styles.txRow, tx.isOutlier && styles.txRowOutlier]}
            >
              <View style={styles.txLeft}>
                <View style={styles.txBadges}>
                  <Text style={styles.txUser}>{tx.username}</Text>
                  <StatusPill label={tx.txType} tone="neutral" />
                  {tx.isOutlier ? <StatusPill label="OUTLIER" tone="danger" /> : null}
                </View>
                <Text style={styles.txMeta}>
                  {formatShortDate(tx.createdAt)}
                  {tx.note ? ` · Note: ${tx.note}` : ''}
                  {tx.referenceId ? ` · Ref: ${tx.referenceId}` : ''}
                </Text>
                {tx.outlierReason ? (
                  <Text style={styles.outlierText}>Flag: {tx.outlierReason}</Text>
                ) : null}
              </View>
              <View style={styles.txRight}>
                <Text
                  style={[
                    styles.txDelta,
                    { color: tx.delta >= 0 ? '#6CE0B8' : '#FF9E94' },
                  ]}
                >
                  {tx.delta >= 0 ? `+${tx.delta}` : tx.delta}
                </Text>
                <Text style={styles.txMeta}>Bal: {tx.balanceAfter}</Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  rulesCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 12,
    marginBottom: 16,
  },
  rulesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardHeading: {
    fontFamily: FONTS.pixel,
    fontSize: 19,
    color: COLORS.textPrimary,
  },
  rulesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  ruleItem: {
    flexGrow: 1,
    flexBasis: 220,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: 6,
    padding: 12,
    gap: 4,
  },
  ruleLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
    textTransform: 'uppercase',
  },
  ruleValue: {
    fontFamily: FONTS.pixel,
    fontSize: 18,
    color: PALETTE.arcadeOrange,
  },
  ruleHint: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  filterBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.surface,
    justifyContent: 'center',
  },
  filterBtnActive: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: '#312010',
  },
  filterText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  filterTextActive: {
    color: PALETTE.arcadeOrange,
  },
  tableCard: {
    gap: 8,
  },
  txRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.surface,
  },
  txRowOutlier: {
    borderColor: PALETTE.brickRed,
    backgroundColor: '#281818',
  },
  txLeft: {
    flex: 1,
    gap: 4,
  },
  txBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  txUser: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  txMeta: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  outlierText: {
    fontSize: 12,
    color: '#FF9E94',
    fontWeight: '700',
  },
  txRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  txDelta: {
    fontFamily: FONTS.pixel,
    fontSize: 18,
  },
});
