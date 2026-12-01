import type { GridSize } from './puzzle';

export type DuelPlayerRole = 'host' | 'guest';

export type DuelSessionStatus =
  | 'created'
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'finished'
  | 'cancelled'
  | 'expired';

export type DuelWinner = 'host' | 'guest' | 'tie' | null;

export interface DuelRoundResult {
  gridSize: GridSize;
  startedAt: string;
  completedAt: string | null;
  elapsedMs: number | null;
  moves: number | null;
  hintsUsed: number;
}

export interface DuelPlayerSnapshot {
  role: DuelPlayerRole;
  name: string;
  joined: boolean;
  ready: boolean;
  connected: boolean;
  leftAt: string | null;
  currentRound: GridSize | 'done';
  rounds: Record<GridSize, DuelRoundResult | null>;
  totalTimeMs: number | null;
  finished: boolean;
}

export interface DuelSessionSnapshot {
  id: string;
  code: string;
  status: DuelSessionStatus;
  myRole: DuelPlayerRole;
  photoUrl: string | null;
  photoDeleted: boolean;
  seeds: Record<GridSize, number>;
  countdownStartsAt: string | null;
  playStartsAt: string | null;
  expiresAt: string;
  finishedAt: string | null;
  winner: DuelWinner;
  opponentLeft: boolean;
  rematchCode: string | null;
  host: DuelPlayerSnapshot;
  guest: DuelPlayerSnapshot;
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
  | 'server_error';

export interface DuelApiResult<T = unknown> {
  ok: boolean;
  data?: T;
  errorCode?: DuelErrorCode;
  message?: string;
  retryAfterSeconds?: number;
}

export interface DuelHistoryRound {
  gridSize: GridSize;
  myTimeMs: number | null;
  myHints: number;
  opponentTimeMs: number | null;
  opponentHints: number;
  roundWinner: 'me' | 'opponent' | 'tie' | null;
  isPersonalBest?: boolean;
}

export interface DuelHistoryEntry {
  id: string;
  sessionId: string;
  code: string;
  playedAt: string;
  myName: string;
  opponentName: string;
  opponentLeft: boolean;
  photoThumbUri: string | null;
  rounds: DuelHistoryRound[];
  myTotalMs: number | null;
  opponentTotalMs: number | null;
  outcome: 'win' | 'loss' | 'tie';
}

export type PersonalBestMap = Partial<Record<GridSize, number>>;
