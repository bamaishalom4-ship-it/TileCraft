import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import {
  fetchAdminBoardRoomEnabled,
  fetchAdminPictures,
  fetchAdminPlayers,
  fetchAdminRaceAlertsEnabled,
  fetchAdminReports,
  fetchAdminRoster,
  inviteModerator,
  removeModerator,
  setAdminBoardRoomEnabled,
  setAdminRaceAlertsEnabled,
} from '../adminApi';
import type { AdminMember, AdminRole } from '../types';
import {
  AdminButton,
  ConfirmModal,
  downloadCsvFile,
  EmptyBox,
  ErrorBanner,
  formatShortDate,
  LoadingBox,
  SectionHeader,
  StatusPill,
  SuccessBanner,
} from '../components/AdminPrimitives';
import { COLORS, FONTS } from '../../theme/tokens';

export const SettingsSection: React.FC<{
  currentRole: AdminRole;
  currentUserId: string;
}> = ({ currentRole, currentUserId }) => {
  const isOwner = currentRole === 'owner';

  const [admins, setAdmins] = useState<AdminMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState('');
  const [boardRoomEnabled, setBoardRoomEnabled] = useState(true);
  const [togglingBoard, setTogglingBoard] = useState(false);
  const [raceAlertsEnabled, setRaceAlertsEnabled] = useState(true);
  const [togglingAlerts, setTogglingAlerts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<AdminMember | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, boardFlag, alertsFlag] = await Promise.all([
        fetchAdminRoster(),
        fetchAdminBoardRoomEnabled().catch(() => true),
        fetchAdminRaceAlertsEnabled().catch(() => true),
      ]);
      setAdmins(list);
      setBoardRoomEnabled(boardFlag);
      setRaceAlertsEnabled(alertsFlag);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin list.');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleToggleBoardRoom = async () => {
    if (!isOwner || togglingBoard) return;
    setTogglingBoard(true);
    setError(null);
    setSuccess(null);
    const next = !boardRoomEnabled;
    try {
      const saved = await setAdminBoardRoomEnabled(next);
      setBoardRoomEnabled(saved);
      setSuccess(
        saved
          ? 'Board Room enabled. Open races and the setup toggle are now visible.'
          : 'Board Room disabled (kill switch active). Code-only duels continue working normally.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Board Room setting.');
    } finally {
      setTogglingBoard(false);
    }
  };

  const handleToggleRaceAlerts = async () => {
    if (!isOwner || togglingAlerts) return;
    setTogglingAlerts(true);
    setError(null);
    setSuccess(null);
    const next = !raceAlertsEnabled;
    try {
      const saved = await setAdminRaceAlertsEnabled(next);
      setRaceAlertsEnabled(saved);
      setSuccess(
        saved
          ? 'Race alerts enabled. Hosts can opt in to push alerts when someone asks to join.'
          : 'Race alerts disabled (kill switch active). No pushes are sent and alert prompts/toggles are hidden.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Race alerts setting.');
    } finally {
      setTogglingAlerts(false);
    }
  };

  useEffect(() => {
    load();
  }, [load]);

  const handleExportPlayers = async () => {
    setExporting('players');
    setError(null);
    try {
      const rows = await fetchAdminPlayers('');
      downloadCsvFile(
        `tilecraft-players-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          'id',
          'username',
          'email',
          'coins',
          'games_played',
          'duel_wins',
          'duel_losses',
          'uploads',
          'reports_against',
          'warnings',
          'uploads_muted',
          'banned',
          'created_at',
        ],
        rows.map((p) => [
          p.id,
          p.username,
          p.email ?? '',
          p.coins,
          p.gamesPlayed,
          p.duelWins,
          p.duelLosses,
          p.uploadsCount,
          p.reportsAgainstCount,
          p.warningsCount,
          p.uploadsMuted,
          p.banned,
          p.createdAt,
        ])
      );
      setSuccess(`Exported ${rows.length} players to CSV.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export players.');
    } finally {
      setExporting(null);
    }
  };

  const handleExportPictures = async () => {
    setExporting('pictures');
    setError(null);
    try {
      const rows = await fetchAdminPictures({ includeDeleted: true });
      downloadCsvFile(
        `tilecraft-pictures-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          'id',
          'title',
          'status',
          'source',
          'category',
          'author_name',
          'credit_name',
          'credit_link',
          'rights_confirmed',
          'is_featured',
          'downloads',
          'flags',
          'deleted_at',
          'created_at',
        ],
        rows.map((p) => [
          p.id,
          p.title,
          p.status,
          p.source,
          p.category,
          p.authorName,
          p.creditName ?? '',
          p.creditLink ?? '',
          p.rightsConfirmed,
          p.isFeatured,
          p.downloadCount,
          p.flagCount,
          p.deletedAt ?? '',
          p.createdAt,
        ])
      );
      setSuccess(`Exported ${rows.length} pictures to CSV.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export pictures.');
    } finally {
      setExporting(null);
    }
  };

  const handleExportReports = async () => {
    setExporting('reports');
    setError(null);
    try {
      const rows = await fetchAdminReports('all');
      downloadCsvFile(
        `tilecraft-reports-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          'id',
          'status',
          'reason',
          'puzzle_id',
          'puzzle_title',
          'uploader_name',
          'reporter_name',
          'details',
          'resolution_note',
          'created_at',
        ],
        rows.map((r) => [
          r.id,
          r.status,
          r.reason,
          r.puzzleId,
          r.puzzleTitle,
          r.uploaderName,
          r.reporterName,
          r.details ?? '',
          r.resolutionNote ?? '',
          r.createdAt,
        ])
      );
      setSuccess(`Exported ${rows.length} reports to CSV.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export reports.');
    } finally {
      setExporting(null);
    }
  };

  const handleInvite = async () => {
    setError(null);
    setSuccess(null);
    if (!inviteEmail.trim() || !inviteEmail.includes('@')) {
      setError('Please enter a valid moderator email address.');
      return;
    }
    setBusy(true);
    try {
      await inviteModerator(inviteEmail.trim());
      setSuccess(`Added ${inviteEmail.trim()} as moderator.`);
      setInviteEmail('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not invite moderator.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setBusy(true);
    setError(null);
    try {
      await removeModerator(removeTarget.userId);
      setSuccess(`Removed moderator ${removeTarget.email}.`);
      setRemoveTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove moderator.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID="admin-section-settings">
      <SectionHeader
        title="SETTINGS & DATA"
        subtitle="Export CSV datasets and manage TileCraft admin access."
        right={<AdminButton label="Refresh" onPress={load} compact />}
      />

      {error ? <ErrorBanner message={error} /> : null}
      {success ? <SuccessBanner message={success} onDismiss={() => setSuccess(null)} /> : null}

      {/* Owner-Only Board Room Kill Switch */}
      <View style={styles.card} testID="admin-board-room-kill-switch">
        <View style={styles.headerRow}>
          <Text style={styles.cardHeading}>BOARD ROOM ENABLED</Text>
          <StatusPill
            label={boardRoomEnabled ? 'ENABLED' : 'DISABLED (KILL SWITCH)'}
            tone={boardRoomEnabled ? 'success' : 'danger'}
          />
        </View>
        <Text style={styles.meta}>
          Owner-only kill switch. When turned off, the Board Room section and the "Also post to the Board Room" toggle disappear everywhere, listings stop accepting join requests, and existing 6-digit code duels keep working. Changes are logged in Audit Log.
        </Text>
        <View style={styles.actionsRow}>
          {isOwner ? (
            <AdminButton
              testID="admin-board-room-toggle-btn"
              label={
                togglingBoard
                  ? 'Updating…'
                  : boardRoomEnabled
                  ? 'Turn Board Room Off'
                  : 'Turn Board Room On'
              }
              variant={boardRoomEnabled ? 'danger' : 'success'}
              disabled={togglingBoard}
              onPress={handleToggleBoardRoom}
            />
          ) : (
            <StatusPill label="Owner-only setting" tone="neutral" />
          )}
        </View>
      </View>

      {/* Owner-Only Race Alerts Kill Switch */}
      <View style={styles.card} testID="admin-race-alerts-kill-switch">
        <View style={styles.headerRow}>
          <Text style={styles.cardHeading}>RACE ALERTS ENABLED</Text>
          <StatusPill
            label={raceAlertsEnabled ? 'ENABLED' : 'DISABLED (KILL SWITCH)'}
            tone={raceAlertsEnabled ? 'success' : 'danger'}
          />
        </View>
        <Text style={styles.meta}>
          Owner-only kill switch. When turned off, no Web Push alerts are sent for Board Room join requests, the host pre-prompt and More tab toggle are hidden, and everything else keeps working normally. Changes are logged in Audit Log.
        </Text>
        <View style={styles.actionsRow}>
          {isOwner ? (
            <AdminButton
              testID="admin-race-alerts-toggle-btn"
              label={
                togglingAlerts
                  ? 'Updating…'
                  : raceAlertsEnabled
                  ? 'Turn Race Alerts Off'
                  : 'Turn Race Alerts On'
              }
              variant={raceAlertsEnabled ? 'danger' : 'success'}
              disabled={togglingAlerts}
              onPress={handleToggleRaceAlerts}
            />
          ) : (
            <StatusPill label="Owner-only setting" tone="neutral" />
          )}
        </View>
      </View>

      {/* CSV Exports */}
      <View style={styles.card}>
        <Text style={styles.cardHeading}>DATA EXPORTS (CSV)</Text>
        <Text style={styles.meta}>
          Download clean CSV snapshots directly from the admin API.
        </Text>
        <View style={styles.actionsRow}>
          <AdminButton
            testID="admin-export-players"
            label={exporting === 'players' ? 'Exporting…' : 'Export Players CSV'}
            disabled={Boolean(exporting)}
            onPress={handleExportPlayers}
          />
          <AdminButton
            testID="admin-export-pictures"
            label={exporting === 'pictures' ? 'Exporting…' : 'Export Pictures CSV'}
            disabled={Boolean(exporting)}
            onPress={handleExportPictures}
          />
          <AdminButton
            testID="admin-export-reports"
            label={exporting === 'reports' ? 'Exporting…' : 'Export Reports CSV'}
            disabled={Boolean(exporting)}
            onPress={handleExportReports}
          />
        </View>
      </View>

      {/* Admins Roster & Owner Role Management */}
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <Text style={styles.cardHeading}>ADMIN ROSTER</Text>
          <StatusPill
            label={isOwner ? 'Owner Access' : 'Read-Only (Moderator)'}
            tone={isOwner ? 'accent' : 'neutral'}
          />
        </View>

        {isOwner ? (
          <View style={styles.inviteRow}>
            <TextInput
              testID="admin-invite-email"
              value={inviteEmail}
              onChangeText={setInviteEmail}
              placeholder="Moderator email address…"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
              style={styles.input}
            />
            <AdminButton
              testID="admin-invite-submit"
              label={busy ? 'Inviting…' : 'Invite Moderator'}
              variant="primary"
              disabled={busy}
              onPress={handleInvite}
            />
          </View>
        ) : (
          <Text style={styles.meta}>
            Only owners can invite or remove moderators. Moderators cannot change roles.
          </Text>
        )}

        {loading && admins.length === 0 ? (
          <LoadingBox message="Loading admins…" />
        ) : admins.length === 0 ? (
          <EmptyBox title="NO ADMINS FOUND" />
        ) : (
          <View style={styles.list}>
            {admins.map((a) => (
              <View key={a.userId} style={styles.adminRow}>
                <View style={styles.adminInfo}>
                  <View style={styles.badges}>
                    <Text style={styles.adminEmail}>{a.email}</Text>
                    <StatusPill
                      label={a.role}
                      tone={a.role === 'owner' ? 'accent' : 'neutral'}
                    />
                    {a.userId === currentUserId ? (
                      <StatusPill label="You" tone="success" />
                    ) : null}
                  </View>
                  <Text style={styles.meta}>
                    ID: {a.userId} · Added {formatShortDate(a.createdAt)}
                  </Text>
                </View>

                {isOwner && a.role === 'moderator' && a.userId !== currentUserId ? (
                  <AdminButton
                    label="Remove"
                    variant="danger"
                    compact
                    disabled={busy}
                    onPress={() => setRemoveTarget(a)}
                  />
                ) : null}
              </View>
            ))}
          </View>
        )}
      </View>

      <ConfirmModal
        visible={Boolean(removeTarget)}
        title="REMOVE MODERATOR?"
        message={`Revoke admin dashboard access for ${removeTarget?.email ?? ''}? This action is logged.`}
        confirmLabel="Remove Moderator"
        busy={busy}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={handleConfirmRemove}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 16,
    gap: 12,
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardHeading: {
    fontFamily: FONTS.pixel,
    fontSize: 19,
    color: COLORS.textPrimary,
  },
  meta: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  inviteRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  input: {
    flex: 1,
    minWidth: 220,
    minHeight: 44,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  list: {
    gap: 8,
  },
  adminRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  adminInfo: {
    flex: 1,
    minWidth: 220,
    gap: 4,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  adminEmail: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
});
