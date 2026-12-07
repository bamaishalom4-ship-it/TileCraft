import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import {
  banAdminBoardHost,
  endAdminStuckDuel,
  fetchAdminBoardRoom,
  fetchAdminDuels,
  flagAdminDuelSuspicious,
  hideAdminBoardListing,
} from '../adminApi';
import type { AdminBoardRoomListing, AdminDuelRoom } from '../types';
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

const ACTIVE_STATUSES = new Set(['created', 'waiting', 'countdown', 'playing', 'race_finished']);

export const DuelsSection: React.FC = () => {
  const [duels, setDuels] = useState<AdminDuelRoom[]>([]);
  const [boardListings, setBoardListings] = useState<AdminBoardRoomListing[]>([]);
  const [boardEnabled, setBoardEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const [endTarget, setEndTarget] = useState<AdminDuelRoom | null>(null);
  const [banTarget, setBanTarget] = useState<AdminBoardRoomListing | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, boardRes] = await Promise.all([
        fetchAdminDuels(),
        fetchAdminBoardRoom().catch(() => ({ enabled: true, listings: [] as AdminBoardRoomListing[] })),
      ]);
      setDuels(list);
      setBoardEnabled(boardRes.enabled);
      setBoardListings(boardRes.listings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load duels.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleFlagToggle = async (room: AdminDuelRoom) => {
    setBusyId(room.id);
    setError(null);
    setSuccess(null);
    try {
      const next = !room.flaggedSuspicious;
      const reason =
        reasonById[room.id]?.trim() ||
        room.autoSuspiciousReason ||
        'Flagged by admin for suspicious time';
      await flagAdminDuelSuspicious(room.id, next, next ? reason : undefined);
      setSuccess(
        next
          ? `Flagged room #${room.code} as suspicious.`
          : `Cleared suspicious flag on room #${room.code}.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update duel flag.');
    } finally {
      setBusyId(null);
    }
  };

  const handleEndStuckRoom = async () => {
    if (!endTarget) return;
    setBusyId(endTarget.id);
    setError(null);
    try {
      await endAdminStuckDuel(
        endTarget.id,
        reasonById[endTarget.id]?.trim() || 'Ended stuck room by admin'
      );
      setSuccess(`Ended duel room #${endTarget.code}.`);
      setEndTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to end room.');
    } finally {
      setBusyId(null);
    }
  };

  const handleHideBoardListing = async (listing: AdminBoardRoomListing) => {
    setBusyId(listing.sessionId);
    setError(null);
    setSuccess(null);
    try {
      await hideAdminBoardListing(
        listing.sessionId,
        reasonById[listing.sessionId]?.trim() || 'Hidden from Board Room by admin'
      );
      setSuccess(`Hidden Board Room listing #${listing.code} (${listing.hostName}) and logged in Audit Log.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to hide Board Room listing.');
    } finally {
      setBusyId(null);
    }
  };

  const handleBanBoardHost = async () => {
    if (!banTarget) return;
    setBusyId(banTarget.sessionId);
    setError(null);
    setSuccess(null);
    try {
      await banAdminBoardHost(
        banTarget.sessionId,
        reasonById[banTarget.sessionId]?.trim() || 'Banned from Board Room by admin'
      );
      setSuccess(`Banned host "${banTarget.hostName}" from the Board Room and logged in Audit Log.`);
      setBanTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to ban Board Room host.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View testID="admin-section-duels">
      <SectionHeader
        title="DUELS (PLAY ONLINE)"
        subtitle="Inspect active and recent 6-digit race rooms, flag impossibly fast solves, and end stuck rooms."
        right={<AdminButton label="Refresh" onPress={load} compact />}
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {success ? <SuccessBanner message={success} onDismiss={() => setSuccess(null)} /> : null}

      {/* Board Room Moderation List */}
      <View style={styles.boardBox} testID="admin-board-room-list">
        <View style={styles.topRow}>
          <Text style={styles.code}>BOARD ROOM LISTINGS</Text>
          <StatusPill
            label={boardEnabled ? 'Board Room ON' : 'Board Room OFF (Kill Switch)'}
            tone={boardEnabled ? 'success' : 'danger'}
          />
          <StatusPill label={`${boardListings.length} listing(s)`} tone="neutral" />
        </View>
        {boardListings.length === 0 ? (
          <Text style={styles.meta}>
            No open or recent Board Room listings yet. Live public listings and report counts appear here.
          </Text>
        ) : (
          <View style={styles.list}>
            {boardListings.map((item) => {
              const busy = busyId === item.sessionId;
              const isHidden = Boolean(item.boardHiddenAt);
              return (
                <View
                  key={item.sessionId}
                  testID={`admin-board-row-${item.sessionId}`}
                  style={[
                    styles.boardRowCard,
                    item.reportCount > 0 && styles.cardSuspicious,
                  ]}
                >
                  <View style={styles.topRow}>
                    <Text style={styles.bold}>{item.hostName}</Text>
                    <StatusPill label={`#${item.code}`} tone="neutral" />
                    <StatusPill label={`${item.gridSize}×${item.gridSize}`} tone="neutral" />
                    <StatusPill
                      label={
                        item.hostBanned
                          ? 'Host Banned'
                          : isHidden
                          ? 'Hidden'
                          : item.isPublicBoard
                          ? 'Open'
                          : item.status
                      }
                      tone={
                        item.hostBanned || isHidden
                          ? 'danger'
                          : item.isPublicBoard
                          ? 'success'
                          : 'neutral'
                      }
                    />
                    <StatusPill
                      label={`${item.reportCount} ${item.reportCount === 1 ? 'report' : 'reports'}`}
                      tone={item.reportCount > 0 ? 'warning' : 'neutral'}
                    />
                    {item.pendingRequests > 0 ? (
                      <StatusPill label={`${item.pendingRequests} pending req`} tone="accent" />
                    ) : null}
                  </View>

                  <Text style={styles.meta}>
                    Posted: {formatShortDate(item.boardPostedAt)} · Expires:{' '}
                    {formatShortDate(item.boardExpiresAt)}
                    {item.boardHiddenReason ? ` · Hidden reason: ${item.boardHiddenReason}` : ''}
                  </Text>

                  <View style={styles.controlsRow}>
                    <TextInput
                      value={reasonById[item.sessionId] ?? ''}
                      onChangeText={(txt) =>
                        setReasonById((prev) => ({ ...prev, [item.sessionId]: txt }))
                      }
                      placeholder="Moderation reason…"
                      placeholderTextColor={COLORS.textMuted}
                      style={styles.input}
                    />
                    {!isHidden ? (
                      <AdminButton
                        testID={`admin-board-hide-${item.sessionId}`}
                        label="Hide"
                        variant="secondary"
                        compact
                        disabled={busy}
                        onPress={() => handleHideBoardListing(item)}
                      />
                    ) : null}
                    {!item.hostBanned ? (
                      <AdminButton
                        testID={`admin-board-ban-${item.sessionId}`}
                        label="Ban"
                        variant="danger"
                        compact
                        disabled={busy}
                        onPress={() => setBanTarget(item)}
                      />
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {loading && duels.length === 0 ? (
        <LoadingBox message="Loading duel rooms…" />
      ) : duels.length === 0 ? (
        <EmptyBox
          title="NO DUEL ROOMS"
          subtitle="Active and recent Play Online rooms will appear here."
        />
      ) : (
        <View style={styles.list}>
          {duels.map((room) => {
            const isActive = ACTIVE_STATUSES.has(room.status);
            const suspicious = room.flaggedSuspicious || room.autoSuspicious;
            const busy = busyId === room.id;

            return (
              <View
                key={room.id}
                style={[styles.card, suspicious && styles.cardSuspicious]}
              >
                <View style={styles.topRow}>
                  <Text style={styles.code}>ROOM #{room.code}</Text>
                  <StatusPill
                    label={room.status}
                    tone={isActive ? 'accent' : 'neutral'}
                  />
                  <StatusPill label={`${room.gridSize}×${room.gridSize}`} tone="neutral" />
                  {room.flaggedSuspicious ? (
                    <StatusPill label="FLAGGED SUSPICIOUS" tone="danger" />
                  ) : room.autoSuspicious ? (
                    <StatusPill label="IMPOSSIBLY FAST TIME" tone="warning" />
                  ) : null}
                </View>

                <Text style={styles.meta}>
                  Players: <Text style={styles.bold}>{room.hostName}</Text> ({room.hostWins}) vs{' '}
                  <Text style={styles.bold}>{room.guestName}</Text> ({room.guestWins}) · Winner:{' '}
                  <Text style={styles.bold}>{room.winnerName || '—'}</Text>
                  {room.winningTimeMs !== null
                    ? ` (${(room.winningTimeMs / 1000).toFixed(2)}s)`
                    : ''}
                </Text>

                <Text style={styles.meta}>
                  Created: {formatShortDate(room.createdAt)} · Updated:{' '}
                  {formatShortDate(room.updatedAt)}
                </Text>

                {room.suspiciousReason || room.autoSuspiciousReason ? (
                  <Text style={styles.warningText}>
                    Alert: {room.suspiciousReason || room.autoSuspiciousReason}
                  </Text>
                ) : null}

                <View style={styles.controlsRow}>
                  <TextInput
                    value={reasonById[room.id] ?? ''}
                    onChangeText={(txt) =>
                      setReasonById((prev) => ({ ...prev, [room.id]: txt }))
                    }
                    placeholder="Reason / note…"
                    placeholderTextColor={COLORS.textMuted}
                    style={styles.input}
                  />
                  <AdminButton
                    label={
                      room.flaggedSuspicious ? 'Clear Flag' : 'Flag Suspicious'
                    }
                    variant={room.flaggedSuspicious ? 'secondary' : 'danger'}
                    compact
                    disabled={busy}
                    onPress={() => handleFlagToggle(room)}
                  />
                  {isActive ? (
                    <AdminButton
                      label="End Stuck Room"
                      variant="danger"
                      compact
                      disabled={busy}
                      onPress={() => setEndTarget(room)}
                    />
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}

      <ConfirmModal
        visible={Boolean(endTarget)}
        title={`END ROOM #${endTarget?.code ?? ''}?`}
        message="This immediately marks the stuck Play Online room as ended so players are no longer blocked."
        confirmLabel="End Room"
        busy={Boolean(busyId)}
        onCancel={() => setEndTarget(null)}
        onConfirm={handleEndStuckRoom}
      />

      <ConfirmModal
        visible={Boolean(banTarget)}
        title={`BAN "${banTarget?.hostName ?? ''}" FROM BOARD ROOM?`}
        message="This hides all of this host's Board Room listings, rejects pending join requests, bans the device from posting or requesting in the Board Room, and writes an immutable Audit Log entry."
        confirmLabel="Ban Host"
        busy={Boolean(busyId)}
        onCancel={() => setBanTarget(null)}
        onConfirm={handleBanBoardHost}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  list: {
    gap: 12,
  },
  boardBox: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 14,
    gap: 10,
    marginBottom: 14,
  },
  boardRowCard: {
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    borderRadius: 8,
    padding: 12,
    gap: 8,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 14,
    gap: 8,
  },
  cardSuspicious: {
    borderColor: PALETTE.brickRed,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  code: {
    fontFamily: FONTS.pixel,
    fontSize: 18,
    color: COLORS.textPrimary,
    letterSpacing: 0.8,
  },
  meta: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  bold: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  warningText: {
    fontSize: 13,
    color: PALETTE.amberWindow,
    fontWeight: '600',
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  input: {
    flex: 1,
    minWidth: 180,
    minHeight: 40,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 10,
    fontSize: 14,
  },
});
