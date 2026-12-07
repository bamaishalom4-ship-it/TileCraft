import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  fetchAdminSponsorReport,
  fetchAdminSponsors,
  logAdminSponsorReportExport,
} from '../adminApi';
import type {
  AdminSponsor,
  SponsorReportDailyPoint,
  SponsorReportData,
  SponsorReportRange,
} from '../types';
import {
  AdminButton,
  EmptyBox,
  ErrorBanner,
  LoadingBox,
  SectionHeader,
  StatusPill,
  SuccessBanner,
} from '../components/AdminPrimitives';
import {
  computeClickRate,
  formatLagosHumanDate,
  formatPhotoTrackingNote,
  formatRatePercent,
  groupSponsorsByBrand,
} from '../../utils/sponsorReportUtils';
import { triggerSponsorReportPdfPrint } from '../utils/sponsorReportPdf';
import { COLORS, FONTS, PALETTE } from '../../theme/tokens';

const RANGE_OPTIONS: { id: SponsorReportRange; label: string }[] = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'this_month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'all', label: 'All time' },
];

function formatShortDay(isoDay: string): string {
  const parts = isoDay.split('-');
  if (parts.length !== 3) return isoDay;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return `${months[Number(parts[1]) - 1] ?? parts[1]} ${Number(parts[2])}`;
}

function sanitizeOptionalNumericInput(raw: string): string {
  return raw.replace(/[^0-9]/g, '').slice(0, 9);
}

const DailyTrendChart: React.FC<{ points: SponsorReportDailyPoint[] }> = ({ points }) => {
  const visible = points.slice(-14);
  const maxVal = useMemo(() => {
    let m = 1;
    for (const p of visible) {
      m = Math.max(m, p.impressions, p.clicks);
    }
    return m;
  }, [visible]);

  const hasActivity = visible.some((p) => p.impressions > 0 || p.clicks > 0);

  return (
    <View style={styles.card} testID="sponsor-report-trend-chart">
      <View style={styles.cardHeaderRow}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.cardTitle}>DAILY TREND (IMPRESSIONS &amp; CLICKS)</Text>
          <Text style={styles.cardSubtitle}>
            Africa/Lagos daily totals{points.length > 14 ? ' (most recent 14 days shown on screen; up to 30 in PDF)' : ''}.
          </Text>
        </View>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: PALETTE.arcadeOrange }]} />
            <Text style={styles.legendText}>Impressions</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: COLORS.success }]} />
            <Text style={styles.legendText}>Clicks</Text>
          </View>
        </View>
      </View>

      {visible.length === 0 || !hasActivity ? (
        <View style={styles.chartEmpty}>
          <Text style={styles.chartEmptyText}>
            No impressions or clicks recorded in this date range.
          </Text>
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.barsContainer}
        >
          {visible.map((pt) => {
            const hImp = pt.impressions > 0 ? Math.max(4, Math.round((pt.impressions / maxVal) * 96)) : 0;
            const hClk = pt.clicks > 0 ? Math.max(4, Math.round((pt.clicks / maxVal) * 96)) : 0;
            return (
              <View key={pt.day} style={styles.barGroup}>
                <Text style={styles.barValueLabel}>{pt.impressions}</Text>
                <View style={styles.barsPair}>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        { height: hImp, backgroundColor: PALETTE.arcadeOrange },
                      ]}
                    />
                  </View>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        { height: hClk, backgroundColor: COLORS.success },
                      ]}
                    />
                  </View>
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

export const SponsorReportsSection: React.FC = () => {
  const { width } = useWindowDimensions();
  const isCompact = width < 720;

  const [sponsors, setSponsors] = useState<AdminSponsor[]>([]);
  const [loadingSponsors, setLoadingSponsors] = useState(true);
  const [selectedBrandKey, setSelectedBrandKey] = useState<string | null>(null);
  const [range, setRange] = useState<SponsorReportRange>('30d');

  const [report, setReport] = useState<SponsorReportData | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  // PDF-only optional manual fields (held strictly in browser memory, never persisted to DB)
  const [instagramShares, setInstagramShares] = useState('');
  const [instagramSaves, setInstagramSaves] = useState('');
  const [notes, setNotes] = useState('');

  const brandGroups = useMemo(() => groupSponsorsByBrand(sponsors), [sponsors]);

  const selectedBrand = useMemo(() => {
    if (brandGroups.length === 0) return null;
    return brandGroups.find((g) => g.brandKey === selectedBrandKey) ?? brandGroups[0];
  }, [brandGroups, selectedBrandKey]);

  const loadSponsors = useCallback(async () => {
    setLoadingSponsors(true);
    setError(null);
    try {
      const list = await fetchAdminSponsors();
      setSponsors(list);
      const groups = groupSponsorsByBrand(list);
      setSelectedBrandKey((prev) =>
        prev && groups.some((g) => g.brandKey === prev)
          ? prev
          : groups[0]?.brandKey ?? null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sponsors.');
    } finally {
      setLoadingSponsors(false);
    }
  }, []);

  useEffect(() => {
    loadSponsors();
  }, [loadSponsors]);

  const loadReport = useCallback(async () => {
    if (!selectedBrand) {
      setReport(null);
      return;
    }
    setLoadingReport(true);
    setError(null);
    try {
      const data = await fetchAdminSponsorReport(selectedBrand.sponsorIds, range);
      setReport(data);
    } catch (err) {
      setReport(null);
      setError(err instanceof Error ? err.message : 'Failed to load sponsor report.');
    } finally {
      setLoadingReport(false);
    }
  }, [selectedBrand, range]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const hasAnyRangeActivity = useMemo(() => {
    if (!report) return false;
    const hasPlacementStats = report.totals.impressions > 0 || report.totals.clicks > 0;
    const hasPhotoPlays =
      report.photoEngagement.status !== 'not_tracked' &&
      ((report.photoEngagement.starts ?? 0) > 0 || (report.photoEngagement.solves ?? 0) > 0);
    const hasDuelPlays =
      report.duelsOnSponsorPhotos.status !== 'not_tracked' &&
      ((report.duelsOnSponsorPhotos.started ?? report.duelsOnSponsorPhotos.created ?? 0) > 0 ||
        (report.duelsOnSponsorPhotos.finished ?? 0) > 0);
    const hasSponsorShares =
      report.sponsorShares.status !== 'not_tracked' &&
      (report.sponsorShares.total ?? 0) > 0;
    const hasDailyShares = report.dailyShares.shares > 0;
    return (
      hasPlacementStats ||
      hasPhotoPlays ||
      hasDuelPlays ||
      hasSponsorShares ||
      hasDailyShares
    );
  }, [report]);

  const handleExportPdf = async () => {
    if (!report || !selectedBrand || exportingPdf) return;
    setExportingPdf(true);
    setError(null);
    setExportNotice(null);
    try {
      await logAdminSponsorReportExport(
        selectedBrand.primarySponsorId,
        report.range,
        report.dateFrom,
        report.dateTo
      );
      if (Platform.OS === 'web') {
        triggerSponsorReportPdfPrint(report, selectedBrand.brandName, {
          instagramShares,
          instagramSaves,
          notes,
        });
      }
      setExportNotice(
        `One-page A4 PDF prepared for ${selectedBrand.brandName} (${report.dateFrom} → ${report.dateTo}) and logged in Audit Log.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export sponsor PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <View testID="admin-section-sponsor-reports">
      <SectionHeader
        title="SPONSOR REPORTS"
        subtitle="Per-sponsor performance metrics (Africa/Lagos dates, zero personal data) with one-page A4 PDF export."
        right={
          <View style={styles.headerActions}>
            <AdminButton
              label="Refresh"
              variant="secondary"
              compact
              onPress={() => {
                void loadSponsors();
                void loadReport();
              }}
            />
            <AdminButton
              label={exportingPdf ? 'Preparing PDF…' : 'Download PDF'}
              variant="primary"
              compact
              disabled={!report || !selectedBrand || loadingReport || exportingPdf}
              onPress={handleExportPdf}
              testID="sponsor-report-download-pdf"
            />
          </View>
        }
      />

      {error ? <ErrorBanner message={error} onRetry={loadReport} /> : null}
      {exportNotice ? (
        <SuccessBanner message={exportNotice} onDismiss={() => setExportNotice(null)} />
      ) : null}

      {loadingSponsors ? (
        <LoadingBox message="Loading sponsors…" />
      ) : brandGroups.length === 0 ? (
        <EmptyBox
          title="NO SPONSORS CONFIGURED"
          subtitle="Create a sponsor in the Sponsors section first to generate performance reports."
        />
      ) : (
        <>
          {/* Controls: Sponsor selector + Africa/Lagos Date Range */}
          <View style={styles.controlsCard}>
            <View style={styles.controlBlock}>
              <Text style={styles.controlLabel}>SPONSOR</Text>
              <View style={styles.chipRow}>
                {brandGroups.map((group) => {
                  const active = selectedBrand?.brandKey === group.brandKey;
                  return (
                    <Pressable
                      key={group.brandKey}
                      testID={`sponsor-report-brand-${group.brandKey.replace(/[^a-z0-9]+/g, '-')}`}
                      onPress={() => {
                        setSelectedBrandKey(group.brandKey);
                        setExportNotice(null);
                      }}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {group.brandName} ({group.sponsors.length})
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.controlBlock}>
              <Text style={styles.controlLabel}>DATE RANGE (AFRICA/LAGOS)</Text>
              <View style={styles.chipRow}>
                {RANGE_OPTIONS.map((opt) => {
                  const active = range === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      testID={`sponsor-report-range-${opt.id}`}
                      onPress={() => {
                        setRange(opt.id);
                        setExportNotice(null);
                      }}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {report ? (
              <View style={styles.metaStrip}>
                <StatusPill
                  label={`${formatLagosHumanDate(report.dateFrom)} → ${formatLagosHumanDate(report.dateTo)}`}
                  tone="neutral"
                />
                <StatusPill label="Africa/Lagos" tone="neutral" />
                <StatusPill
                  label={`${report.placements.length} configured ${report.placements.length === 1 ? 'placement' : 'placements'}`}
                  tone={report.placements.length > 0 ? 'success' : 'warning'}
                />
              </View>
            ) : null}
          </View>

          {loadingReport ? (
            <LoadingBox message="Calculating Africa/Lagos sponsor metrics…" />
          ) : !report ? null : (
            <>
              {report.placements.length === 0 ? (
                <View style={styles.noticeSpacer} testID="sponsor-report-no-placements">
                  <EmptyBox
                    title="NO ACTIVE PLACEMENTS"
                    subtitle="This sponsor currently has no configured placements. Add one in Sponsors to start collecting placement impressions and clicks."
                  />
                </View>
              ) : null}

              {!hasAnyRangeActivity ? (
                <View style={styles.noticeSpacer} testID="sponsor-report-empty-range">
                  <EmptyBox
                    title="NO DATA IN THIS DATE RANGE"
                    subtitle={`No impressions, clicks, sponsor photo plays, or sponsor-linked Daily shares were recorded for ${selectedBrand?.brandName ?? 'this sponsor'} between ${report.dateFrom} and ${report.dateTo} (Africa/Lagos).`}
                  />
                </View>
              ) : null}

              {/* KPI Summary Cards */}
              <View style={styles.kpiGrid} testID="sponsor-report-kpi-grid">
                <View style={[styles.kpiCard, isCompact && styles.kpiCardCompact]}>
                  <Text style={styles.kpiLabel}>IMPRESSIONS</Text>
                  <Text style={styles.kpiValueAccent}>
                    {report.totals.impressions.toLocaleString()}
                  </Text>
                  <Text style={styles.kpiSub}>Tracked placements</Text>
                </View>
                <View style={[styles.kpiCard, isCompact && styles.kpiCardCompact]}>
                  <Text style={styles.kpiLabel}>CLICKS</Text>
                  <Text style={styles.kpiValue}>
                    {report.totals.clicks.toLocaleString()}
                  </Text>
                  <Text style={styles.kpiSub}>Sponsor link taps</Text>
                </View>
                <View style={[styles.kpiCard, isCompact && styles.kpiCardCompact]}>
                  <Text style={styles.kpiLabel}>CLICK RATE (CTR)</Text>
                  {(() => {
                    const totalClickRate = computeClickRate(
                      report.totals.clicks,
                      report.totals.impressions,
                      2
                    );
                    return (
                      <Text
                        style={
                          totalClickRate.status === 'insufficient_data'
                            ? styles.kpiValueNote
                            : styles.kpiValue
                        }
                        testID="sponsor-report-ctr"
                      >
                        {totalClickRate.display}
                      </Text>
                    );
                  })()}
                  <Text style={styles.kpiSub}>Unique sessions (clicks / impr.)</Text>
                </View>
                <View style={[styles.kpiCard, isCompact && styles.kpiCardCompact]}>
                  <Text style={styles.kpiLabel}>DAILY CARD SHARES</Text>
                  <Text style={styles.kpiValue} testID="sponsor-report-daily-shares">
                    {report.dailyShares.shares.toLocaleString()}
                  </Text>
                  <Text style={styles.kpiSub}>
                    {report.dailyShares.linkedDays} sponsor-linked{' '}
                    {report.dailyShares.linkedDays === 1 ? 'day' : 'days'}
                  </Text>
                </View>
              </View>

              {/* Placement Breakdown */}
              <View style={styles.card} testID="sponsor-report-placements">
                <View style={styles.cardHeaderRow}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.cardTitle}>PLACEMENT BREAKDOWN</Text>
                    <Text style={styles.cardSubtitle}>
                      Impressions, clicks, and CTR split by placement. Daily Share Card impressions/clicks are not tracked.
                    </Text>
                  </View>
                </View>

                <View style={styles.tableHeader}>
                  <Text style={[styles.th, { flex: 2.2 }]}>Placement</Text>
                  <Text style={[styles.th, styles.numCol]}>Impr.</Text>
                  <Text style={[styles.th, styles.numCol]}>Clicks</Text>
                  <Text style={[styles.th, styles.numCol]}>CTR</Text>
                </View>

                {report.placementBreakdown.map((row) => (
                  <View
                    key={row.placement}
                    style={styles.tableRow}
                    testID={`sponsor-report-placement-${row.placement}`}
                  >
                    <View style={{ flex: 2.2, minWidth: 0, paddingRight: 8 }}>
                      <Text style={styles.tdTitle}>{row.label}</Text>
                      {!row.notTracked && !row.configured ? (
                        <Text style={styles.tdSub}>Not configured</Text>
                      ) : null}
                    </View>
                    {row.notTracked ? (
                      <>
                        <Text style={[styles.tdMuted, styles.numCol]}>Not tracked</Text>
                        <Text style={[styles.tdMuted, styles.numCol]}>Not tracked</Text>
                        <Text style={[styles.tdMuted, styles.numCol]}>—</Text>
                      </>
                    ) : (
                      (() => {
                        const rowClickRate = computeClickRate(row.clicks, row.impressions, 2);
                        return (
                          <>
                            <Text style={[styles.td, styles.numCol]}>
                              {(row.impressions ?? 0).toLocaleString()}
                            </Text>
                            <Text style={[styles.td, styles.numCol]}>
                              {(row.clicks ?? 0).toLocaleString()}
                            </Text>
                            <Text
                              style={[
                                rowClickRate.status === 'ok' ? styles.td : styles.tdMuted,
                                styles.numCol,
                              ]}
                            >
                              {rowClickRate.display}
                            </Text>
                          </>
                        );
                      })()
                    )}
                  </View>
                ))}
              </View>

              {/* Sponsor Photo Engagement + Races on Sponsor Photos */}
              <View style={[styles.twoCol, isCompact && styles.twoColStacked]}>
                <View
                  style={[styles.card, !isCompact && styles.twoColPrimary]}
                  testID="sponsor-report-photo-engagement"
                >
                  <View style={styles.cardHeaderRow}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.cardTitle}>SPONSOR PHOTO PLAYS</Text>
                      <Text
                        style={styles.trackingNote}
                        testID="sponsor-report-tracked-from-note"
                      >
                        {formatPhotoTrackingNote(
                          report.photoEngagement.status,
                          report.photoEngagement.trackedFromDate
                        )}
                      </Text>
                    </View>
                    <StatusPill
                      label={
                        report.photoEngagement.status === 'not_tracked'
                          ? 'Not tracked'
                          : report.photoEngagement.status === 'partial'
                          ? 'Partial range'
                          : 'Tracked'
                      }
                      tone={
                        report.photoEngagement.status === 'not_tracked'
                          ? 'neutral'
                          : report.photoEngagement.status === 'partial'
                          ? 'warning'
                          : 'success'
                      }
                    />
                  </View>

                  {report.photoEngagement.status === 'not_tracked' ? (
                    <View style={styles.notTrackedBox}>
                      <Text style={styles.notTrackedTitle}>Not tracked</Text>
                      <Text style={styles.notTrackedSub}>
                        Sponsor-linked puzzle start and solve attribution was not active during this date range. Days before tracking began are never shown as zero.
                      </Text>
                    </View>
                  ) : (
                    <>
                      <View style={styles.miniStatRow}>
                        <View style={styles.miniStatBox}>
                          <Text style={styles.miniLabel}>STARTED</Text>
                          <Text style={styles.miniValue}>
                            {(report.photoEngagement.starts ?? 0).toLocaleString()}
                          </Text>
                        </View>
                        <View style={styles.miniStatBox}>
                          <Text style={styles.miniLabel}>SOLVED</Text>
                          <Text style={styles.miniValue}>
                            {(report.photoEngagement.solves ?? 0).toLocaleString()}
                          </Text>
                        </View>
                        <View style={styles.miniStatBox}>
                          <Text style={styles.miniLabel}>COMPLETION</Text>
                          <Text style={styles.miniValue}>
                            {formatRatePercent(report.photoEngagement.completionRate, 1)}
                          </Text>
                        </View>
                      </View>

                      {report.photoEngagement.byPlacement.length > 0 ? (
                        <View style={styles.splitChips}>
                          {report.photoEngagement.byPlacement.map((bp) => (
                            <View key={bp.placement} style={styles.splitChip}>
                              <Text style={styles.splitChipTitle}>{bp.label}</Text>
                              <Text style={styles.splitChipMeta}>
                                {bp.starts.toLocaleString()} starts · {bp.solves.toLocaleString()} solves ·{' '}
                                {formatRatePercent(bp.completionRate, 1)}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </>
                  )}
                </View>

                <View
                  style={[styles.card, !isCompact && styles.twoColSecondary]}
                  testID="sponsor-report-races-card"
                >
                  <View style={styles.cardHeaderRow}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.cardTitle}>RACES ON SPONSOR PHOTOS</Text>
                      <Text
                        style={styles.trackingNote}
                        testID="sponsor-report-duels-tracked-from"
                      >
                        {formatPhotoTrackingNote(
                          report.duelsOnSponsorPhotos.status,
                          report.duelsOnSponsorPhotos.trackedFromDate
                        )}
                      </Text>
                    </View>
                    <StatusPill
                      label={
                        report.duelsOnSponsorPhotos.status === 'not_tracked'
                          ? 'Not tracked'
                          : report.duelsOnSponsorPhotos.status === 'partial'
                          ? 'Partial range'
                          : 'Tracked'
                      }
                      tone={
                        report.duelsOnSponsorPhotos.status === 'not_tracked'
                          ? 'neutral'
                          : report.duelsOnSponsorPhotos.status === 'partial'
                          ? 'warning'
                          : 'success'
                      }
                    />
                  </View>

                  {report.duelsOnSponsorPhotos.status === 'not_tracked' ? (
                    <View style={styles.notTrackedBox}>
                      <Text style={styles.notTrackedTitle}>Not tracked</Text>
                      <Text style={styles.notTrackedSub}>
                        Sponsor-linked community photo duel tracking was not active during this date range.
                      </Text>
                    </View>
                  ) : (
                    (() => {
                      const racesStarted =
                        report.duelsOnSponsorPhotos.started ??
                        report.duelsOnSponsorPhotos.created ??
                        0;
                      const racesFinished = Math.min(
                        report.duelsOnSponsorPhotos.finished ?? 0,
                        racesStarted
                      );
                      return (
                        <View style={styles.miniStatRow}>
                          <View style={styles.miniStatBox}>
                            <Text style={styles.miniLabel}>RACES STARTED</Text>
                            <Text style={styles.miniValue} testID="sponsor-report-duels-created">
                              {racesStarted.toLocaleString()}
                            </Text>
                          </View>
                          <View style={styles.miniStatBox}>
                            <Text style={styles.miniLabel}>RACES FINISHED</Text>
                            <Text style={styles.miniValue} testID="sponsor-report-duels-finished">
                              {racesFinished.toLocaleString()}
                            </Text>
                          </View>
                        </View>
                      );
                    })()
                  )}
                </View>
              </View>

              {/* Shares per Sponsor by Type (Migration 020) */}
              <View style={styles.card} testID="sponsor-report-shares-card">
                <View style={styles.cardHeaderRow}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.cardTitle}>SPONSOR SHARES BY TYPE</Text>
                    <Text
                      style={styles.trackingNote}
                      testID="sponsor-report-shares-tracked-from"
                    >
                      {formatPhotoTrackingNote(
                        report.sponsorShares.status,
                        report.sponsorShares.trackedFromDate
                      )}
                    </Text>
                  </View>
                  <StatusPill
                    label={
                      report.sponsorShares.status === 'not_tracked'
                        ? 'Not tracked'
                        : report.sponsorShares.status === 'partial'
                        ? 'Partial range'
                        : 'Tracked'
                    }
                    tone={
                      report.sponsorShares.status === 'not_tracked'
                        ? 'neutral'
                        : report.sponsorShares.status === 'partial'
                        ? 'warning'
                        : 'success'
                    }
                  />
                </View>

                {report.sponsorShares.status === 'not_tracked' ? (
                  <View style={styles.notTrackedBox}>
                    <Text style={styles.notTrackedTitle}>Not tracked</Text>
                    <Text style={styles.notTrackedSub}>
                      Direct sponsor-attributed duel invite &amp; result shares were not tracked during this date range. Daily share card shares on sponsor-linked days are shown in the KPI strip above.
                    </Text>
                  </View>
                ) : (
                  <>
                    <View style={styles.miniStatRow}>
                      <View style={styles.miniStatBox}>
                        <Text style={styles.miniLabel}>TOTAL SPONSOR SHARES</Text>
                        <Text style={styles.miniValue} testID="sponsor-report-shares-total">
                          {(report.sponsorShares.total ?? 0).toLocaleString()}
                        </Text>
                      </View>
                      {report.sponsorShares.byType.map((st) => (
                        <View key={st.type} style={styles.miniStatBox}>
                          <Text style={styles.miniLabel}>{st.label.toUpperCase()}</Text>
                          <Text style={styles.miniValue}>{st.shares.toLocaleString()}</Text>
                        </View>
                      ))}
                    </View>
                  </>
                )}
              </View>

              {/* Daily Trend Chart */}
              <DailyTrendChart points={report.dailyTrend} />

              {/* Optional PDF-only inputs (held in browser memory only) */}
              <View style={styles.card} testID="sponsor-report-pdf-inputs">
                <View style={styles.cardHeaderRow}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.cardTitle}>PDF-ONLY ADDITIONS (OPTIONAL)</Text>
                    <Text style={styles.cardSubtitle}>
                      Included in your exported one-page A4 PDF only — kept in browser memory and never saved to the database.
                    </Text>
                  </View>
                  <StatusPill label="Not stored" tone="neutral" />
                </View>

                <View style={styles.manualGrid}>
                  <View style={styles.manualField}>
                    <Text style={styles.inputLabel}>Instagram Shares</Text>
                    <TextInput
                      testID="sponsor-report-ig-shares"
                      value={instagramShares}
                      onChangeText={(t) => setInstagramShares(sanitizeOptionalNumericInput(t))}
                      placeholder="e.g. 42"
                      placeholderTextColor={COLORS.textMuted}
                      keyboardType="numeric"
                      style={styles.input}
                    />
                  </View>
                  <View style={styles.manualField}>
                    <Text style={styles.inputLabel}>Instagram Saves</Text>
                    <TextInput
                      testID="sponsor-report-ig-saves"
                      value={instagramSaves}
                      onChangeText={(t) => setInstagramSaves(sanitizeOptionalNumericInput(t))}
                      placeholder="e.g. 19"
                      placeholderTextColor={COLORS.textMuted}
                      keyboardType="numeric"
                      style={styles.input}
                    />
                  </View>
                </View>

                <View style={styles.manualNotesField}>
                  <Text style={styles.inputLabel}>Notes &amp; Recommendations</Text>
                  <TextInput
                    testID="sponsor-report-notes"
                    value={notes}
                    onChangeText={setNotes}
                    placeholder="Key takeaways, creative highlights, or next campaign recommendations…"
                    placeholderTextColor={COLORS.textMuted}
                    multiline
                    maxLength={600}
                    style={[styles.input, styles.notesInput]}
                  />
                </View>
              </View>
            </>
          )}
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  controlsCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 14,
    gap: 12,
    marginBottom: 14,
  },
  controlBlock: {
    gap: 6,
  },
  controlLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: COLORS.textSecondary,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    justifyContent: 'center',
  },
  chipActive: {
    borderColor: COLORS.textPrimary,
    backgroundColor: COLORS.surfaceElevated,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  chipTextActive: {
    color: COLORS.textPrimary,
  },
  metaStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  noticeSpacer: {
    marginBottom: 14,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  kpiCard: {
    flexGrow: 1,
    flexBasis: 170,
    minWidth: 150,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 14,
    gap: 3,
  },
  kpiCardCompact: {
    flexBasis: '46%',
    minWidth: 140,
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: COLORS.textSecondary,
  },
  kpiValue: {
    fontFamily: FONTS.pixel,
    fontSize: 28,
    color: COLORS.textPrimary,
  },
  kpiValueNote: {
    fontSize: 15,
    fontWeight: '700',
    fontStyle: 'italic',
    color: COLORS.textSecondary,
    paddingVertical: 6,
  },
  kpiValueAccent: {
    fontFamily: FONTS.pixel,
    fontSize: 28,
    color: PALETTE.arcadeOrange,
  },
  kpiSub: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 14,
    gap: 10,
    marginBottom: 14,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  cardTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 18,
    color: COLORS.textPrimary,
  },
  cardSubtitle: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  trackingNote: {
    fontSize: 12,
    fontWeight: '700',
    color: PALETTE.arcadeOrange,
    marginTop: 3,
  },
  tableHeader: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    paddingBottom: 6,
  },
  th: {
    fontSize: 11,
    fontWeight: '800',
    color: COLORS.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.surfaceDeep,
  },
  tdTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  tdSub: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  td: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  tdMuted: {
    fontSize: 12,
    fontStyle: 'italic',
    color: COLORS.textMuted,
  },
  numCol: {
    flex: 1,
    textAlign: 'right',
  },
  twoCol: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'stretch',
  },
  twoColStacked: {
    flexDirection: 'column',
    gap: 0,
  },
  twoColPrimary: {
    flex: 1.5,
    minWidth: 0,
  },
  twoColSecondary: {
    flex: 1,
    minWidth: 0,
  },
  miniStatRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  miniStatBox: {
    flexGrow: 1,
    flexBasis: 100,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 6,
    padding: 10,
    gap: 2,
  },
  miniLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: COLORS.textSecondary,
    letterSpacing: 0.5,
  },
  miniValue: {
    fontFamily: FONTS.pixel,
    fontSize: 22,
    color: COLORS.textPrimary,
  },
  splitChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  splitChip: {
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  splitChipTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  splitChipMeta: {
    fontSize: 11,
    color: COLORS.textSecondary,
  },
  notTrackedBox: {
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 6,
    padding: 12,
    gap: 4,
  },
  notTrackedTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 17,
    color: COLORS.textSecondary,
  },
  notTrackedSub: {
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 17,
  },
  legendRow: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: 2,
  },
  legendText: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  chartEmpty: {
    paddingVertical: 22,
    alignItems: 'center',
  },
  chartEmptyText: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontStyle: 'italic',
  },
  barsContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  barGroup: {
    alignItems: 'center',
    minWidth: 42,
    gap: 4,
  },
  barValueLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  barsPair: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
    height: 100,
  },
  barTrack: {
    width: 12,
    height: 98,
    justifyContent: 'flex-end',
    backgroundColor: COLORS.surfaceDeep,
    borderRadius: 3,
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
    borderRadius: 3,
  },
  barDayLabel: {
    fontSize: 10,
    color: COLORS.textMuted,
  },
  manualGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  manualField: {
    flexGrow: 1,
    flexBasis: 180,
    minWidth: 0,
    gap: 4,
  },
  manualNotesField: {
    gap: 4,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  input: {
    minHeight: 40,
    minWidth: 0,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
  },
  notesInput: {
    minHeight: 82,
    textAlignVertical: 'top',
  },
});
