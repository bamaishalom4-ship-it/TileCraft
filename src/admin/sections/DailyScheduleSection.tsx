import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { GridSize } from '../../types/puzzle';
import {
  fetchAdminDailySchedule,
  fetchAdminPictures,
  fetchAdminSponsors,
  setAdminDailyPuzzle,
} from '../adminApi';
import type {
  AdminDailyScheduleData,
  AdminDailyScheduleDay,
  AdminPicture,
  AdminSponsor,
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
import { COLORS, FONTS, PALETTE } from '../../theme/tokens';

function formatWeekdayDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  });
}

export const DailyScheduleSection: React.FC = () => {
  const [schedule, setSchedule] = useState<AdminDailyScheduleData | null>(null);
  const [approvedPictures, setApprovedPictures] = useState<AdminPicture[]>([]);
  const [sponsors, setSponsors] = useState<AdminSponsor[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Selected day being edited in the top scheduler card
  const [editingDate, setEditingDate] = useState<string | null>(null);
  const [selectedPictureId, setSelectedPictureId] = useState<string | null>(null);
  const [selectedSize, setSelectedSize] = useState<GridSize>(3);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sched, pics, sponsorList] = await Promise.all([
        fetchAdminDailySchedule(14),
        fetchAdminPictures({ status: 'approved', includeDeleted: false }),
        fetchAdminSponsors().catch(() => [] as AdminSponsor[]),
      ]);
      const cleanApproved = pics.filter(
        (p) => !p.deletedAt && p.status === 'approved'
      );
      setSchedule(sched);
      setApprovedPictures(cleanApproved);
      setSponsors(sponsorList.filter((s) => !s.deletedAt));
      if (!editingDate && sched.days.length > 0) {
        const defaultDay = sched.days[0];
        setEditingDate(defaultDay.date);
        setSelectedPictureId(defaultDay.puzzleId ?? cleanApproved[0]?.id ?? null);
        setSelectedSize(defaultDay.gridSize);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Daily Puzzle schedule.'
      );
    } finally {
      setLoading(false);
    }
  }, [editingDate]);

  useEffect(() => {
    load();
  }, [load]);

  const startEditingDay = (day: AdminDailyScheduleDay) => {
    setSuccess(null);
    setError(null);
    setEditingDate(day.date);
    setSelectedPictureId(day.puzzleId ?? approvedPictures[0]?.id ?? null);
    setSelectedSize(day.gridSize);
  };

  const handleSaveSchedule = async () => {
    if (!editingDate || !selectedPictureId || saving) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await setAdminDailyPuzzle({
        date: editingDate,
        puzzleId: selectedPictureId,
        gridSize: selectedSize,
      });
      await load();
      setSuccess(
        `Scheduled ${selectedSize}×${selectedSize} Daily Puzzle for ${editingDate} (Africa/Lagos).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save daily schedule.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearDay = async (date: string) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await setAdminDailyPuzzle({ date, puzzleId: null, gridSize: 3 });
      await load();
      setSuccess(
        `Cleared ${date} — automatic approved picture & size rotation will be used.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear day.');
    } finally {
      setSaving(false);
    }
  };

  const editingDay = useMemo(
    () => schedule?.days.find((d) => d.date === editingDate) ?? null,
    [schedule, editingDate]
  );

  return (
    <View testID="admin-section-daily" style={styles.root}>
      <SectionHeader
        title="DAILY PUZZLE SCHEDULE"
        subtitle="Schedule approved pictures and grid sizes for the next 14 days (midnight Africa/Lagos). Unscheduled days automatically rotate approved community pictures & sizes."
        right={
          <AdminButton
            testID="admin-daily-refresh"
            label="Refresh"
            onPress={load}
            compact
          />
        }
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {success ? (
        <SuccessBanner message={success} onDismiss={() => setSuccess(null)} />
      ) : null}
      {loading && !schedule ? (
        <LoadingBox message="Loading next 14 Africa/Lagos days…" />
      ) : null}

      {schedule ? (
        <>
          {/* Scheduler Editor Panel */}
          <View style={styles.editorCard} testID="admin-daily-editor">
            <View style={styles.editorHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.blockTitle}>
                  SCHEDULE DAY: {editingDate ? formatWeekdayDate(editingDate).toUpperCase() : '—'}
                </Text>
                <Text style={styles.editorSub}>
                  {editingDate} · Timezone: {schedule.timezone} (server midnight)
                </Text>
              </View>
              {editingDay ? (
                <StatusPill
                  label={editingDay.isScheduled ? 'Scheduled' : 'Auto-Fallback'}
                  tone={editingDay.isScheduled ? 'accent' : 'neutral'}
                />
              ) : null}
            </View>

            {/* Grid Size Picker */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Grid Size</Text>
              <View style={styles.sizeRow}>
                {([3, 4, 5] as GridSize[]).map((sz) => {
                  const active = selectedSize === sz;
                  return (
                    <Pressable
                      key={sz}
                      testID={`admin-daily-size-${sz}`}
                      onPress={() => setSelectedSize(sz)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[styles.sizePill, active && styles.sizePillActive]}
                    >
                      <Text
                        style={[
                          styles.sizePillText,
                          active && styles.sizePillTextActive,
                        ]}
                      >
                        {sz}×{sz}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Approved Pictures Picker */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>
                Approved Picture ({approvedPictures.length} available)
              </Text>
              {approvedPictures.length === 0 ? (
                <EmptyBox
                  title="NO APPROVED PICTURES"
                  subtitle="Approve or upload at least one picture in Pictures to schedule custom daily puzzles."
                />
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.picStrip}
                >
                  {approvedPictures.map((pic) => {
                    const active = selectedPictureId === pic.id;
                    const linkedSp = pic.sponsorId
                      ? sponsors.find((s) => s.id === pic.sponsorId) ?? null
                      : null;
                    return (
                      <Pressable
                        key={pic.id}
                        testID={`admin-daily-pic-${pic.id}`}
                        onPress={() => setSelectedPictureId(pic.id)}
                        style={[
                          styles.picCard,
                          active && styles.picCardActive,
                        ]}
                      >
                        <Image
                          source={{ uri: pic.thumbnailUrl || pic.imageUrl }}
                          style={styles.picThumb}
                          resizeMode="cover"
                        />
                        <Text style={styles.picTitle} numberOfLines={1}>
                          {pic.title}
                        </Text>
                        <Text style={styles.picAuthor} numberOfLines={1}>
                          by {pic.creditName || pic.authorName}
                        </Text>
                        {linkedSp ? (
                          <Text style={styles.picSponsorTag} numberOfLines={1}>
                            Sponsored · {linkedSp.name}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
            </View>

            <View style={styles.editorActions}>
              <AdminButton
                testID="admin-daily-save-btn"
                label={saving ? 'Saving…' : 'Save Schedule'}
                variant="primary"
                disabled={saving || !editingDate || !selectedPictureId}
                onPress={handleSaveSchedule}
              />
              {editingDate && editingDay?.isScheduled ? (
                <AdminButton
                  testID="admin-daily-clear-btn"
                  label="Leave Empty (Auto-Fallback)"
                  disabled={saving}
                  onPress={() => handleClearDay(editingDate)}
                />
              ) : null}
            </View>
          </View>

          {/* Next 14 Days Calendar Table */}
          <View style={styles.listCard} testID="admin-daily-14day-list">
            <Text style={styles.blockTitle}>NEXT 14 DAYS ({schedule.timezone})</Text>
            <View style={styles.daysList}>
              {schedule.days.map((day) => {
                const isSelected = editingDate === day.date;
                const resolvedSponsorId =
                  day.sponsorId ??
                  approvedPictures.find((p) => p.id === day.puzzleId)?.sponsorId ??
                  null;
                const daySponsor = resolvedSponsorId
                  ? sponsors.find((s) => s.id === resolvedSponsorId) ?? null
                  : null;
                return (
                  <View
                    key={day.date}
                    testID={`admin-daily-row-${day.date}`}
                    style={[styles.dayRow, isSelected && styles.dayRowSelected]}
                  >
                    <View style={styles.dayDateCol}>
                      <View style={styles.dayDateTop}>
                        <Text style={styles.dayDateText}>
                          {formatWeekdayDate(day.date)}
                        </Text>
                        {day.isToday ? (
                          <StatusPill label="TODAY" tone="accent" />
                        ) : null}
                      </View>
                      <Text style={styles.dayIsoText}>{day.date}</Text>
                    </View>

                    <View style={styles.dayPreviewCol}>
                      {day.thumbnailUrl || day.imageUrl ? (
                        <Image
                          source={{ uri: (day.thumbnailUrl || day.imageUrl)! }}
                          style={styles.rowThumb}
                          resizeMode="cover"
                        />
                      ) : (
                        <View style={styles.rowThumbPlaceholder} />
                      )}
                      <View style={{ flex: 1, minWidth: 110 }}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {day.title || 'Built-in Daily Artwork Fallback'}
                        </Text>
                        <Text style={styles.rowMeta} numberOfLines={1}>
                          {day.gridSize}×{day.gridSize} · by {day.authorName} ·{' '}
                          {day.completionsCount} solve
                          {day.completionsCount === 1 ? '' : 's'}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.dayActionsCol}>
                      {daySponsor ? (
                        <StatusPill
                          label={`Sponsor · ${daySponsor.name}`}
                          tone="accent"
                        />
                      ) : null}
                      <StatusPill
                        label={day.isScheduled ? 'Scheduled' : 'Auto'}
                        tone={day.isScheduled ? 'success' : 'neutral'}
                      />
                      <AdminButton
                        testID={`admin-daily-edit-${day.date}`}
                        label={isSelected ? 'Editing' : 'Edit'}
                        variant={isSelected ? 'primary' : 'secondary'}
                        compact
                        onPress={() => startEditingDay(day)}
                      />
                      {day.isScheduled ? (
                        <AdminButton
                          testID={`admin-daily-clear-${day.date}`}
                          label="Clear"
                          compact
                          disabled={saving}
                          onPress={() => handleClearDay(day.date)}
                        />
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    gap: 16,
  },
  editorCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 14,
  },
  editorHeader: {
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
  editorSub: {
    fontSize: 13,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  fieldGroup: {
    gap: 8,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  sizeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sizePill: {
    minWidth: 74,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sizePillActive: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: '#312010',
  },
  sizePillText: {
    fontFamily: FONTS.pixel,
    fontSize: 16,
    color: COLORS.textSecondary,
  },
  sizePillTextActive: {
    color: PALETTE.arcadeOrange,
  },
  picStrip: {
    flexDirection: 'row',
    gap: 10,
    paddingBottom: 4,
  },
  picCard: {
    width: 124,
    backgroundColor: COLORS.surfaceDeep,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
    padding: 6,
    gap: 4,
  },
  picCardActive: {
    borderColor: PALETTE.arcadeOrange,
    backgroundColor: '#312010',
  },
  picThumb: {
    width: 108,
    height: 108,
    borderRadius: 4,
    backgroundColor: COLORS.background,
  },
  picTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  picAuthor: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  picSponsorTag: {
    fontSize: 10,
    fontWeight: '700',
    color: PALETTE.arcadeOrange,
  },
  editorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  listCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 12,
  },
  daysList: {
    gap: 8,
  },
  dayRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 10,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
  },
  dayRowSelected: {
    borderColor: PALETTE.arcadeOrange,
  },
  dayDateCol: {
    minWidth: 132,
    gap: 3,
  },
  dayDateTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dayDateText: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  dayIsoText: {
    fontSize: 11,
    color: COLORS.textMuted,
    fontVariant: ['tabular-nums'],
  },
  dayPreviewCol: {
    flex: 1,
    minWidth: 190,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowThumb: {
    width: 44,
    height: 44,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  rowThumbPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.background,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  rowMeta: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  dayActionsCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
