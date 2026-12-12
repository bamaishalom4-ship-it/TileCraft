import type { GridSize } from './puzzle';

export type DuelPlayerRole = 'host' | 'guest';

export type DuelSessionStatus =
  | 'created'
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'race_finished'
  | 'ended'
  | 'cancelled'
  | 'expired';

export type DuelWinReason = 'solved' | 'opponent_disconnected' | null;

export interface DuelPlayerSnapshot {
  role: DuelPlayerRole;
  name: string;
  joined: boolean;
  ready: boolean;
  connected: boolean;
  leftAt: string | null;
  lastSeenAt: string | null;
  /** Number of non-blank tiles currently in their solved target slot (0..N^2-1). */
  tilesCorrect: number;
  moves: number;
  hintsUsed: number;
  finishedAt: string | null;
  elapsedMs: number | null;
  wantsRematch: boolean;
}

export interface DuelRaceSnapshot {
  raceNumber: number;
  gridSize: GridSize;
  totalTiles: number;
  seed: number;
  countdownStartsAt: string | null;
  playStartsAt: string | null;
  finishedAt: string | null;
  winnerRole: DuelPlayerRole | null;
  winReason: DuelWinReason;
  winningTimeMs: number | null;
  loserTilesCorrect: number | null;
}

export interface BoardJoinRequestItem {
  id: string;
  nickname: string;
  createdAt: string;
  expiresAt: string;
}

export interface BoardRoomSessionMeta {
  isPublicBoard: boolean;
  boardPostedAt: string | null;
  boardExpiresAt: string | null;
  boardExpired: boolean;
  boardHidden: boolean;
  pendingRequests: BoardJoinRequestItem[];
}

export interface BoardRoomListing {
  sessionId: string;
  nickname: string;
  gridSize: GridSize;
  photoThumbUrl: string | null;
  sponsorId: string | null;
  postedAt: string;
  expiresAt: string;
}

export interface ActiveBoardJoinRequest {
  id: string;
  sessionId: string;
  hostNickname: string;
  gridSize: GridSize;
  sponsorId: string | null;
  status: 'pending' | 'accepted' | 'rejected' | 'expired' | 'cancelled';
  expiresAt: string;
  serverNow: string;
}

export interface DuelSessionSnapshot {
  id: string;
  code: string;
  status: DuelSessionStatus;
  myRole: DuelPlayerRole;
  gridSize: GridSize;
  photoUrl: string | null;
  photoDeleted: boolean;
  /** Non-null when this duel uses a public approved community photo directly (no duel-photos copy). */
  communityPuzzleId?: string | null;
  communityPuzzleTitle?: string | null;
  /** Optional sponsor UUID linked to the community puzzle (used for race room bar & privacy-safe analytics). */
  communitySponsorId?: string | null;
  expiresAt: string;
  opponentLeft: boolean;
  hostWins: number;
  guestWins: number;
  race: DuelRaceSnapshot;
  host: DuelPlayerSnapshot;
  guest: DuelPlayerSnapshot;
  boardRoom?: BoardRoomSessionMeta;
  serverNow: string;
}

export type DuelErrorCode =
  | 'offline'
  | 'code_not_found'
  | 'session_expired'
  | 'session_full'
  | 'session_finished'
  | 'rate_limited'
  | 'invalid_photo'
  | 'upload_failed'
  | 'tampered_submission'
  | 'board_disabled'
  | 'invalid_nickname'
  | 'request_already_exists'
  | 'request_not_found'
  | 'banned'
  | 'server_error';

export interface DuelApiResult<T = unknown> {
  ok: boolean;
  data?: T;
  errorCode?: DuelErrorCode;
  message?: string;
  retryAfterSeconds?: number;
  existingSessionId?: string;
  existingCode?: string;
}

export interface OpenByCodeResult {
  role: 'host' | 'guest' | 'joiner';
  session: DuelSessionSnapshot | null;
}

export interface OpenRaceConflict {
  sessionId: string;
  code: string | null;
  message: string;
}

export interface DuelHistoryEntry {
  /** Unique per finished race: `${sessionId}_race_${raceNumber}` */
  id: string;
  sessionId: string;
  raceNumber: number;
  code: string;
  playedAt: string;
  gridSize: GridSize;
  totalTiles: number;
  myName: string;
  opponentName: string;
  winnerName: string;
  outcome: 'win' | 'loss';
  winReason: DuelWinReason;
  winningTimeMs: number | null;
  myTimeMs: number | null;
  myTilesCorrect: number;
  myHintsUsed: number;
  opponentTimeMs: number | null;
  opponentTilesCorrect: number;
  opponentHintsUsed: number;
  mySessionScore: number;
  opponentSessionScore: number;
  isPersonalBest: boolean;
  photoThumbUri: string | null;
  /** Optional sponsor UUID carried when this duel used a sponsor-linked community photo. */
  sponsorId?: string | null;
}

export type PersonalBestMap = Partial<Record<GridSize, number>>;
