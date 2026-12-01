import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  buildHistoryEntryFromSession,
  getMyPlayer,
  getOpponentPlayer,
  useOnlineDuelStore,
} from '../store/useOnlineDuelStore';
import { useAppStore } from '../store/useAppStore';
import { DUEL_ROUND_ORDER, formatDuelTime } from '../engine/seededDuel';
import { subscribeDuelSession } from '../services/onlineDuelService';
import { shareDuelResultCard } from '../utils/shareDuelCard';
import { OnlineResultCard } from '../components/OnlineResultCard';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

/**
 * Online Duel Results Screen:
 * - While friend is still playing: Personal summary (3×3, 4×4, 5×5, Total, PERSONAL BEST badges)
 *   + "Waiting for your friend to finish..."
 * - Once both finish (or opponent abandoned): Full side-by-side Result Card + SHARE (PNG export),
 *   REMATCH (creates fresh code with same host, or joins friend's rematch code), REPORT, and DONE.
 * - Automatically saves finished duels to local Game History (latest 50).
 * - Fits 375×667 without scrolling and centers on 1280×800.
 */
export const OnlineResultsScreen: React.FC = () => {
  const session = useOnlineDuelStore((s) => s.session);
  const localPhotoUri = useOnlineDuelStore((s) => s.localPhotoUri);
  const roundPersonalBestMap = useOnlineDuelStore((s) => s.roundPersonalBestMap);
  const liveAnnouncement = useOnlineDuelStore((s) => s.liveAnnouncement);
  const busy = useOnlineDuelStore((s) => s.busy);

  const refreshSession = useOnlineDuelStore((s) => s.refreshSession);
  const persistFinishedDuelToHistory = useOnlineDuelStore(
    (s) => s.persistFinishedDuelToHistory
  );
  const startInviteSession = useOnlineDuelStore((s) => s.startInviteSession);
  const joinByCode = useOnlineDuelStore((s) => s.joinByCode);
  const reportDuel = useOnlineDuelStore((s) => s.reportDuel);
  const resetDuelSession = useOnlineDuelStore((s) => s.resetDuelSession);
  const setPendingOnlinePhotoAsset = useOnlineDuelStore(
    (s) => s.setPendingOnlinePhotoAsset
  );

  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);

  const [sharing, setSharing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2600);
  };

  // Poll until session finishes (and keep polling briefly for rematchCode)
  useEffect(() => {
    if (!session?.id) return;
    refreshSession().catch(() => {});
    return subscribeDuelSession(
      session.id,
      () => {
        refreshSession().catch(() => {});
      },
      session.status === 'finished' ? 2500 : 1000
    );
  }, [session?.id, session?.status, refreshSession]);

  // Persist to Game History automatically when finished
  useEffect(() => {
    if (session?.status === 'finished') {
      persistFinishedDuelToHistory().catch(() => {});
    }
  }, [session?.status, persistFinishedDuelToHistory]);

  const entry = useMemo(() => {
    if (!session) return null;
    return buildHistoryEntryFromSession(
      session,
      localPhotoUri,
      roundPersonalBestMap
    );
  }, [session, localPhotoUri, roundPersonalBestMap]);

  if (!session || !entry) {
    return null;
  }

  const me = getMyPlayer(session);
  const opp = getOpponentPlayer(session);
  const isFinished = session.status === 'finished';

  const handleShareCard = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const res = await shareDuelResultCard(entry);
      flashToast(res.message);
    } finally {
      setSharing(false);
    }
  };

  const handleRematch = async () => {
    if (busy) return;
    // If opponent already created a rematch session, join it directly!
    if (session.rematchCode) {
      const joined = await joinByCode(session.rematchCode);
      if (joined.ok) {
        navigate('online-lobby');
        return;
      }
    }
    setPendingOnlinePhotoAsset(null);
    const created = await startInviteSession(session.id);
    if (created.ok) {
      navigate('online-cropper');
    } else {
      flashToast(created.message ?? 'Could not start rematch.');
    }
  };

  const handleDone = () => {
    resetDuelSession();
    selectTab('more');
  };

  const handleReport = async (
    reason: 'nsfw' | 'harassment' | 'copyright' | 'spam' | 'other'
  ) => {
    setReportOpen(false);
    const ok = await reportDuel(reason);
    flashToast(ok ? 'Report submitted. Thank you.' : 'Could not send report.');
  };

  return (
    <View style={styles.root} testID="online-results-screen">
      <View
        role="status"
        aria-live="polite"
        accessibilityLiveRegion="polite"
        style={styles.srOnly}
      >
        <Text>{liveAnnouncement}</Text>
      </View>

      {/* Top Bar */}
      <View style={styles.topBar}>
        <Text style={styles.screenTitle}>
          {isFinished ? 'RESULTS' : 'YOUR SUMMARY'}
        </Text>
        <Pressable
          testID="online-results-report"
          onPress={() => setReportOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Report session or photo"
          style={styles.reportPill}
        >
          <Ionicons name="flag-outline" size={14} color={COLORS.textSecondary} />
          <Text style={styles.reportPillText}>REPORT</Text>
        </Pressable>
      </View>

      {/* Main Content */}
      <View style={styles.body}>
        {isFinished ? (
          <OnlineResultCard entry={entry} compact />
        ) : (
          /* Personal Summary while waiting for friend */
          <View style={styles.waitingWrap} testID="online-personal-summary">
            <View style={styles.summaryCard}>
              <Text style={styles.summaryHeading}>YOU FINISHED ALL 3 BOARDS!</Text>
              {DUEL_ROUND_ORDER.map((sz) => {
                const r = me.rounds[sz];
                const isPb = Boolean(roundPersonalBestMap[sz]);
                return (
                  <View key={sz} style={styles.summaryRow}>
                    <Text style={styles.summaryGrid}>{sz}×{sz}</Text>
                    <View style={styles.summaryRight}>
                      {isPb ? (
                        <View style={styles.pbChip} testID={`personal-best-${sz}`}>
                          <Text style={styles.pbChipText}>PERSONAL BEST</Text>
                        </View>
                      ) : null}
                      <Text style={styles.summaryTime}>
                        {r?.elapsedMs ? formatDuelTime(r.elapsedMs) : '--:--.-'}
                      </Text>
                    </View>
                  </View>
                );
              })}
              <View style={styles.summaryTotalRow}>
                <Text style={styles.summaryTotalLabel}>TOTAL TIME</Text>
                <Text style={styles.summaryTotalVal}>
                  {me.totalTimeMs ? formatDuelTime(me.totalTimeMs) : '--:--.-'}
                </Text>
              </View>
            </View>

            <View style={styles.waitBanner} testID="online-waiting-friend-finish">
              <ActivityIndicator color={PALETTE.arcadeOrange} size="small" />
              <View style={styles.waitTextCol}>
                <Text style={styles.waitTitle}>
                  Waiting for {opp.name} to finish...
                </Text>
                <Text style={styles.waitSub}>
                  Currently on{' '}
                  {opp.currentRound === 'done'
                    ? 'final sync'
                    : `${opp.currentRound}×${opp.currentRound}`}
                </Text>
              </View>
            </View>
          </View>
        )}

        {toast ? (
          <View testID="online-results-toast" style={styles.toast}>
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        ) : null}
      </View>

      {/* Action Buttons */}
      <View style={styles.actionsCol}>
        {isFinished ? (
          <Pressable
            testID="online-results-share"
            onPress={handleShareCard}
            disabled={sharing}
            accessibilityRole="button"
            accessibilityLabel="Share side-by-side result card"
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            {sharing ? (
              <ActivityIndicator color={PALETTE.ink} />
            ) : (
              <>
                <Ionicons name="share-outline" size={18} color={PALETTE.ink} />
                <Text style={styles.primaryBtnText}>SHARE RESULT CARD</Text>
              </>
            )}
          </Pressable>
        ) : null}

        <View style={styles.secondaryRow}>
          {isFinished ? (
            <Pressable
              testID="online-results-rematch"
              onPress={handleRematch}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Start a rematch with a fresh code"
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryBtnText}>
                {session.rematchCode
                  ? `JOIN REMATCH`
                  : 'REMATCH'}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            testID="online-results-done"
            onPress={handleDone}
            accessibilityRole="button"
            accessibilityLabel="Done and return to More tab"
            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryBtnText}>DONE</Text>
          </Pressable>
        </View>
      </View>

      {/* Report Modal */}
      <Modal
        visible={reportOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setReportOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.reportCard}>
            <Text style={styles.reportTitle}>REPORT SESSION</Text>
            {(
              [
                ['nsfw', 'Inappropriate photo'],
                ['harassment', 'Harassment or abuse'],
                ['copyright', 'Copyrighted image'],
                ['other', 'Other issue'],
              ] as const
            ).map(([reason, label]) => (
              <Pressable
                key={reason}
                onPress={() => handleReport(reason)}
                style={styles.reportOptBtn}
              >
                <Text style={styles.reportOptText}>{label}</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => setReportOpen(false)}
              style={styles.reportCancelBtn}
            >
              <Text style={styles.reportCancelText}>CLOSE</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    backgroundColor: COLORS.background,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 14,
    justifyContent: 'space-between',
    gap: 10,
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  screenTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 1.2,
  },
  reportPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  reportPillText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  body: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
  },
  waitingWrap: {
    width: '100%',
    gap: 12,
  },
  summaryCard: {
    width: '100%',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 14,
    gap: 8,
  },
  summaryHeading: {
    fontFamily: FONTS.pixel,
    color: PALETTE.arcadeOrange,
    fontSize: 18,
    marginBottom: 4,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.background,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  summaryGrid: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 18,
  },
  summaryRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pbChip: {
    backgroundColor: PALETTE.cream,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  pbChipText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 12,
  },
  summaryTime: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 20,
    fontVariant: ['tabular-nums'],
  },
  summaryTotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  summaryTotalLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 16,
  },
  summaryTotalVal: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 22,
    fontVariant: ['tabular-nums'],
  },
  waitBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 12,
  },
  waitTextCol: {
    flex: 1,
    gap: 2,
  },
  waitTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  waitSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  toast: {
    backgroundColor: PALETTE.cream,
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  toastText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 15,
  },
  actionsCol: {
    gap: 8,
  },
  primaryBtn: {
    width: '100%',
    height: 50,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.ink,
    borderBottomWidth: 5,
    borderBottomColor: PALETTE.arcadeOrangeDeep,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 19,
    letterSpacing: 1,
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    height: 46,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 17,
    letterSpacing: 0.8,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 11, 13, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  reportCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
    gap: 8,
  },
  reportTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 16,
    marginBottom: 4,
  },
  reportOptBtn: {
    minHeight: 44,
    borderRadius: 6,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  reportOptText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  reportCancelBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reportCancelText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 16,
  },
  pressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },
});
