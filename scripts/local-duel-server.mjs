/**
 * Local Preview & E2E Duel Server for TileCraft Play Online.
 * Serves the production PWA `dist/` bundle (including `/play?code=XXXXXX` deep links)
 * AND implements the exact same authoritative `online-duel` API contract as the
 * Supabase Edge Function (`supabase/functions/online-duel/index.ts`), including:
 * - Unique 6-digit numeric codes (15-min unjoined expiry, 24-hour joined expiry)
 * - Server-side rate limiting (5 wrong tries per minute per device)
 * - 8 MB & image-MIME upload enforcement with real disk photo deletion on finish/cancel/expiry
 * - Authoritative server-side round timers, solved-board & move-count validation, tamper rejection
 * - 10-minute disconnect rejoin window and Opponent Left handling
 *
 * Usage: node scripts/local-duel-server.mjs [--port 4173] [--fast-countdown]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');
const STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tilecraft-duel-photos-'));

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const UNJOINED_TTL_MS = 15 * 60 * 1000;
const JOINED_TTL_MS = 24 * 60 * 60 * 1000;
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
    if (!existing || ['finished', 'cancelled', 'expired'].includes(existing.status)) {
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
  const countdownMs = options.fastCountdown ? 1200 : 3500;
  const intermissionMs = options.fastIntermission ? 1200 : 3000;
  const minSolveOverrideMs = options.minSolveOverrideMs ?? null;

  const sessionsById = new Map();
  const sessionsByCode = new Map();
  const failedAttemptsByDevice = new Map(); // deviceId -> number[] timestamps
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

  const buildSnapshot = (session, myRole, origin) => {
    const nowMs = Date.now();
    if (
      session.status === 'countdown' &&
      session.playStartsAt &&
      nowMs >= new Date(session.playStartsAt).getTime()
    ) {
      session.status = 'playing';
    }

    const makePlayer = (role) => {
      const roundsObj = session.rounds[role];
      const done3 = Boolean(roundsObj[3]?.completedAt);
      const done4 = Boolean(roundsObj[4]?.completedAt);
      const done5 = Boolean(roundsObj[5]?.completedAt);
      const finished = done3 && done4 && done5;
      const totalTimeMs = finished
        ? (roundsObj[3].elapsedMs ?? 0) +
          (roundsObj[4].elapsedMs ?? 0) +
          (roundsObj[5].elapsedMs ?? 0)
        : null;
      const currentRound = finished ? 'done' : done4 ? 5 : done3 ? 4 : 3;
      const joined = role === 'host' ? true : Boolean(session.guestDeviceId);
      const leftAt = role === 'host' ? session.hostLeftAt : session.guestLeftAt;
      return {
        role,
        name: role === 'host' ? session.hostName : session.guestName,
        joined,
        ready: joined && Boolean(session.photoFilePath),
        connected: joined && !leftAt,
        leftAt,
        currentRound,
        rounds: { 3: roundsObj[3], 4: roundsObj[4], 5: roundsObj[5] },
        totalTimeMs,
        finished,
      };
    };

    const photoUrl =
      session.photoFilePath && !session.photoDeletedAt && fs.existsSync(session.photoFilePath)
        ? `${origin}/api/duel-photo/${session.id}`
        : null;

    return {
      id: session.id,
      code: session.code,
      status: session.status,
      myRole,
      photoUrl,
      photoDeleted: Boolean(session.photoDeletedAt),
      seeds: session.seeds,
      countdownStartsAt: session.countdownStartsAt,
      playStartsAt: session.playStartsAt,
      expiresAt: session.expiresAt,
      finishedAt: session.finishedAt,
      winner: session.winner,
      opponentLeft: session.opponentLeft,
      rematchCode: session.rematchCode,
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

    // Serve temporary duel photo binary (404 once deleted!)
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

    // Authoritative Duel RPC Endpoint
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

      // Test helper action to force-expire a code during automated E2E verification
      if (action === '__test_force_expire' && options.allowTestHelpers) {
        const s = sessionsByCode.get(String(payload.code ?? ''));
        if (s) s.expiresAt = new Date(Date.now() - 5000).toISOString();
        return sendJson({ ok: true });
      }
      if (action === '__test_inspect' && options.allowTestHelpers) {
        const s = sessionsById.get(String(payload.sessionId ?? ''));
        return sendJson({
          ok: true,
          exists: Boolean(s),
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
        const now = Date.now();
        const session = {
          id,
          code,
          status: 'created',
          hostDeviceId: deviceId,
          hostName: cleanNickname(payload.nickname, 'Player 1'),
          hostLeftAt: null,
          guestDeviceId: null,
          guestName: 'Player 2',
          guestLeftAt: null,
          photoFilePath: null,
          photoMimeType: null,
          photoDeletedAt: null,
          seeds: { 3: randomSeed(), 4: randomSeed(), 5: randomSeed() },
          countdownStartsAt: null,
          playStartsAt: null,
          expiresAt: new Date(now + UNJOINED_TTL_MS).toISOString(),
          finishedAt: null,
          winner: null,
          opponentLeft: false,
          rematchCode: null,
          rounds: {
            host: { 3: null, 4: null, 5: null },
            guest: { 3: null, 4: null, 5: null },
          },
        };
        sessionsById.set(id, session);
        sessionsByCode.set(code, session);
        const prevId = typeof payload.previousSessionId === 'string' ? payload.previousSessionId : null;
        if (prevId && sessionsById.has(prevId)) {
          sessionsById.get(prevId).rematchCode = code;
        }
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
        const raw = String(payload.base64Data ?? '');
        const b64 = raw.includes(',') ? raw.split(',')[1] : raw;
        const buf = Buffer.from(b64, 'base64');
        if (buf.byteLength === 0 || buf.byteLength > MAX_PHOTO_BYTES) {
          return sendJson({ ok: false, errorCode: 'invalid_photo', message: 'Photo must be under 8 MB.' }, 400);
        }
        const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
        const filePath = path.join(STORAGE_DIR, `${session.id}.${ext}`);
        fs.writeFileSync(filePath, buf);
        session.photoFilePath = filePath;
        session.photoMimeType = mimeType;
        session.status = 'waiting';
        return sendJson({ ok: true, data: buildSnapshot(session, 'host', origin) });
      }

      if (action === 'join_session') {
        const code = String(payload.code ?? '').replace(/\D/g, '').slice(0, 6);
        const guestName = cleanNickname(payload.nickname, 'Player 2');

        const now = Date.now();
        const history = (failedAttemptsByDevice.get(deviceId) ?? []).filter((t) => now - t < 60_000);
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
          history.push(Date.now());
          failedAttemptsByDevice.set(deviceId, history);
        };

        const session = sessionsByCode.get(code);
        if (code.length !== 6 || !session) {
          recordFail();
          return sendJson({ ok: false, errorCode: 'code_not_found', message: 'Code not found. Check the 6 digits and try again.' }, 404);
        }

        if (session.status === 'finished') {
          recordFail();
          return sendJson({ ok: false, errorCode: 'session_finished', message: 'This game has already finished.' }, 410);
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

        // Rejoin within 10 minutes
        if (session.hostDeviceId === deviceId || session.guestDeviceId === deviceId) {
          const role = session.hostDeviceId === deviceId ? 'host' : 'guest';
          const leftAt = role === 'host' ? session.hostLeftAt : session.guestLeftAt;
          if (leftAt && now - new Date(leftAt).getTime() > REJOIN_WINDOW_MS) {
            return sendJson({ ok: false, errorCode: 'session_expired', message: 'The 10-minute rejoin window has passed.' }, 410);
          }
          if (role === 'host') session.hostLeftAt = null;
          else session.guestLeftAt = null;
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
        session.status = 'countdown';
        session.countdownStartsAt = new Date(now + 200).toISOString();
        session.playStartsAt = new Date(now + countdownMs).toISOString();
        session.expiresAt = new Date(now + JOINED_TTL_MS).toISOString();
        session.rounds.host[3] = {
          gridSize: 3,
          startedAt: session.playStartsAt,
          completedAt: null,
          elapsedMs: null,
          moves: null,
          hintsUsed: 0,
        };
        session.rounds.guest[3] = {
          gridSize: 3,
          startedAt: session.playStartsAt,
          completedAt: null,
          elapsedMs: null,
          moves: null,
          hintsUsed: 0,
        };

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
        if (
          session.status !== 'finished' &&
          session.status !== 'cancelled' &&
          Date.now() > new Date(session.expiresAt).getTime()
        ) {
          session.status = 'expired';
          deletePhotoFile(session);
        }
        return sendJson({ ok: true, data: buildSnapshot(session, myRole, origin) });
      }

      if (action === 'complete_round') {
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

        const gridSize = Number(payload.gridSize);
        const moves = Number(payload.moves);
        const hintsUsed = Math.max(0, Math.floor(Number(payload.hintsUsed ?? 0)));
        const clientElapsedMs =
          payload.clientElapsedMs != null ? Number(payload.clientElapsedMs) : null;

        if (![3, 4, 5].includes(gridSize) || !isSolvedBoard(payload.finalBoard, gridSize) || !Number.isInteger(moves) || moves < 1) {
          return sendJson({ ok: false, errorCode: 'tampered_submission', message: 'Invalid solved board or move count.' }, 422);
        }

        const round = session.rounds[myRole][gridSize];
        if (!round) {
          return sendJson({ ok: false, errorCode: 'tampered_submission', message: 'Round has not started yet.' }, 422);
        }
        if (round.completedAt) {
          return sendJson({ ok: true, data: buildSnapshot(session, myRole, origin) });
        }

        const nowMs = Date.now();
        const serverElapsedMs = nowMs - new Date(round.startedAt).getTime();
        const minMs = minSolveOverrideMs ?? minPlausibleMs(gridSize);
        if (serverElapsedMs < minMs) {
          return sendJson({ ok: false, errorCode: 'tampered_submission', message: 'Completion time rejected by server.' }, 422);
        }
        if (
          clientElapsedMs !== null &&
          (!Number.isFinite(clientElapsedMs) ||
            clientElapsedMs < minMs ||
            Math.abs(clientElapsedMs - serverElapsedMs) > Math.max(15000, serverElapsedMs * 0.5))
        ) {
          return sendJson({ ok: false, errorCode: 'tampered_submission', message: 'Submitted time did not match server clock.' }, 422);
        }

        round.completedAt = new Date(nowMs).toISOString();
        round.elapsedMs = serverElapsedMs;
        round.moves = moves;
        round.hintsUsed = hintsUsed;

        const nextGrid = gridSize === 3 ? 4 : gridSize === 4 ? 5 : null;
        if (nextGrid) {
          session.rounds[myRole][nextGrid] = {
            gridSize: nextGrid,
            startedAt: new Date(nowMs + intermissionMs).toISOString(),
            completedAt: null,
            elapsedMs: null,
            moves: null,
            hintsUsed: 0,
          };
        }

        const totalFor = (role) => {
          const rs = [session.rounds[role][3], session.rounds[role][4], session.rounds[role][5]];
          if (rs.some((r) => !r || !r.completedAt)) return null;
          return rs.reduce((a, r) => a + r.elapsedMs, 0);
        };
        const hostTotal = totalFor('host');
        const guestTotal = totalFor('guest');
        const otherLeftAt = myRole === 'host' ? session.guestLeftAt : session.hostLeftAt;
        const bothFinished = hostTotal !== null && guestTotal !== null;
        const finishedWithOpponentGone =
          ((myRole === 'host' && hostTotal !== null) || (myRole === 'guest' && guestTotal !== null)) &&
          Boolean(otherLeftAt);

        if (bothFinished || finishedWithOpponentGone) {
          session.status = 'finished';
          session.finishedAt = new Date().toISOString();
          session.opponentLeft = finishedWithOpponentGone && !bothFinished;
          if (bothFinished) {
            session.winner =
              hostTotal < guestTotal ? 'host' : guestTotal < hostTotal ? 'guest' : 'tie';
          } else {
            session.winner = myRole;
          }
          deletePhotoFile(session);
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

        if ((session.status === 'created' || session.status === 'waiting') && myRole === 'host') {
          session.status = 'cancelled';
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

// Run standalone if invoked directly
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const portIdx = process.argv.indexOf('--port');
  const port = portIdx > -1 ? Number(process.argv[portIdx + 1]) || 4173 : 4173;
  const { server } = createLocalDuelServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`TileCraft local duel preview running at http://127.0.0.1:${port}`);
  });
}
