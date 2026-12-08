import React, { useEffect, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppStore } from '../store/useAppStore';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { useSponsorsStore } from '../store/useSponsorsStore';
import { SponsorBadgeBar } from '../components/SponsorBadgeBar';
import { RaceAlertsPromptModal } from '../components/RaceAlertsPromptModal';
import { findActiveSponsorById } from '../utils/sponsorUtils';
import { trackEvent } from '../services/analyticsService';
import {
  buildDuelInviteUrl,
  subscribeDuelSession,
} from '../services/onlineDuelService';
import {
  getBrowserPushPermission,
  isIosNotInstalled,
  isWebPushSupported,
  loadPushPromptDismissedAt,
  savePushPromptDismissedAt,
} from '../services/pushAlertService';
import { formatBoardCountdown } from '../utils/boardRoomUtils';
import { evaluateHostPushPrePrompt } from '../utils/liveRacesWidgetUtils';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

/**
 * Online Duel Lobby Screen:
 * - Shows chosen size badge (3×3 / 4×4 / 5×5) and duel photo to both players
 * - Host waiting state: "Share this code with a friend:" + 6-digit code + SHARE + COPY + "Waiting for your friend..." + Cancel
 * - Both Ready state: both players show READY + synchronized 3-2-1 countdown into online-play
 * - Report button + accessible aria-live status announcements
 * - Fits 375×667 without scrolling and centers on desktop
 */
export const OnlineLobbyScreen: React.FC = () => {
  const session = useOnlineDuelStore((s) => s.session);
  const localPhotoUri = useOnlineDuelStore((s) => s.localPhotoUri);
  const activeDuelSponsorId = useOnlineDuelStore((s) => s.activeDuelSponsorId);
  const serverOffsetMs = useOnlineDuelStore((s) => s.serverOffsetMs);
  const liveAnnouncement = useOnlineDuelStore((s) => s.liveAnnouncement);
  const lastError = useOnlineDuelStore((s) => s.lastError);
  const refreshSession = useOnlineDuelStore((s) => s.refreshSession);
  const leaveDuel = useOnlineDuelStore((s) => s.leaveDuel);
  const reportDuel = useOnlineDuelStore((s) => s.reportDuel);
  const boardRoomEnabled = useOnlineDuelStore((s) => s.boardRoomEnabled);
  const busy = useOnlineDuelStore((s) => s.busy);
  const makeCurrentDuelPrivate = useOnlineDuelStore((s) => s.makeCurrentDuelPrivate);
  const relistCurrentDuelToBoard = useOnlineDuelStore((s) => s.relistCurrentDuelToBoard);
  const respondToJoinRequest = useOnlineDuelStore((s) => s.respondToJoinRequest);
  const blockBoardRequester = useOnlineDuelStore((s) => s.blockBoardRequester);
  const raceAlertsEnabled = useOnlineDuelStore((s) => s.raceAlertsEnabled);
  const pushSubscribed = useOnlineDuelStore((s) => s.pushSubscribed);
  const pushBusy = useOnlineDuelStore((s) => s.pushBusy);
  const hydratePushAlerts = useOnlineDuelStore((s) => s.hydratePushAlerts);
  const enableRaceAlerts = useOnlineDuelStore((s) => s.enableRaceAlerts);

  const navigate = useAppStore((s) => s.navigate);
  const selectTab = useAppStore((s) => s.selectTab);
  const brandedRaceSponsor = useSponsorsStore((s) => s.brandedRaceSponsor);
  const sponsors = useSponsorsStore((s) => s.sponsors);
  const loadSponsors = useSponsorsStore((s) => s.loadSponsors);

  useEffect(() => {
    loadSponsors().catch(() => {});
  }, [loadSponsors]);

  const [toast, setToast] = useState<string | null>(null);
  const [countdownNum, setCountdownNum] = useState<number | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const [pushPromptMode, setPushPromptMode] = useState<'none' | 'prompt' | 'ios_install_hint'>('none');
  const [pushPromptError, setPushPromptError] = useState<string | null>(null);
  const [pushPromptEvaluatedForSession, setPushPromptEvaluatedForSession] = useState<string | null>(null);

  // Evaluate host push pre-prompt ONLY when hosting with Board Room toggle ON (never at first launch)
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (!session || session.myRole !== 'host') return;
    const isPublicListing =
      Boolean(session.boardRoom?.isPublicBoard) &&
      !session.guest.joined &&
      session.status === 'waiting';
    if (!isPublicListing) return;
    if (pushPromptEvaluatedForSession === session.id) return;

    let cancelled = false;
    hydratePushAlerts()
      .then(() => {
        if (cancelled) return;
        const st = useOnlineDuelStore.getState();
        const decision = evaluateHostPushPrePrompt({
          raceAlertsEnabled: st.raceAlertsEnabled,
          postedToBoard: true,
          browserPermission: getBrowserPushPermission(),
          hasActiveSubscription: st.pushSubscribed,
          isIosNotInstalled: isIosNotInstalled(),
          pushSupported: isWebPushSupported(),
          dismissedAtMs: loadPushPromptDismissedAt(),
        });
        setPushPromptEvaluatedForSession(session.id);
        if (decision.show) {
          setPushPromptMode(decision.mode);
          if (decision.mode === 'prompt') {
            trackEvent('push_prompt_shown');
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    session?.id,
    session?.myRole,
    session?.status,
    session?.guest.joined,
    session?.boardRoom?.isPublicBoard,
    pushPromptEvaluatedForSession,
    hydratePushAlerts,
  ]);

  const handleAllowRaceAlerts = async () => {
    setPushPromptError(null);
    const res = await enableRaceAlerts('preprompt');
    if (res.ok) {
      setPushPromptMode('none');
      flashToast('Race alerts enabled! You will be alerted if someone asks to join.');
    } else if (res.permissionResult === 'denied') {
      setPushPromptMode('none');
      flashToast('Alerts blocked in browser settings.');
    } else {
      setPushPromptError(res.message ?? 'Could not enable alerts.');
    }
  };

  const handleDismissRaceAlerts = () => {
    savePushPromptDismissedAt(Date.now());
    if (pushPromptMode === 'prompt') {
      trackEvent('push_permission_result', { result: 'dismissed' });
    }
    setPushPromptMode('none');
  };

  useEffect(() => {
    const id = setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2400);
  };

  useEffect(() => {
    if (!session?.id) return;
    refreshSession().catch(() => {});
    return subscribeDuelSession(
      session.id,
      () => {
        refreshSession().catch(() => {});
      },
      600
    );
  }, [session?.id, refreshSession]);

  // Countdown tick & automatic launch into online-play
  useEffect(() => {
    if (!session) return;

    if (
      session.status === 'cancelled' ||
      session.status === 'expired' ||
      session.status === 'ended'
    ) {
      return;
    }

    if (session.status === 'race_finished') {
      navigate('online-results');
      return;
    }

    if (session.status !== 'countdown' && session.status !== 'playing') {
      setCountdownNum(null);
      return;
    }

    const playStartMs = session.race.playStartsAt
      ? new Date(session.race.playStartsAt).getTime()
      : Date.now() + serverOffsetMs;

    const tick = () => {
      const nowServer = Date.now() + serverOffsetMs;
      const remaining = playStartMs - nowServer;
      if (remaining <= 0) {
        setCountdownNum(0);
        navigate('online-play');
        return;
      }
      setCountdownNum(Math.min(3, Math.max(1, Math.ceil(remaining / 1000))));
    };

    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [session, serverOffsetMs, navigate]);

  if (!session) {
    return null;
  }

  const inviteLink = buildDuelInviteUrl(session.code);
  const photoPreview = localPhotoUri ?? session.photoUrl;
  const photoSponsor = findActiveSponsorById(sponsors, session.communitySponsorId);
  const displayedRaceSponsor = photoSponsor ?? brandedRaceSponsor;
  const shareSponsorId = activeDuelSponsorId ?? photoSponsor?.id ?? null;
  const bothJoined = session.host.joined && session.guest.joined;
  const isClosed =
    session.status === 'expired' ||
    session.status === 'cancelled' ||
    session.status === 'ended';

  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback below
      }
    }
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  };

  const handleShare = async () => {
    trackEvent(
      'share_clicked',
      shareSponsorId
        ? { type: 'duel_invite', sponsor_id: shareSponsorId }
        : { type: 'duel_invite' }
    );
    const shareText = 'Play TileCraft with me';
    if (Platform.OS === 'web' && typeof navigator !== 'undefined') {
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: 'TileCraft Photo Race',
            text: shareText,
            url: inviteLink,
          });
          return;
        } catch {
          // Fallback to copy link below
        }
      }
      await copyTextToClipboard(`${shareText} ${inviteLink}`);
      flashToast('Link copied');
      return;
    }

    try {
      await Share.share({
        title: 'TileCraft Photo Race',
        message: `${shareText}\n${inviteLink}\nCode: ${session.code}`,
      });
    } catch {
      flashToast('Link copied');
    }
  };

  const handleCopyCode = async () => {
    trackEvent(
      'share_clicked',
      shareSponsorId
        ? { type: 'duel_invite', sponsor_id: shareSponsorId }
        : { type: 'duel_invite' }
    );
    await copyTextToClipboard(session.code);
    flashToast('Code copied');
  };

  const handleCancel = async () => {
    await leaveDuel('exit');
    selectTab('more');
  };

  const handleMakePrivate = async () => {
    const res = await makeCurrentDuelPrivate();
    if (res.ok) {
      flashToast('Removed from Board Room. Code still works.');
    }
  };

  const handleRelistBoard = async () => {
    const res = await relistCurrentDuelToBoard();
    if (res.ok) {
      flashToast('Posted to the Board Room for 5 minutes!');
    }
  };

  const handleRespondRequest = async (requestId: string, decision: 'accept' | 'reject') => {
    const res = await respondToJoinRequest(requestId, decision);
    if (res.ok && decision === 'reject') {
      flashToast('Request declined. Waiting for next player.');
    }
  };

  const handleBlockRequester = async (requestId: string) => {
    const ok = await blockBoardRequester(requestId);
    if (ok) {
      flashToast('Player blocked on this device.');
    }
  };

  const boardRoom = session.boardRoom;
  const serverNowMs = nowTickMs + serverOffsetMs;
  const isPostedPublic = Boolean(boardRoom?.isPublicBoard) && !bothJoined && !isClosed;
  const isListingExpired =
    Boolean(boardRoom?.boardExpired) &&
    !boardRoom?.isPublicBoard &&
    !boardRoom?.boardHidden &&
    !bothJoined &&
    !isClosed;
  const pendingRequests =
    session.myRole === 'host' && !bothJoined && !isClosed
      ? boardRoom?.pendingRequests ?? []
      : [];
  const activeRequest = pendingRequests[0] ?? null;

  const handleSubmitReport = async (
    reason: 'nsfw' | 'harassment' | 'copyright' | 'spam' | 'other'
  ) => {
    setReportOpen(false);
    const ok = await reportDuel(reason);
    flashToast(ok ? 'Report submitted. Leaving session…' : 'Could not send report.');
    if (ok) {
      setTimeout(() => {
        leaveDuel('exit').then(() => selectTab('more'));
      }, 900);
    }
  };

  return (
    <View style={styles.root} testID="online-lobby-screen">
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
        <Text style={styles.screenTitle}>ONLINE LOBBY</Text>
        <View style={styles.topRightRow}>
          <View style={styles.sizePill} testID="online-lobby-size">
            <Text style={styles.sizePillText}>
              {session.gridSize}×{session.gridSize}
            </Text>
          </View>
          <Pressable
            testID="online-lobby-report"
            onPress={() => setReportOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Report session or photo"
            style={styles.reportPill}
          >
            <Ionicons name="flag-outline" size={14} color={COLORS.textSecondary} />
            <Text style={styles.reportPillText}>REPORT</Text>
          </Pressable>
        </View>
      </View>

      <SponsorBadgeBar
        sponsor={displayedRaceSponsor}
        prefix="RACE PRESENTED BY"
        placement="race_room"
        compact
        testID="online-lobby-sponsor-bar"
      />

      {/* Main Card */}
      <View style={styles.card}>
        {isClosed ? (
          <View style={styles.centerBlock}>
            <Text style={styles.countdownTitle}>SESSION CLOSED</Text>
            <Text style={styles.waitSub}>
              {session.opponentLeft
                ? 'Opponent left this session. The duel photo has been deleted.'
                : 'This invite expired or was cancelled. The duel photo has been deleted.'}
            </Text>
            <Pressable
              onPress={() => selectTab('more')}
              accessibilityRole="button"
              accessibilityLabel="Back to More tab"
              style={styles.cancelBtn}
            >
              <Text style={styles.cancelBtnText}>BACK TO MORE</Text>
            </Pressable>
          </View>
        ) : bothJoined ? (
          /* Both Ready + Synchronized 3-2-1 Countdown */
          <View style={styles.readyBlock} testID="online-lobby-ready">
            {photoPreview ? (
              <Image
                source={{ uri: photoPreview }}
                style={styles.photoThumb}
                resizeMode="cover"
              />
            ) : null}

            <Text style={styles.sizeCaption}>
              {session.gridSize}×{session.gridSize} PHOTO RACE
              {session.race.raceNumber > 1 ? ` · RACE #${session.race.raceNumber}` : ''}
            </Text>

            <View style={styles.playersBox}>
              <View style={styles.playerRow}>
                <Text style={styles.playerName}>{session.host.name}</Text>
                <View style={styles.readyBadge}>
                  <Text style={styles.readyBadgeText}>READY</Text>
                </View>
              </View>
              <View style={styles.playerDivider} />
              <View style={styles.playerRow}>
                <Text style={styles.playerName}>{session.guest.name}</Text>
                <View style={styles.readyBadge}>
                  <Text style={styles.readyBadgeText}>READY</Text>
                </View>
              </View>
            </View>

            <View style={styles.countdownBox} testID="online-countdown">
              <Text style={styles.countdownLabel}>FIRST TO FINISH WINS</Text>
              <Text style={styles.countdownDigit}>
                {countdownNum && countdownNum > 0 ? countdownNum : 'GO!'}
              </Text>
            </View>
          </View>
        ) : (
          /* Creator Share Code + Waiting */
          <View style={styles.shareBlock} testID="online-lobby-waiting">
            {photoPreview ? (
              <Image
                source={{ uri: photoPreview }}
                style={styles.photoThumbSmall}
                resizeMode="cover"
              />
            ) : null}

            <Text style={styles.sharePrompt}>Share this code with a friend:</Text>

            <View style={styles.codeBox} testID="online-friend-code">
              <Text style={styles.codeValue}>{session.code}</Text>
            </View>

            <View style={styles.shareActionsRow}>
              <Pressable
                testID="online-share-code-btn"
                onPress={handleShare}
                accessibilityRole="button"
                accessibilityLabel="Share invite link with friend"
                style={({ pressed }) => [styles.shareBtn, pressed && styles.pressed]}
              >
                <Ionicons name="share-outline" size={18} color={PALETTE.ink} />
                <Text style={styles.shareBtnText}>SHARE</Text>
              </Pressable>

              <Pressable
                testID="online-copy-code-btn"
                onPress={handleCopyCode}
                accessibilityRole="button"
                accessibilityLabel="Copy 6-digit friend code"
                style={({ pressed }) => [styles.copyBtn, pressed && styles.pressed]}
              >
                <Ionicons name="copy-outline" size={18} color={COLORS.textPrimary} />
                <Text style={styles.copyBtnText}>COPY</Text>
              </Pressable>
            </View>

            {isPostedPublic && boardRoom?.boardExpiresAt ? (
              <View style={styles.boardBanner} testID="online-lobby-board-banner">
                <View style={styles.boardBannerTop}>
                  <View style={styles.boardLiveDot} />
                  <Text style={styles.boardBannerTitle}>
                    Your race is also posted to the Board Room
                  </Text>
                </View>
                <View style={styles.boardBannerMeta}>
                  <Text style={styles.boardTimerText} testID="online-lobby-board-timer">
                    Listing timer: {formatBoardCountdown(boardRoom.boardExpiresAt, serverNowMs)}
                  </Text>
                  <Text style={styles.boardBannerHint}>
                    Waiting for a player to ask to join…
                  </Text>
                </View>
                <View style={styles.boardActionsRow}>
                  <Pressable
                    testID="online-lobby-make-private"
                    disabled={busy}
                    onPress={handleMakePrivate}
                    accessibilityRole="button"
                    accessibilityLabel="Make race private"
                    style={({ pressed }) => [styles.boardSecondaryBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.boardSecondaryBtnText}>Make private</Text>
                  </Pressable>
                </View>
              </View>
            ) : isListingExpired ? (
              <View style={styles.boardExpiredBox} testID="online-lobby-board-expired">
                <Text style={styles.boardExpiredTitle}>
                  Board Room listing ended
                </Text>
                <Text style={styles.boardBannerHint}>
                  Your 6-digit friend code still works until the session expires.
                </Text>
                {boardRoomEnabled ? (
                  <Pressable
                    testID="online-lobby-post-again"
                    disabled={busy}
                    onPress={handleRelistBoard}
                    accessibilityRole="button"
                    accessibilityLabel="Post race again to Board Room"
                    style={({ pressed }) => [styles.boardSecondaryBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.boardSecondaryBtnText}>Post again</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <View style={styles.waitingBanner}>
                <Text style={styles.waitingText}>Waiting for your friend...</Text>
                <Text style={styles.waitSub}>
                  {session.gridSize}×{session.gridSize} race · Code expires in 15 min if unjoined.
                </Text>
              </View>
            )}
          </View>
        )}

        {lastError ? (
          <View style={styles.errorBanner} role="alert">
            <Text style={styles.errorText}>{lastError.message}</Text>
            <Pressable onPress={() => refreshSession().catch(() => {})} style={styles.retryChip}>
              <Text style={styles.retryChipText}>RETRY</Text>
            </Pressable>
          </View>
        ) : null}

        {toast ? (
          <View testID="online-lobby-toast" style={styles.toast}>
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        ) : null}
      </View>

      {!isClosed ? (
        <Pressable
          testID="online-lobby-cancel"
          onPress={handleCancel}
          accessibilityRole="button"
          accessibilityLabel="Cancel race"
          style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
        >
          <Text style={styles.cancelBtnText}>CANCEL RACE</Text>
        </Pressable>
      ) : null}

      {/* Host Race Alerts Pre-Prompt / iOS Install Hint (never shown over an active incoming request) */}
      <RaceAlertsPromptModal
        visible={pushPromptMode !== 'none' && !activeRequest && !bothJoined && !isClosed && raceAlertsEnabled && !pushSubscribed}
        mode={pushPromptMode === 'ios_install_hint' ? 'ios_install_hint' : 'prompt'}
        busy={pushBusy}
        errorMessage={pushPromptError}
        onAllow={handleAllowRaceAlerts}
        onDismiss={handleDismissRaceAlerts}
      />

      {/* Host Incoming Join Request Alert */}
      <Modal
        visible={Boolean(activeRequest)}
        transparent
        animationType="fade"
        onRequestClose={() => {}}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.joinAlertCard} testID="board-join-request-alert">
            <Text style={styles.joinAlertEyebrow}>BOARD ROOM REQUEST</Text>
            <Text style={styles.joinAlertTitle}>
              {activeRequest?.nickname ?? 'A player'} wants to race!
            </Text>
            <Text style={styles.joinAlertSub}>
              {session.gridSize}×{session.gridSize} photo race · Request expires in{' '}
              {formatBoardCountdown(activeRequest?.expiresAt, serverNowMs)}
            </Text>
            {pendingRequests.length > 1 ? (
              <Text style={styles.joinQueueHint}>
                +{pendingRequests.length - 1} more{' '}
                {pendingRequests.length - 1 === 1 ? 'player' : 'players'} waiting in queue
              </Text>
            ) : null}

            <View style={styles.joinAlertBtns}>
              <Pressable
                testID="board-request-accept-btn"
                disabled={busy || !activeRequest}
                onPress={() => activeRequest && handleRespondRequest(activeRequest.id, 'accept')}
                accessibilityRole="button"
                accessibilityLabel="Accept join request"
                style={({ pressed }) => [styles.joinAcceptBtn, pressed && styles.pressed]}
              >
                <Text style={styles.joinAcceptText}>ACCEPT</Text>
              </Pressable>
              <Pressable
                testID="board-request-reject-btn"
                disabled={busy || !activeRequest}
                onPress={() => activeRequest && handleRespondRequest(activeRequest.id, 'reject')}
                accessibilityRole="button"
                accessibilityLabel="Reject join request"
                style={({ pressed }) => [styles.joinRejectBtn, pressed && styles.pressed]}
              >
                <Text style={styles.joinRejectText}>REJECT</Text>
              </Pressable>
            </View>

            {activeRequest ? (
              <Pressable
                testID="board-request-block-btn"
                disabled={busy}
                onPress={() => handleBlockRequester(activeRequest.id)}
                style={styles.blockLinkBtn}
              >
                <Text style={styles.blockLinkText}>Block this player on my device</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>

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
            <Text style={styles.reportDesc}>
              Flag an inappropriate photo or player behavior. You will leave the session.
            </Text>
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
                onPress={() => handleSubmitReport(reason)}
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
    maxWidth: 440,
    alignSelf: 'center',
    backgroundColor: COLORS.background,
    paddingHorizontal: 14,
    paddingTop: 12,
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
    fontSize: 17,
    letterSpacing: 1.2,
  },
  topRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sizePill: {
    minHeight: 38,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: PALETTE.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sizePillText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.cream,
    fontSize: 15,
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
  card: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.border,
    padding: 16,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  centerBlock: {
    alignItems: 'center',
    gap: 12,
    width: '100%',
  },
  shareBlock: {
    width: '100%',
    alignItems: 'center',
    gap: 12,
  },
  photoThumbSmall: {
    width: 112,
    height: 112,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.border,
  },
  photoThumb: {
    width: 124,
    height: 124,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.border,
  },
  sizeCaption: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 16,
    letterSpacing: 0.8,
  },
  sharePrompt: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  codeBox: {
    width: '100%',
    paddingVertical: 14,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: PALETTE.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeValue: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 32,
    letterSpacing: 6,
  },
  shareActionsRow: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
  },
  shareBtn: {
    flex: 1.4,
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
    gap: 7,
  },
  shareBtnText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 20,
    letterSpacing: 1,
  },
  copyBtn: {
    flex: 1,
    height: 50,
    borderRadius: 8,
    backgroundColor: COLORS.background,
    borderWidth: 2,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  copyBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
  },
  waitingBanner: {
    width: '100%',
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    padding: 12,
    alignItems: 'center',
    gap: 4,
  },
  waitingText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
    letterSpacing: 0.6,
  },
  waitSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 16,
  },
  readyBlock: {
    width: '100%',
    alignItems: 'center',
    gap: 10,
  },
  playersBox: {
    width: '100%',
    backgroundColor: COLORS.background,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 12,
    gap: 8,
  },
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  playerName: {
    fontFamily: FONTS.pixel,
    color: COLORS.textPrimary,
    fontSize: 18,
  },
  readyBadge: {
    backgroundColor: '#1E3A30',
    borderWidth: 1.5,
    borderColor: COLORS.success,
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  readyBadgeText: {
    fontFamily: FONTS.pixel,
    color: '#9CF2D3',
    fontSize: 13,
  },
  playerDivider: {
    height: 1,
    backgroundColor: COLORS.borderSubtle,
  },
  countdownBox: {
    alignItems: 'center',
    gap: 2,
    paddingVertical: 2,
  },
  countdownTitle: {
    fontFamily: FONTS.display,
    color: COLORS.textPrimary,
    fontSize: 18,
  },
  countdownLabel: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 14,
    letterSpacing: 0.8,
  },
  countdownDigit: {
    fontFamily: FONTS.display,
    color: PALETTE.arcadeOrange,
    fontSize: 48,
  },
  errorBanner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#2E1E1D',
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  errorText: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 12,
  },
  retryChip: {
    backgroundColor: PALETTE.cream,
    borderRadius: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  retryChipText: {
    fontFamily: FONTS.pixel,
    color: PALETTE.ink,
    fontSize: 13,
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
  cancelBtn: {
    width: '100%',
    height: 48,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontFamily: FONTS.pixel,
    color: COLORS.textSecondary,
    fontSize: 18,
    letterSpacing: 1,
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
  },
  reportDesc: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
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
    marginTop: 4,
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
  boardBanner: {
    width: '100%',
    backgroundColor: '#221C14',
    borderWidth: 1.5,
    borderColor: PALETTE.arcadeOrange,
    borderRadius: 8,
    padding: 10,
    gap: 6,
  },
  boardBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  boardLiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.success,
  },
  boardBannerTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: '800',
    color: COLORS.textPrimary,
  },
  boardBannerMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  boardTimerText: {
    fontFamily: FONTS.pixel,
    fontSize: 14,
    color: PALETTE.arcadeOrange,
  },
  boardBannerHint: {
    fontSize: 11,
    color: COLORS.textSecondary,
  },
  boardActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  boardSecondaryBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  boardSecondaryBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  boardExpiredBox: {
    width: '100%',
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 10,
    gap: 6,
  },
  boardExpiredTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: COLORS.textPrimary,
  },
  joinAlertCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: PALETTE.arcadeOrange,
    borderRadius: 10,
    padding: 16,
    gap: 10,
    alignItems: 'center',
  },
  joinAlertEyebrow: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    color: PALETTE.arcadeOrange,
  },
  joinAlertTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 20,
    color: COLORS.textPrimary,
    textAlign: 'center',
  },
  joinAlertSub: {
    fontSize: 12,
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
  joinQueueHint: {
    fontSize: 11,
    fontWeight: '700',
    color: PALETTE.amberWindow,
  },
  joinAlertBtns: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  joinAcceptBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.arcadeOrangeDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinAcceptText: {
    fontFamily: FONTS.pixel,
    fontSize: 17,
    color: PALETTE.ink,
  },
  joinRejectBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinRejectText: {
    fontFamily: FONTS.pixel,
    fontSize: 17,
    color: COLORS.textPrimary,
  },
  blockLinkBtn: {
    paddingVertical: 4,
  },
  blockLinkText: {
    fontSize: 11,
    color: COLORS.textMuted,
    textDecorationLine: 'underline',
  },
});
