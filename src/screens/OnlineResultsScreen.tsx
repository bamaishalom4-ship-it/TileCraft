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
import { useSponsorsStore } from '../store/useSponsorsStore';
import { subscribeDuelSession } from '../services/onlineDuelService';
import { shareDuelResultCard } from '../utils/shareDuelCard';
import { trackEvent } from '../services/analyticsService';
import { OnlineResultCard } from '../components/OnlineResultCard';
import { SponsorBadgeBar } from '../components/SponsorBadgeBar';
import { findActiveSponsorById } from '../utils/sponsorUtils';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

/**
 * Online Duel Results Screen:
 * - Side-by-side Result Card with photo, nicknames, size, winner marker, winning time,
 *   loser's tiles placed, hints used, personal best badge, and running session score.
 * - Primary orange actions: SHARE (Canvas PNG) & PLAY AGAIN (same photo, same size,
 *   fresh shuffle, both must confirm; shows "Waiting for [nickname]...").
 * - If friend leaves/declines: shows "Friend left" + "NEW INVITE CODE (SAME PHOTO & SIZE)".
 * - Neutral Leave button exits to MORE and deletes server photo.
 * - Fits 375×667 without scrolling and centers on desktop.
 */
export const OnlineResultsScreen: React.FC = () => {
  const session = useOnlineDuelStore((s) => s.session);
  const localPhotoUri = useOnlineDuelStore((s) => s.localPhotoUri);
  const lastRacePersonalBest = useOnlineDuelStore((s) => s.lastRacePersonalBest);
  const liveAnnouncement = useOnlineDuelStore((s) => s.liveAnnouncement);
  const busy = useOnlineDuelStore((s) => s.busy);
  const lastError = useOnlineDuelStore((s) => s.lastError);

  const refreshSession = useOnlineDuelStore((s) => s.refreshSession);
  const persistFinishedRaceToHistory = useOnlineDuelStore(
    (s) => s.persistFinishedRaceToHistory
  );
  const requestRematch = useOnlineDuelStore((s) => s.requestRematch);
  const createNewInviteFromCurrentPhoto = useOnlineDuelStore(
    (s) => s.createNewInviteFromCurrentPhoto
  );
  const leaveDuel = useOnlineDuelStore((s) => s.leaveDuel);
  const reportDuel = useOnlineDuelStore((s) => s.reportDuel);

  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);
  const brandedRaceSponsor = useSponsorsStore((s) => s.brandedRaceSponsor);
  const sponsors = useSponsorsStore((s) => s.sponsors);
  const loadSponsors = useSponsorsStore((s) => s.loadSponsors);
  const activeDuelSponsorId = useOnlineDuelStore((s) => s.activeDuelSponsorId);

  useEffect(() => {
    loadSponsors().catch(() => {});
  }, [loadSponsors]);

  const [sharing, setSharing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2600);
  };

  // Poll for Play Again confirmation or opponent leaving
  useEffect(() => {
    if (!session?.id) return;
    if (session.status === 'ended' || session.status === 'expired' || session.status === 'cancelled') {
      return;
    }
    refreshSession().catch(() => {});
    return subscribeDuelSession(
      session.id,
      () => {
        refreshSession().catch(() => {});
      },
      700
    );
  }, [session?.id, session?.status, refreshSession]);

  // Auto-save this race to Game History
  useEffect(() => {
    if (session?.race.winnerRole) {
      persistFinishedRaceToHistory().catch(() => {});
    }
  }, [session?.race.winnerRole, session?.race.raceNumber, persistFinishedRaceToHistory]);

  // When both players tap Play Again -> server moves status to 'countdown' -> launch synced Lobby countdown!
  useEffect(() => {
    if (session?.status === 'countdown') {
      navigate('online-lobby');
    } else if (session?.status === 'playing' && !session.race.winnerRole) {
      navigate('online-play');
    }
  }, [session?.status, session?.race.winnerRole, session?.race.raceNumber, navigate]);

  const entry = useMemo(() => {
    if (!session) return null;
    return buildHistoryEntryFromSession(
      session,
      localPhotoUri,
      lastRacePersonalBest
    );
  }, [session, localPhotoUri, lastRacePersonalBest]);

  if (!session || !entry) {
    return null;
  }

  const me = getMyPlayer(session);
  const opp = getOpponentPlayer(session);
  const friendLeft =
    session.opponentLeft ||
    session.status === 'ended' ||
    session.status === 'cancelled' ||
    session.status === 'expired';

  const photoSponsor = findActiveSponsorById(sponsors, session.communitySponsorId);
  const displayedRaceSponsor = photoSponsor ?? brandedRaceSponsor;
  const shareSponsorId = activeDuelSponsorId ?? photoSponsor?.id ?? null;

  const handleShareCard = async () => {
    if (sharing) return;
    trackEvent(
      'share_clicked',
      shareSponsorId
        ? { type: 'result_card', sponsor_id: shareSponsorId }
        : { type: 'result_card' }
    );
    setSharing(true);
    try {
      const res = await shareDuelResultCard(entry, {
        fallbackPhotoUri: session.photoUrl,
      });
      flashToast(res.message);
    } finally {
      setSharing(false);
    }
  };

  const handlePlayAgain = async () => {
    if (busy || me.wantsRematch) return;
    const next = await requestRematch();
    if (next?.status === 'countdown') {
      navigate('online-lobby');
    }
  };

  const handleNewCodeSamePhoto = async () => {
    if (busy) return;
    const created = await createNewInviteFromCurrentPhoto();
    if (created.ok) {
      navigate('online-lobby');
    } else {
      flashToast(created.message ?? 'Could not create new invite code.');
    }
  };

  const handleLeave = async () => {
    await leaveDuel('exit');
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
        <Text style={styles.screenTitle}>RESULT CARD</Text>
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
        <OnlineResultCard entry={entry} compact />

        {/* Friend Left / Play Again Waiting Banner */}
        {friendLeft ? (
          <View style={styles.statusCard} testID="online-friend-left-banner">
            <Text style={styles.statusTitle}>Friend left</Text>
            <Text style={styles.statusSub}>
              Start a fresh invite code with this same photo and {session.gridSize}×{session.gridSize} size.
            </Text>
          </View>
        ) : me.wantsRematch ? (
          <View style={styles.statusCard} testID="online-waiting-rematch">
            <View style={styles.waitRow}>
              <ActivityIndicator size="small" color={PALETTE.arcadeOrange} />
              <Text style={styles.statusTitle}>
                Waiting for {opp.name}...
              </Text>
            </View>
            <Text style={styles.statusSub}>
              New shuffle with the same photo & {session.gridSize}×{session.gridSize} board starts once {opp.name} taps Play Again.
            </Text>
          </View>
        ) : opp.wantsRematch ? (
          <View style={styles.statusCard} testID="online-opp-wants-rematch">
            <Text style={styles.statusTitle}>
              {opp.name} wants to play again!
            </Text>
            <Text style={styles.statusSub}>
              Tap Play Again for a fresh {session.gridSize}×{session.gridSize} shuffle with the same photo.
            </Text>
          </View>
        ) : null}

        {lastError ? (
          <View style={styles.errorBanner} role="alert">
            <Text style={styles.errorText}>{lastError.message}</Text>
          </View>
        ) : null}

        {toast ? (
          <View testID="online-results-toast" style={styles.toast}>
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        ) : null}

        <SponsorBadgeBar
          sponsor={displayedRaceSponsor}
          prefix="RACE PRESENTED BY"
          placement="race_room"
          compact
          testID="online-results-sponsor-bar"
        />
      </View>

      {/* Actions: SHARE + PLAY AGAIN (orange primary) + LEAVE (graphite) */}
      <View style={styles.actionsCol}>
        <View style={styles.primaryRow}>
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
                <Text style={styles.primaryBtnText}>SHARE</Text>
              </>
            )}
          </Pressable>

          {friendLeft ? (
            <Pressable
              testID="online-results-new-code"
              onPress={handleNewCodeSamePhoto}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Create a new invite code with the same photo and size"
              style={({ pressed }) => [
                styles.primaryBtn,
                busy && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {busy ? (
                <ActivityIndicator color={PALETTE.ink} />
              ) : (
                <Text style={styles.primaryBtnText}>NEW CODE</Text>
              )}
            </Pressable>
          ) : (
            <Pressable
              testID="online-results-play-again"
              onPress={handlePlayAgain}
              disabled={busy || me.wantsRematch}
              accessibilityRole="button"
              accessibilityLabel="Play Again with the same photo and size"
              style={({ pressed }) => [
                styles.primaryBtn,
                (busy || me.wantsRematch) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {busy ? (
                <ActivityIndicator color={PALETTE.ink} />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {me.wantsRematch ? 'WAITING...' : 'PLAY AGAIN'}
                </Text>
              )}
            </Pressable>
          )}
        </View>

        <Pressable
          testID="online-results-leave"
          onPress={handleLeave}
          accessibilityRole="button"
          accessibilityLabel="Leave online duel and return to More tab"
          style={({ pressed }) => [styles.leaveBtn, pressed && styles.pressed]}
        >
          <Text style={styles.leaveBtnText}>LEAVE</Text>
        </Pressable>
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
  statusCard: {
    width: '100%',
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 12,
    gap: 4,
    alignItems: 'center',
  },
  waitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusTitle: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 17,
  },
  statusSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 16,
  },
  errorBanner: {
    width: '100%',
    backgroundColor: '#2E1E1D',
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    borderRadius: 6,
    padding: 8,
  },
  errorText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    textAlign: 'center',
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
  primaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  primaryBtn: {
    flex: 1,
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
    gap: 6,
  },
  primaryBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 18,
    letterSpacing: 0.8,
  },
  leaveBtn: {
    width: '100%',
    height: 46,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaveBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 17,
    letterSpacing: 0.8,
  },
  disabled: {
    opacity: 0.55,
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
