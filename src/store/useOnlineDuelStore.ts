import { create } from 'zustand';
import type { GridSize } from '../types/puzzle';
import type { PickedImageAsset } from '../types/app';
import type {
  ActiveBoardJoinRequest,
  BoardRoomListing,
  DuelErrorCode,
  DuelHistoryEntry,
  DuelPlayerSnapshot,
  DuelSessionSnapshot,
  OpenRaceConflict,
  PersonalBestMap,
} from '../types/onlineDuel';
import {
  broadcastBoardRoomChange,
  broadcastDuelChange,
  cacheRemotePhotoLocally,
  cancelBoardJoinRequestApi,
  createDuelSession,
  deletePushSubscriptionApi,
  fetchBoardBlockToken,
  fetchBoardRoomStatus,
  fetchMyOpenRace,
  fetchPushAlertStatus,
  getBoardJoinRequestStatus,
  getDuelSession,
  joinDuelSession,
  leaveDuelSession,
  listBoardRoomListings,
  makeDuelPrivate,
  openDuelByCode,
  relistDuelToBoard,
  reportBoardRoomListing,
  reportDuelSession,
  requestDuelRematch,
  requestJoinBoardListing,
  respondToBoardJoinRequest,
  savePushSubscriptionApi,
  submitDuelFinish,
  updateDuelProgress,
  uploadDuelPhoto,
} from '../services/onlineDuelService';
import { addBlockedBoardToken } from '../services/boardRoomBlocklist';
import {
  clearPushPromptDismissedAt,
  getExistingBrowserPushSubscription,
  subscribeBrowserWebPush,
  unsubscribeBrowserWebPush,
} from '../services/pushAlertService';
import {
  HOME_LIVE_RACES_THROTTLE_MS,
  shouldThrottleHomeRefresh,
} from '../utils/liveRacesWidgetUtils';
import {
  loadPersonalBestsMs,
  loadSavedDuelNickname,
  recordPersonalBestMs,
  saveDuelNickname,
} from '../services/personalBestsStorage';
import {
  loadDuelHistoryEntries,
  saveDuelHistoryEntry,
} from '../services/duelHistoryDb';
import { trackEvent } from '../services/analyticsService';
import { useSponsorsStore } from './useSponsorsStore';
import { findActiveSponsorById } from '../utils/sponsorUtils';

export function getMyPlayer(session: DuelSessionSnapshot): DuelPlayerSnapshot {
  return session.myRole === 'host' ? session.host : session.guest;
}

export function getOpponentPlayer(session: DuelSessionSnapshot): DuelPlayerSnapshot {
  return session.myRole === 'host' ? session.guest : session.host;
}

export function getMySessionScore(session: DuelSessionSnapshot): number {
  return session.myRole === 'host' ? session.hostWins : session.guestWins;
}

export function getOpponentSessionScore(session: DuelSessionSnapshot): number {
  return session.myRole === 'host' ? session.guestWins : session.hostWins;
}

export function buildHistoryEntryFromSession(
  session: DuelSessionSnapshot,
  localPhotoUri: string | null,
  isPersonalBest: boolean
): DuelHistoryEntry {
  const me = getMyPlayer(session);
  const opp = getOpponentPlayer(session);
  const myWon = session.race.winnerRole === session.myRole;
  const winnerName = myWon ? me.name : opp.name;

  return {
    id: `${session.id}_race_${session.race.raceNumber}`,
    sessionId: session.id,
    raceNumber: session.race.raceNumber,
    code: session.code,
    playedAt: session.race.finishedAt ?? new Date().toISOString(),
    gridSize: session.gridSize,
    totalTiles: session.race.totalTiles,
    myName: me.name,
    opponentName: opp.name,
    winnerName,
    outcome: myWon ? 'win' : 'loss',
    winReason: session.race.winReason,
    winningTimeMs: session.race.winningTimeMs,
    myTimeMs: me.elapsedMs,
    myTilesCorrect: me.tilesCorrect,
    myHintsUsed: me.hintsUsed,
    opponentTimeMs: opp.elapsedMs,
    opponentTilesCorrect: opp.tilesCorrect,
    opponentHintsUsed: opp.hintsUsed,
    mySessionScore: getMySessionScore(session),
    opponentSessionScore: getOpponentSessionScore(session),
    isPersonalBest: myWon && isPersonalBest,
    photoThumbUri: localPhotoUri ?? session.photoUrl ?? null,
    sponsorId: session.communitySponsorId ?? null,
  };
}

interface OnlineDuelStoreState {
  hydrated: boolean;
  onlineModalOpen: boolean;
  nickname: string;
  selectedGridSize: GridSize;
  prefillCode: string;
  pendingOnlinePhotoAsset: PickedImageAsset | null;

  session: DuelSessionSnapshot | null;
  /** Server-verified open or in-progress host race returned by get_my_open_race (survives tab reload). */
  myOpenRace: DuelSessionSnapshot | null;
  /** Structured conflict returned when trying to post a second open Board Room race. */
  openRaceConflict: OpenRaceConflict | null;
  localPhotoUri: string | null;
  /** Locked active sponsor UUID for the current duel session (carried to duel & share analytics). */
  activeDuelSponsorId: string | null;
  serverOffsetMs: number;
  busy: boolean;
  lastError: { code: DuelErrorCode; message: string } | null;
  liveAnnouncement: string;

  personalBests: PersonalBestMap;
  lastRacePersonalBest: boolean;
  history: DuelHistoryEntry[];
  savedRaceKeys: string[];
  inspectedHistoryEntry: DuelHistoryEntry | null;

  // Board Room state
  boardRoomEnabled: boolean;
  boardListings: BoardRoomListing[];
  boardLoading: boolean;
  boardError: string | null;
  boardServerOffsetMs: number;
  lastBoardFetchAtMs: number | null;
  liveRacesDismissed: boolean;
  activeJoinRequest: ActiveBoardJoinRequest | null;
  boardExpiredReportedIds: string[];

  // Host Race Push Alerts state
  raceAlertsEnabled: boolean;
  vapidPublicKey: string | null;
  pushSubscribed: boolean;
  pushBusy: boolean;
  expiredPushBanner: string | null;

  // Actions
  hydrateOnlineDuel: () => Promise<void>;
  setNickname: (name: string) => Promise<void>;
  setSelectedGridSize: (size: GridSize) => void;
  openOnlineModal: () => void;
  closeOnlineModal: () => void;
  setPrefillCode: (code: string) => void;
  setPendingOnlinePhotoAsset: (asset: PickedImageAsset | null) => void;
  clearError: () => void;
  clearOpenRaceConflict: () => void;
  announce: (msg: string) => void;
  refreshMyOpenRace: () => Promise<DuelSessionSnapshot | null>;
  openDuelFromInviteCode: (
    code: string
  ) => Promise<{
    role: 'host' | 'guest' | 'joiner';
    session: DuelSessionSnapshot | null;
  }>;
  resumeMyOpenRace: (
    sessionIdOverride?: string
  ) => Promise<{ ok: boolean; session?: DuelSessionSnapshot; message?: string }>;
  cancelMyOpenRace: (
    sessionIdOverride?: string
  ) => Promise<{ ok: boolean; message?: string }>;

  createAndUploadDuel: (
    gridSize: GridSize,
    croppedUri: string,
    postToBoard?: boolean
  ) => Promise<{ ok: boolean; session?: DuelSessionSnapshot; message?: string }>;
  createCommunityPhotoDuel: (
    gridSize: GridSize,
    puzzle: { id: string; imageUrl: string; sponsorId?: string | null },
    postToBoard?: boolean
  ) => Promise<{ ok: boolean; session?: DuelSessionSnapshot; message?: string }>;
  loadBoardRoomStatus: () => Promise<boolean>;
  refreshBoardRoom: () => Promise<void>;
  refreshBoardRoomThrottled: (minIntervalMs?: number) => Promise<void>;
  dismissLiveRacesWidget: () => void;
  hydratePushAlerts: () => Promise<void>;
  enableRaceAlerts: (source: 'preprompt' | 'more_toggle') => Promise<{
    ok: boolean;
    permissionResult: 'granted' | 'denied' | 'dismissed';
    message?: string;
  }>;
  disableRaceAlerts: () => Promise<boolean>;
  syncPushBlockedTokens: () => Promise<void>;
  clearExpiredPushBanner: () => void;
  openHostSessionFromPush: (params: {
    sessionId: string;
    requestId?: string;
    expiresAt?: string;
  }) => Promise<{ openedLobby: boolean; expired: boolean }>;
  makeCurrentDuelPrivate: () => Promise<{ ok: boolean; message?: string }>;
  relistCurrentDuelToBoard: () => Promise<{ ok: boolean; message?: string }>;
  askToJoinBoardListing: (
    listing: BoardRoomListing,
    nicknameOverride?: string
  ) => Promise<{ ok: boolean; request?: ActiveBoardJoinRequest; message?: string }>;
  checkActiveJoinRequest: () => Promise<{
    status: ActiveBoardJoinRequest['status'] | 'none';
    session?: DuelSessionSnapshot;
  }>;
  cancelActiveJoinRequest: () => Promise<void>;
  clearActiveJoinRequest: () => void;
  respondToJoinRequest: (
    requestId: string,
    decision: 'accept' | 'reject'
  ) => Promise<{ ok: boolean; session?: DuelSessionSnapshot; message?: string }>;
  reportBoardListing: (
    sessionId: string,
    reason: 'nsfw' | 'harassment' | 'copyright' | 'spam' | 'other'
  ) => Promise<{ ok: boolean; autoHidden?: boolean; message?: string }>;
  blockBoardListingHost: (sessionId: string) => Promise<boolean>;
  blockBoardRequester: (requestId: string) => Promise<boolean>;
  createNewInviteFromCurrentPhoto: () => Promise<{
    ok: boolean;
    session?: DuelSessionSnapshot;
    message?: string;
  }>;
  joinByCode: (
    code: string
  ) => Promise<{
    ok: boolean;
    session?: DuelSessionSnapshot;
    errorCode?: DuelErrorCode;
    message?: string;
  }>;
  refreshSession: () => Promise<DuelSessionSnapshot | null>;
  pushProgress: (params: {
    raceNumber: number;
    tilesCorrect: number;
    moves: number;
    hintsUsed: number;
  }) => Promise<DuelSessionSnapshot | null>;
  submitFinish: (params: {
    raceNumber: number;
    moves: number;
    hintsUsed: number;
    finalBoard: number[];
    moveHistory: number[];
    clientElapsedMs: number;
  }) => Promise<{
    ok: boolean;
    session?: DuelSessionSnapshot;
    isPersonalBest?: boolean;
    message?: string;
  }>;
  requestRematch: () => Promise<DuelSessionSnapshot | null>;
  leaveDuel: (mode?: 'drop' | 'exit') => Promise<void>;
  reportDuel: (
    reason: 'nsfw' | 'harassment' | 'copyright' | 'spam' | 'other',
    details?: string
  ) => Promise<boolean>;
  persistFinishedRaceToHistory: () => Promise<DuelHistoryEntry | null>;
  openHistoryDetail: (entry: DuelHistoryEntry) => void;
  closeHistoryDetail: () => void;
  resetDuelSession: () => void;
}

function detectAnnouncement(
  prev: DuelSessionSnapshot | null,
  next: DuelSessionSnapshot
): string | null {
  if (!prev || prev.id !== next.id) return null;
  const prevOpp = getOpponentPlayer(prev);
  const nextOpp = getOpponentPlayer(next);

  if (!prevOpp.joined && nextOpp.joined) {
    return 'Friend joined';
  }
  if (
    prev.race.winnerRole === null &&
    next.race.winnerRole !== null
  ) {
    if (next.race.winnerRole === next.myRole) {
      return 'You win!';
    }
    return `${nextOpp.name} wins`;
  }
  if (!prev.opponentLeft && next.opponentLeft) {
    return 'Friend left';
  }
  if (
    prev.race.raceNumber !== next.race.raceNumber &&
    next.status === 'countdown'
  ) {
    return 'Rematch starting';
  }
  return null;
}

export const useOnlineDuelStore = create<OnlineDuelStoreState>((set, get) => ({
  hydrated: false,
  onlineModalOpen: false,
  nickname: '',
  selectedGridSize: 3,
  prefillCode: '',
  pendingOnlinePhotoAsset: null,

  session: null,
  myOpenRace: null,
  openRaceConflict: null,
  localPhotoUri: null,
  activeDuelSponsorId: null,
  serverOffsetMs: 0,
  busy: false,
  lastError: null,
  liveAnnouncement: '',

  personalBests: {},
  lastRacePersonalBest: false,
  history: [],
  savedRaceKeys: [],
  inspectedHistoryEntry: null,

  boardRoomEnabled: true,
  boardListings: [],
  boardLoading: false,
  boardError: null,
  boardServerOffsetMs: 0,
  lastBoardFetchAtMs: null,
  liveRacesDismissed: false,
  activeJoinRequest: null,
  boardExpiredReportedIds: [],

  raceAlertsEnabled: true,
  vapidPublicKey: null,
  pushSubscribed: false,
  pushBusy: false,
  expiredPushBanner: null,

  hydrateOnlineDuel: async () => {
    const [bests, savedName, history] = await Promise.all([
      loadPersonalBestsMs(),
      loadSavedDuelNickname(),
      loadDuelHistoryEntries(),
    ]);
    set({
      hydrated: true,
      personalBests: bests,
      nickname: savedName,
      history,
      savedRaceKeys: history.map((h) => h.id),
    });
    // Query server on app start so "Your race is open: Resume" works after closing the game
    get().refreshMyOpenRace().catch(() => {});
  },

  setNickname: async (name) => {
    const cleaned = await saveDuelNickname(name);
    set({ nickname: cleaned });
  },

  setSelectedGridSize: (size) => set({ selectedGridSize: size }),
  openOnlineModal: () => set({ onlineModalOpen: true, lastError: null }),
  closeOnlineModal: () => set({ onlineModalOpen: false }),
  setPrefillCode: (code) =>
    set({ prefillCode: code.replace(/\D/g, '').slice(0, 6) }),
  setPendingOnlinePhotoAsset: (asset) => set({ pendingOnlinePhotoAsset: asset }),
  clearError: () => set({ lastError: null, openRaceConflict: null }),
  clearOpenRaceConflict: () => set({ openRaceConflict: null }),
  announce: (msg) => set({ liveAnnouncement: msg }),

  refreshMyOpenRace: async () => {
    const res = await fetchMyOpenRace();
    if (!res.ok || !res.data) return get().myOpenRace;
    const openRace = res.data.openRace ?? null;
    if (openRace) {
      const offset = new Date(openRace.serverNow).getTime() - Date.now();
      set({ myOpenRace: openRace, serverOffsetMs: offset });
    } else {
      set({ myOpenRace: null });
    }
    return openRace;
  },

  openDuelFromInviteCode: async (code) => {
    const clean = code.replace(/\D/g, '').slice(0, 6);
    if (clean.length !== 6) {
      return { role: 'joiner', session: null };
    }
    set({ busy: true, lastError: null, openRaceConflict: null });
    const res = await openDuelByCode(clean);
    if (!res.ok || !res.data || !res.data.session || res.data.role === 'joiner') {
      set({ busy: false, prefillCode: clean });
      return { role: 'joiner', session: null };
    }

    const snap = res.data.session;
    const offset = new Date(snap.serverNow).getTime() - Date.now();
    const localThumb = snap.photoUrl
      ? await cacheRemotePhotoLocally(snap.photoUrl, 640)
      : null;
    const activeSponsor = findActiveSponsorById(
      useSponsorsStore.getState().sponsors,
      snap.communitySponsorId
    );
    const isOpenHost =
      snap.myRole === 'host' &&
      (snap.status === 'waiting' || snap.status === 'countdown' || snap.status === 'playing');

    set({
      busy: false,
      selectedGridSize: snap.gridSize,
      session: snap,
      myOpenRace: isOpenHost ? snap : get().myOpenRace,
      localPhotoUri: localThumb ?? snap.photoUrl,
      activeDuelSponsorId: activeSponsor?.id ?? null,
      serverOffsetMs: offset,
      prefillCode: '',
      lastError: null,
      openRaceConflict: null,
      liveAnnouncement:
        snap.myRole === 'host'
          ? `Returned to your race #${snap.code}.`
          : 'Rejoined your online duel.',
    });
    return { role: res.data.role, session: snap };
  },

  resumeMyOpenRace: async (sessionIdOverride) => {
    const targetId =
      sessionIdOverride ?? get().openRaceConflict?.sessionId ?? get().myOpenRace?.id ?? null;
    if (!targetId) {
      const refreshed = await get().refreshMyOpenRace();
      if (!refreshed) {
        return { ok: false, message: 'Your open race has already ended or expired.' };
      }
      return get().resumeMyOpenRace(refreshed.id);
    }

    set({ busy: true, lastError: null });
    const res = await getDuelSession(targetId);
    if (!res.ok || !res.data) {
      set({ busy: false, myOpenRace: null, openRaceConflict: null });
      return { ok: false, message: res.message ?? 'Your open race has ended or expired.' };
    }

    const snap = res.data;
    const isStillOpen =
      snap.status === 'waiting' || snap.status === 'countdown' || snap.status === 'playing';
    if (!isStillOpen) {
      set({ busy: false, myOpenRace: null, openRaceConflict: null });
      return { ok: false, message: 'Your open race has already ended or expired.' };
    }

    const offset = new Date(snap.serverNow).getTime() - Date.now();
    const localThumb = snap.photoUrl
      ? await cacheRemotePhotoLocally(snap.photoUrl, 640)
      : null;
    const activeSponsor = findActiveSponsorById(
      useSponsorsStore.getState().sponsors,
      snap.communitySponsorId
    );

    set({
      busy: false,
      selectedGridSize: snap.gridSize,
      session: snap,
      myOpenRace: snap.myRole === 'host' ? snap : null,
      localPhotoUri: localThumb ?? snap.photoUrl,
      activeDuelSponsorId: activeSponsor?.id ?? null,
      serverOffsetMs: offset,
      lastError: null,
      openRaceConflict: null,
      liveAnnouncement: `Resumed your race #${snap.code}.`,
    });
    return { ok: true, session: snap };
  },

  cancelMyOpenRace: async (sessionIdOverride) => {
    const targetId =
      sessionIdOverride ?? get().openRaceConflict?.sessionId ?? get().myOpenRace?.id ?? null;
    if (!targetId) {
      set({ myOpenRace: null, openRaceConflict: null, lastError: null });
      return { ok: true };
    }
    set({ busy: true });
    const res = await leaveDuelSession(targetId, 'exit');
    const cur = get().session;
    set({
      busy: false,
      myOpenRace: get().myOpenRace?.id === targetId ? null : get().myOpenRace,
      openRaceConflict: null,
      lastError: null,
      ...(cur?.id === targetId
        ? {
            session: null,
            localPhotoUri: null,
            activeDuelSponsorId: null,
          }
        : {}),
      liveAnnouncement: 'Your open race has been cancelled.',
    });
    broadcastDuelChange(targetId);
    broadcastBoardRoomChange();
    get().refreshBoardRoom().catch(() => {});
    return { ok: res.ok, message: res.message };
  },

  createAndUploadDuel: async (gridSize, croppedUri, postToBoard = false) => {
    set({ busy: true, lastError: null, openRaceConflict: null, lastRacePersonalBest: false });
    const name = get().nickname.trim() || 'Player 1';

    const created = await createDuelSession(name, gridSize, null, postToBoard);
    if (!created.ok || !created.data) {
      const err = {
        code: created.errorCode ?? 'server_error',
        message: created.message ?? 'Could not create online session.',
      };
      const conflict: OpenRaceConflict | null = created.existingSessionId
        ? {
            sessionId: created.existingSessionId,
            code: created.existingCode ?? null,
            message: err.message,
          }
        : null;
      set({ busy: false, lastError: err, openRaceConflict: conflict });
      return { ok: false, message: err.message };
    }

    const localThumb = await cacheRemotePhotoLocally(croppedUri, 640);
    const uploaded = await uploadDuelPhoto(created.data.id, croppedUri, postToBoard);
    if (!uploaded.ok || !uploaded.data) {
      const err = {
        code: uploaded.errorCode ?? 'upload_failed',
        message: uploaded.message ?? 'Photo upload failed. Please try again.',
      };
      const conflict: OpenRaceConflict | null = uploaded.existingSessionId
        ? {
            sessionId: uploaded.existingSessionId,
            code: uploaded.existingCode ?? null,
            message: err.message,
          }
        : null;
      set({ busy: false, lastError: err, openRaceConflict: conflict });
      return { ok: false, message: err.message };
    }

    const offset = new Date(uploaded.data.serverNow).getTime() - Date.now();
    set({
      busy: false,
      selectedGridSize: gridSize,
      session: uploaded.data,
      myOpenRace: uploaded.data,
      openRaceConflict: null,
      localPhotoUri: localThumb ?? croppedUri,
      activeDuelSponsorId: null,
      pendingOnlinePhotoAsset: null,
      serverOffsetMs: offset,
      lastError: null,
      liveAnnouncement: `Ready! Share code ${uploaded.data.code} with your friend.`,
    });
    trackEvent('duel_created');
    if (uploaded.data.boardRoom?.isPublicBoard) {
      trackEvent('board_listing_created', { grid_size: gridSize, photo_source: 'my_photo' });
      broadcastBoardRoomChange();
    }
    return { ok: true, session: uploaded.data };
  },

  createCommunityPhotoDuel: async (gridSize, puzzle, postToBoard = false) => {
    set({ busy: true, lastError: null, openRaceConflict: null, lastRacePersonalBest: false });
    const name = get().nickname.trim() || 'Player 1';

    const created = await createDuelSession(name, gridSize, puzzle.id, postToBoard);
    if (!created.ok || !created.data) {
      const err = {
        code: created.errorCode ?? 'server_error',
        message: created.message ?? 'Could not create online duel with that community photo.',
      };
      const conflict: OpenRaceConflict | null = created.existingSessionId
        ? {
            sessionId: created.existingSessionId,
            code: created.existingCode ?? null,
            message: err.message,
          }
        : null;
      set({ busy: false, lastError: err, openRaceConflict: conflict });
      return { ok: false, message: err.message };
    }

    const remoteUrl = created.data.photoUrl ?? puzzle.imageUrl;
    const localThumb = remoteUrl ? await cacheRemotePhotoLocally(remoteUrl, 640) : null;
    const rawSponsorId = created.data.communitySponsorId ?? puzzle.sponsorId ?? null;
    const activeSponsor = findActiveSponsorById(
      useSponsorsStore.getState().sponsors,
      rawSponsorId
    );
    const lockedSponsorId = activeSponsor?.id ?? null;

    const offset = new Date(created.data.serverNow).getTime() - Date.now();
    set({
      busy: false,
      selectedGridSize: gridSize,
      session: created.data,
      myOpenRace: created.data,
      openRaceConflict: null,
      localPhotoUri: localThumb ?? remoteUrl ?? null,
      activeDuelSponsorId: lockedSponsorId,
      pendingOnlinePhotoAsset: null,
      serverOffsetMs: offset,
      lastError: null,
      liveAnnouncement: `Ready! Share code ${created.data.code} with your friend.`,
    });
    trackEvent('duel_created', lockedSponsorId ? { sponsor_id: lockedSponsorId } : undefined);
    if (created.data.boardRoom?.isPublicBoard) {
      trackEvent(
        'board_listing_created',
        lockedSponsorId
          ? { grid_size: gridSize, photo_source: 'community', sponsor_id: lockedSponsorId }
          : { grid_size: gridSize, photo_source: 'community' }
      );
      broadcastBoardRoomChange();
    }
    return { ok: true, session: created.data };
  },

  loadBoardRoomStatus: async () => {
    const enabled = await fetchBoardRoomStatus();
    set({ boardRoomEnabled: enabled });
    return enabled;
  },

  refreshBoardRoom: async () => {
    set({ boardLoading: true, boardError: null });
    const res = await listBoardRoomListings();
    if (!res.ok || !res.data) {
      set({
        boardLoading: false,
        boardError: res.message ?? 'Could not load the Board Room right now.',
      });
      return;
    }
    const offset = new Date(res.data.serverNow).getTime() - Date.now();
    set({
      boardLoading: false,
      boardRoomEnabled: res.data.enabled,
      boardListings: res.data.enabled ? res.data.listings : [],
      boardServerOffsetMs: offset,
      lastBoardFetchAtMs: Date.now(),
      boardError: null,
    });
  },

  refreshBoardRoomThrottled: async (minIntervalMs = HOME_LIVE_RACES_THROTTLE_MS) => {
    if (get().boardLoading) return;
    if (shouldThrottleHomeRefresh(get().lastBoardFetchAtMs, Date.now(), minIntervalMs)) {
      return;
    }
    await get().refreshBoardRoom();
  },

  dismissLiveRacesWidget: () => set({ liveRacesDismissed: true }),

  hydratePushAlerts: async () => {
    const [statusRes, existingSub] = await Promise.all([
      fetchPushAlertStatus().catch(() => null),
      getExistingBrowserPushSubscription().catch(() => null),
    ]);
    const raceAlertsEnabled =
      statusRes?.ok && statusRes.data ? statusRes.data.raceAlertsEnabled : get().raceAlertsEnabled;
    const vapidPublicKey =
      statusRes?.ok && statusRes.data ? statusRes.data.vapidPublicKey : get().vapidPublicKey;
    const serverSubscribed = Boolean(statusRes?.ok && statusRes.data?.subscribed);

    // If browser still holds a subscription while server doesn't (or vice versa), keep state truthful
    set({
      raceAlertsEnabled,
      vapidPublicKey,
      pushSubscribed: raceAlertsEnabled && Boolean(existingSub) && serverSubscribed,
    });
  },

  enableRaceAlerts: async (source) => {
    set({ pushBusy: true });
    try {
      let vapidPublicKey = get().vapidPublicKey;
      let raceAlertsEnabled = get().raceAlertsEnabled;
      if (!vapidPublicKey) {
        const statusRes = await fetchPushAlertStatus();
        if (statusRes.ok && statusRes.data) {
          raceAlertsEnabled = statusRes.data.raceAlertsEnabled;
          vapidPublicKey = statusRes.data.vapidPublicKey;
          set({ raceAlertsEnabled, vapidPublicKey });
        }
      }
      if (!raceAlertsEnabled) {
        set({ pushBusy: false, pushSubscribed: false });
        return {
          ok: false,
          permissionResult: 'dismissed',
          message: 'Race alerts are currently turned off.',
        };
      }
      const subRes = await subscribeBrowserWebPush(vapidPublicKey ?? '');
      if (source === 'preprompt') {
        trackEvent('push_permission_result', { result: subRes.permissionResult });
      }
      if (subRes.permissionResult !== 'granted' || !subRes.subscription) {
        set({ pushBusy: false, pushSubscribed: false });
        return {
          ok: false,
          permissionResult: subRes.permissionResult,
          message:
            subRes.permissionResult === 'denied'
              ? 'Alerts are blocked in your browser settings.'
              : subRes.error ?? 'Alerts were not enabled.',
        };
      }
      const saveRes = await savePushSubscriptionApi(subRes.subscription);
      if (!saveRes.ok) {
        set({ pushBusy: false, pushSubscribed: false });
        return {
          ok: false,
          permissionResult: 'granted',
          message: saveRes.message ?? 'Could not save alert settings right now.',
        };
      }
      clearPushPromptDismissedAt();
      set({ pushBusy: false, pushSubscribed: true });
      return { ok: true, permissionResult: 'granted' };
    } catch {
      set({ pushBusy: false });
      return {
        ok: false,
        permissionResult: 'dismissed',
        message: 'Could not enable alerts right now.',
      };
    }
  },

  disableRaceAlerts: async () => {
    set({ pushBusy: true });
    await unsubscribeBrowserWebPush().catch(() => {});
    await deletePushSubscriptionApi().catch(() => {});
    set({ pushBusy: false, pushSubscribed: false });
    return true;
  },

  syncPushBlockedTokens: async () => {
    if (!get().pushSubscribed) return;
    const sub = await getExistingBrowserPushSubscription().catch(() => null);
    if (!sub) return;
    await savePushSubscriptionApi(sub).catch(() => {});
  },

  clearExpiredPushBanner: () => set({ expiredPushBanner: null }),

  openHostSessionFromPush: async ({ sessionId, requestId, expiresAt }) => {
    const expMs = expiresAt ? new Date(expiresAt).getTime() : NaN;
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      set({ expiredPushBanner: 'That request has expired' });
      return { openedLobby: false, expired: true };
    }
    if (!sessionId) {
      set({ expiredPushBanner: 'That request has expired' });
      return { openedLobby: false, expired: true };
    }
    const res = await getDuelSession(sessionId);
    if (!res.ok || !res.data) {
      set({ expiredPushBanner: 'That request has expired' });
      return { openedLobby: false, expired: true };
    }
    const snap = res.data;
    const pending = snap.boardRoom?.pendingRequests ?? [];
    const matchingReq = requestId
      ? pending.find((r) => r.id === requestId)
      : pending[0];
    const stillWaiting =
      snap.myRole === 'host' &&
      snap.status === 'waiting' &&
      !snap.guest.joined &&
      Boolean(matchingReq);

    if (!stillWaiting) {
      set({ expiredPushBanner: 'That request has expired' });
      return { openedLobby: false, expired: true };
    }

    const offset = new Date(snap.serverNow).getTime() - Date.now();
    const activeSponsor = findActiveSponsorById(
      useSponsorsStore.getState().sponsors,
      snap.communitySponsorId
    );
    set({
      session: snap,
      selectedGridSize: snap.gridSize,
      localPhotoUri: snap.photoUrl,
      activeDuelSponsorId: activeSponsor?.id ?? null,
      serverOffsetMs: offset,
      expiredPushBanner: null,
      lastError: null,
    });
    return { openedLobby: true, expired: false };
  },

  makeCurrentDuelPrivate: async () => {
    const current = get().session;
    if (!current) return { ok: false, message: 'No active duel session.' };
    set({ busy: true, lastError: null });
    const res = await makeDuelPrivate(current.id);
    if (!res.ok || !res.data) {
      set({
        busy: false,
        lastError: { code: res.errorCode ?? 'server_error', message: res.message ?? 'Could not make race private.' },
      });
      return { ok: false, message: res.message };
    }
    set({
      busy: false,
      session: res.data,
      liveAnnouncement: 'Race removed from the Board Room. Your friend code still works.',
    });
    broadcastBoardRoomChange();
    return { ok: true };
  },

  relistCurrentDuelToBoard: async () => {
    const current = get().session;
    if (!current) return { ok: false, message: 'No active duel session.' };
    set({ busy: true, lastError: null });
    const res = await relistDuelToBoard(current.id);
    if (!res.ok || !res.data) {
      set({
        busy: false,
        lastError: { code: res.errorCode ?? 'server_error', message: res.message ?? 'Could not post race again.' },
      });
      return { ok: false, message: res.message };
    }
    const lockedSponsorId = get().activeDuelSponsorId;
    const photoSource = current.communityPuzzleId ? 'community' : 'my_photo';
    set({
      busy: false,
      session: res.data,
      boardExpiredReportedIds: get().boardExpiredReportedIds.filter((id) => id !== current.id),
      liveAnnouncement: 'Race posted to the Board Room for 5 minutes.',
    });
    trackEvent(
      'board_listing_created',
      lockedSponsorId
        ? { grid_size: current.gridSize, photo_source: photoSource, sponsor_id: lockedSponsorId }
        : { grid_size: current.gridSize, photo_source: photoSource }
    );
    broadcastBoardRoomChange();
    return { ok: true };
  },

  askToJoinBoardListing: async (listing, nicknameOverride) => {
    set({ busy: true, boardError: null });
    const name = (nicknameOverride ?? get().nickname).trim() || 'Player 2';
    const res = await requestJoinBoardListing(listing.sessionId, name);
    if (!res.ok || !res.data?.request) {
      set({ busy: false, boardError: res.message ?? 'Could not send join request.' });
      return { ok: false, message: res.message };
    }
    const req = res.data.request;
    const offset = new Date(req.serverNow).getTime() - Date.now();
    set({
      busy: false,
      activeJoinRequest: req,
      boardServerOffsetMs: offset,
      boardError: null,
    });
    const activeSponsor = findActiveSponsorById(
      useSponsorsStore.getState().sponsors,
      req.sponsorId
    );
    trackEvent(
      'board_join_requested',
      activeSponsor?.id
        ? { grid_size: req.gridSize, sponsor_id: activeSponsor.id }
        : { grid_size: req.gridSize }
    );
    broadcastDuelChange(listing.sessionId);
    return { ok: true, request: req };
  },

  checkActiveJoinRequest: async () => {
    const activeReq = get().activeJoinRequest;
    if (!activeReq) return { status: 'none' };
    const res = await getBoardJoinRequestStatus(activeReq.id);
    if (!res.ok || !res.data) {
      return { status: activeReq.status };
    }
    const status = res.data.status;
    if (status === 'accepted' && res.data.session) {
      const sess = res.data.session;
      const offset = new Date(sess.serverNow).getTime() - Date.now();
      let localThumb: string | null = null;
      if (sess.photoUrl) {
        localThumb = await cacheRemotePhotoLocally(sess.photoUrl, 640);
      }
      const activeSponsor = findActiveSponsorById(
        useSponsorsStore.getState().sponsors,
        sess.communitySponsorId
      );
      const lockedSponsorId = activeSponsor?.id ?? null;
      set({
        activeJoinRequest: null,
        selectedGridSize: sess.gridSize,
        session: sess,
        localPhotoUri: localThumb ?? sess.photoUrl,
        activeDuelSponsorId: lockedSponsorId,
        serverOffsetMs: offset,
        lastError: null,
        liveAnnouncement: 'Host accepted! Race starting.',
      });
      trackEvent('duel_joined', lockedSponsorId ? { sponsor_id: lockedSponsorId } : undefined);
      return { status: 'accepted', session: sess };
    }

    if (status === 'expired' || status === 'rejected' || status === 'cancelled') {
      const activeSponsor = findActiveSponsorById(
        useSponsorsStore.getState().sponsors,
        activeReq.sponsorId
      );
      if (status === 'expired') {
        trackEvent(
          'board_join_rejected',
          activeSponsor?.id
            ? { grid_size: activeReq.gridSize, reason: 'expired', sponsor_id: activeSponsor.id }
            : { grid_size: activeReq.gridSize, reason: 'expired' }
        );
      }
      set({ activeJoinRequest: { ...activeReq, status } });
    }
    return { status };
  },

  cancelActiveJoinRequest: async () => {
    const activeReq = get().activeJoinRequest;
    if (!activeReq) return;
    await cancelBoardJoinRequestApi(activeReq.id).catch(() => {});
    const activeSponsor = findActiveSponsorById(
      useSponsorsStore.getState().sponsors,
      activeReq.sponsorId
    );
    trackEvent(
      'board_join_rejected',
      activeSponsor?.id
        ? { grid_size: activeReq.gridSize, reason: 'cancelled', sponsor_id: activeSponsor.id }
        : { grid_size: activeReq.gridSize, reason: 'cancelled' }
    );
    broadcastDuelChange(activeReq.sessionId);
    set({ activeJoinRequest: null });
  },

  clearActiveJoinRequest: () => set({ activeJoinRequest: null }),

  respondToJoinRequest: async (requestId, decision) => {
    const current = get().session;
    if (!current) return { ok: false, message: 'No active duel session.' };
    set({ busy: true, lastError: null });
    const res = await respondToBoardJoinRequest(current.id, requestId, decision);
    if (!res.ok || !res.data) {
      set({
        busy: false,
        lastError: { code: res.errorCode ?? 'server_error', message: res.message ?? 'Could not respond to join request.' },
      });
      return { ok: false, message: res.message };
    }
    const lockedSponsorId = get().activeDuelSponsorId;
    const offset = new Date(res.data.serverNow).getTime() - Date.now();
    set({
      busy: false,
      session: res.data,
      serverOffsetMs: offset,
      liveAnnouncement:
        decision === 'accept'
          ? 'Player accepted! Starting countdown.'
          : 'Join request declined. Still waiting in the Board Room.',
    });
    if (decision === 'accept') {
      trackEvent(
        'board_join_accepted',
        lockedSponsorId
          ? { grid_size: current.gridSize, sponsor_id: lockedSponsorId }
          : { grid_size: current.gridSize }
      );
      broadcastBoardRoomChange();
    } else {
      trackEvent(
        'board_join_rejected',
        lockedSponsorId
          ? { grid_size: current.gridSize, reason: 'host_rejected', sponsor_id: lockedSponsorId }
          : { grid_size: current.gridSize, reason: 'host_rejected' }
      );
    }
    broadcastDuelChange(current.id);
    return { ok: true, session: res.data };
  },

  reportBoardListing: async (sessionId, reason) => {
    const res = await reportBoardRoomListing(sessionId, reason);
    if (res.ok && res.data?.autoHidden) {
      broadcastBoardRoomChange();
      await get().refreshBoardRoom();
    }
    return {
      ok: res.ok,
      autoHidden: res.data?.autoHidden,
      message: res.message,
    };
  },

  blockBoardListingHost: async (sessionId) => {
    const res = await fetchBoardBlockToken({ sessionId });
    if (!res.ok || !res.data?.blockToken) return false;
    await addBlockedBoardToken(res.data.blockToken);
    set({
      boardListings: get().boardListings.filter((l) => l.sessionId !== sessionId),
    });
    get().syncPushBlockedTokens().catch(() => {});
    await get().refreshBoardRoom();
    return true;
  },

  blockBoardRequester: async (requestId) => {
    const res = await fetchBoardBlockToken({ requestId });
    if (!res.ok || !res.data?.blockToken) return false;
    await addBlockedBoardToken(res.data.blockToken);
    get().syncPushBlockedTokens().catch(() => {});
    await get().respondToJoinRequest(requestId, 'reject');
    return true;
  },

  createNewInviteFromCurrentPhoto: async () => {
    const { session, localPhotoUri } = get();
    const gridSize = session?.gridSize ?? get().selectedGridSize;
    if (session?.communityPuzzleId) {
      return get().createCommunityPhotoDuel(gridSize, {
        id: session.communityPuzzleId,
        imageUrl: session.photoUrl ?? localPhotoUri ?? '',
        sponsorId: session.communitySponsorId ?? null,
      });
    }
    const photoSource = localPhotoUri ?? session?.photoUrl;
    if (!photoSource) {
      return { ok: false, message: 'Original photo is no longer available.' };
    }
    return get().createAndUploadDuel(gridSize, photoSource);
  },

  joinByCode: async (code) => {
    set({ busy: true, lastError: null, lastRacePersonalBest: false });
    const name = get().nickname.trim() || 'Player 2';
    const res = await joinDuelSession(code, name);
    if (!res.ok || !res.data) {
      const err = {
        code: res.errorCode ?? 'code_not_found',
        message: res.message ?? 'Could not join with that code.',
      };
      set({ busy: false, lastError: err });
      return { ok: false, errorCode: err.code, message: err.message };
    }

    const offset = new Date(res.data.serverNow).getTime() - Date.now();
    let localThumb: string | null = null;
    if (res.data.photoUrl) {
      localThumb = await cacheRemotePhotoLocally(res.data.photoUrl, 640);
    }

    const activeSponsor = findActiveSponsorById(
      useSponsorsStore.getState().sponsors,
      res.data.communitySponsorId
    );
    const lockedSponsorId = activeSponsor?.id ?? null;

    const isReturnedHost = res.data.myRole === 'host';
    const isOpenHost =
      isReturnedHost &&
      (res.data.status === 'waiting' ||
        res.data.status === 'countdown' ||
        res.data.status === 'playing');
    set({
      busy: false,
      selectedGridSize: res.data.gridSize,
      session: res.data,
      ...(isOpenHost ? { myOpenRace: res.data } : {}),
      localPhotoUri: localThumb ?? res.data.photoUrl,
      activeDuelSponsorId: lockedSponsorId,
      serverOffsetMs: offset,
      prefillCode: '',
      lastError: null,
      openRaceConflict: null,
      liveAnnouncement: isReturnedHost
        ? `Returned to your race #${res.data.code}.`
        : 'Joined duel. Both players ready.',
    });
    broadcastDuelChange(res.data.id);
    if (!isReturnedHost) {
      trackEvent('duel_joined', lockedSponsorId ? { sponsor_id: lockedSponsorId } : undefined);
    }
    return { ok: true, session: res.data };
  },

  refreshSession: async () => {
    const prev = get().session;
    if (!prev) return null;
    const res = await getDuelSession(prev.id);
    if (!res.ok || !res.data) {
      if (res.errorCode === 'offline') {
        set({ lastError: { code: 'offline', message: res.message ?? 'No internet connection.' } });
      }
      return null;
    }

    const next = res.data;
    const offset = new Date(next.serverNow).getTime() - Date.now();
    const announcement = detectAnnouncement(prev, next);

    // Track `board_listing_expired` once when a host's Board Room listing crosses its 5m timer
    const expiredIds = get().boardExpiredReportedIds;
    if (
      next.myRole === 'host' &&
      next.boardRoom?.boardExpired &&
      !next.boardRoom.isPublicBoard &&
      !expiredIds.includes(next.id)
    ) {
      const lockedSponsorId = get().activeDuelSponsorId;
      trackEvent(
        'board_listing_expired',
        lockedSponsorId
          ? { grid_size: next.gridSize, sponsor_id: lockedSponsorId }
          : { grid_size: next.gridSize }
      );
      set({ boardExpiredReportedIds: [...expiredIds, next.id] });
      broadcastBoardRoomChange();
    }

    let localPhotoUri = get().localPhotoUri;
    if (!localPhotoUri && next.photoUrl) {
      localPhotoUri = await cacheRemotePhotoLocally(next.photoUrl, 640);
    }

    // Reset personal best flag when entering a brand-new rematch race
    const isNewRace = prev.race.raceNumber !== next.race.raceNumber;

    // Keep myOpenRace synced with live session status
    const curOpen = get().myOpenRace;
    const nextIsOpenHost =
      next.myRole === 'host' &&
      (next.status === 'waiting' || next.status === 'countdown' || next.status === 'playing');
    const nextMyOpenRace = nextIsOpenHost
      ? next
      : curOpen?.id === next.id
      ? null
      : curOpen;

    // If this player just won via opponent disconnect, check PB? Only solved wins count for PB!
    set({
      session: next,
      myOpenRace: nextMyOpenRace,
      localPhotoUri,
      serverOffsetMs: offset,
      lastError: null,
      ...(isNewRace ? { lastRacePersonalBest: false } : {}),
      ...(announcement ? { liveAnnouncement: announcement } : {}),
    });

    if (next.race.winnerRole !== null) {
      get().persistFinishedRaceToHistory().catch(() => {});
    }

    return next;
  },

  pushProgress: async (params) => {
    const current = get().session;
    if (!current) return null;
    const res = await updateDuelProgress({
      sessionId: current.id,
      ...params,
    });
    if (!res.ok || !res.data) return null;
    const next = res.data;
    const offset = new Date(next.serverNow).getTime() - Date.now();
    const announcement = detectAnnouncement(current, next);
    set({
      session: next,
      serverOffsetMs: offset,
      ...(announcement ? { liveAnnouncement: announcement } : {}),
    });
    broadcastDuelChange(current.id);
    if (next.race.winnerRole !== null) {
      get().persistFinishedRaceToHistory().catch(() => {});
    }
    return next;
  },

  submitFinish: async (params) => {
    const current = get().session;
    if (!current) return { ok: false, message: 'No active duel session.' };
    set({ busy: true, lastError: null });

    const res = await submitDuelFinish({
      sessionId: current.id,
      ...params,
    });

    if (!res.ok || !res.data) {
      const err = {
        code: res.errorCode ?? 'server_error',
        message: res.message ?? 'Could not submit completion.',
      };
      set({ busy: false, lastError: err });
      return { ok: false, message: err.message };
    }

    const next = res.data;
    const offset = new Date(next.serverNow).getTime() - Date.now();
    const myWon = next.race.winnerRole === next.myRole;
    let isPersonalBest = false;
    let updatedBests = get().personalBests;

    if (myWon && next.race.winningTimeMs) {
      const pb = await recordPersonalBestMs(next.gridSize, next.race.winningTimeMs);
      isPersonalBest = pb.isNewBest;
      updatedBests = pb.bests;
    }

    const oppName = getOpponentPlayer(next).name;
    set({
      busy: false,
      session: next,
      myOpenRace: get().myOpenRace?.id === next.id ? null : get().myOpenRace,
      serverOffsetMs: offset,
      personalBests: updatedBests,
      lastRacePersonalBest: isPersonalBest,
      liveAnnouncement: myWon ? 'You win!' : `${oppName} wins`,
    });

    broadcastDuelChange(next.id);
    await get().persistFinishedRaceToHistory();

    return { ok: true, session: next, isPersonalBest };
  },

  requestRematch: async () => {
    const current = get().session;
    if (!current) return null;
    set({ busy: true, lastError: null });
    const res = await requestDuelRematch(current.id);
    if (!res.ok || !res.data) {
      set({
        busy: false,
        lastError: {
          code: res.errorCode ?? 'server_error',
          message: res.message ?? 'Could not request Play Again.',
        },
      });
      return null;
    }
    const next = res.data;
    const offset = new Date(next.serverNow).getTime() - Date.now();
    set({
      busy: false,
      session: next,
      serverOffsetMs: offset,
      ...(next.race.raceNumber !== current.race.raceNumber
        ? { lastRacePersonalBest: false }
        : {}),
    });
    broadcastDuelChange(next.id);
    return next;
  },

  leaveDuel: async (mode = 'exit') => {
    const current = get().session;
    const lockedSponsorId = get().activeDuelSponsorId;
    if (current) {
      if (
        !current.race.winnerRole &&
        (current.status === 'created' ||
          current.status === 'waiting' ||
          current.status === 'countdown' ||
          current.status === 'playing')
      ) {
        trackEvent(
          'duel_abandoned',
          lockedSponsorId ? { sponsor_id: lockedSponsorId } : undefined
        );
      }
      await leaveDuelSession(current.id, mode).catch(() => {});
      broadcastDuelChange(current.id);
    }
    set({
      session: null,
      myOpenRace: current && get().myOpenRace?.id === current.id ? null : get().myOpenRace,
      openRaceConflict: null,
      localPhotoUri: null,
      activeDuelSponsorId: null,
      pendingOnlinePhotoAsset: null,
      lastRacePersonalBest: false,
      lastError: null,
    });
    if (current) {
      broadcastBoardRoomChange();
    }
  },

  reportDuel: async (reason, details) => {
    const current = get().session;
    if (!current) return false;
    const res = await reportDuelSession(current.id, reason, details);
    return res.ok;
  },

  persistFinishedRaceToHistory: async () => {
    const { session, localPhotoUri, lastRacePersonalBest, savedRaceKeys } = get();
    if (!session || !session.race.winnerRole) return null;
    const raceKey = `${session.id}_race_${session.race.raceNumber}`;
    if (savedRaceKeys.includes(raceKey)) {
      return get().history.find((h) => h.id === raceKey) ?? null;
    }

    const myWon = session.race.winnerRole === session.myRole;
    const lockedSponsorId = get().activeDuelSponsorId;
    trackEvent(
      'duel_finished',
      lockedSponsorId ? { winner: myWon, sponsor_id: lockedSponsorId } : { winner: myWon }
    );

    const entry = buildHistoryEntryFromSession(
      session,
      localPhotoUri,
      lastRacePersonalBest
    );
    const saved = await saveDuelHistoryEntry(entry);
    if (saved.ok) {
      set({
        history: saved.entries,
        savedRaceKeys: saved.entries.map((e) => e.id),
      });
      return saved.entries.find((e) => e.id === raceKey) ?? entry;
    }
    return entry;
  },

  openHistoryDetail: (entry) => set({ inspectedHistoryEntry: entry }),
  closeHistoryDetail: () => set({ inspectedHistoryEntry: null }),

  resetDuelSession: () =>
    set({
      session: null,
      localPhotoUri: null,
      activeDuelSponsorId: null,
      pendingOnlinePhotoAsset: null,
      lastRacePersonalBest: false,
      lastError: null,
    }),
}));
