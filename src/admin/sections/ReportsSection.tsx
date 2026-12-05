import React, { useCallback, useEffect, useState } from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { fetchAdminReports, resolveAdminReport } from '../adminApi';
import type { AdminReport, ReportAction, ReportStatus } from '../types';
import {
  AdminButton,
  ConfirmModal,
  EmptyBox,
  ErrorBanner,
  formatShortDate,
  LoadingBox,
  SectionHeader,
  StatusPill,
  SuccessBanner,
} from '../components/AdminPrimitives';
import { COLORS, FONTS, PALETTE } from '../../theme/tokens';

export const ReportsSection: React.FC = () => {
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [filter, setFilter] = useState<ReportStatus | 'all'>('open');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [expandedHistoryPuzzleId, setExpandedHistoryPuzzleId] = useState<string | null>(
    null
  );
  const [confirmState, setConfirmState] = useState<{
    report: AdminReport;
    action: ReportAction;
    title: string;
    message: string;
    confirmLabel: string;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAdminReports('all');
      setReports(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const executeAction = async (report: AdminReport, action: ReportAction) => {
    setBusyId(report.id);
    setError(null);
    setSuccess(null);
    try {
      const note = notesById[report.id]?.trim() || report.resolutionNote || undefined;
      await resolveAdminReport(report.id, action, note);
      setSuccess(`Applied "${action.replace(/_/g, ' ')}" on report for "${report.puzzleTitle}".`);
      setConfirmState(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const filtered = reports.filter((r) => (filter === 'all' ? true : r.status === filter));

  return (
    <View testID="admin-section-reports">
      <SectionHeader
        title="REPORTS"
        subtitle="Review community flags, inspect report history per picture, and take moderation action."
        right={<AdminButton label="Refresh" onPress={load} compact />}
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {success ? <SuccessBanner message={success} onDismiss={() => setSuccess(null)} /> : null}

      <View style={styles.filterRow}>
        {(['open', 'resolved', 'dismissed', 'all'] as (ReportStatus | 'all')[]).map(
          (st) => {
            const count =
              st === 'all'
                ? reports.length
                : reports.filter((r) => r.status === st).length;
            return (
              <Pressable
                key={st}
                testID={`admin-reports-filter-${st}`}
                onPress={() => setFilter(st)}
                style={[styles.filterBtn, filter === st && styles.filterBtnActive]}
              >
                <Text
                  style={[styles.filterText, filter === st && styles.filterTextActive]}
                >
                  {st.toUpperCase()} ({count})
                </Text>
              </Pressable>
            );
          }
        )}
      </View>

      {loading && reports.length === 0 ? (
        <LoadingBox message="Loading reports…" />
      ) : filtered.length === 0 ? (
        <EmptyBox
          title="NO REPORTS"
          subtitle={`There are no ${filter === 'all' ? '' : `${filter} `}reports right now.`}
        />
      ) : (
        <View style={styles.list}>
          {filtered.map((rep) => {
            const busy = busyId === rep.id;
            const history = reports.filter((r) => r.puzzleId === rep.puzzleId);
            const showHistory = expandedHistoryPuzzleId === rep.puzzleId;

            return (
              <View key={rep.id} style={styles.card} testID={`admin-report-${rep.id}`}>
                <View style={styles.topRow}>
                  {rep.puzzleImageUrl ? (
                    <Image
                      source={{ uri: rep.puzzleImageUrl }}
                      style={styles.thumb}
                      resizeMode="cover"
                    />
                  ) : null}
                  <View style={styles.info}>
                    <View style={styles.badges}>
                      <Text style={styles.title}>{rep.puzzleTitle}</Text>
                      <StatusPill
                        label={rep.status}
                        tone={
                          rep.status === 'open'
                            ? 'danger'
                            : rep.status === 'resolved'
                            ? 'success'
                            : 'neutral'
                        }
                      />
                      <StatusPill
                        label={rep.reason}
                        tone={rep.reason === 'copyright' ? 'warning' : 'accent'}
                      />
                      <StatusPill
                        label={`${rep.reportCountForPicture} total report${
                          rep.reportCountForPicture === 1 ? '' : 's'
                        }`}
                        tone="neutral"
                      />
                    </View>

                    <Text style={styles.meta}>
                      Uploader: <Text style={styles.bold}>{rep.uploaderName}</Text> · Reporter:{' '}
                      <Text style={styles.bold}>{rep.reporterName}</Text> ·{' '}
                      {formatShortDate(rep.createdAt)} · Picture status: {rep.puzzleStatus}
                    </Text>

                    {rep.details ? (
                      <Text style={styles.details}>“{rep.details}”</Text>
                    ) : null}

                    {rep.resolutionNote ? (
                      <Text style={styles.noteDisplay}>
                        Admin note: {rep.resolutionNote}
                      </Text>
                    ) : null}
                  </View>
                </View>

                <View style={styles.noteRow}>
                  <TextInput
                    value={notesById[rep.id] ?? rep.resolutionNote ?? ''}
                    onChangeText={(txt) =>
                      setNotesById((prev) => ({ ...prev, [rep.id]: txt }))
                    }
                    placeholder="Add moderation note or warning reason…"
                    placeholderTextColor={COLORS.textMuted}
                    style={styles.noteInput}
                  />
                  <AdminButton
                    label="Save Note"
                    compact
                    disabled={busy}
                    onPress={() => executeAction(rep, 'add_note')}
                  />
                </View>

                <View style={styles.actions}>
                  <AdminButton
                    label="Hide Picture"
                    compact
                    disabled={busy}
                    onPress={() => executeAction(rep, 'hide_picture')}
                  />
                  <AdminButton
                    label="Delete Picture"
                    variant="danger"
                    compact
                    disabled={busy}
                    onPress={() =>
                      setConfirmState({
                        report: rep,
                        action: 'delete_picture',
                        title: 'SOFT-DELETE REPORTED PICTURE?',
                        message: `Remove "${rep.puzzleTitle}" from public view (restorable for 30 days) and mark this report resolved?`,
                        confirmLabel: 'Delete Picture',
                      })
                    }
                  />
                  <AdminButton
                    label="Dismiss"
                    compact
                    disabled={busy}
                    onPress={() => executeAction(rep, 'dismiss')}
                  />
                  <AdminButton
                    label="Warn Uploader"
                    compact
                    disabled={busy || !rep.uploaderId}
                    onPress={() => executeAction(rep, 'warn_uploader')}
                  />
                  <AdminButton
                    label="Ban Uploader"
                    variant="danger"
                    compact
                    disabled={busy || !rep.uploaderId}
                    onPress={() =>
                      setConfirmState({
                        report: rep,
                        action: 'ban_uploader',
                        title: 'BAN UPLOADER?',
                        message: `Ban "${rep.uploaderName}" from uploading and participating? This will be recorded in the audit log.`,
                        confirmLabel: 'Confirm Ban',
                      })
                    }
                  />
                  <AdminButton
                    label={
                      showHistory
                        ? 'Hide History'
                        : `Picture History (${history.length})`
                    }
                    compact
                    onPress={() =>
                      setExpandedHistoryPuzzleId((cur) =>
                        cur === rep.puzzleId ? null : rep.puzzleId
                      )
                    }
                  />
                </View>

                {showHistory ? (
                  <View style={styles.historyBox}>
                    <Text style={styles.historyHeading}>
                      REPORT HISTORY FOR "{rep.puzzleTitle.toUpperCase()}"
                    </Text>
                    {history.map((h) => (
                      <Text key={h.id} style={styles.historyRow}>
                        • {formatShortDate(h.createdAt)} — [{h.status.toUpperCase()}] {h.reason}{' '}
                        by {h.reporterName}
                        {h.details ? `: "${h.details}"` : ''}
                        {h.resolutionNote ? ` (Note: ${h.resolutionNote})` : ''}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      <ConfirmModal
        visible={Boolean(confirmState)}
        title={confirmState?.title ?? ''}
        message={confirmState?.message ?? ''}
        confirmLabel={confirmState?.confirmLabel ?? 'Confirm'}
        busy={Boolean(busyId)}
        onCancel={() => setConfirmState(null)}
        onConfirm={() =>
          confirmState && executeAction(confirmState.report, confirmState.action)
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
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
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  filterTextActive: {
    color: PALETTE.arcadeOrange,
  },
  list: {
    gap: 12,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 14,
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  thumb: {
    width: 72,
    height: 72,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
  },
  info: {
    flex: 1,
    minWidth: 220,
    gap: 5,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  meta: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  bold: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  details: {
    fontSize: 14,
    color: COLORS.textPrimary,
    fontStyle: 'italic',
  },
  noteDisplay: {
    fontSize: 13,
    color: PALETTE.amberWindow,
  },
  noteRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  noteInput: {
    flex: 1,
    minWidth: 200,
    minHeight: 40,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 10,
    fontSize: 14,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  historyBox: {
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: 6,
    padding: 10,
    gap: 6,
  },
  historyHeading: {
    fontFamily: FONTS.pixel,
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  historyRow: {
    fontSize: 13,
    color: COLORS.textPrimary,
    lineHeight: 19,
  },
});
