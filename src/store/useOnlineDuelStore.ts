import { create } from 'zustand';
import type { GridSize } from '../types/puzzle';
import type { PickedImageAsset } from '../types/app';
import type {
  DuelErrorCode,
  DuelHistoryEntry,
  DuelPlayerSnapshot,
  DuelSessionSnapshot,
  PersonalBestMap,
} from '../types/onlineDuel';
import {
  broadcastDuelChange,
  cacheRemotePhotoLocally,
  createDuelSession,
  getDuelSession,
  joinDuelSession,
  leaveDuelSession,
  reportDuelSession,
  requestDuelRematch,
  submitDuelFinish,
  updateDuelProgress,
  uploadDuelPhoto,
} from '../services/onlineDuelService';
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

  // Actions
  hydrateOnlineDuel: () => Promise<void>;
  setNickname: (name: string) => Promise<void>;
  setSelectedGridSize: (size: GridSize) => void;
  openOnlineModal: () => void;
  closeOnlineModal: () => void;
  setPrefillCode: (code: string) => void;
  setPendingOnlinePhotoAsset: (asset: PickedImageAsset | null) => void;
  clearError: () => void;
  announce: (msg: string) => void;

  createAndUploadDuel: (
    gridSize: GridSize,
    croppedUri: string
  ) => Promise<{ ok: boolean; session?: DuelSessionSnapshot; message?: string }>;
  createCommunityPhotoDuel: (
    gridSize: GridSize,
    puzzle: { id: string; imageUrl: string; sponsorId?: string | null }
  ) => Promise<{ ok: boolean; session?: DuelSessionSnapshot; message?: string }>;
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
  clearError: () => set({ lastError: null }),
  announce: (msg) => set({ liveAnnouncement: msg }),

  createAndUploadDuel: async (gridSize, croppedUri) => {
    set({ busy: true, lastError: null, lastRacePersonalBest: false });
    const name = get().nickname.trim() || 'Player 1';

    const created = await createDuelSession(name, gridSize);
    if (!created.ok || !created.data) {
      const err = {
        code: created.errorCode ?? 'server_error',
        message: created.message ?? 'Could not create online session.',
      };
      set({ busy: false, lastError: err });
      return { ok: false, message: err.message };
    }

    const localThumb = await cacheRemotePhotoLocally(croppedUri, 640);
    const uploaded = await uploadDuelPhoto(created.data.id, croppedUri);
    if (!uploaded.ok || !uploaded.data) {
      const err = {
        code: uploaded.errorCode ?? 'upload_failed',
        message: uploaded.message ?? 'Photo upload failed. Please try again.',
      };
      set({ busy: false, lastError: err });
      return { ok: false, message: err.message };
    }

    const offset = new Date(uploaded.data.serverNow).getTime() - Date.now();
    set({
      busy: false,
      selectedGridSize: gridSize,
      session: uploaded.data,
      localPhotoUri: localThumb ?? croppedUri,
      activeDuelSponsorId: null,
      pendingOnlinePhotoAsset: null,
      serverOffsetMs: offset,
      lastError: null,
      liveAnnouncement: `Ready! Share code ${uploaded.data.code} with your friend.`,
    });
    trackEvent('duel_created');
    return { ok: true, session: uploaded.data };
  },

  createCommunityPhotoDuel: async (gridSize, puzzle) => {
    set({ busy: true, lastError: null, lastRacePersonalBest: false });
    const name = get().nickname.trim() || 'Player 1';

    const created = await createDuelSession(name, gridSize, puzzle.id);
    if (!created.ok || !created.data) {
      const err = {
        code: created.errorCode ?? 'server_error',
        message: created.message ?? 'Could not create online duel with that community photo.',
      };
      set({ busy: false, lastError: err });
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
      localPhotoUri: localThumb ?? remoteUrl ?? null,
      activeDuelSponsorId: lockedSponsorId,
      pendingOnlinePhotoAsset: null,
      serverOffsetMs: offset,
      lastError: null,
      liveAnnouncement: `Ready! Share code ${created.data.code} with your friend.`,
    });
    trackEvent('duel_created', lockedSponsorId ? { sponsor_id: lockedSponsorId } : undefined);
    return { ok: true, session: created.data };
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

    set({
      busy: false,
      selectedGridSize: res.data.gridSize,
      session: res.data,
      localPhotoUri: localThumb ?? res.data.photoUrl,
      activeDuelSponsorId: lockedSponsorId,
      serverOffsetMs: offset,
      prefillCode: '',
      lastError: null,
      liveAnnouncement: 'Joined duel. Both players ready.',
    });
    broadcastDuelChange(res.data.id);
    trackEvent('duel_joined', lockedSponsorId ? { sponsor_id: lockedSponsorId } : undefined);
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

    let localPhotoUri = get().localPhotoUri;
    if (!localPhotoUri && next.photoUrl) {
      localPhotoUri = await cacheRemotePhotoLocally(next.photoUrl, 640);
    }

    // Reset personal best flag when entering a brand-new rematch race
    const isNewRace = prev.race.raceNumber !== next.race.raceNumber;

    // If this player just won via opponent disconnect, check PB? Only solved wins count for PB!
    set({
      session: next,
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
      localPhotoUri: null,
      activeDuelSponsorId: null,
      pendingOnlinePhotoAsset: null,
      lastRacePersonalBest: false,
      lastError: null,
    });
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
