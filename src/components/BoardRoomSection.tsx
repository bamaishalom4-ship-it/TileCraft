import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { BoardRoomListing } from '../types/onlineDuel';
import { useOnlineDuelStore } from '../store/useOnlineDuelStore';
import { useSponsorsStore } from '../store/useSponsorsStore';
import { useAppStore } from '../store/useAppStore';
import {
  subscribeBoardRoom,
  subscribeDuelSession,
} from '../services/onlineDuelService';
import { findActiveSponsorById } from '../utils/sponsorUtils';
import {
  formatBoardAge,
  formatBoardCountdown,
  validateAndSanitizeBoardNickname,
} from '../utils/boardRoomUtils';
import { COLORS, FONTS, PALETTE } from '../theme/tokens';

const MAX_STATIC_LISTINGS = 4;
const LIST_ROW_GAP = 8;
// Fits exactly 4 standard race rows (~71px each + 3×8px gaps = 308px) without expanding the card.
const MARQUEE_VIEWPORT_HEIGHT = 312;
const MARQUEE_SPEED_PX_PER_SEC = 28;

interface BoardRoomSectionProps {
  visible: boolean;
  onPracticeSolo: () => void;
}

export const BoardRoomSection: React.FC<BoardRoomSectionProps> = ({
  visible,
  onPracticeSolo,
}) => {
  const boardRoomEnabled = useOnlineDuelStore((s) => s.boardRoomEnabled);
  const boardListings = useOnlineDuelStore((s) => s.boardListings);
  const boardLoading = useOnlineDuelStore((s) => s.boardLoading);
  const boardError = useOnlineDuelStore((s) => s.boardError);
  const boardServerOffsetMs = useOnlineDuelStore((s) => s.boardServerOffsetMs);
  const activeJoinRequest = useOnlineDuelStore((s) => s.activeJoinRequest);
  const nickname = useOnlineDuelStore((s) => s.nickname);
  const busy = useOnlineDuelStore((s) => s.busy);

  const setNickname = useOnlineDuelStore((s) => s.setNickname);
  const refreshBoardRoom = useOnlineDuelStore((s) => s.refreshBoardRoom);
  const askToJoinBoardListing = useOnlineDuelStore((s) => s.askToJoinBoardListing);
  const checkActiveJoinRequest = useOnlineDuelStore((s) => s.checkActiveJoinRequest);
  const cancelActiveJoinRequest = useOnlineDuelStore((s) => s.cancelActiveJoinRequest);
  const clearActiveJoinRequest = useOnlineDuelStore((s) => s.clearActiveJoinRequest);
  const reportBoardListing = useOnlineDuelStore((s) => s.reportBoardListing);
  const blockBoardListingHost = useOnlineDuelStore((s) => s.blockBoardListingHost);
  const clearError = useOnlineDuelStore((s) => s.clearError);
  const setPendingOnlinePhotoAsset = useOnlineDuelStore((s) => s.setPendingOnlinePhotoAsset);

  const sponsors = useSponsorsStore((s) => s.sponsors);
  const loadSponsors = useSponsorsStore((s) => s.loadSponsors);
  const navigate = useAppStore((s) => s.navigate);
  const reducedMotion = useAppStore((s) => s.reducedMotion);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [toast, setToast] = useState<string | null>(null);
  const [nickModalListing, setNickModalListing] = useState<BoardRoomListing | null>(null);
  const [nickDraft, setNickDraft] = useState(nickname);
  const [nickError, setNickError] = useState<string | null>(null);
  const [actionTarget, setActionTarget] = useState<BoardRoomListing | null>(null);
  const [listBlockHeight, setListBlockHeight] = useState(0);
  const [interactionPaused, setInteractionPaused] = useState(false);
  const spinAnim = useRef(new Animated.Value(0)).current;
  const marqueeY = useRef(new Animated.Value(0)).current;
  const marqueeValRef = useRef(0);

  useEffect(() => {
    const id = marqueeY.addListener(({ value }) => {
      marqueeValRef.current = value;
    });
    return () => {
      marqueeY.removeListener(id);
    };
  }, [marqueeY]);

  const exceedsStaticLimit = boardListings.length > MAX_STATIC_LISTINGS;
  const shouldAutoMarquee = visible && exceedsStaticLimit && !reducedMotion;
  const marqueePaused =
    interactionPaused ||
    Boolean(nickModalListing) ||
    Boolean(actionTarget) ||
    Boolean(activeJoinRequest);

  useEffect(() => {
    if (!shouldAutoMarquee) {
      marqueeY.stopAnimation();
      marqueeY.setValue(0);
      marqueeValRef.current = 0;
      return;
    }

    const cycleHeight = listBlockHeight + LIST_ROW_GAP;
    if (cycleHeight <= LIST_ROW_GAP) return;
    if (marqueePaused) {
      marqueeY.stopAnimation();
      return;
    }

    let cancelled = false;
    let firstAnim: Animated.CompositeAnimation | null = null;
    let loopAnim: Animated.CompositeAnimation | null = null;

    let startY = marqueeValRef.current;
    if (!Number.isFinite(startY) || startY > 0 || startY <= -cycleHeight) {
      startY = 0;
      marqueeY.setValue(0);
      marqueeValRef.current = 0;
    }

    const fullDuration = Math.max(
      4000,
      Math.round((cycleHeight / MARQUEE_SPEED_PX_PER_SEC) * 1000)
    );
    const remainingDist = Math.max(1, cycleHeight + startY);
    const firstDuration = Math.max(
      120,
      Math.round((remainingDist / MARQUEE_SPEED_PX_PER_SEC) * 1000)
    );

    firstAnim = Animated.timing(marqueeY, {
      toValue: -cycleHeight,
      duration: firstDuration,
      easing: Easing.linear,
      useNativeDriver: true,
    });

    firstAnim.start(({ finished }) => {
      if (!finished || cancelled) return;
      marqueeY.setValue(0);
      marqueeValRef.current = 0;
      loopAnim = Animated.loop(
        Animated.timing(marqueeY, {
          toValue: -cycleHeight,
          duration: fullDuration,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      );
      loopAnim.start();
    });

    return () => {
      cancelled = true;
      firstAnim?.stop();
      loopAnim?.stop();
    };
  }, [shouldAutoMarquee, marqueePaused, listBlockHeight, marqueeY]);

  useEffect(() => {
    if (!boardLoading || reducedMotion) {
      spinAnim.stopAnimation();
      spinAnim.setValue(0);
      return;
    }
    spinAnim.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 850,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => {
      loop.stop();
      spinAnim.setValue(0);
    };
  }, [boardLoading, reducedMotion, spinAnim]);

  const spinRotate = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2800);
  };

  useEffect(() => {
    setNickDraft(nickname);
  }, [nickname]);

  // Live ticker for age labels & 60s request countdown
  useEffect(() => {
    if (!visible && !activeJoinRequest) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [visible, activeJoinRequest]);

  // Subscribe to Board Room broadcast channel + gentle 15s fallback while Boards tab is visible
  useEffect(() => {
    if (!visible) return;
    loadSponsors().catch(() => {});
    refreshBoardRoom().catch(() => {});
    return subscribeBoardRoom(() => {
      refreshBoardRoom().catch(() => {});
    }, 15_000);
  }, [visible, loadSponsors, refreshBoardRoom]);

  // Watch active join request via realtime duel channel + 1.2s status check
  useEffect(() => {
    if (!activeJoinRequest || activeJoinRequest.status !== 'pending') return;
    let active = true;
    const poll = async () => {
      const res = await checkActiveJoinRequest();
      if (!active) return;
      if (res.status === 'accepted' && res.session) {
        navigate('online-lobby');
      }
    };
    return subscribeDuelSession(
      activeJoinRequest.sessionId,
      () => {
        poll().catch(() => {});
      },
      1200
    );
  }, [activeJoinRequest?.id, activeJoinRequest?.status, activeJoinRequest?.sessionId, checkActiveJoinRequest, navigate]);

  // Kill switch off: hide Board Room completely
  if (!boardRoomEnabled) {
    return null;
  }

  const handleCreateRace = () => {
    clearError();
    setPendingOnlinePhotoAsset(null);
    navigate('online-cropper');
  };

  const submitJoinRequest = async (listing: BoardRoomListing, cleanNick: string) => {
    const res = await askToJoinBoardListing(listing, cleanNick);
    if (!res.ok && res.message) {
      flashToast(res.message);
    }
  };

  const handlePressAskToJoin = (listing: BoardRoomListing) => {
    const savedCheck = validateAndSanitizeBoardNickname(nickname);
    if (savedCheck.ok && nickname.trim().length >= 2) {
      submitJoinRequest(listing, savedCheck.nickname).catch(() => {});
      return;
    }
    setNickError(null);
    setNickDraft(nickname);
    setNickModalListing(listing);
  };

  const handleConfirmNicknameJoin = async () => {
    if (!nickModalListing) return;
    const check = validateAndSanitizeBoardNickname(nickDraft);
    if (!check.ok) {
      setNickError(check.reason ?? 'Please enter a valid nickname.');
      return;
    }
    setNickError(null);
    await setNickname(check.nickname);
    const target = nickModalListing;
    setNickModalListing(null);
    await submitJoinRequest(target, check.nickname);
  };

  const handleReportListing = async (
    reason: 'nsfw' | 'harassment' | 'copyright' | 'spam' | 'other'
  ) => {
    if (!actionTarget) return;
    const target = actionTarget;
    setActionTarget(null);
    const res = await reportBoardListing(target.sessionId, reason);
    if (res.ok) {
      flashToast(
        res.autoHidden
          ? 'Report received. Listing was automatically hidden.'
          : 'Report submitted. Thank you.'
      );
    } else {
      flashToast(res.message ?? 'Could not submit report.');
    }
  };

  const handleBlockHost = async () => {
    if (!actionTarget) return;
    const target = actionTarget;
    setActionTarget(null);
    const ok = await blockBoardListingHost(target.sessionId);
    flashToast(
      ok ? `Blocked ${target.nickname} on this device.` : 'Could not block player.'
    );
  };

  const serverNowMs = nowMs + boardServerOffsetMs;

  const renderListingRow = (item: BoardRoomListing, isClone: boolean) => {
    const activeSponsor = findActiveSponsorById(sponsors, item.sponsorId);
    return (
      <View
        key={isClone ? `${item.sessionId}-clone` : item.sessionId}
        style={styles.listingRow}
        testID={
          isClone
            ? `board-room-row-clone-${item.sessionId}`
            : `board-room-row-${item.sessionId}`
        }
      >
        <View style={styles.thumbWrap}>
          {item.photoThumbUrl ? (
            <Image
              source={{ uri: item.photoThumbUrl }}
              style={styles.thumbImg}
              resizeMode="cover"
            />
          ) : (
            <View style={styles.thumbFallback}>
              <Ionicons name="image-outline" size={20} color={COLORS.textMuted} />
            </View>
          )}
        </View>

        <View style={styles.listingMeta}>
          <View style={styles.listingTopLine}>
            <Text style={styles.listingNickname} numberOfLines={1}>
              {item.nickname}
            </Text>
            <View style={styles.sizeBadge}>
              <Text style={styles.sizeBadgeText}>
                {item.gridSize}×{item.gridSize}
              </Text>
            </View>
            {activeSponsor ? (
              <View
                style={styles.sponsorBadge}
                testID={
                  isClone
                    ? undefined
                    : `board-room-sponsor-badge-${item.sessionId}`
                }
              >
                <Text style={styles.sponsorBadgeText}>SPONSORED</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.listingAge}>
            Posted {formatBoardAge(item.postedAt, serverNowMs)}
          </Text>
        </View>

        <View style={styles.rowActions}>
          <Pressable
            testID={isClone ? undefined : `board-room-ask-${item.sessionId}`}
            disabled={busy || Boolean(activeJoinRequest)}
            onPress={() => handlePressAskToJoin(item)}
            accessibilityRole="button"
            accessibilityLabel={`Ask to join ${item.nickname}'s race`}
            style={({ pressed }) => [
              styles.askBtn,
              (busy || Boolean(activeJoinRequest)) && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.askBtnText}>Ask to join</Text>
          </Pressable>
          <Pressable
            testID={isClone ? undefined : `board-room-more-${item.sessionId}`}
            onPress={() => setActionTarget(item)}
            accessibilityRole="button"
            accessibilityLabel={`Report or block ${item.nickname}`}
            style={({ pressed }) => [styles.flagBtn, pressed && styles.pressed]}
          >
            <Ionicons name="flag-outline" size={14} color={COLORS.textSecondary} />
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.card} testID="board-room-section">
      {/* Header Row */}
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <View style={styles.titleRow}>
            <View style={styles.liveDot} />
            <Text style={styles.title}>BOARD ROOM</Text>
            {boardListings.length > 0 ? (
              <View style={styles.countPill}>
                <Text style={styles.countPillText}>{boardListings.length} OPEN</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.subtitle}>
            Open races from live players · Ask to join and race head-to-head
          </Text>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            testID="board-room-refresh-btn"
            onPress={() => refreshBoardRoom().catch(() => {})}
            disabled={boardLoading}
            accessibilityRole="button"
            accessibilityLabel={boardLoading ? 'Searching for open races' : 'Refresh Board Room'}
            style={({ pressed }) => [styles.refreshBtn, pressed && styles.pressed]}
          >
            <Animated.View
              testID="board-room-refresh-icon"
              style={[
                styles.refreshIconWrap,
                !reducedMotion && { transform: [{ rotate: spinRotate }] },
                reducedMotion && boardLoading && { opacity: 0.55 },
              ]}
            >
              <Ionicons name="refresh" size={16} color={COLORS.textPrimary} />
            </Animated.View>
          </Pressable>
          {boardListings.length > 0 ? (
            <Pressable
              testID="board-room-create-btn"
              onPress={handleCreateRace}
              accessibilityRole="button"
              accessibilityLabel="Create a race"
              style={({ pressed }) => [styles.primaryBtnCompact, pressed && styles.pressed]}
            >
              <Text style={styles.primaryBtnText}>CREATE A RACE</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {boardError ? (
        <View style={styles.errorBanner} role="alert">
          <Text style={styles.errorText}>{boardError}</Text>
        </View>
      ) : null}

      {toast ? (
        <View style={styles.toast} testID="board-room-toast">
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      ) : null}

      {/* Listings or Empty State (always static during background search) */}
      {boardListings.length === 0 ? (
        <View style={styles.emptyBox} testID="board-room-empty">
          <Text style={styles.emptyTitle}>No open races yet</Text>
          <Text style={styles.emptySub}>
            Post a photo race to the Board Room or practice a solo board while waiting for players.
          </Text>
          <View style={styles.emptyActions}>
            <Pressable
              testID="board-room-create-btn"
              onPress={handleCreateRace}
              accessibilityRole="button"
              accessibilityLabel="Create a race"
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.primaryBtnText}>CREATE A RACE</Text>
            </Pressable>
            <Pressable
              testID="board-room-practice-solo-btn"
              onPress={onPracticeSolo}
              accessibilityRole="button"
              accessibilityLabel="Practice solo while you wait"
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryBtnText}>Practice solo while you wait</Text>
            </Pressable>
          </View>
        </View>
      ) : exceedsStaticLimit && !reducedMotion ? (
        <View
          style={styles.marqueeViewport}
          testID="board-room-list"
          onTouchStart={() => setInteractionPaused(true)}
          onTouchEnd={() => setInteractionPaused(false)}
          onTouchCancel={() => setInteractionPaused(false)}
          {...(Platform.OS === 'web'
            ? ({
                onMouseEnter: () => setInteractionPaused(true),
                onMouseLeave: () => setInteractionPaused(false),
              } as Record<string, unknown>)
            : {})}
        >
          <Animated.View
            style={[
              styles.marqueeTrack,
              { transform: [{ translateY: marqueeY }] },
            ]}
          >
            <View
              style={styles.list}
              onLayout={(e) => {
                const h = Math.round(e.nativeEvent.layout.height);
                if (h > 0 && h !== listBlockHeight) {
                  setListBlockHeight(h);
                }
              }}
            >
              {boardListings.map((item) => renderListingRow(item, false))}
            </View>
            <View style={styles.list} accessibilityElementsHidden>
              {boardListings.map((item) => renderListingRow(item, true))}
            </View>
          </Animated.View>
        </View>
      ) : exceedsStaticLimit ? (
        <ScrollView
          style={styles.cappedScroll}
          contentContainerStyle={styles.list}
          nestedScrollEnabled
          showsVerticalScrollIndicator
          testID="board-room-list"
        >
          {boardListings.map((item) => renderListingRow(item, false))}
        </ScrollView>
      ) : (
        <View style={styles.list} testID="board-room-list">
          {boardListings.map((item) => renderListingRow(item, false))}
        </View>
      )}

      {/* Nickname Prompt Modal (shown only if player hasn't set a nickname yet) */}
      <Modal
        visible={Boolean(nickModalListing)}
        transparent
        animationType="fade"
        onRequestClose={() => setNickModalListing(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard} testID="board-nickname-modal">
            <Text style={styles.modalTitle}>CHOOSE A NICKNAME</Text>
            <Text style={styles.modalSub}>
              Shown to {nickModalListing?.nickname ?? 'the host'} when you ask to join.
            </Text>
            <TextInput
              testID="board-nickname-input"
              value={nickDraft}
              onChangeText={(t) => {
                setNickDraft(t);
                setNickError(null);
              }}
              maxLength={18}
              placeholder="e.g. PixelAce"
              placeholderTextColor={COLORS.textMuted}
              style={styles.nickInput}
            />
            {nickError ? <Text style={styles.nickError}>{nickError}</Text> : null}
            <View style={styles.modalBtnRow}>
              <Pressable
                onPress={() => setNickModalListing(null)}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                testID="board-nickname-submit-btn"
                onPress={handleConfirmNicknameJoin}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>ASK TO JOIN</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Joiner Waiting / Rejected / Timed Out Modal */}
      <Modal
        visible={Boolean(activeJoinRequest)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (activeJoinRequest?.status !== 'pending') {
            clearActiveJoinRequest();
          }
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard} testID="board-joiner-waiting-modal">
            {activeJoinRequest?.status === 'pending' ? (
              <>
                <ActivityIndicator size="large" color={PALETTE.arcadeOrange} />
                <Text style={styles.modalTitle}>Waiting for the host...</Text>
                <Text style={styles.modalSub}>
                  Asked to join {activeJoinRequest.hostNickname}'s{' '}
                  {activeJoinRequest.gridSize}×{activeJoinRequest.gridSize} race.
                </Text>
                <Text style={styles.waitingTimer} testID="board-joiner-countdown">
                  {formatBoardCountdown(activeJoinRequest.expiresAt, serverNowMs)}
                </Text>
                <Pressable
                  testID="board-joiner-cancel-btn"
                  onPress={() => cancelActiveJoinRequest().catch(() => {})}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel join request"
                  style={({ pressed }) => [styles.secondaryBtnFull, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryBtnText}>Cancel</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Ionicons
                  name={
                    activeJoinRequest?.status === 'expired'
                      ? 'time-outline'
                      : 'close-circle-outline'
                  }
                  size={34}
                  color={PALETTE.arcadeOrange}
                />
                <Text style={styles.modalTitle}>
                  {activeJoinRequest?.status === 'expired'
                    ? 'REQUEST TIMED OUT'
                    : 'REQUEST DECLINED'}
                </Text>
                <Text style={styles.modalSub} testID="board-joiner-outcome-msg">
                  {activeJoinRequest?.status === 'expired'
                    ? `${activeJoinRequest.hostNickname} did not respond within 60 seconds.`
                    : `${activeJoinRequest?.hostNickname ?? 'The host'} declined your join request or the race closed.`}
                </Text>
                <Pressable
                  testID="board-joiner-back-btn"
                  onPress={() => {
                    clearActiveJoinRequest();
                    refreshBoardRoom().catch(() => {});
                  }}
                  style={({ pressed }) => [styles.primaryBtnFull, pressed && styles.pressed]}
                >
                  <Text style={styles.primaryBtnText}>BACK TO BOARD ROOM</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* Report / Block Listing Modal */}
      <Modal
        visible={Boolean(actionTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setActionTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard} testID="board-listing-safety-modal">
            <Text style={styles.modalTitle}>SAFETY OPTIONS</Text>
            <Text style={styles.modalSub}>
              Report {actionTarget?.nickname ?? 'this race'} or hide all listings from this player on your device.
            </Text>
            {(
              [
                ['nsfw', 'Report: Inappropriate photo'],
                ['harassment', 'Report: Offensive nickname'],
                ['spam', 'Report: Spam listing'],
                ['other', 'Report: Other issue'],
              ] as const
            ).map(([reason, label]) => (
              <Pressable
                key={reason}
                testID={`board-report-reason-${reason}`}
                onPress={() => handleReportListing(reason)}
                style={styles.reportOptBtn}
              >
                <Text style={styles.reportOptText}>{label}</Text>
              </Pressable>
            ))}
            <Pressable
              testID="board-block-host-btn"
              onPress={handleBlockHost}
              style={styles.blockOptBtn}
            >
              <Text style={styles.blockOptText}>
                Block {actionTarget?.nickname ?? 'player'} (this device only)
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setActionTarget(null)}
              style={styles.cancelTextBtn}
            >
              <Text style={styles.cancelTextBtnLabel}>CLOSE</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    width: '100%',
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 10,
    padding: 14,
    gap: 12,
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  headerCopy: {
    flex: 1,
    minWidth: 190,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.success,
  },
  title: {
    fontFamily: FONTS.pixel,
    fontSize: 20,
    color: COLORS.textPrimary,
    letterSpacing: 1,
  },
  countPill: {
    backgroundColor: '#152B24',
    borderWidth: 1,
    borderColor: COLORS.success,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  countPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#6CE0B8',
  },
  subtitle: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnCompact: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 6,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.arcadeOrangeDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtn: {
    minHeight: 42,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.arcadeOrangeDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnFull: {
    width: '100%',
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: PALETTE.arcadeOrange,
    borderWidth: 2,
    borderColor: PALETTE.arcadeOrangeDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontFamily: FONTS.pixel,
    fontSize: 15,
    color: PALETTE.ink,
    letterSpacing: 0.6,
  },
  secondaryBtn: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnFull: {
    width: '100%',
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  errorBanner: {
    backgroundColor: '#301918',
    borderWidth: 1,
    borderColor: PALETTE.brickRed,
    borderRadius: 6,
    padding: 8,
  },
  errorText: {
    fontSize: 12,
    color: '#FF9E94',
  },
  toast: {
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1,
    borderColor: PALETTE.arcadeOrange,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  toastText: {
    fontSize: 12,
    color: COLORS.textPrimary,
    fontWeight: '600',
  },
  refreshIconWrap: {
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    borderRadius: 8,
    padding: 16,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 18,
    color: COLORS.textPrimary,
  },
  emptySub: {
    fontSize: 12,
    color: COLORS.textSecondary,
    textAlign: 'center',
    maxWidth: 360,
  },
  emptyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  list: {
    gap: LIST_ROW_GAP,
  },
  marqueeViewport: {
    height: MARQUEE_VIEWPORT_HEIGHT,
    overflow: 'hidden',
  },
  marqueeTrack: {
    gap: LIST_ROW_GAP,
  },
  cappedScroll: {
    maxHeight: MARQUEE_VIEWPORT_HEIGHT,
  },
  listingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    borderRadius: 8,
    padding: 10,
  },
  thumbWrap: {
    width: 48,
    height: 48,
    borderRadius: 6,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  thumbImg: {
    width: '100%',
    height: '100%',
  },
  thumbFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listingMeta: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  listingTopLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  listingNickname: {
    fontSize: 14,
    fontWeight: '800',
    color: COLORS.textPrimary,
    maxWidth: 140,
  },
  sizeBadge: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  sizeBadgeText: {
    fontFamily: FONTS.pixel,
    fontSize: 11,
    color: COLORS.textPrimary,
  },
  sponsorBadge: {
    backgroundColor: '#312010',
    borderWidth: 1,
    borderColor: PALETTE.arcadeOrange,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  sponsorBadgeText: {
    fontFamily: FONTS.pixel,
    fontSize: 9,
    color: PALETTE.arcadeOrange,
    letterSpacing: 0.4,
  },
  listingAge: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  askBtn: {
    minHeight: 36,
    paddingHorizontal: 11,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  askBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  flagBtn: {
    width: 32,
    height: 36,
    borderRadius: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderRadius: 10,
    padding: 16,
    gap: 10,
    alignItems: 'center',
  },
  modalTitle: {
    fontFamily: FONTS.pixel,
    fontSize: 19,
    color: COLORS.textPrimary,
    textAlign: 'center',
  },
  modalSub: {
    fontSize: 12,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 17,
  },
  waitingTimer: {
    fontFamily: FONTS.pixel,
    fontSize: 28,
    color: PALETTE.arcadeOrange,
  },
  nickInput: {
    width: '100%',
    minHeight: 42,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceDeep,
    color: COLORS.textPrimary,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  nickError: {
    fontSize: 12,
    color: '#FF9E94',
    textAlign: 'center',
  },
  modalBtnRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  reportOptBtn: {
    width: '100%',
    minHeight: 40,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceDeep,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  reportOptText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  blockOptBtn: {
    width: '100%',
    minHeight: 40,
    borderRadius: 6,
    backgroundColor: '#301918',
    borderWidth: 1.5,
    borderColor: PALETTE.brickRed,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  blockOptText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FF9E94',
  },
  cancelTextBtn: {
    paddingVertical: 6,
  },
  cancelTextBtnLabel: {
    fontFamily: FONTS.pixel,
    fontSize: 15,
    color: COLORS.textSecondary,
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.85,
  },
});
