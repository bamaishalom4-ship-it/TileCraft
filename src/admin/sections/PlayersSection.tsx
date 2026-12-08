import React, { useCallback, useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  adjustAdminPlayerCoins,
  fetchAdminPlayerDetail,
  fetchAdminPlayers,
  issueAdminPlayerRecoveryCode,
  revokeAdminPlayerRecoveryCode,
  setAdminPlayerBan,
  setAdminPlayerMute,
  warnAdminPlayer,
} from '../adminApi';
import type { AdminPlayer, AdminPlayerDetail, AdminRole } from '../types';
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

interface PlayersSectionProps {
  currentRole: AdminRole;
}

export const PlayersSection: React.FC<PlayersSectionProps> = ({ currentRole }) => {
  const isOwner = currentRole === 'owner';
  const [search, setSearch] = useState('');
  const [players, setPlayers] = useState<AdminPlayer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminPlayerDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [warnReason, setWarnReason] = useState('');
  const [coinDelta, setCoinDelta] = useState('');
  const [coinReason, setCoinReason] = useState('');
  const [banReason, setBanReason] = useState('');
  const [recoveryReason, setRecoveryReason] = useState('');
  const [issuedOneTimeCode, setIssuedOneTimeCode] = useState<string | null>(null);
  const [copiedIssuedCode, setCopiedIssuedCode] = useState(false);
  const [busy, setBusy] = useState(false);

  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const loadPlayers = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAdminPlayers(q);
      setPlayers(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load players.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (userId: string) => {
    setSelectedId(userId);
    setDetailLoading(true);
    setError(null);
    setIssuedOneTimeCode(null);
    setCopiedIssuedCode(false);
    setRecoveryReason('');
    try {
      const res = await fetchAdminPlayerDetail(userId);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load player profile.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPlayers('');
  }, [loadPlayers]);

  const refreshAll = async (userId: string) => {
    await Promise.all([loadPlayers(search), loadDetail(userId)]);
  };

  const handleWarn = async () => {
    if (!detail) return;
    if (warnReason.trim().length < 2) {
      setError('Enter a warning reason.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await warnAdminPlayer(detail.player.id, warnReason.trim());
      setWarnReason('');
      setSuccess(`Issued warning to ${detail.player.username}.`);
      await refreshAll(detail.player.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Warning failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMute = async () => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const next = !detail.player.uploadsMuted;
      await setAdminPlayerMute(
        detail.player.id,
        next,
        next ? 'Uploads muted by admin' : 'Uploads unmuted by admin'
      );
      setSuccess(
        next
          ? `Muted uploads for ${detail.player.username}.`
          : `Unmuted uploads for ${detail.player.username}.`
      );
      await refreshAll(detail.player.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mute update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestBanToggle = () => {
    if (!detail) return;
    const nextBan = !detail.player.banned;
    if (nextBan) {
      setConfirmDialog({
        title: `BAN ${detail.player.username.toUpperCase()}?`,
        message: `This will mark ${detail.player.username} as banned and block uploads. Reason: "${banReason.trim() || 'Policy violation'}".`,
        confirmLabel: 'Confirm Ban',
        onConfirm: async () => {
          setBusy(true);
          try {
            await setAdminPlayerBan(
              detail.player.id,
              true,
              banReason.trim() || 'Policy violation'
            );
            setBanReason('');
            setSuccess(`Banned ${detail.player.username}.`);
            setConfirmDialog(null);
            await refreshAll(detail.player.id);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Ban failed.');
          } finally {
            setBusy(false);
          }
        },
      });
    } else {
      (async () => {
        setBusy(true);
        try {
          await setAdminPlayerBan(detail.player.id, false, 'Unbanned by admin');
          setSuccess(`Unbanned ${detail.player.username}.`);
          await refreshAll(detail.player.id);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Unban failed.');
        } finally {
          setBusy(false);
        }
      })();
    }
  };

  const handleAdjustCoins = () => {
    if (!detail) return;
    const parsedDelta = parseInt(coinDelta, 10);
    if (!Number.isFinite(parsedDelta) || parsedDelta === 0) {
      setError('Enter a non-zero whole number for coin adjustment (e.g. 50 or -50).');
      return;
    }
    if (coinReason.trim().length < 3) {
      setError('A reason (at least 3 characters) is required for coin adjustments.');
      return;
    }
    const doAdjust = async () => {
      setBusy(true);
      setError(null);
      try {
        const res = await adjustAdminPlayerCoins(
          detail.player.id,
          parsedDelta,
          coinReason.trim()
        );
        setCoinDelta('');
        setCoinReason('');
        setSuccess(
          `Adjusted coins for ${detail.player.username} by ${
            parsedDelta > 0 ? `+${parsedDelta}` : parsedDelta
          }. New balance: ${res.newBalance}.`
        );
        setConfirmDialog(null);
        await refreshAll(detail.player.id);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Coin adjustment failed.');
      } finally {
        setBusy(false);
      }
    };

    // Destructive coin removals always require confirmation
    if (parsedDelta < 0) {
      setConfirmDialog({
        title: 'REMOVE COINS?',
        message: `Remove ${Math.abs(parsedDelta)} coins from ${detail.player.username}? Reason: "${coinReason.trim()}".`,
        confirmLabel: 'Remove Coins',
        onConfirm: doAdjust,
      });
    } else {
      doAdjust();
    }
  };

  const handleRevokeRecoveryCode = () => {
    if (!detail || !isOwner) return;
    if (recoveryReason.trim().length < 3) {
      setError('A reason (at least 3 characters) is required to revoke a recovery code.');
      return;
    }
    setConfirmDialog({
      title: 'REVOKE RECOVERY CODE?',
      message: `Invalidate ${detail.player.username}'s active recovery code immediately? Reason: "${recoveryReason.trim()}".`,
      confirmLabel: 'Revoke Code',
      onConfirm: async () => {
        setBusy(true);
        setError(null);
        try {
          await revokeAdminPlayerRecoveryCode(detail.player.id, recoveryReason.trim());
          setRecoveryReason('');
          setIssuedOneTimeCode(null);
          setSuccess(`Revoked active recovery code for ${detail.player.username}.`);
          setConfirmDialog(null);
          await refreshAll(detail.player.id);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to revoke recovery code.');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleIssueReplacementCode = () => {
    if (!detail || !isOwner) return;
    if (recoveryReason.trim().length < 3) {
      setError('A reason (at least 3 characters) is required to issue a replacement recovery code.');
      return;
    }
    setConfirmDialog({
      title: 'ISSUE REPLACEMENT CODE?',
      message: `Generate a new one-time recovery code for ${detail.player.username}? Any previous code will immediately stop working. Reason: "${recoveryReason.trim()}".`,
      confirmLabel: 'Issue Code',
      onConfirm: async () => {
        setBusy(true);
        setError(null);
        setCopiedIssuedCode(false);
        try {
          const res = await issueAdminPlayerRecoveryCode(
            detail.player.id,
            recoveryReason.trim()
          );
          setRecoveryReason('');
          setConfirmDialog(null);
          setSuccess(`Issued one-time replacement code for ${detail.player.username}.`);
          await refreshAll(detail.player.id);
          // Set AFTER refreshAll because loadDetail clears prior one-time code state
          setIssuedOneTimeCode(res.code);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to issue replacement code.');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleCopyIssuedCode = async () => {
    if (!issuedOneTimeCode) return;
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(issuedOneTimeCode);
        setCopiedIssuedCode(true);
        setTimeout(() => setCopiedIssuedCode(false), 2400);
      }
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <View testID="admin-section-players">
      <SectionHeader
        title="PLAYERS"
        subtitle="Search players by username, email, or user ID; inspect history and manage accounts."
        right={<AdminButton label="Refresh" onPress={() => loadPlayers(search)} compact />}
      />

      {error ? <ErrorBanner message={error} /> : null}
      {success ? <SuccessBanner message={success} onDismiss={() => setSuccess(null)} /> : null}

      <View style={styles.searchBar}>
        <TextInput
          testID="admin-players-search"
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => loadPlayers(search)}
          placeholder="Search by username, email, or UUID…"
          placeholderTextColor={COLORS.textMuted}
          style={styles.searchInput}
        />
        <AdminButton
          label="Search"
          variant="primary"
          onPress={() => loadPlayers(search)}
        />
      </View>

      {loading && players.length === 0 ? (
        <LoadingBox message="Loading players…" />
      ) : players.length === 0 ? (
        <EmptyBox
          title="NO MATCHING PLAYERS"
          subtitle="Try a different username, email, or user ID."
        />
      ) : (
        <View style={styles.list}>
          {players.map((pl) => {
            const active = selectedId === pl.id;
            return (
              <Pressable
                key={pl.id}
                testID={`admin-player-row-${pl.id}`}
                onPress={() => loadDetail(pl.id)}
                style={[styles.playerRow, active && styles.playerRowActive]}
              >
                <View style={styles.playerMain}>
                  <View style={styles.badges}>
                    <Text style={styles.playerName}>{pl.username}</Text>
                    {pl.banned ? <StatusPill label="BANNED" tone="danger" /> : null}
                    {pl.uploadsMuted ? (
                      <StatusPill label="UPLOADS MUTED" tone="warning" />
                    ) : null}
                    {pl.warningsCount > 0 ? (
                      <StatusPill
                        label={`${pl.warningsCount} warn${pl.warningsCount === 1 ? '' : 's'}`}
                        tone="warning"
                      />
                    ) : null}
                  </View>
                  <Text style={styles.playerMeta}>
                    {pl.email || 'Anonymous / No email'} · ID: {pl.id.slice(0, 12)}…
                  </Text>
                </View>

                <View style={styles.metricsRow}>
                  <Text style={styles.metric}>{pl.coins} coins</Text>
                  <Text style={styles.metric}>{pl.gamesPlayed} games</Text>
                  <Text style={styles.metric}>
                    Duels {pl.duelWins}W–{pl.duelLosses}L
                  </Text>
                  <Text style={styles.metric}>{pl.uploadsCount} uploads</Text>
                  <Text style={styles.metric}>{pl.reportsAgainstCount} reports</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      {/* Selected Player Detail Drawer */}
      {selectedId ? (
        <View style={styles.detailCard} testID="admin-player-detail">
          {detailLoading || !detail ? (
            <LoadingBox message="Loading player details…" />
          ) : (
            <>
              <View style={styles.detailHeader}>
                <View>
                  <Text style={styles.detailTitle}>{detail.player.username}</Text>
                  <Text style={styles.playerMeta}>
                    {detail.player.email || 'No email'} · {detail.player.id} · Joined{' '}
                    {formatShortDate(detail.player.createdAt)}
                  </Text>
                </View>
                <AdminButton
                  label="Close"
                  compact
                  onPress={() => {
                    setSelectedId(null);
                    setDetail(null);
                  }}
                />
              </View>

              <View style={styles.detailStats}>
                <StatusPill label={`Coins: ${detail.player.coins}`} tone="accent" />
                <StatusPill label={`Games: ${detail.player.gamesPlayed}`} tone="neutral" />
                <StatusPill
                  label={`Duels: ${detail.player.duelWins}W / ${detail.player.duelLosses}L`}
                  tone="neutral"
                />
                <StatusPill
                  label={`Uploads: ${detail.uploads.length}`}
                  tone="neutral"
                />
                <StatusPill
                  label={`Reports against: ${detail.reportsAgainst.length}`}
                  tone={detail.reportsAgainst.length > 0 ? 'warning' : 'neutral'}
                />
              </View>

              {/* Moderation Controls */}
              <View style={styles.controlGrid}>
                <View style={styles.controlBox}>
                  <Text style={styles.controlTitle}>WARN PLAYER</Text>
                  <TextInput
                    value={warnReason}
                    onChangeText={setWarnReason}
                    placeholder="Reason for warning…"
                    placeholderTextColor={COLORS.textMuted}
                    style={styles.input}
                  />
                  <AdminButton
                    label="Send Warning"
                    disabled={busy}
                    onPress={handleWarn}
                    compact
                  />
                </View>

                <View style={styles.controlBox}>
                  <Text style={styles.controlTitle}>ADJUST COINS (REASON REQUIRED)</Text>
                  <View style={styles.inlineInputs}>
                    <TextInput
                      testID="admin-player-coin-delta"
                      value={coinDelta}
                      onChangeText={setCoinDelta}
                      placeholder="+50 or -50"
                      placeholderTextColor={COLORS.textMuted}
                      style={[styles.input, { width: 110 }]}
                    />
                    <TextInput
                      testID="admin-player-coin-reason"
                      value={coinReason}
                      onChangeText={setCoinReason}
                      placeholder="Required reason…"
                      placeholderTextColor={COLORS.textMuted}
                      style={[styles.input, { flex: 1 }]}
                    />
                  </View>
                  <AdminButton
                    testID="admin-player-coin-submit"
                    label="Apply Coin Adjustment"
                    variant="primary"
                    disabled={busy}
                    onPress={handleAdjustCoins}
                    compact
                  />
                </View>

                <View style={styles.controlBox}>
                  <Text style={styles.controlTitle}>ACCOUNT RESTRICTIONS</Text>
                  <TextInput
                    value={banReason}
                    onChangeText={setBanReason}
                    placeholder="Ban reason (optional)"
                    placeholderTextColor={COLORS.textMuted}
                    style={styles.input}
                  />
                  <View style={styles.inlineInputs}>
                    <AdminButton
                      label={
                        detail.player.uploadsMuted ? 'Unmute Uploads' : 'Mute Uploads'
                      }
                      disabled={busy}
                      onPress={handleToggleMute}
                      compact
                    />
                    <AdminButton
                      label={detail.player.banned ? 'Unban Player' : 'Ban Player'}
                      variant={detail.player.banned ? 'success' : 'danger'}
                      disabled={busy}
                      onPress={handleRequestBanToggle}
                      compact
                    />
                  </View>
                </View>

                {/* Recovery Code Status & Owner-Only Support Controls (Never shows stored codes or hashes) */}
                <View style={styles.controlBox} testID="admin-player-recovery-card">
                  <View style={styles.recoveryHeaderRow}>
                    <Text style={styles.controlTitle}>RECOVERY CODE</Text>
                    <StatusPill
                      label={detail.recoveryCode?.hasCode ? 'ACTIVE' : 'NOT SET'}
                      tone={detail.recoveryCode?.hasCode ? 'success' : 'neutral'}
                    />
                  </View>
                  <Text style={styles.playerMeta}>
                    Stored as a one-way salted hash — existing codes are never viewable by admins.
                  </Text>
                  <View style={styles.recoveryMetaBlock}>
                    <Text style={styles.subRow}>
                      Created:{' '}
                      {detail.recoveryCode?.createdAt
                        ? formatShortDate(detail.recoveryCode.createdAt)
                        : '—'}
                    </Text>
                    <Text style={styles.subRow}>
                      Last restored:{' '}
                      {detail.recoveryCode?.lastRestoredAt
                        ? formatShortDate(detail.recoveryCode.lastRestoredAt)
                        : 'Never'}
                    </Text>
                  </View>

                  {issuedOneTimeCode ? (
                    <View style={styles.oneTimeCodeBox} testID="admin-issued-recovery-code">
                      <Text style={styles.oneTimeCodeLabel}>
                        ONE-TIME REPLACEMENT CODE (SHOWN ONCE)
                      </Text>
                      <Text
                        style={styles.oneTimeCodeText}
                        selectable
                        testID="admin-issued-recovery-code-value"
                      >
                        {issuedOneTimeCode}
                      </Text>
                      <Text style={styles.playerMeta}>
                        Copy and send securely to the player. Closing this panel clears it permanently.
                      </Text>
                      <View style={styles.inlineInputs}>
                        <AdminButton
                          testID="admin-copy-issued-code"
                          label={copiedIssuedCode ? 'Copied' : 'Copy Code'}
                          onPress={handleCopyIssuedCode}
                          compact
                        />
                        <AdminButton
                          label="Hide"
                          onPress={() => setIssuedOneTimeCode(null)}
                          compact
                        />
                      </View>
                    </View>
                  ) : null}

                  {isOwner ? (
                    <>
                      <TextInput
                        testID="admin-player-recovery-reason"
                        value={recoveryReason}
                        onChangeText={setRecoveryReason}
                        placeholder="Required reason (e.g. player reported leak)…"
                        placeholderTextColor={COLORS.textMuted}
                        style={styles.input}
                      />
                      <View style={styles.inlineInputs}>
                        {detail.recoveryCode?.hasCode ? (
                          <AdminButton
                            testID="admin-player-recovery-revoke-btn"
                            label="Revoke Code"
                            variant="danger"
                            disabled={busy}
                            onPress={handleRevokeRecoveryCode}
                            compact
                          />
                        ) : null}
                        <AdminButton
                          testID="admin-player-recovery-issue-btn"
                          label="Issue Replacement Code"
                          disabled={busy}
                          onPress={handleIssueReplacementCode}
                          compact
                        />
                      </View>
                    </>
                  ) : (
                    <Text style={styles.playerMeta}>
                      Owner access required to revoke or issue recovery codes.
                    </Text>
                  )}
                </View>
              </View>

              {/* Warnings, Uploads, Reports & Transactions summary */}
              <View style={styles.subLists}>
                <View style={styles.subListBox}>
                  <Text style={styles.controlTitle}>
                    WARNINGS ({detail.warnings.length})
                  </Text>
                  {detail.warnings.length === 0 ? (
                    <Text style={styles.playerMeta}>No warnings recorded.</Text>
                  ) : (
                    detail.warnings.map((w) => (
                      <Text key={w.id} style={styles.subRow}>
                        • {formatShortDate(w.createdAt)} — {w.reason}
                      </Text>
                    ))
                  )}
                </View>

                <View style={styles.subListBox}>
                  <Text style={styles.controlTitle}>
                    UPLOADS ({detail.uploads.length})
                  </Text>
                  {detail.uploads.length === 0 ? (
                    <Text style={styles.playerMeta}>No community uploads.</Text>
                  ) : (
                    detail.uploads.map((u) => (
                      <Text key={u.id} style={styles.subRow}>
                        • {u.title} [{u.status}] — {u.downloadCount} plays, {u.flagCount} flags
                      </Text>
                    ))
                  )}
                </View>

                <View style={styles.subListBox}>
                  <Text style={styles.controlTitle}>
                    REPORTS AGAINST ({detail.reportsAgainst.length})
                  </Text>
                  {detail.reportsAgainst.length === 0 ? (
                    <Text style={styles.playerMeta}>No reports against this player.</Text>
                  ) : (
                    detail.reportsAgainst.map((r) => (
                      <Text key={r.id} style={styles.subRow}>
                        • [{r.status}] {r.puzzleTitle}: {r.reason} ({formatShortDate(r.createdAt)})
                      </Text>
                    ))
                  )}
                </View>
              </View>
            </>
          )}
        </View>
      ) : null}

      <ConfirmModal
        visible={Boolean(confirmDialog)}
        title={confirmDialog?.title ?? ''}
        message={confirmDialog?.message ?? ''}
        confirmLabel={confirmDialog?.confirmLabel ?? 'Confirm'}
        busy={busy}
        onCancel={() => setConfirmDialog(null)}
        onConfirm={() => {
          confirmDialog?.onConfirm();
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  searchBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  searchInput: {
    flex: 1,
    minWidth: 220,
    minHeight: 44,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  list: {
    gap: 8,
  },
  playerRow: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.borderSubtle,
    borderRadius: 8,
    padding: 12,
    gap: 8,
  },
  playerRowActive: {
    borderColor: PALETTE.arcadeOrange,
  },
  playerMain: {
    gap: 4,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  playerName: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  playerMeta: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  metric: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  detailCard: {
    marginTop: 18,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: PALETTE.arcadeOrange,
    borderRadius: 8,
    padding: 16,
    gap: 14,
  },
  detailHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  detailTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 22,
    color: COLORS.textPrimary,
  },
  detailStats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  controlGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  controlBox: {
    flexGrow: 1,
    flexBasis: 250,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: 6,
    padding: 12,
    gap: 8,
  },
  controlTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 14,
    color: COLORS.textSecondary,
    letterSpacing: 0.4,
  },
  inlineInputs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  input: {
    minHeight: 40,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    color: COLORS.textPrimary,
    paddingHorizontal: 10,
    fontSize: 14,
  },
  subLists: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  subListBox: {
    flexGrow: 1,
    flexBasis: 240,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: 6,
    padding: 12,
    gap: 6,
  },
  subRow: {
    fontSize: 13,
    color: COLORS.textPrimary,
    lineHeight: 19,
  },
  recoveryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  recoveryMetaBlock: {
    gap: 2,
  },
  oneTimeCodeBox: {
    backgroundColor: '#132627',
    borderWidth: 1.5,
    borderColor: '#2DD4BF',
    borderRadius: 6,
    padding: 10,
    gap: 6,
  },
  oneTimeCodeLabel: {
    fontFamily: FONTS.pixel,
    fontSize: 11,
    color: '#5EEAD4',
    letterSpacing: 0.6,
  },
  oneTimeCodeText: {
    fontFamily: FONTS.pixel,
    fontSize: 18,
    color: '#CCFBF1',
    letterSpacing: 1.8,
  },
});
