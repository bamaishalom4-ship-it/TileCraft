/**
 * Local Preview Server & Authoritative Online Duel Backend for TileCraft.
 * Implements the exact same `/api/online-duel` + `/api/duel-photo/:id` contract
 * as `supabase/functions/online-duel/index.ts`, serving `dist/` with SPA fallback
 * for `/play?code=123456`, real disk photo storage & deletion, rate limiting,
 * first-to-finish timestamp tiebreak, 30s disconnect forfeit, 10m rejoin, and
 * Play Again with the same photo & size.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');
const STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tilecraft-duel-photos-'));

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const UNJOINED_TTL_MS = 15 * 60 * 1000;
const JOINED_TTL_MS = 24 * 60 * 60 * 1000;
const DISCONNECT_FORFEIT_MS = 30 * 1000;
const REJOIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_WRONG_TRIES_PER_MIN = 5;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function random6DigitCode(sessionsByCode) {
  for (let i = 0; i < 30; i++) {
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const existing = sessionsByCode.get(code);
    if (!existing || ['ended', 'cancelled', 'expired'].includes(existing.status)) {
      return code;
    }
  }
  return String(Date.now() % 1000000).padStart(6, '0');
}

function randomSeed() {
  return crypto.randomInt(1, 2147483640);
}

function cleanNickname(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 18);
  return cleaned.length > 0 ? cleaned : fallback;
}

function parseGridSize(raw) {
  const n = Number(raw);
  return n === 4 || n === 5 ? n : 3;
}

function isSolvedBoard(board, gridSize) {
  if (!Array.isArray(board) || board.length !== gridSize * gridSize) return false;
  for (let i = 0; i < board.length - 1; i++) {
    if (board[i] !== i + 1) return false;
  }
  return board[board.length - 1] === 0;
}

function minPlausibleMs(gridSize) {
  return gridSize === 3 ? 400 : gridSize === 4 ? 1000 : 2000;
}

export function createLocalDuelServer(options = {}) {
  const countdownMs = options.fastCountdown ? 1400 : 3400;
  const minSolveOverrideMs = options.minSolveOverrideMs ?? null;
  const disconnectForfeitMs = options.disconnectForfeitMs ?? DISCONNECT_FORFEIT_MS;

  const sessionsById = new Map();
  const sessionsByCode = new Map();
  const failedAttemptsByDevice = new Map();
  const reports = [];

  const deletePhotoFile = (session) => {
    if (!session.photoFilePath || session.photoDeletedAt) return;
    try {
      if (fs.existsSync(session.photoFilePath)) {
        fs.unlinkSync(session.photoFilePath);
      }
    } catch {}
    session.photoDeletedAt = new Date().toISOString();
  };

  const evaluateLifecycle = (session) => {
    const nowMs = Date.now();
    if (
      !['ended', 'cancelled', 'expired'].includes(session.status) &&
      nowMs > new Date(session.expiresAt).getTime()
    ) {
      session.status = 'expired';
      deletePhotoFile(session);
      return;
    }

    if (
      session.status === 'countdown' &&
      session.race.playStartsAt &&
      nowMs >= new Date(session.race.playStartsAt).getTime()
    ) {
      session.status = 'playing';
    }

    if (
      session.guestDeviceId &&
      ['countdown', 'playing', 'race_finished'].includes(session.status)
    ) {
      const awayDuration = (role) => {
        const leftAt = role === 'host' ? session.hostLeftAt : session.guestLeftAt;
        if (leftAt) return Math.max(0, nowMs - new Date(leftAt).getTime());
        const lastSeen = role === 'host' ? session.hostLastSeen : session.guestLastSeen;
        if (!lastSeen) return 0;
        return Math.max(0, nowMs - new Date(lastSeen).getTime());
      };

      const hostAway = awayDuration('host');
      const guestAway = awayDuration('guest');

      if (hostAway > REJOIN_WINDOW_MS || guestAway > REJOIN_WINDOW_MS) {
        session.status = 'ended';
        session.opponentLeft = true;
        deletePhotoFile(session);
        return;
      }

      if (session.status === 'playing' && !session.race.winnerRole) {
        let winnerRole = null;
        if (guestAway > disconnectForfeitMs && hostAway <= disconnectForfeitMs) {
          winnerRole = 'host';
        } else if (hostAway > disconnectForfeitMs && guestAway <= disconnectForfeitMs) {
          winnerRole = 'guest';
        }
        if (winnerRole) {
          const startMs = session.race.playStartsAt
            ? new Date(session.race.playStartsAt).getTime()
            : nowMs;
          session.race.winnerRole = winnerRole;
          session.race.winReason = 'opponent_disconnected';
          session.race.finishedAt = new Date(nowMs).toISOString();
          session.race.winningTimeMs = Math.max(0, nowMs - startMs);
          if (winnerRole === 'host') session.hostWins += 1;
          else session.guestWins += 1;
          session.status = 'race_finished';
          session.hostWantsRematch = false;
          session.guestWantsRematch = false;
        }
      }
    }
  };

  const buildSnapshot = (session, myRole, origin) => {
    evaluateLifecycle(session);
    const nowMs = Date.now();
    const totalTiles = session.gridSize * session.gridSize - 1;

    const makePlayer = (role) => {
      const joined = role === 'host' ? true : Boolean(session.guestDeviceId);
      const leftAt = role === 'host' ? session.hostLeftAt : session.guestLeftAt;
      const lastSeenAt = role === 'host' ? session.hostLastSeen : session.guestLastSeen;
      const stale =
        lastSeenAt != null && nowMs - new Date(lastSeenAt).getTime() > disconnectForfeitMs;
      const pRace = session.race[role];
      return {
        role,
        name: role === 'host' ? session.hostName : session.guestName,
        joined,
        ready: joined && Boolean(session.photoFilePath),
        connected: joined && !leftAt && !stale,
        leftAt,
        lastSeenAt,
        tilesCorrect: pRace.tilesCorrect,
        moves: pRace.moves,
        hintsUsed: pRace.hintsUsed,
        finishedAt: pRace.finishedAt,
        elapsedMs: pRace.elapsedMs,
        wantsRematch: role === 'host' ? session.hostWantsRematch : session.guestWantsRematch,
      };
    };

    const loserTilesCorrect =
      session.race.winnerRole === 'host'
        ? session.race.guest.tilesCorrect
        : session.race.winnerRole === 'guest'
        ? session.race.host.tilesCorrect
        : null;

    return {
      id: session.id,
      code: session.code,
      status: session.status,
      myRole,
      gridSize: session.gridSize,
      photoUrl:
        session.photoFilePath && !session.photoDeletedAt
          ? `${origin}/api/duel-photo/${session.id}`
          : null,
      photoDeleted: Boolean(session.photoDeletedAt),
      expiresAt: session.expiresAt,
      opponentLeft: session.opponentLeft,
      hostWins: session.hostWins,
      guestWins: session.guestWins,
      race: {
        raceNumber: session.race.raceNumber,
        gridSize: session.gridSize,
        totalTiles,
        seed: session.race.seed,
        countdownStartsAt: session.race.countdownStartsAt,
        playStartsAt: session.race.playStartsAt,
        finishedAt: session.race.finishedAt,
        winnerRole: session.race.winnerRole,
        winReason: session.race.winReason,
        winningTimeMs: session.race.winningTimeMs,
        loserTilesCorrect,
      },
      host: makePlayer('host'),
      guest: makePlayer('guest'),
      serverNow: new Date().toISOString(),
    };
  };

  const readJsonBody = (req) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (c) => {
        total += c.length;
        if (total > 14 * 1024 * 1024) {
          reject(new Error('Body too large'));
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (e) {
          reject(e);
        }
      });
      req.on('error', reject);
    });

  const makeFreshRace = (raceNumber, gridSize, countdownStartsAt = null, playStartsAt = null) => ({
    raceNumber,
    gridSize,
    seed: randomSeed(),
    countdownStartsAt,
    playStartsAt,
    finishedAt: null,
    winnerRole: null,
    winReason: null,
    winningTimeMs: null,
    host: { tilesCorrect: 0, moves: 0, hintsUsed: 0, finishedAt: null, elapsedMs: null },
    guest: { tilesCorrect: 0, moves: 0, hintsUsed: 0, finishedAt: null, elapsedMs: null },
  });

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    const urlPath = urlObj.pathname;
    const origin = `http://${req.headers.host}`;

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, apikey');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && urlPath.startsWith('/api/duel-photo/')) {
      const id = urlPath.replace('/api/duel-photo/', '');
      const session = sessionsById.get(id);
      if (
        !session ||
        session.photoDeletedAt ||
        !session.photoFilePath ||
        !fs.existsSync(session.photoFilePath)
      ) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Photo deleted or not found' }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': session.photoMimeType || 'image/jpeg',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(session.photoFilePath).pipe(res);
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/online-duel') {
      const sendJson = (body, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };

      let payload;
      try {
        payload = await readJsonBody(req);
      } catch {
        return sendJson({ ok: false, errorCode: 'server_error', message: 'Invalid JSON body' }, 400);
      }

      const action = String(payload.action ?? '');
      const deviceId = String(payload.deviceId ?? '').trim();

      if (action === '__test_force_expire' && options.allowTestHelpers) {
        const s = sessionsByCode.get(String(payload.code ?? ''));
        if (s) s.expiresAt = new Date(Date.now() - 5000).toISOString();
        return sendJson({ ok: true });
      }
      if (action === '__test_force_disconnect' && options.allowTestHelpers) {
        const s = sessionsById.get(String(payload.sessionId ?? ''));
        const role = payload.role === 'host' ? 'host' : 'guest';
        const agoMs = Number(payload.agoMs ?? 35000);
        if (s) {
          const ts = new Date(Date.now() - agoMs).toISOString();
          if (role === 'host') {
            s.hostLeftAt = ts;
            s.hostLastSeen = ts;
          } else {
            s.guestLeftAt = ts;
            s.guestLastSeen = ts;
          }
        }
        return sendJson({ ok: true });
      }
      if (action === '__test_inspect' && options.allowTestHelpers) {
        const s = sessionsById.get(String(payload.sessionId ?? ''));
        return sendJson({
          ok: true,
          exists: Boolean(s),
          status: s?.status ?? null,
          photoFileExists: Boolean(s?.photoFilePath && fs.existsSync(s.photoFilePath)),
          photoDeletedAt: s?.photoDeletedAt ?? null,
          reportsCount: reports.length,
        });
      }

      if (!deviceId || deviceId.length < 8) {
        return sendJson({ ok: false, errorCode: 'server_error', message: 'Missing device ID' }, 400);
      }

      if (action === 'create_session') {
        const id = crypto.randomUUID();
        const code = random6DigitCode(sessionsByCode);
        const gridSize = parseGridSize(payload.gridSize);
        const now = Date.now();
        const session = {
          id,
          code,
          gridSize,
          status: 'created',
          hostDeviceId: deviceId,
          hostName: cleanNickname(payload.nickname, 'Player 1'),
          hostLeftAt: null,
          hostLastSeen: new Date(now).toISOString(),
          hostWantsRematch: false,
          guestDeviceId: null,
          guestName: 'Player 2',
          guestLeftAt: null,
          guestLastSeen: null,
          guestWantsRematch: false,
          photoFilePath: null,
          photoMimeType: null,
          photoDeletedAt: null,
          expiresAt: new Date(now + UNJOINED_TTL_MS).toISOString(),
          opponentLeft: false,
          hostWins: 0,
          guestWins: 0,
          race: makeFreshRace(1, gridSize),
        };
        sessionsById.set(id, session);
        sessionsByCode.set(code, session);
        return sendJson({ ok: true, data: buildSnapshot(session, 'host', origin) });
      }

      if (action === 'upload_photo') {
        const session = sessionsById.get(String(payload.sessionId ?? ''));
        if (!session || session.hostDeviceId !== deviceId) {
          return sendJson({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
        }
        const mimeType = String(payload.mimeType ?? 'image/jpeg').toLowerCase();
        if (!ALLOWED_MIME.has(mimeType)) {
          return sendJson({ ok: false, errorCode: 'invalid_photo', message: 'Only JPEG, PNG, and WebP images are allowed.' }, 400);
        }
        const rawStr = String(payload.base64Data ?? '');
        const b64 = rawStr.includes(',') ? rawStr.split(',')[1] : rawStr;
        const buf = Buffer.from(b64, 'base64');
        if (buf.length === 0 || buf.length > MAX_PHOTO_BYTES) {
          return sendJson({ ok: false, errorCode: 'invalid_photo', message: 'Photo must be under 8 MB.' }, 400);
        }
        const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
        const filePath = path.join(STORAGE_DIR, `${session.id}.${ext}`);
        fs.writeFileSync(filePath, buf);
        session.photoFilePath = filePath;
        session.photoMimeType = mimeType;
        session.status = 'waiting';
        session.hostLastSeen = new Date().toISOString();
        return sendJson({ ok: true, data: buildSnapshot(session, 'host', origin) });
      }

      if (action === 'join_session') {
        const now = Date.now();
        const history = (failedAttemptsByDevice.get(deviceId) || []).filter((t) => now - t < 60_000);
        failedAttemptsByDevice.set(deviceId, history);

        if (history.length >= MAX_WRONG_TRIES_PER_MIN) {
          return sendJson(
            {
              ok: false,
              errorCode: 'rate_limited',
              message: 'Too many wrong code attempts. Please wait a minute and try again.',
              retryAfterSeconds: 60,
            },
            429
          );
        }

        const recordFail = () => {
          history.push(now);
          failedAttemptsByDevice.set(deviceId, history);
        };

        const code = String(payload.code ?? '').replace(/\D/g, '').slice(0, 6);
        const guestName = cleanNickname(payload.nickname, 'Player 2');
        const session = sessionsByCode.get(code);

        if (!session) {
          recordFail();
          return sendJson({ ok: false, errorCode: 'code_not_found', message: 'Code not found. Check the 6 digits and try again.' }, 404);
        }

        if (session.status === 'ended') {
          recordFail();
          return sendJson({ ok: false, errorCode: 'session_finished', message: 'This session has already finished.' }, 410);
        }

        if (
          session.status === 'cancelled' ||
          session.status === 'expired' ||
          now > new Date(session.expiresAt).getTime()
        ) {
          session.status = 'expired';
          deletePhotoFile(session);
          recordFail();
          return sendJson({ ok: false, errorCode: 'session_expired', message: 'This friend code has expired.' }, 410);
        }

        if (session.hostDeviceId === deviceId || session.guestDeviceId === deviceId) {
          const role = session.hostDeviceId === deviceId ? 'host' : 'guest';
          const leftAt = role === 'host' ? session.hostLeftAt : session.guestLeftAt;
          if (leftAt && now - new Date(leftAt).getTime() > REJOIN_WINDOW_MS) {
            session.status = 'ended';
            session.opponentLeft = true;
            deletePhotoFile(session);
            return sendJson({ ok: false, errorCode: 'session_expired', message: 'The 10-minute rejoin window has passed.' }, 410);
          }
          if (role === 'host') {
            session.hostLeftAt = null;
            session.hostLastSeen = new Date(now).toISOString();
          } else {
            session.guestLeftAt = null;
            session.guestLastSeen = new Date(now).toISOString();
          }
          return sendJson({ ok: true, data: buildSnapshot(session, role, origin) });
        }

        if (session.guestDeviceId) {
          recordFail();
          return sendJson({ ok: false, errorCode: 'session_full', message: 'This session already has 2 players.' }, 409);
        }

        if (!session.photoFilePath) {
          return sendJson({ ok: false, errorCode: 'code_not_found', message: 'Host is still preparing the photo. Try again in a moment.' }, 409);
        }

        session.guestDeviceId = deviceId;
        session.guestName = guestName;
        session.guestLastSeen = new Date(now).toISOString();
        session.hostLastSeen = new Date(now).toISOString();
        session.status = 'countdown';
        session.expiresAt = new Date(now + JOINED_TTL_MS).toISOString();
        session.race.countdownStartsAt = new Date(now + 200).toISOString();
        session.race.playStartsAt = new Date(now + countdownMs).toISOString();

        return sendJson({ ok: true, data: buildSnapshot(session, 'guest', origin) });
      }

      if (action === 'get_session') {
        const session = sessionsById.get(String(payload.sessionId ?? ''));
        if (!session) {
          return sendJson({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
        }
        const myRole =
          session.hostDeviceId === deviceId
            ? 'host'
            : session.guestDeviceId === deviceId
            ? 'guest'
            : null;
        if (!myRole) {
          return sendJson({ ok: false, errorCode: 'session_full', message: 'Not a participant.' }, 403);
        }
        if (myRole === 'host') session.hostLastSeen = new Date().toISOString();
        else session.guestLastSeen = new Date().toISOString();

        return sendJson({ ok: true, data: buildSnapshot(session, myRole, origin) });
      }

      if (action === 'update_progress') {
        const session = sessionsById.get(String(payload.sessionId ?? ''));
        if (!session) {
          return sendJson({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
        }
        const myRole =
          session.hostDeviceId === deviceId
            ? 'host'
            : session.guestDeviceId === deviceId
            ? 'guest'
            : null;
        if (!myRole) {
          return sendJson({ ok: false, errorCode: 'session_full', message: 'Unauthorized.' }, 403);
        }
        if (myRole === 'host') session.hostLastSeen = new Date().toISOString();
        else session.guestLastSeen = new Date().toISOString();

        const raceNumber = Number(payload.raceNumber ?? 1);
        const maxTiles = session.gridSize * session.gridSize - 1;
        if (raceNumber === session.race.raceNumber && !session.race.winnerRole) {
          const pRace = session.race[myRole];
          pRace.tilesCorrect = Math.max(0, Math.min(maxTiles, Math.floor(Number(payload.tilesCorrect ?? 0))));
          pRace.moves = Math.max(0, Math.floor(Number(payload.moves ?? 0)));
          pRace.hintsUsed = Math.max(0, Math.floor(Number(payload.hintsUsed ?? 0)));
        }

        return sendJson({ ok: true, data: buildSnapshot(session, myRole, origin) });
      }

      if (action === 'submit_finish') {
        const session = sessionsById.get(String(payload.sessionId ?? ''));
        if (!session) {
          return sendJson({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
        }
        const myRole =
          session.hostDeviceId === deviceId
            ? 'host'
            : session.guestDeviceId === deviceId
            ? 'guest'
            : null;
        if (!myRole) {
          return sendJson({ ok: false, errorCode: 'session_full', message: 'Unauthorized.' }, 403);
        }

        const raceNumber = Number(payload.raceNumber ?? 1);
        const moves = Number(payload.moves);
        const hintsUsed = Math.max(0, Math.floor(Number(payload.hintsUsed ?? 0)));
        const clientElapsedMs =
          payload.clientElapsedMs != null ? Number(payload.clientElapsedMs) : null;

        if (
          !isSolvedBoard(payload.finalBoard, session.gridSize) ||
          !Number.isInteger(moves) ||
          moves < 1
        ) {
          return sendJson({ ok: false, errorCode: 'tampered_submission', message: 'Invalid solved board or move count.' }, 422);
        }

        if (raceNumber !== session.race.raceNumber || !session.race.playStartsAt) {
          return sendJson({ ok: false, errorCode: 'tampered_submission', message: 'Race has not started yet.' }, 422);
        }

        const nowMs = Date.now();
        const serverElapsedMs = nowMs - new Date(session.race.playStartsAt).getTime();
        const minMs = minSolveOverrideMs ?? minPlausibleMs(session.gridSize);
        if (serverElapsedMs < minMs) {
          return sendJson({ ok: false, errorCode: 'tampered_submission', message: 'Completion time rejected by server.' }, 422);
        }
        if (
          clientElapsedMs !== null &&
          (!Number.isFinite(clientElapsedMs) ||
            clientElapsedMs < minMs * 0.5 ||
            Math.abs(clientElapsedMs - serverElapsedMs) > 60_000)
        ) {
          return sendJson({ ok: false, errorCode: 'tampered_submission', message: 'Client timer failed server verification.' }, 422);
        }

        const totalTiles = session.gridSize * session.gridSize - 1;
        const pRace = session.race[myRole];
        pRace.tilesCorrect = totalTiles;
        pRace.moves = moves;
        pRace.hintsUsed = hintsUsed;
        pRace.finishedAt = new Date(nowMs).toISOString();
        pRace.elapsedMs = Math.round(serverElapsedMs);

        if (!session.race.winnerRole) {
          session.race.winnerRole = myRole;
          session.race.winReason = 'solved';
          session.race.finishedAt = new Date(nowMs).toISOString();
          session.race.winningTimeMs = Math.round(serverElapsedMs);
          if (myRole === 'host') session.hostWins += 1;
          else session.guestWins += 1;
          session.status = 'race_finished';
          session.hostWantsRematch = false;
          session.guestWantsRematch = false;
        }

        return sendJson({ ok: true, data: buildSnapshot(session, myRole, origin) });
      }

      if (action === 'request_rematch') {
        const session = sessionsById.get(String(payload.sessionId ?? ''));
        if (!session) {
          return sendJson({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
        }
        const myRole =
          session.hostDeviceId === deviceId
            ? 'host'
            : session.guestDeviceId === deviceId
            ? 'guest'
            : null;
        if (!myRole) {
          return sendJson({ ok: false, errorCode: 'session_full', message: 'Unauthorized.' }, 403);
        }

        if (session.status === 'ended' || session.opponentLeft) {
          return sendJson({ ok: true, data: buildSnapshot(session, myRole, origin) });
        }

        if (myRole === 'host') {
          session.hostWantsRematch = true;
          session.hostLastSeen = new Date().toISOString();
        } else {
          session.guestWantsRematch = true;
          session.guestLastSeen = new Date().toISOString();
        }

        if (session.hostWantsRematch && session.guestWantsRematch && session.status === 'race_finished') {
          const now = Date.now();
          session.race = makeFreshRace(
            session.race.raceNumber + 1,
            session.gridSize,
            new Date(now + 200).toISOString(),
            new Date(now + countdownMs).toISOString()
          );
          session.status = 'countdown';
          session.hostWantsRematch = false;
          session.guestWantsRematch = false;
        }

        return sendJson({ ok: true, data: buildSnapshot(session, myRole, origin) });
      }

      if (action === 'leave_session') {
        const session = sessionsById.get(String(payload.sessionId ?? ''));
        if (!session) return sendJson({ ok: true });
        const myRole =
          session.hostDeviceId === deviceId
            ? 'host'
            : session.guestDeviceId === deviceId
            ? 'guest'
            : null;
        if (!myRole) return sendJson({ ok: true });

        const mode = String(payload.mode ?? 'drop');
        if ((session.status === 'created' || session.status === 'waiting') && myRole === 'host') {
          session.status = 'cancelled';
          deletePhotoFile(session);
          return sendJson({ ok: true });
        }

        if (mode === 'exit' || session.status === 'race_finished') {
          session.status = 'ended';
          session.opponentLeft = true;
          session.hostWantsRematch = false;
          session.guestWantsRematch = false;
          deletePhotoFile(session);
          return sendJson({ ok: true });
        }

        if (myRole === 'host') session.hostLeftAt = new Date().toISOString();
        else session.guestLeftAt = new Date().toISOString();
        return sendJson({ ok: true });
      }

      if (action === 'report_session') {
        reports.push({
          sessionId: String(payload.sessionId ?? ''),
          deviceId,
          reason: String(payload.reason ?? 'other'),
          createdAt: new Date().toISOString(),
        });
        return sendJson({ ok: true, data: { reported: true } });
      }

      return sendJson({ ok: false, errorCode: 'server_error', message: `Unknown action: ${action}` }, 400);
    }

    // Static PWA dist/ serving with SPA fallback for `/play?code=123456`
    const safeRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    let filePath = path.join(DIST_DIR, safeRel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  const cleanup = () => {
    try {
      fs.rmSync(STORAGE_DIR, { recursive: true, force: true });
    } catch {}
  };

  return { server, cleanup, storageDir: STORAGE_DIR };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const portIdx = process.argv.indexOf('--port');
  const port = portIdx > -1 ? Number(process.argv[portIdx + 1]) || 4173 : 4173;
  const { server } = createLocalDuelServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`TileCraft local duel preview running at http://127.0.0.1:${port}`);
  });
}
