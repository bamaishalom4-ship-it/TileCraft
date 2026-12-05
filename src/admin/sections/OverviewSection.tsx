import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { fetchAdminOverview } from '../adminApi';
import type { AdminSectionId, OverviewData } from '../types';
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

export const OverviewSection: React.FC<{
  onNavigate: (section: AdminSectionId) => void;
}> = ({ onNavigate }) => {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminOverview();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const cards = data
    ? [
        { label: 'Players', value: data.counts.players, section: 'players' as AdminSectionId },
        {
          label: 'New Players Today',
          value: data.counts.newPlayersToday,
          section: 'players' as AdminSectionId,
        },
        {
          label: 'Puzzles Played',
          value: data.counts.puzzlesPlayed,
          section: 'coins' as AdminSectionId,
        },
        {
          label: 'Duels Today',
          value: data.counts.duelsToday,
          section: 'duels' as AdminSectionId,
        },
        {
          label: 'Open Reports',
          value: data.counts.openReports,
          highlight: data.counts.openReports > 0,
          section: 'reports' as AdminSectionId,
        },
        {
          label: 'Pending Photos',
          value: data.counts.pendingPhotos,
          highlight: data.counts.pendingPhotos > 0,
          section: 'pictures' as AdminSectionId,
        },
      ]
    : [];

  return (
    <View testID="admin-section-overview">
      <SectionHeader
        title="OVERVIEW"
        subtitle="Live TileCraft platform health, queues, and items requiring review."
        right={<AdminButton label="Refresh" onPress={load} compact />}
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {loading && !data ? <LoadingBox message="Loading overview metrics…" /> : null}

      {data ? (
        <>
          <View style={styles.kpiGrid}>
            {cards.map((card) => (
              <View
                key={card.label}
                style={[styles.kpiCard, card.highlight && styles.kpiCardAlert]}
              >
                <Text style={styles.kpiLabel}>{card.label}</Text>
                <Text
                  style={[
                    styles.kpiValue,
                    card.highlight && { color: PALETTE.arcadeOrange },
                  ]}
                >
                  {card.value.toLocaleString()}
                </Text>
                <AdminButton
                  label="Inspect"
                  onPress={() => onNavigate(card.section)}
                  compact
                />
              </View>
            ))}
          </View>

          <View style={styles.attentionBox}>
            <Text style={styles.blockTitle}>NEEDS ATTENTION</Text>
            {data.needsAttention.length === 0 ? (
              <EmptyBox
                title="ALL CLEAR"
                subtitle="No pending photos, open reports, or stuck duel rooms right now."
              />
            ) : (
              <View style={styles.attentionList}>
                {data.needsAttention.map((item) => {
                  const targetSection: AdminSectionId =
                    item.kind === 'pending_photo'
                      ? 'pictures'
                      : item.kind === 'open_report'
                      ? 'reports'
                      : item.kind === 'coin_outlier'
                      ? 'coins'
                      : 'duels';
                  return (
                    <View key={`${item.kind}-${item.id}`} style={styles.attentionRow}>
                      <View style={styles.attentionInfo}>
                        <View style={styles.attentionTop}>
                          <StatusPill
                            label={item.kind.replace(/_/g, ' ')}
                            tone={
                              item.severity === 'high'
                                ? 'danger'
                                : item.severity === 'medium'
                                ? 'warning'
                                : 'neutral'
                            }
                          />
                          <Text style={styles.attentionDate}>
                            {formatShortDate(item.createdAt)}
                          </Text>
                        </View>
                        <Text style={styles.attentionTitle}>{item.title}</Text>
                        <Text style={styles.attentionSub}>{item.subtitle}</Text>
                      </View>
                      <AdminButton
                        label="Open"
                        variant="primary"
                        compact
                        onPress={() => onNavigate(targetSection)}
                      />
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        </>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 20,
  },
  kpiCard: {
    flexGrow: 1,
    flexBasis: 180,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 10,
  },
  kpiCardAlert: {
    borderColor: PALETTE.arcadeOrange,
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  kpiValue: {
    fontFamily: FONTS.display,
    fontSize: 28,
    color: COLORS.textPrimary,
  },
  attentionBox: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 12,
  },
  blockTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 20,
    color: COLORS.textPrimary,
    letterSpacing: 0.6,
  },
  attentionList: {
    gap: 10,
  },
  attentionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 12,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  attentionInfo: {
    flex: 1,
    minWidth: 220,
    gap: 4,
  },
  attentionTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  attentionDate: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  attentionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  attentionSub: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
});
