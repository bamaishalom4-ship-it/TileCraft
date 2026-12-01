import { create } from 'zustand';
import type { GridSize } from '../types/puzzle';
import type { PickedImageAsset } from '../types/app';
import type {
  DuelErrorCode,
  DuelHistoryEntry,
  DuelHistoryRound,
  DuelPlayerSnapshot,
  DuelSessionSnapshot,
  PersonalBestMap,
} from '../types/onlineDuel';
import { DUEL_ROUND_ORDER } from '../engine/seededDuel';
import {
  broadcastDuelChange,
  cacheRemotePhotoLocally,
  completeDuelRound,
  createDuelSession,
  getDuelSession,
  joinDuelSession,
  leaveDuelSession,
  reportDuelSession,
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

export function getMyPlayer(session: DuelSessionSnapshot): DuelPlayerSnapshot {
  return session.myRole === 'host' ? session.host : session.guest;
}

export function getOpponentPlayer(session: DuelSessionSnapshot): DuelPlayerSnapshot {
  return session.myRole === 'host' ? session.guest : session.host;
}

export function buildHistoryEntryFromSession(
  session: DuelSessionSnapshot,
  localPhotoUri: string | null,
  roundPersonalBestMap: Partial<Record<GridSize, boolean>>
): DuelHistoryEntry {
  const me = getMyPlayer(session);
  const opp = getOpponentPlayer(session);

  const rounds: DuelHistoryRound[] = DUEL_ROUND_ORDER.map((gridSize) => {
    const myR = me.rounds[gridSize];
    const oppR = opp.rounds[gridSize];
    const myTimeMs = myR?.elapsedMs ?? null;
    const oppTimeMs = oppR?.elapsedMs ?? null;
    let roundWinner: 'me' | 'opponent' | 'tie' | null = null;
    if (myTimeMs !== null && oppTimeMs !== null) {
      if (myTimeMs < oppTimeMs) roundWinner = 'me';
      else if (oppTimeMs < myTimeMs) roundWinner = 'opponent';
      else roundWinner = 'tie';
    } else if (myTimeMs !== null && session.opponentLeft) {
      roundWinner = 'me';
    }
    return {
      gridSize,
      myTimeMs,
      myHints: myR?.hintsUsed ?? 0,
      opponentTimeMs: oppTimeMs,
      opponentHints: oppR?.hintsUsed ?? 0,
      roundWinner,
      isPersonalBest: Boolean(roundPersonalBestMap[gridSize]),
    };
  });

  let outcome: 'win' | 'loss' | 'tie' = 'tie';
  if (session.winner === session.myRole) {
    outcome = 'win';
  } else if (session.winner && session.winner !== 'tie') {
    outcome = 'loss';
  }

  return {
    id: `hist_${session.id}`,
    sessionId: session.id,
    code: session.code,
    playedAt: session.finishedAt ?? new Date().toISOString(),
    myName: me.name,
    opponentName: opp.name,
    opponentLeft: session.opponentLeft,
    photoThumbUri: localPhotoUri ?? session.photoUrl ?? null,
    rounds,
    myTotalMs: me.totalTimeMs,
    opponentTotalMs: opp.totalTimeMs,
    outcome,
  };
}

interface OnlineDuelStoreState {
  hydrated: boolean;
  onlineModalOpen: boolean;
  nickname: string;
  prefillCode: string;
  pendingOnlinePhotoAsset: PickedImageAsset | null;

  session: DuelSessionSnapshot | null;
  localPhotoUri: string | null;
  serverOffsetMs: number;
  busy: boolean;
  lastError: { code: DuelErrorCode; message: string } | null;
  liveAnnouncement: string;

  personalBests: PersonalBestMap;
  roundPersonalBestMap: Partial<Record<GridSize, boolean>>;
  history: DuelHistoryEntry[];
  savedSessionIds: string[];
  inspectedHistoryEntry: DuelHistoryEntry | null;

  // Actions
  hydrateOnlineDuel: () => Promise<void>;
  setNickname: (name: string) => Promise<void>;
  openOnlineModal: () => void;
  closeOnlineModal: () => void;
  setPrefillCode: (code: string) => void;
  setPendingOnlinePhotoAsset: (asset: PickedImageAsset | null) => void;
  clearError: () => void;
  announce: (msg: string) => void;

  startInviteSession: (
    previousSessionId?: string
  ) => Promise<{ ok: boolean; session?: DuelSessionSnapshot; message?: string }>;
  uploadCroppedDuelPhoto: (
    croppedUri: string
  ) => Promise<{ ok: boolean; session?: DuelSessionSnapshot; message?: string }>;
  joinByCode: (
    code: string
  ) => Promise<{
    ok: boolean;
    session?: DuelSessionSnapshot;
    errorCode?: DuelErrorCode;
    message?: string;
  }>;
  refreshSession: () => Promise<DuelSessionSnapshot | null>;
  submitRound: (params: {
    gridSize: GridSize;
    moves: number;
    hintsUsed: number;
    finalBoard: number[];
    clientElapsedMs: number;
  }) => Promise<{
    ok: boolean;
    session?: DuelSessionSnapshot;
    isPersonalBest?: boolean;
    message?: string;
  }>;
  leaveDuel: () => Promise<void>;
  reportDuel: (
    reason: 'nsfw' | 'harassment' | 'copyright' | 'spam' | 'other',
    details?: string
  ) => Promise<boolean>;
  persistFinishedDuelToHistory: () => Promise<DuelHistoryEntry | null>;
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
  for (const size of DUEL_ROUND_ORDER) {
    if (!prevOpp.rounds[size]?.completedAt && nextOpp.rounds[size]?.completedAt) {
      return `Friend finished ${size}×${size}`;
    }
  }
  if (!prev.opponentLeft && next.opponentLeft) {
    return 'Friend left the duel';
  }
  if (prev.status !== 'finished' && next.status === 'finished') {
    return 'Duel complete. Side-by-side results are ready.';
  }
  return null;
}

export const useOnlineDuelStore = create<OnlineDuelStoreState>((set, get) => ({
  hydrated: false,
  onlineModalOpen: false,
  nickname: '',
  prefillCode: '',
  pendingOnlinePhotoAsset: null,

  session: null,
  localPhotoUri: null,
  serverOffsetMs: 0,
  busy: false,
  lastError: null,
  liveAnnouncement: '',

  personalBests: {},
  roundPersonalBestMap: {},
  history: [],
  savedSessionIds: [],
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
      savedSessionIds: history.map((h) => h.sessionId),
    });
  },

  setNickname: async (name) => {
    const cleaned = await saveDuelNickname(name);
    set({ nickname: cleaned });
  },

  openOnlineModal: () => set({ onlineModalOpen: true, lastError: null }),
  closeOnlineModal: () => set({ onlineModalOpen: false }),
  setPrefillCode: (code) =>
    set({ prefillCode: code.replace(/\D/g, '').slice(0, 6) }),
  setPendingOnlinePhotoAsset: (asset) => set({ pendingOnlinePhotoAsset: asset }),
  clearError: () => set({ lastError: null }),
  announce: (msg) => set({ liveAnnouncement: msg }),

  startInviteSession: async (previousSessionId) => {
    set({ busy: true, lastError: null });
    const name = get().nickname.trim() || 'Player 1';
    const res = await createDuelSession(name, previousSessionId);
    if (!res.ok || !res.data) {
      const err = {
        code: res.errorCode ?? 'server_error',
        message: res.message ?? 'Could not create online session.',
      };
      set({ busy: false, lastError: err });
      return { ok: false, message: err.message };
    }
    const offset = new Date(res.data.serverNow).getTime() - Date.now();
    set({
      busy: false,
      session: res.data,
      localPhotoUri: null,
      roundPersonalBestMap: {},
      serverOffsetMs: offset,
      lastError: null,
      liveAnnouncement: 'Online session created. Choose a photo to share.',
    });
    return { ok: true, session: res.data };
  },

  uploadCroppedDuelPhoto: async (croppedUri) => {
    const current = get().session;
    if (!current) {
      return { ok: false, message: 'No active duel session.' };
    }
    set({ busy: true, lastError: null });

    // Cache a local thumbnail immediately so it stays available after server photo deletion
    const localThumb = await cacheRemotePhotoLocally(croppedUri, 420);
    const res = await uploadDuelPhoto(current.id, croppedUri);
    if (!res.ok || !res.data) {
      const err = {
        code: res.errorCode ?? 'upload_failed',
        message: res.message ?? 'Could not upload photo.',
      };
      set({ busy: false, lastError: err });
      return { ok: false, message: err.message };
    }
    const offset = new Date(res.data.serverNow).getTime() - Date.now();
    set({
      busy: false,
      session: res.data,
      localPhotoUri: localThumb ?? croppedUri,
      pendingOnlinePhotoAsset: null,
      serverOffsetMs: offset,
      lastError: null,
      liveAnnouncement: `Photo ready. Share code ${res.data.code} with your friend.`,
    });
    return { ok: true, session: res.data };
  },

  joinByCode: async (code) => {
    set({ busy: true, lastError: null });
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
      localThumb = await cacheRemotePhotoLocally(res.data.photoUrl, 420);
    }

    set({
      busy: false,
      session: res.data,
      localPhotoUri: localThumb ?? res.data.photoUrl,
      roundPersonalBestMap: {},
      serverOffsetMs: offset,
      prefillCode: '',
      lastError: null,
      liveAnnouncement: 'Joined duel. Both players ready.',
    });
    broadcastDuelChange(res.data.id);
    return { ok: true, session: res.data };
  },

  refreshSession: async () => {
    const prev = get().session;
    if (!prev) return null;
    const res = await getDuelSession(prev.id);
    if (!res.ok || !res.data) {
      return null;
    }

    const next = res.data;
    const offset = new Date(next.serverNow).getTime() - Date.now();
    const announcement = detectAnnouncement(prev, next);

    let localPhotoUri = get().localPhotoUri;
    if (!localPhotoUri && next.photoUrl) {
      localPhotoUri = await cacheRemotePhotoLocally(next.photoUrl, 420);
    }

    set({
      session: next,
      localPhotoUri,
      serverOffsetMs: offset,
      ...(announcement ? { liveAnnouncement: announcement } : {}),
    });

    if (next.status === 'finished') {
      get().persistFinishedDuelToHistory().catch(() => {});
    }

    return next;
  },

  submitRound: async (params) => {
    const current = get().session;
    if (!current) return { ok: false, message: 'No active duel session.' };
    set({ busy: true, lastError: null });

    const res = await completeDuelRound({
      sessionId: current.id,
      ...params,
    });

    if (!res.ok || !res.data) {
      const err = {
        code: res.errorCode ?? 'server_error',
        message: res.message ?? 'Could not submit round result.',
      };
      set({ busy: false, lastError: err });
      return { ok: false, message: err.message };
    }

    const next = res.data;
    const offset = new Date(next.serverNow).getTime() - Date.now();
    const myRound = getMyPlayer(next).rounds[params.gridSize];
    let isPersonalBest = false;
    let updatedBests = get().personalBests;
    if (myRound?.elapsedMs) {
      const pb = await recordPersonalBestMs(params.gridSize, myRound.elapsedMs);
      isPersonalBest = pb.isNewBest;
      updatedBests = pb.bests;
    }

    const nextPbMap = {
      ...get().roundPersonalBestMap,
      [params.gridSize]: isPersonalBest,
    };

    set({
      busy: false,
      session: next,
      serverOffsetMs: offset,
      personalBests: updatedBests,
      roundPersonalBestMap: nextPbMap,
      liveAnnouncement: `You finished ${params.gridSize}×${params.gridSize}.`,
    });

    broadcastDuelChange(next.id);

    if (next.status === 'finished') {
      await get().persistFinishedDuelToHistory();
    }

    return { ok: true, session: next, isPersonalBest };
  },

  leaveDuel: async () => {
    const current = get().session;
    if (current) {
      await leaveDuelSession(current.id).catch(() => {});
      broadcastDuelChange(current.id);
    }
    set({
      session: null,
      localPhotoUri: null,
      pendingOnlinePhotoAsset: null,
      roundPersonalBestMap: {},
      lastError: null,
    });
  },

  reportDuel: async (reason, details) => {
    const current = get().session;
    if (!current) return false;
    const res = await reportDuelSession(current.id, reason, details);
    return res.ok;
  },

  persistFinishedDuelToHistory: async () => {
    const { session, localPhotoUri, roundPersonalBestMap, savedSessionIds } = get();
    if (!session || session.status !== 'finished') return null;
    if (savedSessionIds.includes(session.id)) {
      return get().history.find((h) => h.sessionId === session.id) ?? null;
    }

    const entry = buildHistoryEntryFromSession(
      session,
      localPhotoUri,
      roundPersonalBestMap
    );
    const saved = await saveDuelHistoryEntry(entry);
    if (saved.ok) {
      set({
        history: saved.entries,
        savedSessionIds: saved.entries.map((e) => e.sessionId),
      });
      return saved.entries.find((e) => e.sessionId === session.id) ?? entry;
    }
    return entry;
  },

  openHistoryDetail: (entry) => set({ inspectedHistoryEntry: entry }),
  closeHistoryDetail: () => set({ inspectedHistoryEntry: null }),

  resetDuelSession: () =>
    set({
      session: null,
      localPhotoUri: null,
      pendingOnlinePhotoAsset: null,
      roundPersonalBestMap: {},
      lastError: null,
    }),
}));
