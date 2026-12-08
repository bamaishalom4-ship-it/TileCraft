import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { fetchAdminAnalyticsStats } from '../adminApi';
import type {
  AnalyticsDailyPoint,
  AnalyticsRange,
  AnalyticsStatsData,
} from '../types';
import {
  AdminButton,
  downloadCsvFile,
  EmptyBox,
  ErrorBanner,
  LoadingBox,
  SectionHeader,
  StatusPill,
} from '../components/AdminPrimitives';
import { COLORS, FONTS, PALETTE } from '../../theme/tokens';
import { formatBoardAcceptanceRate } from '../../utils/boardRoomUtils';
import { formatPushGrantedRate } from '../../utils/liveRacesWidgetUtils';

const RANGE_OPTIONS: { id: AnalyticsRange; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: 'all', label: 'All Time' },
];

function formatShortDay(isoDay: string): string {
  const parts = isoDay.split('-');
  if (parts.length !== 3) return isoDay;
  const monthIdx = Number(parts[1]) - 1;
  const dayNum = Number(parts[2]);
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return `${months[monthIdx] ?? parts[1]} ${dayNum}`;
}

function formatPlacementLabel(placement: string): string {
  if (placement === 'pack' || placement === 'sponsored_pack') return 'Sponsored Pack';
  if (placement === 'featured' || placement === 'featured_community_pick') {
    return 'Featured Pick';
  }
  if (placement === 'race_room' || placement === 'branded_race_room') {
    return 'Branded Race Room';
  }
  return placement;
}

interface BarChartSeriesProps {
  title: string;
  subtitle: string;
  testID: string;
  points: AnalyticsDailyPoint[];
  primaryLabel: string;
  primaryColor: string;
  getPrimary: (p: AnalyticsDailyPoint) => number;
  secondaryLabel?: string;
  secondaryColor?: string;
  getSecondary?: (p: AnalyticsDailyPoint) => number;
}

const DailyBarChart: React.FC<BarChartSeriesProps> = ({
  title,
  subtitle,
  testID,
  points,
  primaryLabel,
  primaryColor,
  getPrimary,
  secondaryLabel,
  secondaryColor,
  getSecondary,
}) => {
  const visiblePoints = points.slice(-14);
  const maxVal = useMemo(() => {
    let m = 1;
    for (const p of visiblePoints) {
      m = Math.max(m, getPrimary(p), getSecondary ? getSecondary(p) : 0);
    }
    return m;
  }, [visiblePoints, getPrimary, getSecondary]);

  const hasAnyNonZero = visiblePoints.some(
    (p) => getPrimary(p) > 0 || (getSecondary ? getSecondary(p) > 0 : false)
  );

  return (
    <View style={styles.chartCard} testID={testID}>
      <View style={styles.chartHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.blockTitle}>{title}</Text>
          <Text style={styles.chartSubtitle}>{subtitle}</Text>
        </View>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: primaryColor }]} />
            <Text style={styles.legendText}>{primaryLabel}</Text>
          </View>
          {secondaryLabel && secondaryColor ? (
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: secondaryColor }]} />
              <Text style={styles.legendText}>{secondaryLabel}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {visiblePoints.length === 0 || !hasAnyNonZero ? (
        <View style={styles.chartEmpty}>
          <Text style={styles.chartEmptyText}>No recorded activity in this range yet.</Text>
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.barsContainer}
        >
          {visiblePoints.map((pt) => {
            const v1 = getPrimary(pt);
            const v2 = getSecondary ? getSecondary(pt) : 0;
            const h1 = Math.max(v1 > 0 ? 6 : 2, Math.round((v1 / maxVal) * 104));
            const h2 = Math.max(v2 > 0 ? 6 : 2, Math.round((v2 / maxVal) * 104));
            return (
              <View key={pt.day} style={styles.barGroup}>
                <Text style={styles.barCountLabel}>
                  {getSecondary ? `${v1}/${v2}` : String(v1)}
                </Text>
                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        height: h1,
                        backgroundColor: primaryColor,
                        opacity: v1 > 0 ? 1 : 0.25,
                      },
                    ]}
                  />
                  {getSecondary && secondaryColor ? (
                    <View
                      style={[
                        styles.barFill,
                        {
                          height: h2,
                          backgroundColor: secondaryColor,
                          opacity: v2 > 0 ? 1 : 0.25,
                        },
                      ]}
                    />
                  ) : null}
                </View>
                <Text style={styles.barDayLabel}>{formatShortDay(pt.day)}</Text>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
};

export const StatsSection: React.FC = () => {
  const [range, setRange] = useState<AnalyticsRange>('7d');
  const [data, setData] = useState<AnalyticsStatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [csvNotice, setCsvNotice] = useState<string | null>(null);

  const load = useCallback(async (selectedRange: AnalyticsRange) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminAnalyticsStats(selectedRange);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics stats.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(range);
  }, [range, load]);

  const handleExportSponsorCsv = () => {
    if (!data || data.sponsorReport.length === 0) return;
    const today = new Date().toISOString().slice(0, 10);
    downloadCsvFile(
      `tilecraft-sponsor-report-${range}-${today}.csv`,
      ['Sponsor', 'Sponsor ID', 'Placement', 'Impressions', 'Clicks', 'CTR (%)', 'Date Range'],
      data.sponsorReport.map((row) => [
        row.sponsorName,
        row.sponsorId,
        formatPlacementLabel(row.placement),
        row.impressions,
        row.clicks,
        `${row.ctr.toFixed(2)}%`,
        range,
      ])
    );
    setCsvNotice(`Exported ${data.sponsorReport.length} sponsor row(s) to CSV.`);
    setTimeout(() => setCsvNotice(null), 3200);
  };

  const summary = data?.summary;

  return (
    <View testID="admin-section-stats" style={styles.root}>
      <SectionHeader
        title="STATS"
        subtitle="Anonymous, privacy-first usage metrics and sponsor performance (no personal data collected)."
        right={
          <AdminButton
            testID="stats-refresh-btn"
            label="Refresh"
            onPress={() => load(range)}
            compact
          />
        }
      />

      {/* Date Range Picker */}
      <View style={styles.rangeRow} testID="stats-range-picker">
        {RANGE_OPTIONS.map((opt) => {
          const active = range === opt.id;
          return (
            <Pressable
              key={opt.id}
              testID={`stats-range-${opt.id}`}
              onPress={() => setRange(opt.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={[styles.rangePill, active && styles.rangePillActive]}
            >
              <Text style={[styles.rangeText, active && styles.rangeTextActive]}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
        {summary ? (
          <View style={styles.totalEventsWrap}>
            <StatusPill
              label={`${summary.totalEvents.toLocaleString()} events`}
              tone="neutral"
            />
          </View>
        ) : null}
      </View>

      {error ? <ErrorBanner message={error} onRetry={() => load(range)} /> : null}
      {loading && !data ? <LoadingBox message="Loading anonymous usage stats…" /> : null}
      {!loading && !error && data && !summary ? (
        <ErrorBanner
          message="Stats data format mismatch from server RPC. Please apply migration 025 and click Refresh."
          onRetry={() => load(range)}
        />
      ) : null}

      {data && summary ? (
        summary.totalEvents === 0 ? (
          <EmptyBox
            title="NO ANALYTICS EVENTS YET"
            subtitle="Play a puzzle, run a duel, or view a sponsor placement to see live anonymous stats here."
          />
        ) : (
          <>
            {/* KPI Summary Cards */}
            <View style={styles.kpiGrid} testID="stats-kpi-grid">
              <View style={styles.kpiCard} testID="stats-card-active-devices">
                <Text style={styles.kpiLabel}>Active Devices</Text>
                <Text style={[styles.kpiValue, { color: PALETTE.arcadeOrange }]}>
                  {summary.activeDevices.toLocaleString()}
                </Text>
                <Text style={styles.kpiMeta}>Unique anonymous devices</Text>
              </View>

              <View style={styles.kpiCard} testID="stats-card-new-devices">
                <Text style={styles.kpiLabel}>New Devices</Text>
                <Text style={styles.kpiValue}>
                  {summary.newDevices.toLocaleString()}
                </Text>
                <Text style={styles.kpiMeta}>First seen in selected range</Text>
              </View>

              <View style={styles.kpiCard} testID="stats-card-puzzles-completed">
                <Text style={styles.kpiLabel}>Puzzles Completed</Text>
                <Text style={styles.kpiValue}>
                  {summary.puzzlesCompleted.toLocaleString()}
                </Text>
                <Text style={styles.kpiMeta}>
                  {summary.puzzlesStarted.toLocaleString()} started ·{' '}
                  {summary.puzzlesAbandoned.toLocaleString()} abandoned
                </Text>
              </View>

              <View style={styles.kpiCard} testID="stats-card-completion-rate">
                <Text style={styles.kpiLabel}>Completion Rate</Text>
                <Text style={styles.kpiValue}>
                  {summary.completionRate.toFixed(1)}%
                </Text>
                <Text style={styles.kpiMeta}>
                  {summary.avgPuzzlesPerActiveDevice.toFixed(2)} avg / active device
                </Text>
              </View>

              <View style={styles.kpiCard} testID="stats-card-d1-return">
                <Text style={styles.kpiLabel}>Day-1 Return</Text>
                <Text style={styles.kpiValue}>
                  {summary.day1Eligible > 0
                    ? `${summary.day1ReturnRate.toFixed(1)}%`
                    : '—'}
                </Text>
                <Text style={styles.kpiMeta}>
                  {summary.day1Eligible > 0
                    ? `${summary.day1Eligible} eligible cohort device(s)`
                    : 'Needs devices older than 1 day'}
                </Text>
              </View>

              <View style={styles.kpiCard} testID="stats-card-d7-return">
                <Text style={styles.kpiLabel}>Day-7 Return</Text>
                <Text style={styles.kpiValue}>
                  {summary.day7Eligible > 0
                    ? `${summary.day7ReturnRate.toFixed(1)}%`
                    : '—'}
                </Text>
                <Text style={styles.kpiMeta}>
                  {summary.day7Eligible > 0
                    ? `${summary.day7Eligible} eligible cohort device(s)`
                    : 'Needs devices older than 7 days'}
                </Text>
              </View>

              <View style={styles.kpiCard} testID="stats-card-duels-finished">
                <Text style={styles.kpiLabel}>Duels Finished</Text>
                <Text style={styles.kpiValue}>
                  {summary.duelsFinished.toLocaleString()}
                </Text>
                <Text style={styles.kpiMeta}>
                  {summary.duelsCreated.toLocaleString()} created ·{' '}
                  {summary.duelsAbandoned.toLocaleString()} abandoned
                </Text>
              </View>

              <View style={styles.kpiCard} testID="stats-card-avg-puzzles">
                <Text style={styles.kpiLabel}>Puzzles / Device</Text>
                <Text style={styles.kpiValue}>
                  {summary.avgPuzzlesPerActiveDevice.toFixed(2)}
                </Text>
                <Text style={styles.kpiMeta}>Completed per active device</Text>
              </View>
            </View>

            {/* Simple Daily Charts */}
            <View style={styles.chartsStack}>
              <DailyBarChart
                testID="stats-chart-active-devices"
                title="DAILY ACTIVE DEVICES"
                subtitle="Unique active vs. new anonymous devices per UTC day (last 14 active days)."
                points={data.dailySeries}
                primaryLabel="Active"
                primaryColor={PALETTE.arcadeOrange}
                getPrimary={(p) => p.activeDevices}
                secondaryLabel="New"
                secondaryColor="#6CE0B8"
                getSecondary={(p) => p.newDevices}
              />

              <DailyBarChart
                testID="stats-chart-puzzles"
                title="PUZZLES PER DAY"
                subtitle="Puzzles started vs. completed per UTC day."
                points={data.dailySeries}
                primaryLabel="Started"
                primaryColor="#9EA4AE"
                getPrimary={(p) => p.puzzlesStarted}
                secondaryLabel="Completed"
                secondaryColor={PALETTE.arcadeOrange}
                getSecondary={(p) => p.puzzlesCompleted}
              />

              <DailyBarChart
                testID="stats-chart-duels"
                title="DUELS PER DAY"
                subtitle="Online duels created vs. finished per UTC day."
                points={data.dailySeries}
                primaryLabel="Created"
                primaryColor="#9EA4AE"
                getPrimary={(p) => p.duelsCreated}
                secondaryLabel="Finished"
                secondaryColor="#6CE0B8"
                getSecondary={(p) => p.duelsFinished}
              />
            </View>

            {/* Board Room Funnel (Zero PII) */}
            <View style={styles.sponsorBox} testID="stats-board-room-funnel">
              <View style={styles.sponsorHeader}>
                <View style={{ flex: 1, minWidth: 220 }}>
                  <Text style={styles.blockTitle}>BOARD ROOM FUNNEL</Text>
                  <Text style={styles.chartSubtitle}>
                    Open listings, join requests, acceptances, expiries, and acceptance rate in selected range.
                  </Text>
                </View>
              </View>
              <View style={styles.kpiGrid}>
                <View style={styles.kpiCard} testID="stats-board-listings">
                  <Text style={styles.kpiLabel}>Listings</Text>
                  <Text style={styles.kpiValue}>
                    {(data.boardRoomFunnel?.listings ?? 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiMeta}>Posted to Board Room</Text>
                </View>
                <View style={styles.kpiCard} testID="stats-board-requests">
                  <Text style={styles.kpiLabel}>Requests</Text>
                  <Text style={styles.kpiValue}>
                    {(data.boardRoomFunnel?.requests ?? 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiMeta}>Ask to join taps</Text>
                </View>
                <View style={styles.kpiCard} testID="stats-board-accepted">
                  <Text style={styles.kpiLabel}>Accepted</Text>
                  <Text style={styles.kpiValue}>
                    {(data.boardRoomFunnel?.accepted ?? 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiMeta}>
                    {(data.boardRoomFunnel?.rejected ?? 0).toLocaleString()} rejected/timed out
                  </Text>
                </View>
                <View style={styles.kpiCard} testID="stats-board-expired">
                  <Text style={styles.kpiLabel}>Expired</Text>
                  <Text style={styles.kpiValue}>
                    {(data.boardRoomFunnel?.expired ?? 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiMeta}>5-min listings ended</Text>
                </View>
                <View style={styles.kpiCard} testID="stats-board-acceptance-rate">
                  <Text style={styles.kpiLabel}>Acceptance Rate</Text>
                  <Text style={styles.kpiValue}>
                    {formatBoardAcceptanceRate(data.boardRoomFunnel?.acceptanceRate)}
                  </Text>
                  <Text style={styles.kpiMeta}>Accepted / requests</Text>
                </View>
              </View>
            </View>

            {/* Race Alerts & Live Races Widget Card */}
            <View style={styles.sponsorBox} testID="stats-race-alerts-card">
              <View style={styles.sponsorHeader}>
                <View style={{ flex: 1, minWidth: 220 }}>
                  <Text style={styles.blockTitle}>RACE ALERTS &amp; LIVE WIDGET</Text>
                  <Text style={styles.chartSubtitle}>
                    Host push pre-prompts shown, permission grant rate, and Live Races pill taps.
                  </Text>
                </View>
              </View>
              <View style={styles.kpiGrid}>
                <View style={styles.kpiCard} testID="stats-push-prompts">
                  <Text style={styles.kpiLabel}>Prompts Shown</Text>
                  <Text style={styles.kpiValue}>
                    {(data.raceAlertsFunnel?.promptsShown ?? 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiMeta}>
                    {(data.raceAlertsFunnel?.granted ?? 0).toLocaleString()} granted ·{' '}
                    {(data.raceAlertsFunnel?.denied ?? 0).toLocaleString()} denied ·{' '}
                    {(data.raceAlertsFunnel?.dismissed ?? 0).toLocaleString()} dismissed
                  </Text>
                </View>
                <View style={styles.kpiCard} testID="stats-push-granted-rate">
                  <Text style={styles.kpiLabel}>Granted Rate</Text>
                  <Text style={styles.kpiValue}>
                    {data.raceAlertsFunnel?.promptsShown
                      ? formatPushGrantedRate(
                          data.raceAlertsFunnel.granted,
                          data.raceAlertsFunnel.promptsShown
                        )
                      : '—'}
                  </Text>
                  <Text style={styles.kpiMeta}>Granted / prompts shown</Text>
                </View>
                <View style={styles.kpiCard} testID="stats-widget-taps">
                  <Text style={styles.kpiLabel}>Widget Taps</Text>
                  <Text style={styles.kpiValue}>
                    {(data.raceAlertsFunnel?.widgetTaps ?? 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiMeta}>Live races pill clicks</Text>
                </View>
              </View>
            </View>

            {/* Recovery Codes Card (Zero-PII aggregate counts) */}
            <View style={styles.sponsorBox} testID="stats-recovery-codes-card">
              <View style={styles.sponsorHeader}>
                <View style={{ flex: 1, minWidth: 220 }}>
                  <Text style={styles.blockTitle}>RECOVERY CODES</Text>
                  <Text style={styles.chartSubtitle}>
                    Anonymous code creations, successful restores, and failed restore attempts.
                  </Text>
                </View>
              </View>
              <View style={styles.kpiGrid}>
                <View style={styles.kpiCard} testID="stats-recovery-created">
                  <Text style={styles.kpiLabel}>Codes Created</Text>
                  <Text style={styles.kpiValue}>
                    {(data.recoveryCodesFunnel?.codesCreated ?? 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiMeta}>Save my progress</Text>
                </View>
                <View style={styles.kpiCard} testID="stats-recovery-success">
                  <Text style={styles.kpiLabel}>Restores Succeeded</Text>
                  <Text style={styles.kpiValue}>
                    {(data.recoveryCodesFunnel?.restoresSucceeded ?? 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiMeta}>Accounts transferred</Text>
                </View>
                <View style={styles.kpiCard} testID="stats-recovery-failed">
                  <Text style={styles.kpiLabel}>Restores Failed</Text>
                  <Text style={styles.kpiValue}>
                    {(data.recoveryCodesFunnel?.restoresFailed ?? 0).toLocaleString()}
                  </Text>
                  <Text style={styles.kpiMeta}>Invalid / replaced codes</Text>
                </View>
              </View>
            </View>

            {/* Sponsor Performance Report Table + CSV Export */}
            <View style={styles.sponsorBox} testID="stats-sponsor-report">
              <View style={styles.sponsorHeader}>
                <View style={{ flex: 1, minWidth: 220 }}>
                  <Text style={styles.blockTitle}>SPONSOR REPORT</Text>
                  <Text style={styles.chartSubtitle}>
                    Unique session impressions, clicks, and click-through rate (CTR) by sponsor and placement.
                  </Text>
                </View>
                <AdminButton
                  testID="stats-export-sponsor-csv"
                  label="Export Sponsor CSV"
                  variant="primary"
                  compact
                  disabled={data.sponsorReport.length === 0}
                  onPress={handleExportSponsorCsv}
                />
              </View>

              {csvNotice ? (
                <Text style={styles.csvNotice} testID="stats-csv-notice">
                  {csvNotice}
                </Text>
              ) : null}

              {data.sponsorReport.length === 0 ? (
                <EmptyBox
                  title="NO SPONSOR IMPRESSIONS YET"
                  subtitle="Sponsor impressions and clicks appear here once an active placement is shown to players."
                />
              ) : (
                <View style={styles.tableWrap}>
                  <View style={[styles.tableRow, styles.tableHead]}>
                    <Text style={[styles.th, styles.colSponsor]}>Sponsor</Text>
                    <Text style={[styles.th, styles.colPlacement]}>Placement</Text>
                    <Text style={[styles.th, styles.colNum]}>Impressions</Text>
                    <Text style={[styles.th, styles.colNum]}>Clicks</Text>
                    <Text style={[styles.th, styles.colNum]}>CTR</Text>
                  </View>
                  {data.sponsorReport.map((row) => (
                    <View
                      key={`${row.sponsorId}:${row.placement}`}
                      testID={`stats-sponsor-row-${row.sponsorId}-${row.placement}`}
                      style={styles.tableRow}
                    >
                      <View style={styles.colSponsor}>
                        <Text style={styles.tdPrimary}>{row.sponsorName}</Text>
                        <Text style={styles.tdSub}>{row.sponsorId}</Text>
                      </View>
                      <View style={styles.colPlacement}>
                        <StatusPill
                          label={formatPlacementLabel(row.placement)}
                          tone="neutral"
                        />
                      </View>
                      <Text style={[styles.tdNum, styles.colNum]}>
                        {row.impressions.toLocaleString()}
                      </Text>
                      <Text style={[styles.tdNum, styles.colNum]}>
                        {row.clicks.toLocaleString()}
                      </Text>
                      <Text
                        style={[
                          styles.tdNum,
                          styles.colNum,
                          row.ctr > 0 && { color: PALETTE.arcadeOrange },
                        ]}
                      >
                        {row.ctr.toFixed(2)}%
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>

            {/* Privacy & Retention Footer Note */}
            <View style={styles.retentionNote}>
              <Text style={styles.retentionText}>
                Privacy-first telemetry: random device IDs only (zero PII, zero IP storage, zero third-party SDKs). Raw events older than 180 days are purged via purge_old_analytics_events().
              </Text>
            </View>
          </>
        )
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    gap: 16,
  },
  rangeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  rangePill: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    justifyContent: 'center',
  },
  rangePillActive: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: '#312010',
  },
  rangeText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  rangeTextActive: {
    color: PALETTE.arcadeOrange,
  },
  totalEventsWrap: {
    marginLeft: 'auto',
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  kpiCard: {
    flexGrow: 1,
    flexBasis: 205,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 15,
    gap: 6,
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  kpiValue: {
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    color: COLORS.textPrimary,
  },
  kpiMeta: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  chartsStack: {
    gap: 14,
  },
  chartCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 14,
  },
  chartHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  blockTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 20,
    color: COLORS.textPrimary,
    letterSpacing: 0.6,
  },
  chartSubtitle: {
    fontSize: 13,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: 2,
  },
  legendText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  chartEmpty: {
    paddingVertical: 24,
    alignItems: 'center',
  },
  chartEmptyText: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
  barsContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 12,
    paddingTop: 6,
    paddingBottom: 4,
    minWidth: '100%',
  },
  barGroup: {
    alignItems: 'center',
    minWidth: 52,
    gap: 6,
  },
  barCountLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    height: 108,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  barFill: {
    width: 14,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  barDayLabel: {
    fontSize: 11,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  sponsorBox: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 12,
  },
  sponsorHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  csvNotice: {
    fontSize: 13,
    fontWeight: '700',
    color: '#88EAC6',
  },
  tableWrap: {
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: 6,
    overflow: 'hidden',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
    backgroundColor: COLORS.surfaceDeep,
    gap: 8,
  },
  tableHead: {
    backgroundColor: COLORS.background,
  },
  th: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  colSponsor: {
    flex: 2,
    minWidth: 120,
  },
  colPlacement: {
    flex: 1.5,
    minWidth: 115,
  },
  colNum: {
    flex: 0.9,
    minWidth: 64,
    textAlign: 'right',
  },
  tdPrimary: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  tdSub: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  tdNum: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  retentionNote: {
    padding: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.surfaceDeep,
  },
  retentionText: {
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
});
