/**
 * Local Preview Server & Strict RBAC Admin Backend for TileCraft (/admin).
 *
 * Serves the built Expo Web `dist/` bundle with SPA fallback for `/admin`,
 * plus a local `/api/admin/*` API mirroring migrations 008–010 and
 * `supabase/functions/admin-api/index.ts` so the Admin Dashboard can be run,
 * manually explored, and RBAC-tested locally WITHOUT touching production Supabase.
 *
 * Local preview credentials are configurable via env vars (defaults are local-only
 * demo accounts strictly for preview testing):
 *   LOCAL_OWNER_EMAIL       (default: owner@tilecraft.local)
 *   LOCAL_OWNER_PASSWORD    (default: OwnerPass123!)
 *   LOCAL_MOD_EMAIL         (default: mod@tilecraft.local)
 *   LOCAL_MOD_PASSWORD      (default: ModPass123!)
 *   LOCAL_PLAYER_EMAIL      (default: player@tilecraft.local)
 *   LOCAL_PLAYER_PASSWORD   (default: PlayerPass123!)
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
const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tilecraft-admin-uploads-'));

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

function makeSvgDataUrl(label, bg, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="${bg}"/><rect x="18" y="18" width="220" height="220" fill="none" stroke="${accent}" stroke-width="8"/><circle cx="128" cy="108" r="44" fill="${accent}"/><text x="128" y="204" text-anchor="middle" font-family="monospace" font-size="22" font-weight="bold" fill="#F4F3EF">${label}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

export function createLocalAdminServer(options = {}) {
  const ownerEmail = (process.env.LOCAL_OWNER_EMAIL || 'owner@tilecraft.local').toLowerCase();
  const ownerPassword = process.env.LOCAL_OWNER_PASSWORD || 'OwnerPass123!';
  const modEmail = (process.env.LOCAL_MOD_EMAIL || 'mod@tilecraft.local').toLowerCase();
  const modPassword = process.env.LOCAL_MOD_PASSWORD || 'ModPass123!';
  const playerEmail = (process.env.LOCAL_PLAYER_EMAIL || 'player@tilecraft.local').toLowerCase();
  const playerPassword = process.env.LOCAL_PLAYER_PASSWORD || 'PlayerPass123!';

  const now = Date.now();
  const isoAgo = (mins) => new Date(now - mins * 60_000).toISOString();

  // Simulated auth.users + public.admins
  const users = new Map([
    [
      '00000000-0000-4000-8000-000000000001',
      { id: '00000000-0000-4000-8000-000000000001', email: ownerEmail, password: ownerPassword },
    ],
    [
      '00000000-0000-4000-8000-000000000002',
      { id: '00000000-0000-4000-8000-000000000002', email: modEmail, password: modPassword },
    ],
    [
      '00000000-0000-4000-8000-000000000003',
      { id: '00000000-0000-4000-8000-000000000003', email: playerEmail, password: playerPassword },
    ],
    [
      '00000000-0000-4000-8000-000000000004',
      { id: '00000000-0000-4000-8000-000000000004', email: 'zara@example.com', password: 'demo' },
    ],
    [
      '00000000-0000-4000-8000-000000000005',
      { id: '00000000-0000-4000-8000-000000000005', email: 'tunde@example.com', password: 'demo' },
    ],
  ]);

  const admins = new Map([
    [
      '00000000-0000-4000-8000-000000000001',
      {
        userId: '00000000-0000-4000-8000-000000000001',
        email: ownerEmail,
        role: 'owner',
        createdAt: isoAgo(1440 * 14),
      },
    ],
    [
      '00000000-0000-4000-8000-000000000002',
      {
        userId: '00000000-0000-4000-8000-000000000002',
        email: modEmail,
        role: 'moderator',
        createdAt: isoAgo(1440 * 3),
      },
    ],
  ]);

  const tokens = new Map(); // bearerToken -> { userId, aal: 'aal1' | 'aal2' }
  const enrolledMfaUsers = new Set(['00000000-0000-4000-8000-000000000002']); // moderator pre-enrolled; owner starts enrollment
  const LOCAL_TOTP_CODE = '123456';
  const soloRuns = new Map(); // runId -> { id, userId, gridSize, startedAtMs, usedAt, stars, coinsAwarded }
  const soloWinLog = []; // { userId, lagosDate, coinsAwarded, runId }
  const dailyAttempts = new Map(); // `${date}:${playerId}` -> { gridSize, startedAtMs, completedAt }
  const feedbackLog = []; // { deviceId, createdAtMs }
  const duelReportLog = []; // { sessionId, deviceId, createdAtMs }
  const localOnlineDuels = new Map(); // sessionId -> local online duel session state
  const localBoardRequests = new Map(); // requestId -> { id, sessionId, requesterDeviceId, requesterName, status, createdAt, expiresAt, respondedAt }
  const localBoardListingEvents = []; // { deviceId, sessionId, createdAtMs }
  const localBoardBannedDevices = new Set(); // deviceId
  const localPushSubscriptions = new Map(); // deviceId -> { deviceId, endpoint, p256dh, auth, blockedTokens, createdAt, lastUsedAt }
  const localPushDeliveryLog = []; // { hostDeviceId, requestId, sessionId, createdAtMs }
  const localPushSentAudit = []; // test-only spy record (endpoint, status, payload)
  let boardRoomEnabled = true;
  let raceAlertsEnabled = true;
  const LOCAL_BOARD_LISTING_TTL_MS = 5 * 60 * 1000;
  const LOCAL_BOARD_REQUEST_TTL_MS = 60 * 1000;
  const LOCAL_BOARD_AUTO_HIDE_REPORTS = 3;
  const LOCAL_BOARD_MAX_LISTINGS_PER_HOUR = 5;
  const LOCAL_BOARD_MAX_REQUESTS_PER_HOUR = 10;
  const LOCAL_BOARD_MAX_PUSHES_PER_HOST_PER_HOUR = 10;
  const LOCAL_BOARD_MAX_LISTINGS_PER_HOUR_PER_NET = 15;
  const LOCAL_BOARD_MAX_REQUESTS_PER_HOUR_PER_NET = 30;
  const LOCAL_BOARD_MAX_REPORTS_PER_24H_PER_NET = 15;
  const LOCAL_CLEANUP_MIN_INTERVAL_MS = 60 * 1000;
  const LOCAL_DEVICE_ID_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
  let localLastCleanupAtMs = 0;

  // Ephemeral in-memory VAPID keypair for local preview / real Web Push testing (NEVER logged or written to git)
  let localVapidPromise = null;
  const getLocalVapid = async () => {
    if (options.vapid && options.vapid.publicKey && options.vapid.privateKey) {
      return {
        publicKey: options.vapid.publicKey,
        privateKey: options.vapid.privateKey,
        subject: options.vapid.subject || 'mailto:madebykubo@gmail.com',
      };
    }
    if (!localVapidPromise) {
      localVapidPromise = (async () => {
        const pair = await globalThis.crypto.subtle.generateKey(
          { name: 'ECDSA', namedCurve: 'P-256' },
          true,
          ['sign', 'verify']
        );
        const jwk = await globalThis.crypto.subtle.exportKey('jwk', pair.privateKey);
        const b64uDec = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
        const b64uEnc = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const pubRaw = Buffer.concat([Buffer.from([0x04]), b64uDec(jwk.x), b64uDec(jwk.y)]);
        return {
          publicKey: b64uEnc(pubRaw),
          privateKey: jwk.d,
          subject: 'mailto:madebykubo@gmail.com',
        };
      })();
    }
    return localVapidPromise;
  };

  const localSendWebPush = async (sub, payloadObj, ttlSeconds = 60, topic = '') => {
    const vapid = await getLocalVapid();
    const b64uDec = (s) => {
      const clean = String(s).trim().replace(/-/g, '+').replace(/_/g, '/');
      const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
      return new Uint8Array(Buffer.from(clean + pad, 'base64'));
    };
    const b64uEnc = (u8) =>
      Buffer.from(u8).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const cat = (...arrs) => new Uint8Array(Buffer.concat(arrs.map((a) => Buffer.from(a))));
    const hmac = async (k, d) =>
      new Uint8Array(crypto.createHmac('sha256', Buffer.from(k)).update(Buffer.from(d)).digest());
    const hkdf = async (salt, ikm, info, len) => {
      const prk = await hmac(salt, ikm);
      const t = await hmac(prk, cat(info, new Uint8Array([1])));
      return t.slice(0, len);
    };

    const pubBytes = b64uDec(vapid.publicKey);
    const signingKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      {
        kty: 'EC',
        crv: 'P-256',
        x: b64uEnc(pubBytes.slice(1, 33)),
        y: b64uEnc(pubBytes.slice(33, 65)),
        d: vapid.privateKey,
        ext: false,
      },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    );
    const origin = new URL(sub.endpoint).origin;
    const headerB64 = b64uEnc(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const payloadB64 = b64uEnc(
      Buffer.from(JSON.stringify({ aud: origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: vapid.subject }))
    );
    const unsigned = `${headerB64}.${payloadB64}`;
    const sigBuf = await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      Buffer.from(unsigned)
    );
    const authHeader = `vapid t=${unsigned}.${b64uEnc(new Uint8Array(sigBuf))}, k=${vapid.publicKey}`;

    const uaPublicBytes = b64uDec(sub.p256dh);
    const authSecret = b64uDec(sub.auth);
    const uaPublicKey = await globalThis.crypto.subtle.importKey(
      'raw',
      uaPublicBytes,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      []
    );
    const asKeyPair = await globalThis.crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );
    const asPublicRaw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', asKeyPair.publicKey));
    const ecdhSecret = new Uint8Array(
      await globalThis.crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256)
    );
    const ikm = await hkdf(
      authSecret,
      ecdhSecret,
      cat(Buffer.from('WebPush: info\0'), uaPublicBytes, asPublicRaw),
      32
    );
    const salt = new Uint8Array(crypto.randomBytes(16));
    const cek = await hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
    const aesKey = await globalThis.crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
    const padded = cat(Buffer.from(JSON.stringify(payloadObj), 'utf8'), new Uint8Array([0x02]));
    const ciphertext = new Uint8Array(
      await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, padded)
    );
    const rs = new Uint8Array(4);
    new DataView(rs.buffer).setUint32(0, 4096, false);
    const bodyBytes = cat(salt, rs, new Uint8Array([asPublicRaw.length]), asPublicRaw, ciphertext);

    const headers = {
      Authorization: authHeader,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttlSeconds),
      Urgency: 'high',
    };
    if (topic) headers.Topic = topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);

    const doFetch = options.pushFetch || globalThis.fetch;
    const res = await doFetch(sub.endpoint, {
      method: 'POST',
      headers,
      body: Buffer.from(bodyBytes),
    });
    return { ok: res.status >= 200 && res.status < 300, status: res.status };
  };

  const sendLocalHostJoinPush = async ({ session, requestId, requesterDeviceId, requesterName, expiresAt }) => {
    try {
      if (!raceAlertsEnabled) return;
      const hostDeviceId = session.host.deviceId;
      if (!hostDeviceId || hostDeviceId === requesterDeviceId) return;
      const nowMs = Date.now();
      if (
        !session.isPublicBoard ||
        session.boardHiddenAt ||
        session.status !== 'waiting' ||
        session.guest.deviceId ||
        !session.boardExpiresAt ||
        new Date(session.boardExpiresAt).getTime() <= nowMs ||
        new Date(session.expiresAt).getTime() <= nowMs ||
        localBoardBannedDevices.has(hostDeviceId)
      ) {
        return;
      }
      const sub = localPushSubscriptions.get(hostDeviceId);
      if (!sub) return;
      const reqTok = localComputeBlockToken(requesterDeviceId);
      if (Array.isArray(sub.blockedTokens) && sub.blockedTokens.includes(reqTok)) return;
      if (localPushDeliveryLog.some((l) => l.requestId === requestId)) return;
      const oneHourAgo = nowMs - 60 * 60 * 1000;
      const hostCount = localPushDeliveryLog.filter(
        (l) => l.hostDeviceId === hostDeviceId && l.createdAtMs >= oneHourAgo
      ).length;
      if (hostCount >= LOCAL_BOARD_MAX_PUSHES_PER_HOST_PER_HOUR) return;

      localPushDeliveryLog.push({
        hostDeviceId,
        requestId,
        sessionId: session.id,
        createdAtMs: nowMs,
      });

      const tag = `tc-board-${session.id.slice(0, 16)}`;
      const qs = new URLSearchParams({
        boardRequest: '1',
        sessionId: session.id,
        requestId,
        expiresAt,
      });
      const payloadObj = {
        title: 'TileCraft',
        body: `${requesterName} wants to race you`,
        sessionId: session.id,
        requestId,
        expiresAt,
        tag,
        url: `/?${qs.toString()}`,
      };
      const out = await localSendWebPush(sub, payloadObj, 60, tag);
      localPushSentAudit.push({
        hostDeviceId,
        sessionId: session.id,
        requestId,
        endpoint: sub.endpoint,
        status: out.status,
        payload: payloadObj,
      });
      if (out.status === 404 || out.status === 410) {
        localPushSubscriptions.delete(hostDeviceId);
      } else if (out.ok) {
        sub.lastUsedAt = new Date().toISOString();
      }
    } catch {
      // Never block or fail request_join when push delivery fails
    }
  };
  const LOCAL_BLOCKED_NICK_TERMS = [
    'fuck', 'shit', 'bitch', 'bastard', 'asshole', 'dick', 'cock', 'pussy', 'cunt',
    'whore', 'slut', 'faggot', 'fag', 'nigger', 'nigga', 'retard', 'rape', 'rapist',
    'nazi', 'hitler', 'porn', 'sex', 'nude', 'nudes', 'onlyfans', 'kys', 'killurself',
    'suicide', 'pedo', 'molest', 'scam', 'telegram', 'whatsapp',
  ];
  const localComputeBlockToken = (devId) =>
    `blk_${crypto.createHash('sha256').update(`tc-local-blk:${devId}`).digest('hex').slice(0, 16)}`;
  const localComputeNetHash = (req) => {
    const raw =
      req.headers['cf-connecting-ip'] ||
      req.headers['x-real-ip'] ||
      String(req.headers['x-forwarded-for'] || '').split(',')[0] ||
      '';
    const ip = String(raw).trim().toLowerCase();
    if (!ip || ip.length > 64) return null;
    return `net_${crypto.createHash('sha256').update(`tc-local-net:${ip}`).digest('hex').slice(0, 16)}`;
  };
  const localValidateBoardNickname = (raw, fallback) => {
    const input = typeof raw === 'string' ? raw : '';
    let stripped = input
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/(?:https?:\/\/|www\.)\S+/gi, ' ')
      .replace(/\b[a-z0-9-]{2,}\.(?:com|net|org|io|gg|me|app|co|xyz|tv|ly|ng|uk|us|ru|cn|link|shop|site|online)\b(?:\/\S*)?/gi, ' ')
      .replace(/@[a-z0-9._-]{2,}/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const norm = (s) =>
      s
        .toLowerCase()
        .replace(/0/g, 'o')
        .replace(/[1!|]/g, 'i')
        .replace(/3/g, 'e')
        .replace(/[4@]/g, 'a')
        .replace(/[5$]/g, 's')
        .replace(/7/g, 't')
        .replace(/[^a-z0-9\s]/g, '')
        .replace(/(.)\1{2,}/g, '$1');
    for (const txt of [norm(input), norm(stripped), norm(stripped).replace(/\s+/g, '')]) {
      if (!txt) continue;
      const words = txt.split(/\s+/).filter(Boolean);
      for (const term of LOCAL_BLOCKED_NICK_TERMS) {
        if (term.length <= 3 ? words.includes(term) : txt.includes(term)) {
          return { ok: false, reason: 'Please choose a friendly nickname without offensive words.' };
        }
      }
    }
    if (input.trim().length > 0 && stripped.length === 0) {
      return { ok: false, reason: 'Nicknames cannot be links or social handles.' };
    }
    stripped = stripped.slice(0, 18).trim();
    if (!stripped && fallback) stripped = fallback.slice(0, 18);
    if (stripped.length < 2) {
      return { ok: false, reason: 'Nickname must be at least 2 characters.' };
    }
    return { ok: true, nickname: stripped };
  };
  const cleanupLocalBoardState = (nowMs = Date.now()) => {
    const nowIso = new Date(nowMs).toISOString();
    for (const reqRow of localBoardRequests.values()) {
      if (reqRow.status === 'pending' && new Date(reqRow.expiresAt).getTime() <= nowMs) {
        reqRow.status = 'expired';
        reqRow.respondedAt = nowIso;
      }
    }
    for (const sess of localOnlineDuels.values()) {
      if (
        sess.isPublicBoard &&
        ((sess.boardExpiresAt && new Date(sess.boardExpiresAt).getTime() <= nowMs) ||
          sess.status !== 'waiting' ||
          sess.guest.deviceId)
      ) {
        sess.isPublicBoard = false;
      }
    }
  };
  const PUZZLE_THUMB_PATH_RE =
    /^(?:admin|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[A-Za-z0-9._-]+_thumb\.webp$/i;
  const ALLOWED_ANALYTICS_PROPS_BY_EVENT = {
    app_open: new Set(['first_open', 'install_mode']),
    puzzle_start: new Set(['size', 'source', 'sponsor_id']),
    puzzle_complete: new Set(['size', 'source', 'seconds', 'moves', 'coins_awarded', 'sponsor_id']),
    puzzle_abandon: new Set(['size', 'source', 'seconds']),
    duel_finished: new Set(['winner', 'sponsor_id']),
    coins_earned: new Set(['reason']),
    coins_spent: new Set(['reason']),
    sponsor_impression: new Set(['sponsor_id', 'placement']),
    sponsor_click: new Set(['sponsor_id', 'placement']),
    share_clicked: new Set(['type', 'sponsor_id']),
    photo_publish_started: new Set(),
    photo_published: new Set(),
    photo_reported: new Set(),
    duel_created: new Set(['sponsor_id']),
    duel_joined: new Set(['sponsor_id']),
    duel_abandoned: new Set(['sponsor_id']),
    install_prompt_shown: new Set(),
    install_completed: new Set(),
    board_listing_created: new Set(['grid_size', 'photo_source', 'sponsor_id']),
    board_join_requested: new Set(['grid_size', 'sponsor_id']),
    board_join_accepted: new Set(['grid_size', 'sponsor_id']),
    board_join_rejected: new Set(['grid_size', 'reason', 'sponsor_id']),
    board_listing_expired: new Set(['grid_size', 'sponsor_id']),
    push_prompt_shown: new Set(),
    push_permission_result: new Set(['result']),
    board_widget_tap: new Set(['screen']),
    recovery_code_created: new Set(),
    recovery_restore_success: new Set(),
    recovery_restore_fail: new Set(),
  };

  // =========================================================================
  // MIGRATION 026: RECOVERY CODES (LOCAL PREVIEW MIRROR — ZERO PLAINTEXT)
  // =========================================================================
  const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const RECOVERY_ALLOWED = new Set(RECOVERY_ALPHABET.split(''));
  const RECOVERY_PEPPER = crypto.randomBytes(32); // Ephemeral per-server-instance pepper
  const RECOVERY_MAX_FAILED = 5;
  const RECOVERY_LOCKOUT_MS = 15 * 60 * 1000;
  const RECOVERY_GENERIC_ERROR = 'Code not found or expired';

  const localRecoveryCodes = new Map(); // userId -> { userId, lookupHash, salt, verifierHash, createdAt, lastRestoredAt }
  const localRecoveryAttempts = []; // { ipHash, deviceId, succeeded, createdAtMs }
  const localPlayerSessions = new Map(); // token -> { userId, revoked }
  const localDuelHistory = new Map(); // userId -> DuelHistoryEntry[]

  const recoveryHmacHex = (msg) =>
    crypto.createHmac('sha256', RECOVERY_PEPPER).update(String(msg)).digest('hex');

  const recoveryTimingSafeEqualHex = (aHex, bHex) => {
    const a = Buffer.from(String(aHex || '').padEnd(64, '0').slice(0, 64), 'hex');
    const b = Buffer.from(String(bHex || '').padEnd(64, '0').slice(0, 64), 'hex');
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  };

  const generateLocalRecoveryCode = () => {
    const alphaLen = RECOVERY_ALPHABET.length; // 31
    const maxUnbiased = Math.floor(256 / alphaLen) * alphaLen; // 248
    let out = '';
    while (out.length < 12) {
      const bytes = crypto.randomBytes(24);
      for (let i = 0; i < bytes.length && out.length < 12; i++) {
        if (bytes[i] < maxUnbiased) {
          out += RECOVERY_ALPHABET[bytes[i] % alphaLen];
        }
      }
    }
    return out;
  };

  const formatLocalRecoveryCode = (norm) =>
    `${norm.slice(0, 4)}-${norm.slice(4, 8)}-${norm.slice(8, 12)}`;

  const normalizeLocalRecoveryCode = (raw) =>
    String(raw ?? '')
      .toUpperCase()
      .replace(/[\s-]+/g, '');

  const isValidLocalRecoveryCode = (norm) => {
    if (norm.length !== 12) return false;
    for (let i = 0; i < 12; i++) {
      if (!RECOVERY_ALLOWED.has(norm[i])) return false;
    }
    return true;
  };

  const computeLocalRecoveryIpHash = (req) => {
    const rawIp = String(
      req.headers['x-test-ip'] ||
        req.headers['cf-connecting-ip'] ||
        String(req.headers['x-forwarded-for'] || '').split(',')[0] ||
        req.socket?.remoteAddress ||
        '127.0.0.1'
    ).trim();
    return `net_${recoveryHmacHex(`ip:${rawIp}`).slice(0, 16)}`;
  };

  const ensureLocalPlayerSession = (req) => {
    // 1. Prefer Bearer auth token if present
    const authCtx = authenticate(req);
    if (authCtx?.user?.id) {
      return {
        ok: true,
        userId: authCtx.user.id,
        isAdmin: Boolean(authCtx.admin),
        revoked: false,
      };
    }

    // 2. Otherwise use X-Local-Player-Token (anonymous browser session)
    const rawTok = String(req.headers['x-local-player-token'] || '').trim();
    if (!rawTok || rawTok.length < 8) {
      return { ok: false, status: 401, error: 'Authentication required' };
    }
    const existing = localPlayerSessions.get(rawTok);
    if (existing) {
      if (existing.revoked) {
        return { ok: false, status: 401, revoked: true, error: 'Session no longer has access to this account.' };
      }
      return {
        ok: true,
        userId: existing.userId,
        isAdmin: admins.has(existing.userId),
        revoked: false,
      };
    }

    // Brand-new anonymous local browser session (fresh starter profile)
    const uid = crypto.randomUUID();
    const shortId = uid.replace(/-/g, '').slice(0, 6).toUpperCase();
    players.set(uid, {
      id: uid,
      username: `Player_${shortId}`,
      email: null,
      coins: 200,
      unlockedGridSizes: [3, 4],
      unlockedAllFrames: false,
      dailyStreak: 0,
      gamesPlayed: 0,
      duelWins: 0,
      duelLosses: 0,
      warningsCount: 0,
      uploadsMuted: false,
      banned: false,
      banReason: null,
      createdAt: new Date().toISOString(),
    });
    localPlayerSessions.set(rawTok, { userId: uid, revoked: false });
    return { ok: true, userId: uid, isAdmin: false, revoked: false };
  };

  const buildLocalPlayerSummary = (userId) => {
    const pl = players.get(userId);
    if (!pl) return null;
    const hist = (localDuelHistory.get(userId) || []).slice(0, 50);
    const pubs = pictures
      .filter((p) => p.authorId === userId && !p.deletedAt)
      .map((p) => ({
        id: p.id,
        title: p.title,
        category: p.category,
        gridSize: p.recommendedGridSize,
        coinPrice: p.coinPrice,
        authorName: p.authorName,
      }));
    const streakRow = dailyStreaks.get(userId);
    return {
      userId: pl.id,
      username: pl.username,
      coins: pl.coins,
      unlockedGridSizes: Array.isArray(pl.unlockedGridSizes) ? pl.unlockedGridSizes : [3, 4],
      unlockedAllFrames: Boolean(pl.unlockedAllFrames),
      dailyStreak: Math.max(Number(streakRow?.currentStreak ?? 0), Number(pl.dailyStreak ?? 0)),
      loginStreak: Number(pl.dailyStreak ?? 0),
      historyCount: hist.length,
      publishedCount: pubs.length,
      history: hist,
      publishedPuzzles: pubs,
    };
  };

  const transferLocalPlayerAccount = (oldUid, newUid) => {
    if (admins.has(oldUid) || admins.has(newUid)) {
      return { ok: false, error: 'Admin accounts cannot use recovery codes' };
    }
    const oldPl = players.get(oldUid);
    if (!oldPl) {
      return { ok: false, error: 'Source profile not found' };
    }
    if (oldUid === newUid) {
      const codeRow = localRecoveryCodes.get(oldUid);
      if (codeRow) codeRow.lastRestoredAt = new Date().toISOString();
      return { ok: true, sameAccount: true, restored: buildLocalPlayerSummary(newUid) };
    }

    const newPl = players.get(newUid) || {
      id: newUid,
      username: `Player_${newUid.slice(0, 6)}`,
      email: null,
      coins: 200,
      unlockedGridSizes: [3, 4],
      unlockedAllFrames: false,
      dailyStreak: 0,
      gamesPlayed: 0,
      duelWins: 0,
      duelLosses: 0,
      warningsCount: 0,
      uploadsMuted: false,
      banned: false,
      banReason: null,
      createdAt: new Date().toISOString(),
    };

    // Overwrite target profile with authoritative old state (NEVER add starter coins/streaks)
    players.set(newUid, {
      ...newPl,
      username: oldPl.username,
      coins: oldPl.coins,
      unlockedGridSizes: Array.isArray(oldPl.unlockedGridSizes)
        ? [...oldPl.unlockedGridSizes]
        : [3, 4],
      unlockedAllFrames: Boolean(oldPl.unlockedAllFrames),
      dailyStreak: oldPl.dailyStreak,
      gamesPlayed: oldPl.gamesPlayed,
      duelWins: oldPl.duelWins,
      duelLosses: oldPl.duelLosses,
      warningsCount: Math.max(oldPl.warningsCount || 0, newPl.warningsCount || 0),
      uploadsMuted: Boolean(oldPl.uploadsMuted || newPl.uploadsMuted),
      banned: Boolean(oldPl.banned || newPl.banned),
      banReason: oldPl.banReason || newPl.banReason,
      createdAt:
        new Date(oldPl.createdAt).getTime() <= new Date(newPl.createdAt).getTime()
          ? oldPl.createdAt
          : newPl.createdAt,
    });

    // 1. Coin transactions: move all old txs onto newUid (preserving today's puzzle_win cap & 5-win scaling!)
    const seenRefs = new Set(
      coinTransactions
        .filter((t) => t.userId === newUid && t.referenceId)
        .map((t) => `${t.txType}:${t.referenceId}`)
    );
    for (const tx of coinTransactions) {
      if (tx.userId === oldUid) {
        const key = tx.referenceId ? `${tx.txType}:${tx.referenceId}` : null;
        if (!key || !seenRefs.has(key)) {
          tx.userId = newUid;
          tx.username = oldPl.username;
          if (key) seenRefs.add(key);
        }
      }
    }

    // 2. Solo runs & solo daily win log (preserves 150/day cap & 5-win 50% scaling!)
    for (const run of soloRuns.values()) {
      if (run.userId === oldUid) run.userId = newUid;
    }
    for (const w of soloWinLog) {
      if (w.userId === oldUid) w.userId = newUid;
    }

    // 3. Published puzzles
    for (const pic of pictures) {
      if (pic.authorId === oldUid) pic.authorId = newUid;
    }

    // 4. Daily completions, streaks & attempts (never duplicate today's entry)
    const oldDates = new Set(
      dailyCompletions.filter((c) => c.playerId === oldUid).map((c) => c.dailyDate)
    );
    for (let i = dailyCompletions.length - 1; i >= 0; i--) {
      if (dailyCompletions[i].playerId === newUid && oldDates.has(dailyCompletions[i].dailyDate)) {
        dailyCompletions.splice(i, 1);
      }
    }
    for (const comp of dailyCompletions) {
      if (comp.playerId === oldUid) comp.playerId = newUid;
    }
    if (dailyStreaks.has(oldUid)) {
      dailyStreaks.set(newUid, { ...dailyStreaks.get(oldUid) });
      dailyStreaks.delete(oldUid);
    }
    for (const [k, att] of Array.from(dailyAttempts.entries())) {
      if (att.playerId === oldUid) {
        const newKey = `${att.dailyDate}:${newUid}`;
        dailyAttempts.set(newKey, { ...att, playerId: newUid });
        dailyAttempts.delete(k);
      }
    }

    // 5. Online duel history
    const oldHist = localDuelHistory.get(oldUid) || [];
    const newHist = localDuelHistory.get(newUid) || [];
    const mergedHistMap = new Map();
    for (const h of [...oldHist, ...newHist]) {
      if (!mergedHistMap.has(h.id)) mergedHistMap.set(h.id, h);
    }
    const mergedHist = Array.from(mergedHistMap.values())
      .sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime())
      .slice(0, 50);
    localDuelHistory.set(newUid, mergedHist);
    localDuelHistory.delete(oldUid);

    // 6. Move recovery code to newUid (code stays valid until player makes a new one)
    const oldCodeRow = localRecoveryCodes.get(oldUid);
    localRecoveryCodes.delete(oldUid);
    if (oldCodeRow) {
      localRecoveryCodes.set(newUid, {
        ...oldCodeRow,
        userId: newUid,
        lastRestoredAt: new Date().toISOString(),
      });
    }

    // 7. Remove old player record & immediately revoke all old session tokens
    players.delete(oldUid);
    for (const sess of localPlayerSessions.values()) {
      if (sess.userId === oldUid) {
        sess.revoked = true;
      }
    }
    for (const [tok, entry] of Array.from(tokens.entries())) {
      if (entry.userId === oldUid) {
        tokens.delete(tok);
      }
    }

    return { ok: true, sameAccount: false, restored: buildLocalPlayerSummary(newUid) };
  };

  const players = new Map([
    [
      '00000000-0000-4000-8000-000000000003',
      {
        id: '00000000-0000-4000-8000-000000000003',
        username: 'PixelRunner',
        email: playerEmail,
        coins: 285,
        dailyStreak: 4,
        gamesPlayed: 18,
        duelWins: 5,
        duelLosses: 3,
        warningsCount: 0,
        uploadsMuted: false,
        banned: false,
        banReason: null,
        createdAt: isoAgo(1440 * 7),
      },
    ],
    [
      '00000000-0000-4000-8000-000000000004',
      {
        id: '00000000-0000-4000-8000-000000000004',
        username: 'ZaraFrames',
        email: 'zara@example.com',
        coins: 540,
        dailyStreak: 7,
        gamesPlayed: 42,
        duelWins: 11,
        duelLosses: 4,
        warningsCount: 1,
        uploadsMuted: false,
        banned: false,
        banReason: null,
        createdAt: isoAgo(120),
      },
    ],
    [
      '00000000-0000-4000-8000-000000000005',
      {
        id: '00000000-0000-4000-8000-000000000005',
        username: 'SpeedTile99',
        email: 'tunde@example.com',
        coins: 120,
        dailyStreak: 1,
        gamesPlayed: 9,
        duelWins: 7,
        duelLosses: 0,
        warningsCount: 0,
        uploadsMuted: false,
        banned: false,
        banReason: null,
        createdAt: isoAgo(45),
      },
    ],
  ]);

  const warnings = [
    {
      id: crypto.randomUUID(),
      userId: '00000000-0000-4000-8000-000000000004',
      adminId: '00000000-0000-4000-8000-000000000001',
      reason: 'Missing photographer credit on first upload',
      createdAt: isoAgo(600),
    },
  ];

  const pictures = [
    {
      id: '10000000-0000-4000-8000-000000000001',
      authorId: '00000000-0000-4000-8000-000000000001',
      authorName: 'MadeByKubo',
      title: 'Neon Arcade Alley',
      category: 'Retro',
      tags: ['arcade', 'city', 'neon'],
      imageUrl: makeSvgDataUrl('ARCADE', '#1C2833', '#FF8A16'),
      thumbnailUrl: null,
      storagePath: 'admin/neon-arcade.svg',
      recommendedGridSize: 4,
      coinPrice: 0,
      downloadCount: 84,
      flagCount: 0,
      status: 'approved',
      moderationReason: null,
      creditName: 'MadeByKubo',
      creditLink: 'https://instagram.com/madebykubo',
      source: 'admin',
      rightsConfirmed: true,
      isFeatured: true,
      communityPickOrder: 1,
      sponsorId: '50000000-0000-4000-8000-000000000001',
      deletedAt: null,
      createdAt: isoAgo(1440 * 5),
    },
    {
      id: '10000000-0000-4000-8000-000000000002',
      authorId: '00000000-0000-4000-8000-000000000004',
      authorName: 'ZaraFrames',
      title: 'Golden Lagoon Sunset',
      category: 'Nature',
      tags: ['sunset', 'water'],
      imageUrl: makeSvgDataUrl('SUNSET', '#2E1E1B', '#F3B78E'),
      thumbnailUrl: null,
      storagePath: 'community/sunset.svg',
      recommendedGridSize: 3,
      coinPrice: 25,
      downloadCount: 31,
      flagCount: 2,
      status: 'pending',
      moderationReason: 'Awaiting moderator review',
      creditName: 'ZaraFrames',
      creditLink: 'https://instagram.com/zaraframes',
      source: 'community',
      rightsConfirmed: true,
      isFeatured: false,
      communityPickOrder: null,
      deletedAt: null,
      createdAt: isoAgo(35),
    },
    {
      id: '10000000-0000-4000-8000-000000000003',
      authorId: '00000000-0000-4000-8000-000000000003',
      authorName: 'PixelRunner',
      title: 'Ginger Tabby Portrait',
      category: 'Pets',
      tags: ['cat', 'portrait'],
      imageUrl: makeSvgDataUrl('TABBY', '#25262A', '#38A382'),
      thumbnailUrl: null,
      storagePath: 'community/tabby.svg',
      recommendedGridSize: 4,
      coinPrice: 0,
      downloadCount: 49,
      flagCount: 0,
      status: 'approved',
      moderationReason: null,
      creditName: 'PixelRunner',
      creditLink: null,
      source: 'community',
      rightsConfirmed: true,
      isFeatured: false,
      communityPickOrder: 2,
      deletedAt: null,
      createdAt: isoAgo(1440 * 2),
    },
    {
      id: '10000000-0000-4000-8000-000000000004',
      authorId: '00000000-0000-4000-8000-000000000003',
      authorName: 'PixelRunner',
      title: 'Hidden Moderation Photo',
      category: 'Art',
      tags: ['hidden'],
      imageUrl: makeSvgDataUrl('HIDDEN', '#25262A', '#D94343'),
      thumbnailUrl: null,
      storagePath: 'community/hidden.svg',
      recommendedGridSize: 3,
      coinPrice: 0,
      downloadCount: 0,
      flagCount: 3,
      status: 'hidden',
      moderationReason: 'Hidden by moderator',
      creditName: 'PixelRunner',
      creditLink: null,
      source: 'community',
      rightsConfirmed: true,
      isFeatured: false,
      communityPickOrder: null,
      deletedAt: null,
      createdAt: isoAgo(1440 * 2),
    },
    {
      id: '10000000-0000-4000-8000-000000000005',
      authorId: '00000000-0000-4000-8000-000000000003',
      authorName: 'PixelRunner',
      title: 'Removed Soft-Deleted Photo',
      category: 'Art',
      tags: ['removed'],
      imageUrl: makeSvgDataUrl('REMOVED', '#25262A', '#888888'),
      thumbnailUrl: null,
      storagePath: 'community/removed.svg',
      recommendedGridSize: 3,
      coinPrice: 0,
      downloadCount: 0,
      flagCount: 0,
      status: 'approved',
      moderationReason: null,
      creditName: 'PixelRunner',
      creditLink: null,
      source: 'community',
      rightsConfirmed: true,
      isFeatured: false,
      communityPickOrder: null,
      deletedAt: isoAgo(120),
      createdAt: isoAgo(1440 * 3),
    },
  ];

  const reports = [
    {
      id: '20000000-0000-4000-8000-000000000001',
      puzzleId: '10000000-0000-4000-8000-000000000002',
      reporterId: '00000000-0000-4000-8000-000000000003',
      reporterName: 'PixelRunner',
      reporterDeviceId: 'dev-alpha-01',
      reason: 'copyright',
      details: 'Looks similar to a stock wallpaper — please verify rights.',
      status: 'open',
      resolutionNote: null,
      resolvedBy: null,
      resolvedAt: null,
      createdAt: isoAgo(22),
    },
    {
      id: '20000000-0000-4000-8000-000000000002',
      puzzleId: '10000000-0000-4000-8000-000000000002',
      reporterId: '00000000-0000-4000-8000-000000000005',
      reporterName: 'SpeedTile99',
      reporterDeviceId: 'dev-beta-02',
      reason: 'spam',
      details: 'Duplicate upload.',
      status: 'open',
      resolutionNote: null,
      resolvedBy: null,
      resolvedAt: null,
      createdAt: isoAgo(14),
    },
  ];

  const duels = [
    {
      id: '30000000-0000-4000-8000-000000000001',
      code: '482910',
      gridSize: 3,
      status: 'playing',
      hostName: 'PixelRunner',
      hostUserId: '00000000-0000-4000-8000-000000000003',
      guestName: 'ZaraFrames',
      guestUserId: '00000000-0000-4000-8000-000000000004',
      hostWins: 1,
      guestWins: 1,
      winnerName: null,
      winningTimeMs: null,
      flaggedSuspicious: false,
      suspiciousReason: null,
      autoSuspicious: false,
      autoSuspiciousReason: null,
      createdAt: isoAgo(38),
      updatedAt: isoAgo(28),
    },
    {
      id: '30000000-0000-4000-8000-000000000002',
      code: '739104',
      gridSize: 4,
      status: 'ended',
      hostName: 'SpeedTile99',
      hostUserId: '00000000-0000-4000-8000-000000000005',
      guestName: 'PixelRunner',
      guestUserId: '00000000-0000-4000-8000-000000000003',
      hostWins: 2,
      guestWins: 0,
      winnerName: 'SpeedTile99',
      winningTimeMs: 1820,
      flaggedSuspicious: false,
      suspiciousReason: null,
      autoSuspicious: true,
      autoSuspiciousReason: 'Win time 1.82s below 10.0s threshold for 4×4',
      createdAt: isoAgo(95),
      updatedAt: isoAgo(90),
    },
  ];

  const coinTransactions = [
    {
      id: '40000000-0000-4000-8000-000000000001',
      userId: '00000000-0000-4000-8000-000000000003',
      username: 'PixelRunner',
      delta: 35,
      balanceAfter: 285,
      txType: 'puzzle_win',
      referenceId: 'run-3x3-001',
      note: null,
      isOutlier: false,
      outlierReason: null,
      createdAt: isoAgo(18),
    },
    {
      id: '40000000-0000-4000-8000-000000000002',
      userId: '00000000-0000-4000-8000-000000000005',
      username: 'SpeedTile99',
      delta: 185,
      balanceAfter: 305,
      txType: 'puzzle_win',
      referenceId: 'run-anomaly-99',
      note: null,
      isOutlier: true,
      outlierReason: 'Exceeded 150/day solo win cap & single win max (+80)',
      createdAt: isoAgo(52),
    },
  ];

  const sponsors = [
    {
      id: '50000000-0000-4000-8000-000000000001',
      name: 'Kubo Studio',
      logoUrl: 'https://tilecraft-five.vercel.app/icon-192.png',
      creditLink: 'https://madebykubo.vercel.app/',
      placement: 'featured_community_pick',
      startsAt: isoAgo(1440 * 3),
      endsAt: new Date(now + 14 * 86400_000).toISOString(),
      isActive: true,
      notes: 'Featured community picks spotlight',
      deletedAt: null,
      createdAt: isoAgo(1440 * 3),
    },
    {
      id: '50000000-0000-4000-8000-000000000002',
      name: 'Kubo Studio',
      logoUrl: 'https://tilecraft-five.vercel.app/icon-192.png',
      creditLink: 'https://madebykubo.vercel.app/',
      placement: 'sponsored_pack',
      startsAt: isoAgo(1440 * 3),
      endsAt: new Date(now + 14 * 86400_000).toISOString(),
      isActive: true,
      notes: 'Curated photo puzzle pack by Kubo Studio',
      deletedAt: null,
      createdAt: isoAgo(1440 * 3),
    },
    {
      id: '50000000-0000-4000-8000-000000000003',
      name: 'Kubo Studio',
      logoUrl: 'https://tilecraft-five.vercel.app/icon-192.png',
      creditLink: 'https://madebykubo.vercel.app/',
      placement: 'branded_race_room',
      startsAt: isoAgo(1440 * 3),
      endsAt: new Date(now + 14 * 86400_000).toISOString(),
      isActive: true,
      notes: 'Head-to-head photo races presented by Kubo Studio',
      deletedAt: null,
      createdAt: isoAgo(1440 * 3),
    },
    {
      id: '50000000-0000-4000-8000-000000000004',
      name: 'Quiet Canvas',
      logoUrl: null,
      creditLink: 'https://example.com',
      placement: 'sponsored_pack',
      startsAt: isoAgo(1440 * 2),
      endsAt: new Date(now + 14 * 86400_000).toISOString(),
      isActive: true,
      notes: 'Preview sponsor with no activity yet (for empty-state verification)',
      deletedAt: null,
      createdAt: isoAgo(1440 * 2),
    },
  ];

  // ---------------------------------------------------------------------------
  // Privacy-friendly analytics events store (mirrors 013_privacy_analytics.sql)
  // ---------------------------------------------------------------------------
  const ALLOWED_EVENT_NAMES = new Set([
    'app_open',
    'puzzle_start',
    'puzzle_complete',
    'puzzle_abandon',
    'photo_publish_started',
    'photo_published',
    'photo_reported',
    'duel_created',
    'duel_joined',
    'duel_finished',
    'duel_abandoned',
    'coins_earned',
    'coins_spent',
    'sponsor_impression',
    'sponsor_click',
    'share_clicked',
    'install_prompt_shown',
    'install_completed',
    'board_listing_created',
    'board_join_requested',
    'board_join_accepted',
    'board_join_rejected',
    'board_listing_expired',
    'push_prompt_shown',
    'push_permission_result',
    'board_widget_tap',
    'recovery_code_created',
    'recovery_restore_success',
    'recovery_restore_fail',
  ]);

  const utcDayIso = (daysAgo, hour = 12, minute = 0) => {
    const d = new Date(now - daysAgo * 86400_000);
    d.setUTCHours(hour, minute, 0, 0);
    return d.toISOString();
  };

  let nextAnalyticsEventId = 1;
  const analyticsEvents = [];
  const seedEvent = (deviceId, sessionId, name, props, createdAt) => {
    analyticsEvents.push({
      id: nextAnalyticsEventId++,
      device_id: deviceId,
      session_id: sessionId,
      name,
      props: props || {},
      created_at: createdAt,
    });
  };

  // Multi-day anonymous baseline cohorts (so D1/D7 return, charts & sponsor CTR work locally)
  // Cohort A (first seen 8 days ago): dev_c01 returned D1 & D7; dev_c02 returned D1 only; dev_c03 did not return
  seedEvent('dev_seed_cohort_01', 'sess_s01', 'app_open', { first_open: true, install_mode: 'browser' }, utcDayIso(8, 10));
  seedEvent('dev_seed_cohort_01', 'sess_s01', 'puzzle_start', { size: 3, source: 'quick' }, utcDayIso(8, 10, 2));
  seedEvent('dev_seed_cohort_01', 'sess_s01', 'puzzle_complete', { size: 3, source: 'quick', seconds: 34, moves: 28, coins_awarded: 20 }, utcDayIso(8, 10, 3));
  seedEvent('dev_seed_cohort_01', 'sess_s02', 'app_open', { first_open: false, install_mode: 'installed' }, utcDayIso(7, 11));
  seedEvent('dev_seed_cohort_01', 'sess_s02', 'puzzle_start', { size: 4, source: 'community' }, utcDayIso(7, 11, 5));
  seedEvent('dev_seed_cohort_01', 'sess_s02', 'puzzle_complete', { size: 4, source: 'community', seconds: 78, moves: 62, coins_awarded: 35 }, utcDayIso(7, 11, 7));
  seedEvent('dev_seed_cohort_01', 'sess_s03', 'app_open', { first_open: false, install_mode: 'installed' }, utcDayIso(1, 14));
  seedEvent('dev_seed_cohort_01', 'sess_s03', 'duel_created', {}, utcDayIso(1, 14, 10));
  seedEvent('dev_seed_cohort_01', 'sess_s03', 'duel_finished', { winner: true }, utcDayIso(1, 14, 15));

  seedEvent('dev_seed_cohort_02', 'sess_s04', 'app_open', { first_open: true, install_mode: 'browser' }, utcDayIso(8, 13));
  seedEvent('dev_seed_cohort_02', 'sess_s04', 'puzzle_start', { size: 3, source: 'quick' }, utcDayIso(8, 13, 4));
  seedEvent('dev_seed_cohort_02', 'sess_s04', 'puzzle_abandon', { size: 3, source: 'quick', seconds: 19 }, utcDayIso(8, 13, 5));
  seedEvent('dev_seed_cohort_02', 'sess_s05', 'app_open', { first_open: false, install_mode: 'browser' }, utcDayIso(7, 15));
  seedEvent('dev_seed_cohort_02', 'sess_s05', 'puzzle_start', { size: 3, source: 'quick' }, utcDayIso(7, 15, 2));
  seedEvent('dev_seed_cohort_02', 'sess_s05', 'puzzle_complete', { size: 3, source: 'quick', seconds: 41, moves: 31, coins_awarded: 20 }, utcDayIso(7, 15, 4));

  seedEvent('dev_seed_cohort_03', 'sess_s06', 'app_open', { first_open: true, install_mode: 'browser' }, utcDayIso(5, 9));
  seedEvent('dev_seed_cohort_03', 'sess_s06', 'puzzle_start', { size: 4, source: 'custom' }, utcDayIso(5, 9, 5));
  seedEvent('dev_seed_cohort_03', 'sess_s06', 'puzzle_complete', { size: 4, source: 'custom', seconds: 95, moves: 74, coins_awarded: 35 }, utcDayIso(5, 9, 8));
  seedEvent('dev_seed_cohort_03', 'sess_s06', 'sponsor_impression', { sponsor_id: '50000000-0000-4000-8000-000000000002', placement: 'pack' }, utcDayIso(5, 9, 10));

  // Cohort B (first seen 3 days ago, returned 2 days ago = D1 return)
  seedEvent('dev_seed_cohort_04', 'sess_s07', 'app_open', { first_open: true, install_mode: 'browser' }, utcDayIso(3, 16));
  seedEvent('dev_seed_cohort_04', 'sess_s07', 'puzzle_start', { size: 3, source: 'quick' }, utcDayIso(3, 16, 2));
  seedEvent('dev_seed_cohort_04', 'sess_s07', 'puzzle_complete', { size: 3, source: 'quick', seconds: 29, moves: 22, coins_awarded: 20 }, utcDayIso(3, 16, 3));
  seedEvent('dev_seed_cohort_04', 'sess_s07', 'sponsor_impression', { sponsor_id: '50000000-0000-4000-8000-000000000001', placement: 'featured' }, utcDayIso(3, 16, 4));
  seedEvent('dev_seed_cohort_04', 'sess_s07', 'sponsor_click', { sponsor_id: '50000000-0000-4000-8000-000000000001', placement: 'featured' }, utcDayIso(3, 16, 5));
  seedEvent('dev_seed_cohort_04', 'sess_s08', 'app_open', { first_open: false, install_mode: 'browser' }, utcDayIso(2, 17));
  seedEvent('dev_seed_cohort_04', 'sess_s08', 'duel_created', {}, utcDayIso(2, 17, 5));
  seedEvent('dev_seed_cohort_04', 'sess_s08', 'duel_joined', {}, utcDayIso(2, 17, 6));
  seedEvent('dev_seed_cohort_04', 'sess_s08', 'duel_finished', { winner: true }, utcDayIso(2, 17, 9));
  seedEvent('dev_seed_cohort_04', 'sess_s08', 'sponsor_impression', { sponsor_id: '50000000-0000-4000-8000-000000000003', placement: 'race_room' }, utcDayIso(2, 17, 6));

  // Yesterday cohort (first seen 1 day ago, returned today = D1 return)
  seedEvent('dev_seed_cohort_05', 'sess_s09', 'app_open', { first_open: true, install_mode: 'browser' }, utcDayIso(1, 18));
  seedEvent('dev_seed_cohort_05', 'sess_s09', 'puzzle_start', { size: 3, source: 'community' }, utcDayIso(1, 18, 2));
  seedEvent('dev_seed_cohort_05', 'sess_s09', 'puzzle_complete', { size: 3, source: 'community', seconds: 51, moves: 40, coins_awarded: 20 }, utcDayIso(1, 18, 4));
  seedEvent('dev_seed_cohort_05', 'sess_s09', 'sponsor_impression', { sponsor_id: '50000000-0000-4000-8000-000000000001', placement: 'featured' }, utcDayIso(1, 18, 5));
  seedEvent('dev_seed_cohort_05', 'sess_s09', 'sponsor_impression', { sponsor_id: '50000000-0000-4000-8000-000000000002', placement: 'pack' }, utcDayIso(1, 18, 6));
  seedEvent('dev_seed_cohort_05', 'sess_s09', 'sponsor_click', { sponsor_id: '50000000-0000-4000-8000-000000000002', placement: 'pack' }, utcDayIso(1, 18, 7));

  seedEvent('dev_seed_cohort_05', 'sess_s10', 'app_open', { first_open: false, install_mode: 'browser' }, isoAgo(30));
  seedEvent('dev_seed_cohort_05', 'sess_s10', 'puzzle_start', { size: 4, source: 'quick' }, isoAgo(28));
  seedEvent('dev_seed_cohort_05', 'sess_s10', 'puzzle_complete', { size: 4, source: 'quick', seconds: 64, moves: 51, coins_awarded: 35 }, isoAgo(25));
  seedEvent('dev_seed_cohort_05', 'sess_s10', 'sponsor_impression', { sponsor_id: '50000000-0000-4000-8000-000000000003', placement: 'race_room' }, isoAgo(22));
  // Option B: sponsor-attributed puzzle plays (starts 2 days ago so 'Tracked from' & pre-tracking 'Not tracked' both show cleanly)
  seedEvent('dev_seed_cohort_04', 'sess_s08', 'puzzle_start', { size: 4, source: 'community', sponsor_id: '50000000-0000-4000-8000-000000000002' }, utcDayIso(2, 18, 1));
  seedEvent('dev_seed_cohort_04', 'sess_s08', 'puzzle_complete', { size: 4, source: 'community', seconds: 68, moves: 52, coins_awarded: 35, sponsor_id: '50000000-0000-4000-8000-000000000002' }, utcDayIso(2, 18, 3));
  seedEvent('dev_seed_cohort_05', 'sess_s09', 'puzzle_start', { size: 3, source: 'community', sponsor_id: '50000000-0000-4000-8000-000000000001' }, utcDayIso(1, 19, 1));
  seedEvent('dev_seed_cohort_05', 'sess_s09', 'puzzle_complete', { size: 3, source: 'community', seconds: 32, moves: 24, coins_awarded: 20, sponsor_id: '50000000-0000-4000-8000-000000000001' }, utcDayIso(1, 19, 2));
  seedEvent('dev_seed_cohort_05', 'sess_s09', 'puzzle_start', { size: 4, source: 'community', sponsor_id: '50000000-0000-4000-8000-000000000002' }, utcDayIso(1, 19, 10));
  seedEvent('dev_seed_cohort_05', 'sess_s10', 'puzzle_start', { size: 3, source: 'daily', sponsor_id: '50000000-0000-4000-8000-000000000001' }, isoAgo(18));
  seedEvent('dev_seed_cohort_05', 'sess_s10', 'puzzle_complete', { size: 3, source: 'daily', seconds: 29, moves: 22, coins_awarded: 35, sponsor_id: '50000000-0000-4000-8000-000000000001' }, isoAgo(16));
  // Daily share card shares on today's Kubo-linked Daily Puzzle
  seedEvent('dev_seed_cohort_05', 'sess_s10', 'share_clicked', { type: 'daily' }, isoAgo(15));
  seedEvent('dev_seed_cohort_04', 'sess_s11', 'share_clicked', { type: 'daily' }, isoAgo(10));
  seedEvent('dev_seed_cohort_01', 'sess_s12', 'share_clicked', { type: 'daily' }, isoAgo(6));
  // Migration 020: sponsor-attributed community-photo duels & shares (starts 1 day ago)
  seedEvent('dev_seed_cohort_04', 'sess_s13', 'duel_created', { sponsor_id: '50000000-0000-4000-8000-000000000001' }, utcDayIso(1, 20, 1));
  seedEvent('dev_seed_cohort_05', 'sess_s14', 'duel_joined', { sponsor_id: '50000000-0000-4000-8000-000000000001' }, utcDayIso(1, 20, 2));
  seedEvent('dev_seed_cohort_04', 'sess_s13', 'duel_finished', { winner: true, sponsor_id: '50000000-0000-4000-8000-000000000001' }, utcDayIso(1, 20, 4));
  seedEvent('dev_seed_cohort_04', 'sess_s13', 'share_clicked', { type: 'duel_invite', sponsor_id: '50000000-0000-4000-8000-000000000001' }, utcDayIso(1, 20, 1));
  seedEvent('dev_seed_cohort_04', 'sess_s13', 'share_clicked', { type: 'result_card', sponsor_id: '50000000-0000-4000-8000-000000000001' }, utcDayIso(1, 20, 5));
  seedEvent('dev_seed_cohort_01', 'sess_s15', 'duel_created', { sponsor_id: '50000000-0000-4000-8000-000000000001' }, isoAgo(12));
  seedEvent('dev_seed_cohort_01', 'sess_s15', 'share_clicked', { type: 'duel_invite', sponsor_id: '50000000-0000-4000-8000-000000000001' }, isoAgo(11));
  seedEvent('dev_seed_cohort_02', 'sess_s16', 'duel_joined', { sponsor_id: '50000000-0000-4000-8000-000000000001' }, isoAgo(11));
  seedEvent('dev_seed_cohort_01', 'sess_s15', 'duel_finished', { winner: true, sponsor_id: '50000000-0000-4000-8000-000000000001' }, isoAgo(9));
  seedEvent('dev_seed_cohort_01', 'sess_s15', 'share_clicked', { type: 'result_card', sponsor_id: '50000000-0000-4000-8000-000000000001' }, isoAgo(8));

  const computeAnalyticsStats = (rawRange = '7d') => {
    const cleanRange = ['today', '7d', '30d', 'all'].includes(String(rawRange).toLowerCase())
      ? String(rawRange).toLowerCase()
      : '7d';
    const todayDate = new Date();
    const utcMidnightMs = Date.UTC(
      todayDate.getUTCFullYear(),
      todayDate.getUTCMonth(),
      todayDate.getUTCDate()
    );
    const sinceMs =
      cleanRange === 'today'
        ? utcMidnightMs
        : cleanRange === '7d'
        ? utcMidnightMs - 6 * 86400_000
        : cleanRange === '30d'
        ? utcMidnightMs - 29 * 86400_000
        : 0;

    const toUtcDay = (iso) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
    };
    const addUtcDays = (dayStr, delta) => {
      const [y, m, d] = dayStr.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
    };
    const todayStr = new Date(utcMidnightMs).toISOString().slice(0, 10);

    // First-seen map across ALL stored events
    const firstSeenTs = new Map();
    const firstSeenDay = new Map();
    const deviceDays = new Map();
    for (const ev of analyticsEvents) {
      const ts = new Date(ev.created_at).getTime();
      const day = toUtcDay(ev.created_at);
      if (!firstSeenTs.has(ev.device_id) || ts < firstSeenTs.get(ev.device_id)) {
        firstSeenTs.set(ev.device_id, ts);
        firstSeenDay.set(ev.device_id, day);
      }
      if (!deviceDays.has(ev.device_id)) deviceDays.set(ev.device_id, new Set());
      deviceDays.get(ev.device_id).add(day);
    }

    const inRange = analyticsEvents.filter((ev) => new Date(ev.created_at).getTime() >= sinceMs);
    const activeSet = new Set();
    let puzzlesStarted = 0;
    let puzzlesCompleted = 0;
    let puzzlesAbandoned = 0;
    let duelsCreated = 0;
    let duelsFinished = 0;
    let duelsAbandoned = 0;
    let boardListings = 0;
    let boardRequests = 0;
    let boardAccepted = 0;
    let boardRejected = 0;
    let boardExpired = 0;
    let pushPrompts = 0;
    let pushGranted = 0;
    let pushDenied = 0;
    let pushDismissed = 0;
    let widgetTaps = 0;
    let recoveryCodesCreated = 0;
    let recoveryRestoresSucceeded = 0;
    let recoveryRestoresFailed = 0;

    const perDay = new Map();
    const sponsorMap = new Map();

    for (const ev of inRange) {
      activeSet.add(ev.device_id);
      const day = toUtcDay(ev.created_at);
      if (!perDay.has(day)) {
        perDay.set(day, {
          day,
          activeSet: new Set(),
          newSet: new Set(),
          puzzlesStarted: 0,
          puzzlesCompleted: 0,
          duelsCreated: 0,
          duelsFinished: 0,
        });
      }
      const bucket = perDay.get(day);
      bucket.activeSet.add(ev.device_id);
      if (firstSeenDay.get(ev.device_id) === day) {
        bucket.newSet.add(ev.device_id);
      }

      if (ev.name === 'puzzle_start') {
        puzzlesStarted += 1;
        bucket.puzzlesStarted += 1;
      } else if (ev.name === 'puzzle_complete') {
        puzzlesCompleted += 1;
        bucket.puzzlesCompleted += 1;
      } else if (ev.name === 'puzzle_abandon') {
        puzzlesAbandoned += 1;
      } else if (ev.name === 'duel_created') {
        duelsCreated += 1;
        bucket.duelsCreated += 1;
      } else if (ev.name === 'duel_finished') {
        duelsFinished += 1;
        bucket.duelsFinished += 1;
      } else if (ev.name === 'duel_abandoned') {
        duelsAbandoned += 1;
      } else if (ev.name === 'board_listing_created') {
        boardListings += 1;
      } else if (ev.name === 'board_join_requested') {
        boardRequests += 1;
      } else if (ev.name === 'board_join_accepted') {
        boardAccepted += 1;
      } else if (ev.name === 'board_join_rejected') {
        boardRejected += 1;
      } else if (ev.name === 'board_listing_expired') {
        boardExpired += 1;
      } else if (ev.name === 'push_prompt_shown') {
        pushPrompts += 1;
      } else if (ev.name === 'push_permission_result') {
        if (ev.props?.result === 'granted') pushGranted += 1;
        else if (ev.props?.result === 'denied') pushDenied += 1;
        else if (ev.props?.result === 'dismissed') pushDismissed += 1;
      } else if (ev.name === 'board_widget_tap') {
        widgetTaps += 1;
      } else if (ev.name === 'recovery_code_created') {
        recoveryCodesCreated += 1;
      } else if (ev.name === 'recovery_restore_success') {
        recoveryRestoresSucceeded += 1;
      } else if (ev.name === 'recovery_restore_fail') {
        recoveryRestoresFailed += 1;
      } else if (ev.name === 'sponsor_impression' || ev.name === 'sponsor_click') {
        const sid = String(ev.props?.sponsor_id || 'unknown');
        const plc = String(ev.props?.placement || 'unknown');
        const key = `${sid}:${plc}`;
        if (!sponsorMap.has(key)) {
          const sp = sponsors.find((s) => s.id === sid);
          sponsorMap.set(key, {
            sponsorId: sid,
            sponsorName: sp ? sp.name : sid,
            placement: plc,
            impressions: 0,
            clicks: 0,
          });
        }
        const row = sponsorMap.get(key);
        if (ev.name === 'sponsor_impression') row.impressions += 1;
        else row.clicks += 1;
      }
    }

    let newDevices = 0;
    let day1Eligible = 0;
    let day1Returned = 0;
    let day7Eligible = 0;
    let day7Returned = 0;
    const d1Cutoff = addUtcDays(todayStr, -1);
    const d7Cutoff = addUtcDays(todayStr, -7);

    for (const [devId, ts] of firstSeenTs.entries()) {
      if (ts < sinceMs) continue;
      newDevices += 1;
      const fDay = firstSeenDay.get(devId);
      const days = deviceDays.get(devId);
      if (fDay <= d1Cutoff) {
        day1Eligible += 1;
        if (days.has(addUtcDays(fDay, 1))) day1Returned += 1;
      }
      if (fDay <= d7Cutoff) {
        day7Eligible += 1;
        if (days.has(addUtcDays(fDay, 7))) day7Returned += 1;
      }
    }

    const activeDevices = activeSet.size;
    const completionRate =
      puzzlesStarted > 0 ? Math.round((puzzlesCompleted * 1000) / puzzlesStarted) / 10 : 0;
    const avgPuzzlesPerActiveDevice =
      activeDevices > 0 ? Math.round((puzzlesCompleted * 100) / activeDevices) / 100 : 0;
    const day1ReturnRate =
      day1Eligible > 0 ? Math.round((day1Returned * 1000) / day1Eligible) / 10 : 0;
    const day7ReturnRate =
      day7Eligible > 0 ? Math.round((day7Returned * 1000) / day7Eligible) / 10 : 0;

    const dailySeries = Array.from(perDay.values())
      .sort((a, b) => a.day.localeCompare(b.day))
      .map((b) => ({
        day: b.day,
        activeDevices: b.activeSet.size,
        newDevices: b.newSet.size,
        puzzlesStarted: b.puzzlesStarted,
        puzzlesCompleted: b.puzzlesCompleted,
        duelsCreated: b.duelsCreated,
        duelsFinished: b.duelsFinished,
      }));

    const sponsorReport = Array.from(sponsorMap.values())
      .map((r) => ({
        ...r,
        ctr: r.impressions > 0 ? Math.round((r.clicks * 10000) / r.impressions) / 100 : 0,
      }))
      .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks);

    return {
      range: cleanRange,
      summary: {
        totalEvents: inRange.length,
        activeDevices,
        newDevices,
        puzzlesStarted,
        puzzlesCompleted,
        puzzlesAbandoned,
        completionRate,
        avgPuzzlesPerActiveDevice,
        day1ReturnRate,
        day1Eligible,
        day7ReturnRate,
        day7Eligible,
        duelsCreated,
        duelsFinished,
        duelsAbandoned,
      },
      boardRoomFunnel: {
        listings: boardListings,
        requests: boardRequests,
        accepted: boardAccepted,
        rejected: boardRejected,
        expired: boardExpired,
        acceptanceRate:
          boardRequests > 0 ? Math.round((boardAccepted * 1000) / boardRequests) / 10 : null,
      },
      raceAlertsFunnel: {
        promptsShown: pushPrompts,
        granted: pushGranted,
        denied: pushDenied,
        dismissed: pushDismissed,
        grantedRate:
          pushPrompts > 0 ? Math.round((pushGranted * 1000) / pushPrompts) / 10 : null,
        widgetTaps,
      },
      recoveryCodesFunnel: {
        codesCreated: recoveryCodesCreated,
        restoresSucceeded: recoveryRestoresSucceeded,
        restoresFailed: recoveryRestoresFailed,
      },
      dailySeries,
      sponsorReport,
    };
  };

  const announcements = [
    {
      id: '60000000-0000-4000-8000-000000000001',
      title: 'Weekend Photo Jam',
      message: 'Submit your favorite cityscape photos to Community Picks this weekend!',
      startsAt: isoAgo(180),
      endsAt: new Date(now + 3 * 86400_000).toISOString(),
      isEnabled: true,
      deletedAt: null,
      createdAt: isoAgo(180),
    },
  ];

  const auditLog = [
    {
      id: '70000000-0000-4000-8000-000000000001',
      adminId: '00000000-0000-4000-8000-000000000001',
      adminEmail: ownerEmail,
      action: 'picture.upload',
      targetType: 'puzzle',
      targetId: '10000000-0000-4000-8000-000000000001',
      details: { title: 'Neon Arcade Alley', source: 'admin', rightsConfirmed: true },
      createdAt: isoAgo(1440 * 5),
    },
  ];

  const writeAudit = (admin, action, targetType, targetId, details = {}) => {
    auditLog.unshift({
      id: crypto.randomUUID(),
      adminId: admin.userId,
      adminEmail: admin.email,
      action,
      targetType,
      targetId,
      details,
      createdAt: new Date().toISOString(),
    });
  };

  // ---------------------------------------------------------------------------
  // Daily Puzzle Server State (Africa/Lagos UTC+1, 14-day schedule, streaks, Top 20)
  // ---------------------------------------------------------------------------
  const LAGOS_OFFSET_MS = 60 * 60 * 1000;
  let dailyDayOffset = 0; // Local preview simulation offset for testing next-day / missed-day / streak-save
  const dailySchedule = new Map(); // 'YYYY-MM-DD' -> { puzzleId, gridSize, createdBy }
  const dailyCompletions = []; // { dailyDate, playerId, nickname, gridSize, elapsedSeconds, moves, stars, streakAfter, usedStreakSave, completedAt }
  const dailyStreaks = new Map(); // playerId -> { currentStreak, bestStreak, lastCompletedDate, lastStreakSaveDate }

  const getLagosDateForMs = (ms) => {
    const d = new Date(ms + LAGOS_OFFSET_MS);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  };
  const addDaysKey = (key, delta) => {
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  };
  const diffDaysKey = (a, b) => {
    const [y1, m1, d1] = a.split('-').map(Number);
    const [y2, m2, d2] = b.split('-').map(Number);
    return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86_400_000);
  };
  const getServerNowMs = () => Date.now() + dailyDayOffset * 86_400_000;
  const getTodayLagosKey = () => getLagosDateForMs(getServerNowMs());
  const getNextLagosMidnightIsoForNow = (ms) => {
    const tomorrow = addDaysKey(getLagosDateForMs(ms), 1);
    const [y, m, d] = tomorrow.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d) - LAGOS_OFFSET_MS).toISOString();
  };
  const hashStr = (s) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  };

  // Seed today's scheduled puzzle (3x3 Neon Arcade Alley) + leave tomorrow empty to prove auto-fallback!
  const initialTodayLagos = getTodayLagosKey();
  dailySchedule.set(initialTodayLagos, {
    puzzleId: '10000000-0000-4000-8000-000000000001',
    gridSize: 3,
    createdBy: '00000000-0000-4000-8000-000000000001',
  });

  // Seed realistic leaderboard solves for today
  const seedDailyBoardSolves = (dateKey) => {
    const entries = [
      { playerId: 'seed_u1', nickname: 'KuboAce', elapsedSeconds: 21, moves: 18, stars: 3 },
      { playerId: 'seed_u2', nickname: 'LagosTile', elapsedSeconds: 29, moves: 23, stars: 3 },
      { playerId: 'seed_u3', nickname: 'ZaraFrames', elapsedSeconds: 36, moves: 27, stars: 3 },
      { playerId: 'seed_u4', nickname: 'PixelRunner', elapsedSeconds: 47, moves: 31, stars: 3 },
      { playerId: 'seed_u5', nickname: 'ArcadeFox', elapsedSeconds: 62, moves: 41, stars: 2 },
    ];
    entries.forEach((e, i) => {
      dailyCompletions.push({
        dailyDate: dateKey,
        playerId: e.playerId,
        nickname: e.nickname,
        gridSize: 3,
        elapsedSeconds: e.elapsedSeconds,
        moves: e.moves,
        stars: e.stars,
        streakAfter: 4 - (i % 3),
        usedStreakSave: false,
        completedAt: isoAgo(40 - i * 5),
      });
    });
  };
  seedDailyBoardSolves(initialTodayLagos);

  const resolveDailyPuzzleForDate = (dateKey) => {
    const approved = pictures.filter((p) => !p.deletedAt && p.status === 'approved');
    const sched = dailySchedule.get(dateKey);
    if (sched) {
      const pic = approved.find((p) => p.id === sched.puzzleId);
      if (pic) {
        return {
          date: dateKey,
          puzzleId: pic.id,
          gridSize: sched.gridSize,
          title: pic.title,
          imageUrl: pic.imageUrl,
          thumbnailUrl: pic.thumbnailUrl || pic.imageUrl,
          authorName: pic.creditName || pic.authorName || 'Community',
          category: pic.category || 'Art',
          creditName: pic.creditName || null,
          creditLink: pic.creditLink || null,
          contentLabel: null,
          sponsorId: pic.sponsorId || null,
          isScheduled: true,
          isAutoFallback: false,
        };
      }
    }

    // Empty-schedule automatic fallback: deterministic approved picture + rotated size (3, 4, 5)
    const dayIdx = Math.max(0, diffDaysKey(dateKey, '2026-12-01'));
    const rotatedSize = [3, 4, 5][dayIdx % 3];
    if (approved.length > 0) {
      const sorted = [...approved].sort((a, b) => a.id.localeCompare(b.id));
      const pick = sorted[hashStr(`tilecraft-daily:${dateKey}`) % sorted.length];
      return {
        date: dateKey,
        puzzleId: pick.id,
        gridSize: rotatedSize,
        title: pick.title,
        imageUrl: pick.imageUrl,
        thumbnailUrl: pick.thumbnailUrl || pick.imageUrl,
        authorName: pick.creditName || pick.authorName || 'Community',
        category: pick.category || 'Art',
        creditName: pick.creditName || null,
        creditLink: pick.creditLink || null,
        contentLabel: null,
        sponsorId: pick.sponsorId || null,
        isScheduled: false,
        isAutoFallback: true,
      };
    }

    return {
      date: dateKey,
      puzzleId: null,
      gridSize: rotatedSize,
      title: null,
      imageUrl: null,
      thumbnailUrl: null,
      authorName: 'TileCraft',
      category: 'Arcade',
      sponsorId: null,
      isScheduled: false,
      isAutoFallback: true,
    };
  };

  const rankDailyEntries = (dateKey, playerId) => {
    const list = dailyCompletions
      .filter((c) => c.dailyDate === dateKey)
      .sort(
        (a, b) =>
          a.elapsedSeconds - b.elapsedSeconds ||
          a.moves - b.moves ||
          a.completedAt.localeCompare(b.completedAt)
      );
    const ranked = list.map((c, idx) => ({
      rank: idx + 1,
      nickname: c.nickname,
      elapsedSeconds: c.elapsedSeconds,
      moves: c.moves,
      stars: c.stars,
      isMe: Boolean(playerId && c.playerId === playerId),
      completedAt: c.completedAt,
      _playerId: c.playerId,
    }));
    const myEntry = ranked.find((r) => r.isMe) || null;
    const strip = ({ _playerId, ...rest }) => rest;
    return {
      date: dateKey,
      totalPlayers: ranked.length,
      entries: ranked.slice(0, 20).map(strip),
      myEntry: myEntry ? strip(myEntry) : null,
    };
  };

  const json = (res, status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Daily-Player-Id',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    });
    res.end(JSON.stringify(body));
  };

  const readJson = (req) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (chunk) => {
        total += chunk.length;
        if (total > 12 * 1024 * 1024) {
          reject(new Error('Payload too large'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (!raw) return resolve({});
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(new Error('Invalid JSON'));
        }
      });
      req.on('error', reject);
    });

  const authenticate = (req) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return null;
    const entry = tokens.get(token);
    if (!entry) return null;
    const user = users.get(entry.userId);
    if (!user) return null;
    const admin = admins.get(entry.userId) || null;
    return { token, user, admin, aal: entry.aal };
  };

  const buildLocalMfaPayload = (userId) => {
    const enrolled = enrolledMfaUsers.has(userId);
    return {
      mode: enrolled ? 'verify' : 'enroll',
      factorId: `totp-local-${userId}`,
      qrCodeUri: enrolled ? undefined : makeSvgDataUrl('TOTP QR', '#FFFFFF', '#FF8A16'),
      secret: enrolled ? undefined : 'JBSWY3DPEHPK3PXP',
      previewHint: `LOCAL PREVIEW MFA CODE: ${LOCAL_TOTP_CODE}`,
    };
  };

  const requireAdmin = (req, res) => {
    const ctx = authenticate(req);
    if (!ctx) {
      json(res, 401, { error: 'Authentication required' });
      return null;
    }
    if (!ctx.admin) {
      json(res, 403, { error: 'Forbidden: admin access required' });
      return null;
    }
    if (ctx.aal !== 'aal2') {
      json(res, 403, {
        ok: false,
        code: 'mfa_required',
        error: 'Forbidden: MFA verification (aal2) required for admin actions',
      });
      return null;
    }
    return ctx;
  };

  const requireOwner = (req, res) => {
    const ctx = requireAdmin(req, res);
    if (!ctx) return null;
    if (ctx.admin.role !== 'owner') {
      json(res, 403, { error: 'Forbidden: owner role required' });
      return null;
    }
    return ctx;
  };

  const enrichReport = (rep) => {
    const pic = pictures.find((p) => p.id === rep.puzzleId);
    const reportCountForPicture = reports.filter((r) => r.puzzleId === rep.puzzleId).length;
    return {
      ...rep,
      puzzleTitle: pic?.title ?? 'Deleted Puzzle',
      puzzleImageUrl: pic?.imageUrl ?? '',
      puzzleStatus: pic?.status ?? 'hidden',
      uploaderId: pic?.authorId ?? null,
      uploaderName: pic?.authorName ?? 'Unknown',
      reportCountForPicture,
    };
  };

  const enrichPlayer = (pl) => {
    const uploads = pictures.filter((p) => p.authorId === pl.id);
    const uploadIds = new Set(uploads.map((u) => u.id));
    const repCount = reports.filter((r) => uploadIds.has(r.puzzleId)).length;
    return {
      ...pl,
      uploadsCount: uploads.length,
      reportsAgainstCount: repCount,
    };
  };

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Daily-Player-Id, X-Local-Player-Token',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    // Serve uploaded preview photos from disk
    if (pathname.startsWith('/api/admin-uploads/')) {
      const safeFile = path.basename(pathname);
      const filePath = path.join(UPLOAD_DIR, safeFile);
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    // =========================================================================
    // PUBLIC PREVIEW ENDPOINTS (Sponsors, Daily Puzzle & Analytics INSERT-ONLY)
    // =========================================================================
    if (pathname === '/api/daily/today' && req.method === 'GET') {
      const playerId = String(req.headers['x-daily-player-id'] || 'anon_local');
      const nowMs = getServerNowMs();
      const todayKey = getLagosDateForMs(nowMs);
      const puzzle = resolveDailyPuzzleForDate(todayKey);
      const lb = rankDailyEntries(todayKey, playerId);
      const myComp = dailyCompletions.find(
        (c) => c.dailyDate === todayKey && c.playerId === playerId
      );
      const st = dailyStreaks.get(playerId) || {
        currentStreak: 0,
        bestStreak: 0,
        lastCompletedDate: null,
        lastStreakSaveDate: null,
      };
      const saveAvailable =
        !st.lastStreakSaveDate || diffDaysKey(todayKey, st.lastStreakSaveDate) >= 7;
      let displayStreak = 0;
      if (st.lastCompletedDate && st.currentStreak > 0) {
        const gap = diffDaysKey(todayKey, st.lastCompletedDate);
        if (gap === 0 || gap === 1 || (gap === 2 && saveAvailable)) {
          displayStreak = st.currentStreak;
        }
      }
      return json(res, 200, {
        date: todayKey,
        timezone: 'Africa/Lagos',
        serverNow: new Date(nowMs).toISOString(),
        nextMidnightIso: getNextLagosMidnightIsoForNow(nowMs),
        puzzle,
        totalSolvesToday: lb.totalPlayers,
        myCompletion: myComp
          ? {
              date: myComp.dailyDate,
              gridSize: myComp.gridSize,
              elapsedSeconds: myComp.elapsedSeconds,
              moves: myComp.moves,
              stars: myComp.stars,
              rank: lb.myEntry?.rank ?? 1,
              usedStreakSave: myComp.usedStreakSave,
              completedAt: myComp.completedAt,
            }
          : null,
        streak: {
          currentStreak: displayStreak,
          bestStreak: st.bestStreak,
          lastCompletedDate: st.lastCompletedDate,
          lastStreakSaveDate: st.lastStreakSaveDate,
          streakSaveAvailable: saveAvailable,
        },
      });
    }

    if (pathname === '/api/daily/start-attempt' && req.method === 'POST') {
      const playerId = String(req.headers['x-daily-player-id'] || 'anon_local');
      const nowMs = getServerNowMs();
      const todayKey = getLagosDateForMs(nowMs);
      const resolved = resolveDailyPuzzleForDate(todayKey);
      const attemptKey = `${todayKey}:${playerId}`;
      if (!dailyAttempts.has(attemptKey)) {
        dailyAttempts.set(attemptKey, {
          gridSize: resolved.gridSize,
          startedAtMs: Date.now(),
          completedAt: null,
        });
      }
      const attempt = dailyAttempts.get(attemptKey);
      return json(res, 200, {
        ok: true,
        date: todayKey,
        gridSize: attempt.gridSize,
        startedAt: new Date(attempt.startedAtMs).toISOString(),
      });
    }

    if (pathname === '/api/daily/complete' && req.method === 'POST') {
      try {
        const playerId = String(req.headers['x-daily-player-id'] || 'anon_local');
        const body = await readJson(req);
        const nowMs = getServerNowMs();
        const todayKey = getLagosDateForMs(nowMs);
        const resolved = resolveDailyPuzzleForDate(todayKey);
        const gridSize = resolved.gridSize;
        const requestedGridSize =
          body.gridSize !== undefined && body.gridSize !== null ? Number(body.gridSize) : null;

        // Audit F6: Reject mismatched client grid size
        if (requestedGridSize !== null && requestedGridSize !== gridSize) {
          return json(res, 200, {
            ok: false,
            rejectedReason: 'grid_size_mismatch',
            expectedGridSize: gridSize,
            streakBonusCoins: 0,
            usedStreakSave: false,
            rank: null,
          });
        }

        const moves = Math.floor(Number(body.moves) || 0);
        let stars = Math.max(1, Math.min(3, Math.floor(Number(body.stars) || 1)));
        const nickname =
          String(body.nickname || 'Player')
            .replace(/[^a-zA-Z0-9 _.-]/g, '')
            .trim()
            .slice(0, 24) || 'Player';

        const existing = dailyCompletions.find(
          (c) => c.dailyDate === todayKey && c.playerId === playerId
        );
        const defaultPlayer = players.get('00000000-0000-4000-8000-000000000003');
        if (existing) {
          const lb = rankDailyEntries(todayKey, playerId);
          const st = dailyStreaks.get(playerId) || {
            currentStreak: 1,
            bestStreak: 1,
            lastCompletedDate: todayKey,
            lastStreakSaveDate: null,
          };
          return json(res, 200, {
            ok: true,
            alreadyCompleted: true,
            baseCoinsAwarded: 0,
            streakBonusCoins: 0,
            totalCoinsAwarded: 0,
            newBalance: defaultPlayer ? defaultPlayer.coins : 200,
            usedStreakSave: existing.usedStreakSave,
            rank: lb.myEntry?.rank ?? 1,
            completion: {
              date: existing.dailyDate,
              gridSize: existing.gridSize,
              elapsedSeconds: existing.elapsedSeconds,
              moves: existing.moves,
              stars: existing.stars,
              rank: lb.myEntry?.rank ?? 1,
              usedStreakSave: existing.usedStreakSave,
              completedAt: existing.completedAt,
            },
            streak: {
              ...st,
              streakSaveAvailable:
                !st.lastStreakSaveDate || diffDaysKey(todayKey, st.lastStreakSaveDate) >= 7,
            },
          });
        }

        // Audit F6: Require server-started daily attempt & derive elapsed time on server
        const attempt = dailyAttempts.get(`${todayKey}:${playerId}`);
        if (!attempt) {
          return json(res, 200, {
            ok: false,
            rejectedReason: 'missing_attempt',
            streakBonusCoins: 0,
            usedStreakSave: false,
            rank: null,
          });
        }

        const elapsedSeconds = Math.max(0, Math.floor((Date.now() - attempt.startedAtMs) / 1000));
        const minSec = gridSize === 3 ? 8 : gridSize === 4 ? 20 : 45;
        const minMoves = gridSize === 3 ? 6 : gridSize === 4 ? 15 : 30;
        const parSec = gridSize === 3 ? 60 : gridSize === 4 ? 180 : 360;
        if (elapsedSeconds < minSec || moves < minMoves) {
          return json(res, 200, {
            ok: false,
            rejectedReason: 'implausible_time',
            elapsedSeconds,
            minSeconds: minSec,
            streakBonusCoins: 0,
            usedStreakSave: false,
            rank: null,
          });
        }
        if (elapsedSeconds > parSec && stars > 2) stars = 2;

        const prevSt = dailyStreaks.get(playerId) || {
          currentStreak: 0,
          bestStreak: 0,
          lastCompletedDate: null,
          lastStreakSaveDate: null,
        };
        const saveAvailable =
          !prevSt.lastStreakSaveDate || diffDaysKey(todayKey, prevSt.lastStreakSaveDate) >= 7;
        let nextStreak = 1;
        let usedStreakSave = false;
        let nextSaveDate = prevSt.lastStreakSaveDate;

        if (prevSt.lastCompletedDate && prevSt.currentStreak > 0) {
          const gap = diffDaysKey(todayKey, prevSt.lastCompletedDate);
          if (gap === 1) {
            nextStreak = prevSt.currentStreak + 1;
          } else if (gap === 2 && saveAvailable) {
            nextStreak = prevSt.currentStreak + 1;
            usedStreakSave = true;
            nextSaveDate = todayKey;
          } else {
            nextStreak = 1;
          }
        }
        const nextBest = Math.max(prevSt.bestStreak, nextStreak);
        const nextSt = {
          currentStreak: nextStreak,
          bestStreak: nextBest,
          lastCompletedDate: todayKey,
          lastStreakSaveDate: nextSaveDate,
        };
        dailyStreaks.set(playerId, nextSt);
        attempt.completedAt = new Date(nowMs).toISOString();

        const rec = {
          dailyDate: todayKey,
          playerId,
          nickname,
          gridSize,
          elapsedSeconds,
          moves,
          stars,
          streakAfter: nextStreak,
          usedStreakSave,
          completedAt: new Date(nowMs).toISOString(),
        };
        dailyCompletions.push(rec);
        const lb = rankDailyEntries(todayKey, playerId);

        // Atomic server-side base + streak coin credit under 150/day Africa/Lagos cap
        const baseCoins =
          (gridSize === 3 ? 15 : gridSize === 4 ? 30 : 60) +
          (stars >= 3 ? 20 : stars === 2 ? 10 : 0);
        const rawBonus = Math.min(50, nextStreak * 10);
        const userId = '00000000-0000-4000-8000-000000000003';
        const todaysSolo = soloWinLog.filter((w) => w.userId === userId && w.lagosDate === todayKey);
        const coinsToday = todaysSolo.reduce((s, w) => s + w.coinsAwarded, 0);
        const winsToday = todaysSolo.length;
        const remaining = Math.max(0, 150 - coinsToday);
        const scaledBase = winsToday < 5 ? baseCoins : Math.floor(baseCoins * 0.5);
        const baseAwarded = Math.min(remaining, Math.max(0, scaledBase));
        const bonusAwarded = Math.min(Math.max(0, remaining - baseAwarded), rawBonus);
        const totalAwarded = baseAwarded + bonusAwarded;

        let newBalance = defaultPlayer ? defaultPlayer.coins : 200;
        if (totalAwarded > 0) {
          newBalance += totalAwarded;
          if (defaultPlayer) defaultPlayer.coins = newBalance;
          if (baseAwarded > 0) {
            soloWinLog.push({ userId, lagosDate: todayKey, coinsAwarded: baseAwarded, runId: `daily:${todayKey}` });
          }
          if (bonusAwarded > 0) {
            soloWinLog.push({ userId, lagosDate: todayKey, coinsAwarded: bonusAwarded, runId: `daily_streak:${todayKey}` });
          }
        }

        return json(res, 200, {
          ok: true,
          alreadyCompleted: false,
          baseCoinsAwarded: baseAwarded,
          streakBonusCoins: bonusAwarded,
          totalCoinsAwarded: totalAwarded,
          newBalance,
          dailyCapReached: coinsToday + totalAwarded >= 150,
          wasAlreadyAtCap: remaining <= 0,
          coinsToday: coinsToday + totalAwarded,
          winsToday: winsToday + (baseAwarded > 0 ? 1 : 0),
          usedStreakSave,
          rank: lb.myEntry?.rank ?? 1,
          completion: {
            date: rec.dailyDate,
            gridSize: rec.gridSize,
            elapsedSeconds: rec.elapsedSeconds,
            moves: rec.moves,
            stars: rec.stars,
            rank: lb.myEntry?.rank ?? 1,
            usedStreakSave,
            completedAt: rec.completedAt,
          },
          streak: {
            ...nextSt,
            streakSaveAvailable:
              !nextSaveDate || diffDaysKey(todayKey, nextSaveDate) >= 7,
          },
        });
      } catch (err) {
        return json(res, 400, { error: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    if (pathname === '/api/daily/leaderboard' && req.method === 'GET') {
      const playerId = String(req.headers['x-daily-player-id'] || '');
      const dateKey = urlObj.searchParams.get('date') || getTodayLagosKey();
      return json(res, 200, rankDailyEntries(dateKey, playerId));
    }

    if (pathname === '/api/public/sponsors' && req.method === 'GET') {
      const nowMs = Date.now();
      const active = sponsors.filter((s) => {
        if (s.deletedAt || !s.isActive) return false;
        const startMs = new Date(s.startsAt).getTime();
        const endMs = s.endsAt ? new Date(s.endsAt).getTime() : Infinity;
        return startMs <= nowMs && nowMs <= endMs;
      });
      return json(res, 200, { sponsors: active });
    }

    if (pathname === '/api/public/puzzles' && req.method === 'GET') {
      const limit = Math.max(1, Math.min(100, Number(urlObj.searchParams.get('limit') || 48)));
      const visible = pictures
        .filter((p) => !p.deletedAt && p.status === 'approved')
        .slice(0, limit)
        .map((p) => ({
          id: p.id,
          authorId: p.authorId,
          authorName: p.authorName,
          title: p.title,
          category: p.category,
          imageUrl: p.imageUrl,
          thumbnailUrl: p.thumbnailUrl,
          storagePath: p.storagePath,
          recommendedGridSize: p.recommendedGridSize,
          coinPrice: p.coinPrice,
          downloadCount: p.downloadCount,
          flagCount: p.flagCount,
          moderationStatus: 'approved',
          creditName: p.creditName,
          creditLink: p.creditLink,
          isFeatured: p.isFeatured,
          communityPickOrder: p.communityPickOrder,
          sponsorId: p.sponsorId ?? null,
          contentLabel: null,
          copyrightFlagged: false,
          createdAt: p.createdAt,
          isOwned: true,
          isAuthor: false,
        }));
      return json(res, 200, { puzzles: visible });
    }

    // Local preview mirror of `supabase/functions/online-duel` (Migration 020 community photos + My photo)
    if (pathname === '/api/online-duel' && req.method === 'POST') {
      try {
        const body = await readJson(req);
        const action = String(body.action || '');
        const deviceId = String(body.deviceId || '').trim();
        const netHash = localComputeNetHash(req);
        const blockedTokenSet = new Set(
          Array.isArray(body.blockedTokens)
            ? body.blockedTokens.filter((t) => typeof t === 'string' && /^blk_[a-f0-9]{12,32}$/i.test(t)).slice(0, 200)
            : []
        );

        if (action === 'board_status') {
          return json(res, 200, { ok: true, data: { enabled: boardRoomEnabled, raceAlertsEnabled } });
        }

        if (!LOCAL_DEVICE_ID_RE.test(deviceId)) {
          return json(res, 400, { ok: false, errorCode: 'server_error', message: 'Missing or invalid device identifier' });
        }

        // Server-truth caller userId from verified Bearer or X-Local-Player-Token (never trust client-sent role/userId)
        const playerSess = ensureLocalPlayerSession(req);
        const callerUserId = playerSess.ok ? playerSess.userId : null;

        const isLocalCallerHost = (s) => {
          if (s.hostUserId) {
            return Boolean(callerUserId && callerUserId === s.hostUserId);
          }
          return s.host.deviceId === deviceId;
        };

        const isLocalCallerGuest = (s) => {
          if (s.guestUserId) {
            return Boolean(callerUserId && callerUserId === s.guestUserId);
          }
          return Boolean(s.guest.deviceId && s.guest.deviceId === deviceId);
        };

        const resolveLocalCallerRole = (s) => {
          if (isLocalCallerHost(s)) return 'host';
          if (isLocalCallerGuest(s)) return 'guest';
          return null;
        };

        cleanupLocalBoardState();

        const validateLocalCanPostBoard = (hostDevId, excludeSessionId) => {
          if (!boardRoomEnabled) {
            return {
              ok: false,
              status: 403,
              errorCode: 'board_disabled',
              message: 'The Board Room is currently turned off. You can still share a 6-digit friend code.',
            };
          }
          if (localBoardBannedDevices.has(hostDevId)) {
            return {
              ok: false,
              status: 403,
              errorCode: 'banned',
              message: 'This device is temporarily restricted from posting to the Board Room.',
            };
          }
          const nowMs = Date.now();
          for (const existing of localOnlineDuels.values()) {
            if (existing.id === excludeSessionId) continue;
            const matchesHost =
              existing.host.deviceId === hostDevId ||
              (callerUserId && existing.hostUserId && existing.hostUserId === callerUserId);
            if (
              matchesHost &&
              existing.isPublicBoard &&
              !existing.boardHiddenAt &&
              existing.status === 'waiting' &&
              !existing.guest.deviceId &&
              existing.boardExpiresAt &&
              new Date(existing.boardExpiresAt).getTime() > nowMs &&
              new Date(existing.expiresAt).getTime() > nowMs
            ) {
              const owned = isLocalCallerHost(existing);
              return {
                ok: false,
                status: 429,
                errorCode: 'rate_limited',
                message: 'You already have an open race in the Board Room. Finish or make it private before posting another.',
                ...(owned
                  ? { existingSessionId: existing.id, existingCode: existing.code }
                  : {}),
              };
            }
          }
          const hourAgo = nowMs - 60 * 60 * 1000;
          const recentListings = localBoardListingEvents.filter(
            (e) => e.deviceId === hostDevId && e.createdAtMs >= hourAgo
          ).length;
          if (recentListings >= LOCAL_BOARD_MAX_LISTINGS_PER_HOUR) {
            return {
              ok: false,
              status: 429,
              errorCode: 'rate_limited',
              message: `You can post up to ${LOCAL_BOARD_MAX_LISTINGS_PER_HOUR} Board Room races per hour. Try again later or share a private friend code.`,
            };
          }
          if (netHash) {
            const netListings = localBoardListingEvents.filter(
              (e) => e.netHash === netHash && e.createdAtMs >= hourAgo
            ).length;
            if (netListings >= LOCAL_BOARD_MAX_LISTINGS_PER_HOUR_PER_NET) {
              return {
                ok: false,
                status: 429,
                errorCode: 'rate_limited',
                message: 'Too many Board Room races posted from this network recently. Please try again later or share a private friend code.',
              };
            }
          }
          return { ok: true };
        };

        const buildLocalDuelSnapshot = (s, myRole) => {
          const totalTiles = s.gridSize * s.gridSize - 1;
          const hasPhoto = Boolean(s.photoDataUrl) || Boolean(s.communityPuzzleId);
          let resolvedUrl = s.photoDataUrl || null;
          let commTitle = null;
          let commSponsorId = null;
          if (s.communityPuzzleId) {
            // Even if hidden/deleted mid-duel, lookup by ID still serves the already-linked image so the race never crashes
            const pic = pictures.find((p) => p.id === s.communityPuzzleId);
            resolvedUrl = pic?.imageUrl || s.cachedCommunityUrl || null;
            commTitle = pic?.title || s.cachedCommunityTitle || null;
            commSponsorId = pic?.sponsorId || s.cachedCommunitySponsorId || null;
          }
          const makeP = (role) => {
            const p = role === 'host' ? s.host : s.guest;
            return {
              role,
              name: p.name,
              joined: p.joined,
              ready: p.joined && hasPhoto,
              connected: p.joined && !p.leftAt,
              leftAt: p.leftAt,
              lastSeenAt: p.lastSeenAt,
              tilesCorrect: p.tilesCorrect,
              moves: p.moves,
              hintsUsed: p.hintsUsed,
              finishedAt: p.finishedAt,
              elapsedMs: p.elapsedMs,
              wantsRematch: p.wantsRematch,
            };
          };
          const winnerRole = s.race.winnerRole;
          const loserTilesCorrect =
            winnerRole === 'host'
              ? s.guest.tilesCorrect
              : winnerRole === 'guest'
              ? s.host.tilesCorrect
              : null;
          const nowMs = Date.now();
          let boardRoomMeta = undefined;
          if (s.boardPostedAt || s.isPublicBoard) {
            const boardExpired =
              Boolean(s.boardExpiresAt) && new Date(s.boardExpiresAt).getTime() <= nowMs;
            const boardHidden = Boolean(s.boardHiddenAt);
            const isPublicNow =
              Boolean(s.isPublicBoard) &&
              !boardExpired &&
              !boardHidden &&
              s.status === 'waiting' &&
              !s.guest.deviceId;
            if (s.isPublicBoard && !isPublicNow) {
              s.isPublicBoard = false;
            }
            const pendingRequests = [];
            if (myRole === 'host' && s.status === 'waiting' && !s.guest.deviceId) {
              const allPending = Array.from(localBoardRequests.values())
                .filter(
                  (r) =>
                    r.sessionId === s.id &&
                    r.status === 'pending' &&
                    new Date(r.expiresAt).getTime() > nowMs
                )
                .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
              for (const r of allPending) {
                if (blockedTokenSet.has(localComputeBlockToken(r.requesterDeviceId))) continue;
                pendingRequests.push({
                  id: r.id,
                  nickname: r.requesterName,
                  createdAt: r.createdAt,
                  expiresAt: r.expiresAt,
                });
              }
            }
            boardRoomMeta = {
              isPublicBoard: isPublicNow,
              boardPostedAt: s.boardPostedAt || null,
              boardExpiresAt: s.boardExpiresAt || null,
              boardExpired,
              boardHidden,
              pendingRequests,
            };
          }
          return {
            id: s.id,
            code: s.code,
            status: s.status,
            myRole,
            gridSize: s.gridSize,
            photoUrl: resolvedUrl,
            photoDeleted: s.communityPuzzleId ? false : Boolean(s.photoDeleted),
            communityPuzzleId: s.communityPuzzleId || null,
            communityPuzzleTitle: commTitle,
            communitySponsorId: commSponsorId,
            expiresAt: s.expiresAt,
            opponentLeft: Boolean(s.opponentLeft),
            hostWins: s.hostWins,
            guestWins: s.guestWins,
            race: {
              raceNumber: s.race.raceNumber,
              gridSize: s.gridSize,
              totalTiles,
              seed: s.race.seed,
              countdownStartsAt: s.race.countdownStartsAt,
              playStartsAt: s.race.playStartsAt,
              finishedAt: s.race.finishedAt,
              winnerRole,
              winReason: s.race.winReason,
              winningTimeMs: s.race.winningTimeMs,
              loserTilesCorrect,
            },
            host: makeP('host'),
            guest: makeP('guest'),
            ...(boardRoomMeta ? { boardRoom: boardRoomMeta } : {}),
            serverNow: new Date().toISOString(),
          };
        };

        if (action === 'create_session') {
          const wantBoard = body.postToBoard === true;
          let nickname = String(body.nickname || 'Player 1').trim().slice(0, 24) || 'Player 1';
          if (wantBoard) {
            const nickCheck = localValidateBoardNickname(body.nickname, 'Player 1');
            if (!nickCheck.ok) {
              return json(res, 400, { ok: false, errorCode: 'invalid_nickname', message: nickCheck.reason });
            }
            nickname = nickCheck.nickname;
            const canPost = validateLocalCanPostBoard(deviceId);
            if (!canPost.ok) {
              return json(res, canPost.status, {
                ok: false,
                errorCode: canPost.errorCode,
                message: canPost.message,
                ...(canPost.existingSessionId ? { existingSessionId: canPost.existingSessionId } : {}),
                ...(canPost.existingCode ? { existingCode: canPost.existingCode } : {}),
              });
            }
          }
          if (body.gridSize !== undefined && body.gridSize !== null && ![3, 4, 5].includes(Number(body.gridSize))) {
            return json(res, 400, { ok: false, errorCode: 'invalid_photo', message: 'Grid size must be 3, 4, or 5.' });
          }
          const gridSize = [3, 4, 5].includes(Number(body.gridSize)) ? Number(body.gridSize) : 3;
          const rawCommId = typeof body.communityPuzzleId === 'string' ? body.communityPuzzleId.trim() : '';
          let commPic = null;
          if (rawCommId.length > 0) {
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawCommId)) {
              return json(res, 400, { ok: false, errorCode: 'invalid_photo', message: 'Invalid community photo identifier.' });
            }
            commPic = pictures.find((p) => p.id.toLowerCase() === rawCommId.toLowerCase()) || null;
            if (!commPic) {
              return json(res, 404, { ok: false, errorCode: 'invalid_photo', message: 'Community photo not found.' });
            }
            if (commPic.deletedAt || commPic.status !== 'approved' || !commPic.imageUrl) {
              return json(res, 400, {
                ok: false,
                errorCode: 'invalid_photo',
                message: 'This community photo is hidden, removed, or not approved for duels.',
              });
            }
          }
          const code = String(Math.floor(100000 + Math.random() * 900000));
          const id = crypto.randomUUID();
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          const postNow = Boolean(commPic && wantBoard);
          const session = {
            id,
            code,
            gridSize,
            status: commPic ? 'waiting' : 'created',
            hostUserId: callerUserId,
            guestUserId: null,
            communityPuzzleId: commPic ? commPic.id : null,
            cachedCommunityUrl: commPic ? commPic.imageUrl : null,
            cachedCommunityTitle: commPic ? commPic.title : null,
            cachedCommunitySponsorId: commPic ? (commPic.sponsorId || null) : null,
            photoDataUrl: null,
            photoDeleted: false,
            isPublicBoard: postNow,
            boardPostedAt: postNow ? nowIso : null,
            boardExpiresAt: postNow ? new Date(nowMs + LOCAL_BOARD_LISTING_TTL_MS).toISOString() : null,
            boardHiddenAt: null,
            boardHiddenReason: null,
            boardReportCount: 0,
            createdAt: nowIso,
            expiresAt: new Date(nowMs + 15 * 60_000).toISOString(),
            opponentLeft: false,
            hostWins: 0,
            guestWins: 0,
            host: {
              deviceId,
              name: nickname,
              joined: true,
              leftAt: null,
              lastSeenAt: nowIso,
              tilesCorrect: 0,
              moves: 0,
              hintsUsed: 0,
              finishedAt: null,
              elapsedMs: null,
              wantsRematch: false,
            },
            guest: {
              deviceId: null,
              name: 'Player 2',
              joined: false,
              leftAt: null,
              lastSeenAt: null,
              tilesCorrect: 0,
              moves: 0,
              hintsUsed: 0,
              finishedAt: null,
              elapsedMs: null,
              wantsRematch: false,
            },
            race: {
              raceNumber: 1,
              seed: Math.floor(10000 + Math.random() * 900000),
              countdownStartsAt: null,
              playStartsAt: null,
              finishedAt: null,
              winnerRole: null,
              winReason: null,
              winningTimeMs: null,
            },
          };
          localOnlineDuels.set(id, session);
          if (postNow) {
            localBoardListingEvents.push({ deviceId, sessionId: id, netHash, createdAtMs: nowMs });
          }
          return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(session, 'host') });
        }

        if (action === 'upload_photo') {
          const s = localOnlineDuels.get(String(body.sessionId || ''));
          if (!s || !isLocalCallerHost(s)) {
            return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'Session not found.' });
          }
          const mimeType = String(body.mimeType || 'image/jpeg').toLowerCase();
          if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
            return json(res, 400, { ok: false, errorCode: 'invalid_photo', message: 'Only JPEG, PNG, and WebP images are allowed.' });
          }
          const base64Data = String(body.base64Data || '');
          if (!base64Data) {
            return json(res, 400, { ok: false, errorCode: 'invalid_photo', message: 'Empty photo.' });
          }
          const wantBoard = body.postToBoard === true;
          if (wantBoard) {
            const canPost = validateLocalCanPostBoard(deviceId, s.id);
            if (!canPost.ok) {
              return json(res, canPost.status, {
                ok: false,
                errorCode: canPost.errorCode,
                message: canPost.message,
                ...(canPost.existingSessionId ? { existingSessionId: canPost.existingSessionId } : {}),
                ...(canPost.existingCode ? { existingCode: canPost.existingCode } : {}),
              });
            }
          }
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          s.photoDataUrl = base64Data.startsWith('data:') ? base64Data : `data:${mimeType};base64,${base64Data}`;
          s.status = 'waiting';
          s.host.lastSeenAt = nowIso;
          if (wantBoard) {
            s.isPublicBoard = true;
            s.boardPostedAt = nowIso;
            s.boardExpiresAt = new Date(nowMs + LOCAL_BOARD_LISTING_TTL_MS).toISOString();
            localBoardListingEvents.push({ deviceId, sessionId: s.id, netHash, createdAtMs: nowMs });
          }
          return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(s, 'host') });
        }

        if (action === 'open_by_code') {
          const code = String(body.code || '').replace(/\D/g, '').slice(0, 6);
          if (code.length !== 6) {
            return json(res, 200, { ok: true, data: { role: 'joiner', session: null } });
          }
          const matches = Array.from(localOnlineDuels.values())
            .filter((x) => x.code === code)
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
          const s = matches[0];
          if (!s) {
            return json(res, 200, { ok: true, data: { role: 'joiner', session: null } });
          }
          const nowMs = Date.now();
          const myRole = resolveLocalCallerRole(s);
          if (!myRole) {
            return json(res, 200, { ok: true, data: { role: 'joiner', session: null } });
          }
          if (
            ['ended', 'finished', 'cancelled', 'expired'].includes(s.status) ||
            nowMs > new Date(s.expiresAt).getTime()
          ) {
            if (!['ended', 'finished', 'cancelled', 'expired'].includes(s.status)) {
              s.status = 'expired';
              s.isPublicBoard = false;
            }
            return json(res, 200, { ok: true, data: { role: 'joiner', session: null } });
          }
          const me = myRole === 'host' ? s.host : s.guest;
          me.leftAt = null;
          me.lastSeenAt = new Date(nowMs).toISOString();
          return json(res, 200, {
            ok: true,
            data: { role: myRole, session: buildLocalDuelSnapshot(s, myRole) },
          });
        }

        if (action === 'get_my_open_race') {
          const nowMs = Date.now();
          const candidates = Array.from(localOnlineDuels.values())
            .filter((s) => ['waiting', 'countdown', 'playing'].includes(s.status) && isLocalCallerHost(s))
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
          for (const s of candidates) {
            if (nowMs > new Date(s.expiresAt).getTime()) {
              s.status = 'expired';
              s.isPublicBoard = false;
              continue;
            }
            return json(res, 200, { ok: true, data: { openRace: buildLocalDuelSnapshot(s, 'host') } });
          }
          return json(res, 200, { ok: true, data: { openRace: null } });
        }

        if (action === 'join_session') {
          const code = String(body.code || '').replace(/\D/g, '').slice(0, 6);
          const nickname = String(body.nickname || 'Player 2').trim().slice(0, 24) || 'Player 2';
          const s = Array.from(localOnlineDuels.values()).find((x) => x.code === code);
          if (!s) {
            return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'Code not found.' });
          }
          if (['ended', 'finished'].includes(s.status)) {
            return json(res, 410, { ok: false, errorCode: 'session_finished', message: 'This session has already finished.' });
          }
          if (['cancelled', 'expired'].includes(s.status) || Date.now() > new Date(s.expiresAt).getTime()) {
            s.status = s.status === 'cancelled' ? 'cancelled' : 'expired';
            s.isPublicBoard = false;
            return json(res, 410, { ok: false, errorCode: 'session_expired', message: 'This friend code has expired.' });
          }
          const existingRole = resolveLocalCallerRole(s);
          if (existingRole) {
            return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(s, existingRole) });
          }
          if (s.guest.deviceId) {
            return json(res, 409, { ok: false, errorCode: 'session_full', message: 'This session already has 2 players.' });
          }
          if (!s.photoDataUrl && !s.communityPuzzleId) {
            return json(res, 409, { ok: false, errorCode: 'code_not_found', message: 'Host is still preparing the photo.' });
          }
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          s.guest.deviceId = deviceId;
          s.guestUserId = callerUserId;
          s.guest.name = nickname;
          s.guest.joined = true;
          s.guest.lastSeenAt = nowIso;
          s.status = 'countdown';
          s.isPublicBoard = false;
          for (const r of localBoardRequests.values()) {
            if (r.sessionId === s.id && r.status === 'pending') {
              r.status = 'rejected';
              r.respondedAt = nowIso;
            }
          }
          s.race.countdownStartsAt = new Date(nowMs + 100).toISOString();
          s.race.playStartsAt = new Date(nowMs + 1600).toISOString();
          return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(s, 'guest') });
        }

        if (action === 'get_session' || action === 'get_state' || action === 'update_progress' || action === 'submit_finish' || action === 'leave_session' || action === 'request_rematch') {
          const s = localOnlineDuels.get(String(body.sessionId || ''));
          if (!s) {
            return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'Session not found.' });
          }
          const myRole = resolveLocalCallerRole(s);
          if (!myRole) {
            return json(res, 403, { ok: false, errorCode: 'server_error', message: 'Not a participant.' });
          }
          const nowMs = Date.now();
          const me = myRole === 'host' ? s.host : s.guest;
          me.lastSeenAt = new Date(nowMs).toISOString();

          if (s.status === 'countdown' && s.race.playStartsAt && nowMs >= new Date(s.race.playStartsAt).getTime()) {
            s.status = 'playing';
          }

          if (action === 'update_progress') {
            me.tilesCorrect = Number(body.tilesCorrect || 0);
            me.moves = Number(body.moves || 0);
            me.hintsUsed = Number(body.hintsUsed || 0);
          } else if (action === 'submit_finish') {
            const total = s.gridSize * s.gridSize;
            const fb = Array.isArray(body.finalBoard) ? body.finalBoard : [];
            const isCanon =
              fb.length === total &&
              fb[total - 1] === 0 &&
              fb.slice(0, total - 1).every((v, i) => v === i + 1);
            if (!isCanon) {
              return json(res, 422, { ok: false, errorCode: 'tampered_submission', message: 'Board is not solved.' });
            }
            const elapsedMs = Math.max(
              Number(body.clientElapsedMs || 0),
              s.race.playStartsAt ? Math.max(0, nowMs - new Date(s.race.playStartsAt).getTime()) : 0
            );
            me.tilesCorrect = total - 1;
            me.moves = Number(body.moves || 1);
            me.hintsUsed = Number(body.hintsUsed || 0);
            me.finishedAt = new Date(nowMs).toISOString();
            me.elapsedMs = elapsedMs;
            if (!s.race.winnerRole) {
              s.race.winnerRole = myRole;
              s.race.winReason = 'solved';
              s.race.winningTimeMs = elapsedMs;
              s.race.finishedAt = new Date(nowMs).toISOString();
              if (myRole === 'host') s.hostWins += 1;
              else s.guestWins += 1;
              s.status = 'race_finished';
            }
          } else if (action === 'leave_session') {
            me.leftAt = new Date(nowMs).toISOString();
            s.opponentLeft = true;
            s.isPublicBoard = false;
            s.status = s.status === 'created' || s.status === 'waiting' ? 'cancelled' : 'ended';
            for (const r of localBoardRequests.values()) {
              if (r.sessionId === s.id && r.status === 'pending') {
                r.status = 'cancelled';
                r.respondedAt = new Date(nowMs).toISOString();
              }
            }
            if (!s.communityPuzzleId) {
              s.photoDataUrl = null;
              s.photoDeleted = true;
            }
          } else if (action === 'request_rematch') {
            me.wantsRematch = true;
            if (s.host.wantsRematch && s.guest.wantsRematch) {
              s.host.wantsRematch = false;
              s.guest.wantsRematch = false;
              s.host.tilesCorrect = 0;
              s.guest.tilesCorrect = 0;
              s.host.moves = 0;
              s.guest.moves = 0;
              s.host.finishedAt = null;
              s.guest.finishedAt = null;
              s.race = {
                raceNumber: s.race.raceNumber + 1,
                seed: Math.floor(10000 + Math.random() * 900000),
                countdownStartsAt: new Date(nowMs + 100).toISOString(),
                playStartsAt: new Date(nowMs + 1600).toISOString(),
                finishedAt: null,
                winnerRole: null,
                winReason: null,
                winningTimeMs: null,
              };
              s.status = 'countdown';
            }
          }
          return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(s, myRole) });
        }

        // Local Board Room Actions (mirrors online-duel Edge Function)
        if (action === 'list_board') {
          if (!boardRoomEnabled) {
            return json(res, 200, {
              ok: true,
              data: { enabled: false, listings: [], serverNow: new Date().toISOString() },
            });
          }
          const nowMs = Date.now();
          const listings = [];
          for (const s of localOnlineDuels.values()) {
            if (!s.isPublicBoard || s.boardHiddenAt || s.status !== 'waiting' || s.guest.deviceId) continue;
            if (!s.boardExpiresAt || new Date(s.boardExpiresAt).getTime() <= nowMs) continue;
            if (new Date(s.expiresAt).getTime() <= nowMs) continue;
            if (s.host.deviceId === deviceId || isLocalCallerHost(s)) continue;
            if (localBoardBannedDevices.has(s.host.deviceId)) continue;
            if (blockedTokenSet.has(localComputeBlockToken(s.host.deviceId))) continue;
            let photoThumbUrl = s.photoDataUrl || null;
            let sponsorId = null;
            if (s.communityPuzzleId) {
              const pic = pictures.find((p) => p.id === s.communityPuzzleId);
              photoThumbUrl = pic?.thumbnailUrl || pic?.imageUrl || s.cachedCommunityUrl || null;
              sponsorId = pic?.sponsorId || s.cachedCommunitySponsorId || null;
            }
            if (!photoThumbUrl) continue;
            listings.push({
              sessionId: s.id,
              nickname: s.host.name,
              gridSize: s.gridSize,
              photoThumbUrl,
              sponsorId,
              postedAt: s.boardPostedAt,
              expiresAt: s.boardExpiresAt,
            });
          }
          listings.sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt)));
          return json(res, 200, {
            ok: true,
            data: { enabled: true, listings, serverNow: new Date(nowMs).toISOString() },
          });
        }

        if (action === 'make_private') {
          const s = localOnlineDuels.get(String(body.sessionId || ''));
          if (!s || !isLocalCallerHost(s)) {
            return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'Session not found.' });
          }
          s.isPublicBoard = false;
          const nowIso = new Date().toISOString();
          for (const r of localBoardRequests.values()) {
            if (r.sessionId === s.id && r.status === 'pending') {
              r.status = 'cancelled';
              r.respondedAt = nowIso;
            }
          }
          return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(s, 'host') });
        }

        if (action === 'relist_board') {
          const s = localOnlineDuels.get(String(body.sessionId || ''));
          if (!s || !isLocalCallerHost(s)) {
            return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'Session not found.' });
          }
          if (s.status !== 'waiting' || s.guest.deviceId) {
            return json(res, 409, { ok: false, errorCode: 'session_full', message: 'This race is no longer waiting.' });
          }
          if (s.boardHiddenAt) {
            return json(res, 403, { ok: false, errorCode: 'banned', message: 'This listing was hidden and cannot be posted again.' });
          }
          const nickCheck = localValidateBoardNickname(s.host.name, 'Player 1');
          if (!nickCheck.ok) {
            return json(res, 400, { ok: false, errorCode: 'invalid_nickname', message: nickCheck.reason });
          }
          const canPost = validateLocalCanPostBoard(deviceId, s.id);
          if (!canPost.ok) {
            return json(res, canPost.status, {
              ok: false,
              errorCode: canPost.errorCode,
              message: canPost.message,
              ...(canPost.existingSessionId ? { existingSessionId: canPost.existingSessionId } : {}),
              ...(canPost.existingCode ? { existingCode: canPost.existingCode } : {}),
            });
          }
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          s.isPublicBoard = true;
          s.boardPostedAt = nowIso;
          s.boardExpiresAt = new Date(nowMs + LOCAL_BOARD_LISTING_TTL_MS).toISOString();
          localBoardListingEvents.push({ deviceId, sessionId: s.id, netHash, createdAtMs: nowMs });
          return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(s, 'host') });
        }

        if (action === 'request_join') {
          if (!boardRoomEnabled) {
            return json(res, 403, { ok: false, errorCode: 'board_disabled', message: 'The Board Room is currently turned off.' });
          }
          if (localBoardBannedDevices.has(deviceId)) {
            return json(res, 403, { ok: false, errorCode: 'banned', message: 'This device is temporarily restricted from Board Room races.' });
          }
          const nickCheck = localValidateBoardNickname(body.nickname, 'Player 2');
          if (!nickCheck.ok) {
            return json(res, 400, { ok: false, errorCode: 'invalid_nickname', message: nickCheck.reason });
          }
          const sessionId = String(body.sessionId || '').trim();
          const s = localOnlineDuels.get(sessionId);
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();

          const activePending = Array.from(localBoardRequests.values()).some(
            (r) => r.requesterDeviceId === deviceId && r.status === 'pending' && new Date(r.expiresAt).getTime() > nowMs
          );
          if (activePending) {
            return json(res, 409, {
              ok: false,
              errorCode: 'request_already_exists',
              message: 'You already have a pending join request. Cancel it or wait for the host first.',
            });
          }

          const hourAgo = nowMs - 60 * 60 * 1000;
          const hourlyReqs = Array.from(localBoardRequests.values()).filter(
            (r) => r.requesterDeviceId === deviceId && new Date(r.createdAt).getTime() >= hourAgo
          ).length;
          if (hourlyReqs >= LOCAL_BOARD_MAX_REQUESTS_PER_HOUR) {
            return json(res, 429, {
              ok: false,
              errorCode: 'rate_limited',
              message: `You can send up to ${LOCAL_BOARD_MAX_REQUESTS_PER_HOUR} join requests per hour.`,
            });
          }
          if (netHash) {
            const netReqs = Array.from(localBoardRequests.values()).filter(
              (r) => r.netHash === netHash && new Date(r.createdAt).getTime() >= hourAgo
            ).length;
            if (netReqs >= LOCAL_BOARD_MAX_REQUESTS_PER_HOUR_PER_NET) {
              return json(res, 429, {
                ok: false,
                errorCode: 'rate_limited',
                message: 'Too many join requests from this network recently. Please try again soon.',
              });
            }
          }

          if (!s) {
            return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'This race is no longer available.' });
          }
          if (s.host.deviceId === deviceId || isLocalCallerHost(s)) {
            return json(res, 400, { ok: false, errorCode: 'session_full', message: 'You cannot join your own Board Room race.' });
          }
          if (
            !s.isPublicBoard ||
            s.boardHiddenAt ||
            s.status !== 'waiting' ||
            s.guest.deviceId ||
            !s.boardExpiresAt ||
            new Date(s.boardExpiresAt).getTime() <= nowMs ||
            localBoardBannedDevices.has(s.host.deviceId)
          ) {
            return json(res, 410, { ok: false, errorCode: 'session_expired', message: 'This Board Room listing is no longer open.' });
          }

          const priorBlocked = Array.from(localBoardRequests.values()).some(
            (r) =>
              r.sessionId === sessionId &&
              r.requesterDeviceId === deviceId &&
              (r.status === 'rejected' || r.status === 'expired')
          );
          if (priorBlocked) {
            return json(res, 403, {
              ok: false,
              errorCode: 'request_already_exists',
              message: 'You cannot request this race again after a rejection or timeout.',
            });
          }

          const ttlOverrideMs = Number(body._testRequestTtlMs || 0);
          const effectiveTtl = ttlOverrideMs > 0 && ttlOverrideMs <= LOCAL_BOARD_REQUEST_TTL_MS ? ttlOverrideMs : LOCAL_BOARD_REQUEST_TTL_MS;
          const reqId = crypto.randomUUID();
          const expiresAt = new Date(nowMs + effectiveTtl).toISOString();
          localBoardRequests.set(reqId, {
            id: reqId,
            sessionId,
            requesterDeviceId: deviceId,
            requesterName: nickCheck.nickname,
            netHash,
            status: 'pending',
            createdAt: nowIso,
            expiresAt,
            respondedAt: null,
          });
          await sendLocalHostJoinPush({
            session: s,
            requestId: reqId,
            requesterDeviceId: deviceId,
            requesterName: nickCheck.nickname,
            expiresAt,
          });
          const pic = s.communityPuzzleId ? pictures.find((p) => p.id === s.communityPuzzleId) : null;
          return json(res, 200, {
            ok: true,
            data: {
              request: {
                id: reqId,
                sessionId,
                hostNickname: s.host.name,
                gridSize: s.gridSize,
                sponsorId: pic?.sponsorId || s.cachedCommunitySponsorId || null,
                status: 'pending',
                expiresAt,
                serverNow: nowIso,
              },
            },
          });
        }

        if (action === 'get_join_request_status') {
          const reqRow = localBoardRequests.get(String(body.requestId || ''));
          if (!reqRow || reqRow.requesterDeviceId !== deviceId) {
            return json(res, 404, { ok: false, errorCode: 'request_not_found', message: 'Join request not found.' });
          }
          const nowIso = new Date().toISOString();
          if (reqRow.status === 'accepted') {
            const s = localOnlineDuels.get(reqRow.sessionId);
            if (s) {
              return json(res, 200, {
                ok: true,
                data: { status: 'accepted', session: buildLocalDuelSnapshot(s, 'guest'), serverNow: nowIso },
              });
            }
          }
          return json(res, 200, {
            ok: true,
            data: { status: reqRow.status, expiresAt: reqRow.expiresAt, serverNow: nowIso },
          });
        }

        if (action === 'cancel_join_request') {
          const reqRow = localBoardRequests.get(String(body.requestId || ''));
          if (reqRow && reqRow.requesterDeviceId === deviceId && reqRow.status === 'pending') {
            reqRow.status = 'cancelled';
            reqRow.respondedAt = new Date().toISOString();
          }
          return json(res, 200, { ok: true, data: { cancelled: true } });
        }

        if (action === 'respond_join_request') {
          const s = localOnlineDuels.get(String(body.sessionId || ''));
          const reqRow = localBoardRequests.get(String(body.requestId || ''));
          const decision = String(body.decision || '').toLowerCase();
          if (!s || !isLocalCallerHost(s)) {
            return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'Session not found.' });
          }
          if (!reqRow || reqRow.sessionId !== s.id) {
            return json(res, 404, { ok: false, errorCode: 'request_not_found', message: 'Join request not found.' });
          }
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          if (decision === 'reject') {
            if (reqRow.status === 'pending') {
              reqRow.status = 'rejected';
              reqRow.respondedAt = nowIso;
            }
            return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(s, 'host') });
          }
          if (decision !== 'accept') {
            return json(res, 400, { ok: false, errorCode: 'server_error', message: 'Decision must be accept or reject.' });
          }
          if (!boardRoomEnabled) {
            return json(res, 403, { ok: false, errorCode: 'board_disabled', message: 'The Board Room is currently turned off.' });
          }
          if (reqRow.status !== 'pending' || new Date(reqRow.expiresAt).getTime() <= nowMs) {
            reqRow.status = 'expired';
            reqRow.respondedAt = nowIso;
            return json(res, 410, { ok: false, errorCode: 'session_expired', message: 'That join request has expired.' });
          }
          if (s.status !== 'waiting' || s.guest.deviceId) {
            return json(res, 409, { ok: false, errorCode: 'session_full', message: 'This race already has 2 players.' });
          }
          s.guest.deviceId = reqRow.requesterDeviceId;
          s.guest.name = reqRow.requesterName;
          s.guest.joined = true;
          s.guest.lastSeenAt = nowIso;
          s.status = 'countdown';
          s.isPublicBoard = false;
          s.race.countdownStartsAt = new Date(nowMs + 100).toISOString();
          s.race.playStartsAt = new Date(nowMs + 1600).toISOString();
          reqRow.status = 'accepted';
          reqRow.respondedAt = nowIso;
          for (const other of localBoardRequests.values()) {
            if (other.sessionId === s.id && other.id !== reqRow.id && other.status === 'pending') {
              other.status = 'rejected';
              other.respondedAt = nowIso;
            }
          }
          return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(s, 'host') });
        }

        if (action === 'report_board_listing') {
          const sessionId = String(body.sessionId || '').trim();
          const s = localOnlineDuels.get(sessionId);
          if (!s || !s.boardPostedAt) {
            return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'Board Room listing not found.' });
          }
          if (s.host.deviceId === deviceId || isLocalCallerHost(s)) {
            return json(res, 400, { ok: false, errorCode: 'server_error', message: 'You cannot report your own Board Room listing.' });
          }
          const dup = duelReportLog.some((r) => r.sessionId === sessionId && r.deviceId === deviceId);
          if (dup) {
            return json(res, 409, { ok: false, errorCode: 'rate_limited', message: 'You have already reported this listing.' });
          }
          if (netHash) {
            const dupNet = duelReportLog.some((r) => r.sessionId === sessionId && r.netHash === netHash);
            if (dupNet) {
              return json(res, 409, { ok: false, errorCode: 'rate_limited', message: 'This listing has already been reported from your network.' });
            }
          }
          const since24h = Date.now() - 24 * 60 * 60 * 1000;
          const recentCount = duelReportLog.filter((r) => r.deviceId === deviceId && r.createdAtMs >= since24h).length;
          if (recentCount >= 5) {
            return json(res, 429, { ok: false, errorCode: 'rate_limited', message: 'Daily report limit reached (5 per 24 hours).' });
          }
          if (netHash) {
            const netDaily = duelReportLog.filter((r) => r.netHash === netHash && r.createdAtMs >= since24h).length;
            if (netDaily >= LOCAL_BOARD_MAX_REPORTS_PER_24H_PER_NET) {
              return json(res, 429, { ok: false, errorCode: 'rate_limited', message: 'Too many reports submitted from this network in the last 24 hours.' });
            }
          }
          duelReportLog.push({ sessionId, deviceId, netHash, createdAtMs: Date.now() });
          s.boardReportCount = (s.boardReportCount || 0) + 1;
          const autoHidden = s.boardReportCount >= LOCAL_BOARD_AUTO_HIDE_REPORTS;
          if (autoHidden) {
            const nowIso = new Date().toISOString();
            s.isPublicBoard = false;
            s.boardHiddenAt = nowIso;
            s.boardHiddenReason = `Auto-hidden after ${s.boardReportCount} player reports`;
            for (const r of localBoardRequests.values()) {
              if (r.sessionId === s.id && r.status === 'pending') {
                r.status = 'rejected';
                r.respondedAt = nowIso;
              }
            }
          }
          return json(res, 200, { ok: true, data: { reported: true, autoHidden } });
        }

        if (action === 'get_block_token') {
          const sessionId = String(body.sessionId || '').trim();
          const requestId = String(body.requestId || '').trim();
          let targetDev = null;
          if (requestId) {
            const reqRow = localBoardRequests.get(requestId);
            const s = reqRow ? localOnlineDuels.get(reqRow.sessionId) : null;
            if (reqRow && s && s.host.deviceId === deviceId) {
              targetDev = reqRow.requesterDeviceId;
            }
          } else if (sessionId) {
            const s = localOnlineDuels.get(sessionId);
            if (s && s.boardPostedAt && s.host.deviceId !== deviceId) {
              targetDev = s.host.deviceId;
            }
          }
          if (!targetDev) {
            return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'Target not found.' });
          }
          return json(res, 200, { ok: true, data: { blockToken: localComputeBlockToken(targetDev) } });
        }

        if (action === 'push_status') {
          const vapid = await getLocalVapid();
          return json(res, 200, {
            ok: true,
            data: {
              raceAlertsEnabled,
              vapidPublicKey: raceAlertsEnabled ? vapid.publicKey : null,
              subscribed: localPushSubscriptions.has(deviceId),
            },
          });
        }

        if (action === 'save_push_subscription') {
          if (!raceAlertsEnabled) {
            return json(res, 403, {
              ok: false,
              errorCode: 'board_disabled',
              message: 'Race alerts are currently turned off.',
            });
          }
          const endpoint = String(body.endpoint || '').trim();
          const p256dh = String(body.p256dh || '').trim();
          const auth = String(body.auth || '').trim();
          if (
            endpoint.length < 16 ||
            endpoint.length > 2048 ||
            !/^https?:\/\//i.test(endpoint) ||
            p256dh.length < 16 ||
            p256dh.length > 256 ||
            auth.length < 8 ||
            auth.length > 128
          ) {
            return json(res, 400, {
              ok: false,
              errorCode: 'server_error',
              message: 'Invalid push subscription payload.',
            });
          }
          const nowIso = new Date().toISOString();
          const prev = localPushSubscriptions.get(deviceId);
          localPushSubscriptions.set(deviceId, {
            deviceId,
            endpoint,
            p256dh,
            auth,
            blockedTokens: Array.from(blockedTokenSet),
            createdAt: prev?.createdAt || nowIso,
            lastUsedAt: nowIso,
          });
          return json(res, 200, { ok: true, data: { saved: true } });
        }

        if (action === 'delete_push_subscription') {
          localPushSubscriptions.delete(deviceId);
          return json(res, 200, { ok: true, data: { deleted: true } });
        }

        if (action === 'cleanup_expired') {
          const nowMs = Date.now();
          if (nowMs - localLastCleanupAtMs < LOCAL_CLEANUP_MIN_INTERVAL_MS) {
            return json(res, 200, { ok: true, data: { cleaned: 0, throttled: true } });
          }
          localLastCleanupAtMs = nowMs;
          cleanupLocalBoardState();
          return json(res, 200, { ok: true, data: { cleaned: 0, throttled: false } });
        }

        // Local-test helper: expire a listing's 5-minute timer immediately (test mode only)
        if (action === '_test_expire_listing') {
          const s = localOnlineDuels.get(String(body.sessionId || ''));
          if (s && s.host.deviceId === deviceId) {
            s.boardExpiresAt = new Date(Date.now() - 1000).toISOString();
            s.isPublicBoard = false;
            return json(res, 200, { ok: true, data: buildLocalDuelSnapshot(s, 'host') });
          }
          return json(res, 404, { ok: false, errorCode: 'code_not_found', message: 'Session not found.' });
        }

        return json(res, 400, { ok: false, errorCode: 'server_error', message: `Unsupported action: ${action}` });
      } catch (err) {
        return json(res, 400, { ok: false, errorCode: 'server_error', message: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    // =========================================================================
    // MIGRATION 026: RECOVERY CODE API (LOCAL PREVIEW ONLY)
    // =========================================================================
    if (pathname === '/api/local-player/state' && req.method === 'GET') {
      const sess = ensureLocalPlayerSession(req);
      if (!sess.ok) {
        return json(res, sess.status || 401, {
          ok: false,
          revoked: Boolean(sess.revoked),
          error: sess.error,
        });
      }
      return json(res, 200, {
        ok: true,
        player: buildLocalPlayerSummary(sess.userId),
      });
    }

    if (pathname === '/api/local-player/seed' && req.method === 'POST') {
      const sess = ensureLocalPlayerSession(req);
      if (!sess.ok) {
        return json(res, sess.status || 401, { ok: false, error: sess.error });
      }
      const body = await readJson(req);
      const pl = players.get(sess.userId);
      if (!pl) return json(res, 404, { ok: false, error: 'Player not found' });
      if (typeof body.username === 'string' && body.username.trim().length >= 2) {
        pl.username = body.username.trim().slice(0, 24);
      }
      if (typeof body.coins === 'number' && Number.isFinite(body.coins) && body.coins >= 0) {
        pl.coins = Math.round(body.coins);
      }
      if (typeof body.dailyStreak === 'number' && Number.isFinite(body.dailyStreak) && body.dailyStreak >= 0) {
        pl.dailyStreak = Math.round(body.dailyStreak);
        dailyStreaks.set(sess.userId, {
          currentStreak: Math.round(body.dailyStreak),
          bestStreak: Math.round(body.dailyStreak),
          lastCompletedDate: getLagosDateForMs(getServerNowMs()),
          lastStreakSaveDate: null,
        });
      }
      if (Array.isArray(body.history)) {
        localDuelHistory.set(sess.userId, body.history.slice(0, 50));
      }
      if (typeof body.publishTitle === 'string' && body.publishTitle.trim().length >= 2) {
        const pid = crypto.randomUUID();
        pictures.push({
          id: pid,
          authorId: sess.userId,
          authorName: pl.username,
          title: body.publishTitle.trim().slice(0, 40),
          category: 'Nature',
          tags: ['local-test'],
          imageUrl: makeSvgDataUrl('PUB', '#25262A', '#2DD4BF'),
          thumbnailUrl: null,
          storagePath: `${sess.userId}/${pid}.jpg`,
          recommendedGridSize: 4,
          coinPrice: 25,
          downloadCount: 0,
          flagCount: 0,
          status: 'approved',
          moderationReason: null,
          creditName: pl.username,
          creditLink: null,
          source: 'community',
          rightsConfirmed: true,
          isFeatured: false,
          communityPickOrder: null,
          deletedAt: null,
          createdAt: new Date().toISOString(),
        });
      }
      return json(res, 200, { ok: true, player: buildLocalPlayerSummary(sess.userId) });
    }

    if (pathname === '/api/recovery-code' && req.method === 'POST') {
      try {
        const sess = ensureLocalPlayerSession(req);
        if (!sess.ok) {
          return json(res, sess.status || 401, {
            ok: false,
            revoked: Boolean(sess.revoked),
            error: sess.error || 'Authentication required',
          });
        }
        if (sess.isAdmin) {
          return json(res, 403, {
            ok: false,
            error: 'Admin accounts cannot use player recovery codes.',
          });
        }

        const body = await readJson(req);
        const action = String(body.action || '').trim().toLowerCase();

        if (action === 'status') {
          const existing = localRecoveryCodes.get(sess.userId);
          return json(res, 200, {
            ok: true,
            hasCode: Boolean(existing),
            createdAt: existing?.createdAt || null,
          });
        }

        if (action === 'create') {
          const prior = localRecoveryCodes.has(sess.userId);
          const norm = generateLocalRecoveryCode();
          const salt = crypto.randomBytes(16).toString('hex');
          const lookupHash = recoveryHmacHex(`lookup:${norm}`);
          const verifierHash = recoveryHmacHex(`verify:${salt}:${norm}`);
          const nowIso = new Date().toISOString();
          localRecoveryCodes.set(sess.userId, {
            userId: sess.userId,
            lookupHash,
            salt,
            verifierHash,
            createdAt: nowIso,
            lastRestoredAt: null,
          });
          return json(res, 200, {
            ok: true,
            code: formatLocalRecoveryCode(norm),
            replaced: prior,
            createdAt: nowIso,
          });
        }

        if (action === 'restore') {
          const ipHash = computeLocalRecoveryIpHash(req);
          const rawDev = String(body.deviceId || '').trim().replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 96);
          const deviceId = rawDev.length >= 4 ? rawDev : `uid_${sess.userId}`;
          const nowMs = Date.now();
          const windowStart = nowMs - RECOVERY_LOCKOUT_MS;

          const ipFails = localRecoveryAttempts.filter(
            (a) => !a.succeeded && a.ipHash === ipHash && a.createdAtMs >= windowStart
          );
          const devFails = localRecoveryAttempts.filter(
            (a) => !a.succeeded && a.deviceId === deviceId && a.createdAtMs >= windowStart
          );
          if (ipFails.length >= RECOVERY_MAX_FAILED || devFails.length >= RECOVERY_MAX_FAILED) {
            const oldest = Math.min(
              ipFails.length >= RECOVERY_MAX_FAILED ? ipFails[0].createdAtMs : Number.POSITIVE_INFINITY,
              devFails.length >= RECOVERY_MAX_FAILED ? devFails[0].createdAtMs : Number.POSITIVE_INFINITY
            );
            const retryAfterSeconds = Number.isFinite(oldest)
              ? Math.max(1, Math.ceil((oldest + RECOVERY_LOCKOUT_MS - nowMs) / 1000))
              : 900;
            return json(res, 429, {
              ok: false,
              lockedOut: true,
              retryAfterSeconds,
              error: 'Too many failed attempts. Please wait 15 minutes and try again.',
            });
          }

          const norm = normalizeLocalRecoveryCode(body.code);
          const formatOk = isValidLocalRecoveryCode(norm);
          const lookupHash = recoveryHmacHex(`lookup:${formatOk ? norm : 'INVALID00000'}`);
          let candidate = null;
          if (formatOk) {
            for (const row of localRecoveryCodes.values()) {
              if (row.lookupHash === lookupHash) {
                candidate = row;
                break;
              }
            }
          }
          const salt = candidate?.salt || '00000000000000000000000000000000';
          const expectedVerifier = candidate?.verifierHash || '0'.repeat(64);
          const computedVerifier = recoveryHmacHex(`verify:${salt}:${norm}`);
          const matched =
            formatOk &&
            Boolean(candidate?.userId) &&
            recoveryTimingSafeEqualHex(computedVerifier, expectedVerifier);

          if (!matched || !candidate?.userId) {
            localRecoveryAttempts.push({
              ipHash,
              deviceId,
              succeeded: false,
              createdAtMs: nowMs,
            });
            return json(res, 400, { ok: false, error: RECOVERY_GENERIC_ERROR });
          }

          const transferred = transferLocalPlayerAccount(candidate.userId, sess.userId);
          if (!transferred.ok) {
            localRecoveryAttempts.push({
              ipHash,
              deviceId,
              succeeded: false,
              createdAtMs: nowMs,
            });
            return json(res, 400, { ok: false, error: RECOVERY_GENERIC_ERROR });
          }

          localRecoveryAttempts.push({
            ipHash,
            deviceId,
            succeeded: true,
            createdAtMs: nowMs,
          });
          return json(res, 200, {
            ok: true,
            restored: transferred.restored,
          });
        }

        return json(res, 400, { ok: false, error: 'Unknown action' });
      } catch (err) {
        return json(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Bad request',
        });
      }
    }

    // =========================================================================
    // MIGRATION 017 SECURITY-HARDENED PREVIEW ENDPOINTS (F1, F2, F3, F4, F8)
    // =========================================================================

    // F1: Server-side solo run registration & validated win payout
    if (pathname === '/api/solo/start-run' && req.method === 'POST') {
      try {
        const body = await readJson(req);
        const ctx = authenticate(req);
        const userId = ctx?.user?.id || '00000000-0000-4000-8000-000000000003';
        const gridSize = Number(body.gridSize);
        if (![3, 4, 5].includes(gridSize)) {
          return json(res, 400, { ok: false, error: 'Invalid grid size' });
        }
        const runId = crypto.randomUUID();
        const startedAtMs = Date.now();
        soloRuns.set(runId, {
          id: runId,
          userId,
          gridSize,
          startedAtMs,
          usedAt: null,
          stars: null,
          coinsAwarded: null,
        });
        return json(res, 200, {
          ok: true,
          runId,
          gridSize,
          startedAt: new Date(startedAtMs).toISOString(),
        });
      } catch (err) {
        return json(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    if (pathname === '/api/solo/win-reward' && req.method === 'POST') {
      try {
        const body = await readJson(req);
        const ctx = authenticate(req);
        const userId = ctx?.user?.id || '00000000-0000-4000-8000-000000000003';
        const player = players.get(userId);
        const currentBalance = player ? player.coins : 200;
        const runId = String(body.runId || '').trim();

        // Idempotency check
        if (soloWinLog.some((w) => w.userId === userId && w.runId === runId)) {
          return json(res, 200, {
            ok: true,
            duplicate: true,
            coinsAwarded: 0,
            newBalance: currentBalance,
          });
        }

        const run = soloRuns.get(runId);
        if (!run || run.userId !== userId) {
          return json(res, 200, {
            ok: false,
            coinsAwarded: 0,
            rejectedReason: 'invalid_run',
            error: 'Puzzle run not found or does not belong to caller',
            newBalance: currentBalance,
          });
        }

        if (run.usedAt !== null) {
          return json(res, 200, {
            ok: true,
            duplicate: true,
            coinsAwarded: 0,
            newBalance: currentBalance,
          });
        }

        // Derive grid size and elapsed time strictly from server run record
        const gridSize = run.gridSize;
        const elapsedSeconds = Math.max(0, Math.floor((Date.now() - run.startedAtMs) / 1000));
        const minSeconds = gridSize === 3 ? 8 : gridSize === 4 ? 20 : 45;
        const parSeconds = gridSize === 3 ? 60 : gridSize === 4 ? 180 : 360;
        let stars = Math.max(1, Math.min(3, Math.floor(Number(body.stars) || 1)));
        if (elapsedSeconds > parSeconds && stars > 2) stars = 2;

        if (elapsedSeconds < minSeconds) {
          run.usedAt = new Date().toISOString();
          run.stars = stars;
          run.coinsAwarded = 0;
          return json(res, 200, {
            ok: false,
            coinsAwarded: 0,
            implausibleSolve: true,
            rejectedReason: 'implausible_time',
            gridSize,
            elapsedSeconds,
            minSeconds,
            newBalance: currentBalance,
          });
        }

        const base = gridSize === 3 ? 15 : gridSize === 4 ? 30 : 60;
        const bonus = stars >= 3 ? 20 : stars === 2 ? 10 : 0;
        const fullReward = base + bonus;

        const lagosToday = getTodayLagosKey();
        const todaysWins = soloWinLog.filter(
          (w) => w.userId === userId && w.lagosDate === lagosToday
        );
        const coinsToday = todaysWins.reduce((sum, w) => sum + w.coinsAwarded, 0);
        const winsToday = todaysWins.length;
        const remaining = Math.max(0, 150 - coinsToday);

        if (remaining <= 0) {
          run.usedAt = new Date().toISOString();
          run.stars = stars;
          run.coinsAwarded = 0;
          return json(res, 200, {
            ok: true,
            coinsAwarded: 0,
            scaleApplied: 'capped',
            dailyCapReached: true,
            wasAlreadyAtCap: true,
            coinsToday,
            winsToday,
            gridSize,
            elapsedSeconds,
            newBalance: currentBalance,
          });
        }

        const isFull = winsToday < 5;
        const scaled = isFull ? fullReward : Math.floor(fullReward * 0.5);
        const awarded = Math.min(remaining, Math.max(0, scaled));

        run.usedAt = new Date().toISOString();
        run.stars = stars;
        run.coinsAwarded = awarded;

        let newBalance = currentBalance;
        if (awarded > 0) {
          newBalance = currentBalance + awarded;
          if (player) player.coins = newBalance;
          soloWinLog.push({ userId, lagosDate: lagosToday, coinsAwarded: awarded, runId });
          coinTransactions.unshift({
            id: crypto.randomUUID(),
            userId,
            username: player?.username || 'Player',
            delta: awarded,
            balanceAfter: newBalance,
            txType: 'puzzle_win',
            referenceId: runId,
            createdAt: new Date().toISOString(),
          });
        }

        return json(res, 200, {
          ok: true,
          coinsAwarded: awarded,
          scaleApplied: isFull ? 'full' : 'half',
          dailyCapReached: coinsToday + awarded >= 150,
          wasAlreadyAtCap: false,
          coinsToday: coinsToday + awarded,
          winsToday: winsToday + 1,
          gridSize,
          elapsedSeconds,
          newBalance,
        });
      } catch (err) {
        return json(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    // F2: Revoked client RPCs (credit_iap_coin_pack & grant_rewarded_ad_coins -> 403)
    if (
      (pathname === '/api/rpc/credit_iap_coin_pack' ||
        pathname === '/api/rpc/grant_rewarded_ad_coins') &&
      req.method === 'POST'
    ) {
      return json(res, 403, {
        ok: false,
        error: `permission denied for function ${pathname.split('/').pop()}`,
      });
    }

    // F3: Direct INSERT into puzzle_flags revoked -> 403
    if (pathname === '/api/reports/direct-insert' && req.method === 'POST') {
      return json(res, 403, {
        ok: false,
        error: 'permission denied for table puzzle_flags',
      });
    }

    // F3: Hardened 4-arg submit_puzzle_report (auth.uid required, user-deduped, 24h account age, no copyright auto-zero)
    if (pathname === '/api/reports/submit' && req.method === 'POST') {
      const ctx = authenticate(req);
      if (!ctx) {
        return json(res, 401, { ok: false, error: 'Authentication required' });
      }
      try {
        const body = await readJson(req);
        const puzzleId = String(body.puzzleId || '').trim();
        const reason = String(body.reason || 'other').trim().toLowerCase();
        const details = body.details ? String(body.details).trim().slice(0, 200) : null;
        const deviceId = String(body.deviceId || '').trim().slice(0, 128);
        const validReasons = new Set(['copyright', 'inappropriate', 'spam', 'other', 'nsfw', 'violence', 'hate']);
        if (!validReasons.has(reason)) {
          return json(res, 400, { ok: false, error: 'Invalid report reason' });
        }
        const pic = pictures.find((p) => p.id === puzzleId && !p.deletedAt);
        if (!pic) return json(res, 404, { ok: false, error: 'Puzzle not found' });

        // Dedupe strictly by authenticated user (faking deviceId NEVER bypasses this)
        const dup = reports.some(
          (r) =>
            r.puzzleId === puzzleId &&
            (r.reporterId === ctx.user.id || (deviceId && r.reporterDeviceId === deviceId))
        );
        if (dup) {
          return json(res, 200, {
            ok: false,
            duplicate: true,
            error: 'You have already reported this puzzle.',
          });
        }

        const reporterPlayer = players.get(ctx.user.id);
        reports.unshift({
          id: crypto.randomUUID(),
          puzzleId,
          reporterId: ctx.user.id,
          reporterName: reporterPlayer?.username || ctx.user.email,
          reporterDeviceId: deviceId,
          reason,
          details,
          status: 'open',
          resolutionNote: null,
          resolvedBy: null,
          resolvedAt: null,
          createdAt: new Date().toISOString(),
        });

        const puzzleReports = reports.filter((r) => r.puzzleId === puzzleId && r.reporterId);
        const distinctUsers = new Set(puzzleReports.map((r) => r.reporterId));
        const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
        const matureUsers = new Set(
          puzzleReports
            .filter((r) => {
              const p = players.get(r.reporterId);
              const createdMs = p ? new Date(p.createdAt).getTime() : Date.now();
              return createdMs <= cutoffMs;
            })
            .map((r) => r.reporterId)
        );

        pic.flagCount = Math.max(pic.flagCount, distinctUsers.size);
        // Single copyright report NEVER zeroes coinPrice; only >=3 mature (>=24h) accounts auto-hide
        if (matureUsers.size >= 3 && pic.source !== 'admin' && pic.status === 'approved') {
          pic.status = 'flagged';
          pic.moderationReason =
            'Hidden after reaching 3 reports from established accounts pending review';
        }

        return json(res, 200, {
          ok: true,
          flagCount: pic.flagCount,
          quarantined: pic.status === 'flagged',
          copyrightFlagged: false,
          coinPrice: pic.coinPrice,
        });
      } catch (err) {
        return json(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    // F4: Hardened moderate-puzzle admin endpoint (static x-admin-token retired; requires admin JWT + audit_log + thumbPath validation)
    if (pathname === '/api/moderate-puzzle' && req.method === 'POST') {
      const ctx = requireAdmin(req, res);
      if (!ctx) return;
      try {
        const body = await readJson(req);
        const action = String(body.action || '');
        if (action === 'save_backfilled_thumbnail') {
          const puzzleId = String(body.puzzleId || '').trim();
          const thumbPath = String(body.thumbPath || '').trim();
          const pic = pictures.find((p) => p.id === puzzleId);
          if (!pic) return json(res, 404, { error: 'Puzzle not found' });
          if (
            !thumbPath ||
            thumbPath.includes('..') ||
            thumbPath.startsWith('/') ||
            thumbPath.includes('\\') ||
            !PUZZLE_THUMB_PATH_RE.test(thumbPath)
          ) {
            return json(res, 400, {
              error: 'thumbPath must match puzzle-images format: "<admin|user-uuid>/<file>_thumb.webp"',
            });
          }
          writeAudit(ctx.admin, 'moderate_puzzle.save_backfilled_thumbnail', 'puzzle', puzzleId, {
            thumbPath,
          });
          return json(res, 200, { ok: true, puzzleId, thumbPath });
        }
        if (action === 'list_queue') {
          writeAudit(ctx.admin, 'moderate_puzzle.list_queue', 'moderation_queue', null, {
            statusFilter: String(body.status || 'pending'),
          });
          return json(res, 200, { ok: true, items: pictures.filter((p) => p.status === 'pending') });
        }
        return json(res, 400, { error: `Unknown admin action: ${action}` });
      } catch (err) {
        return json(res, 400, { error: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    // F8: Restricted profiles SELECT (owner & admins only) + public_profiles (id, display_name only)
    if (pathname === '/api/profiles' && req.method === 'GET') {
      const ctx = authenticate(req);
      if (!ctx) {
        return json(res, 401, { error: 'Authentication required' });
      }
      if (ctx.admin) {
        return json(res, 200, { profiles: Array.from(players.values()) });
      }
      const own = players.get(ctx.user.id);
      return json(res, 200, { profiles: own ? [own] : [] });
    }

    if (pathname === '/api/public-profiles' && req.method === 'GET') {
      const rows = Array.from(players.values()).map((p) => ({
        id: p.id,
        display_name: p.username,
      }));
      return json(res, 200, { profiles: rows });
    }

    // F7: Duel report_session mirror (participant-only + duplicate + 5/24h rate limit)
    if (pathname === '/api/duel/report-session' && req.method === 'POST') {
      try {
        const body = await readJson(req);
        const sessionId = String(body.sessionId || '').trim();
        const deviceId = String(body.deviceId || '').trim();
        const room = duels.find((d) => d.id === sessionId);
        if (!room) return json(res, 404, { ok: false, error: 'Session not found.' });
        const hostDev = room.hostDeviceId || 'dev-host-3001';
        const guestDev = room.guestDeviceId || 'dev-guest-3001';
        if (deviceId !== hostDev && deviceId !== guestDev) {
          return json(res, 403, {
            ok: false,
            error: 'Only participants of this duel session can submit a report.',
          });
        }
        if (duelReportLog.some((r) => r.sessionId === sessionId && r.deviceId === deviceId)) {
          return json(res, 409, { ok: false, error: 'Already reported this duel session.' });
        }
        const since24h = Date.now() - 24 * 60 * 60 * 1000;
        const recent = duelReportLog.filter((r) => r.deviceId === deviceId && r.createdAtMs >= since24h);
        if (recent.length >= 5) {
          return json(res, 429, { ok: false, error: 'Daily duel report limit reached (5 per 24 hours).' });
        }
        duelReportLog.push({ sessionId, deviceId, createdAtMs: Date.now() });
        return json(res, 200, { ok: true, data: { reported: true } });
      } catch (err) {
        return json(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    // F9: Feedback rate limit mirror (max 5 / 24h per device)
    if (pathname === '/api/feedback' && req.method === 'POST') {
      try {
        const body = await readJson(req);
        const deviceId = String(body.device_id || '').trim();
        const message = String(body.message || '').trim();
        if (!deviceId || message.length < 3 || message.length > 500) {
          return json(res, 400, { ok: false, error: 'Invalid feedback payload' });
        }
        const since24h = Date.now() - 24 * 60 * 60 * 1000;
        const count24h = feedbackLog.filter((f) => f.deviceId === deviceId && f.createdAtMs >= since24h).length;
        if (count24h >= 5) {
          return json(res, 429, { ok: false, error: 'Feedback rate limit reached (5 per 24 hours)' });
        }
        feedbackLog.push({ deviceId, createdAtMs: Date.now() });
        return json(res, 201, { ok: true });
      } catch (err) {
        return json(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    if (pathname === '/api/analytics/events') {
      if (req.method === 'POST') {
        try {
          const body = await readJson(req);
          const list = Array.isArray(body)
            ? body
            : Array.isArray(body?.events)
            ? body.events
            : body && typeof body === 'object' && body.name
            ? [body]
            : [];
          let inserted = 0;
          const serverNowIso = new Date().toISOString();
          for (const item of list.slice(0, 50)) {
            if (!item || typeof item !== 'object') {
              return json(res, 400, { error: 'Invalid analytics event object' });
            }
            const name = String(item.name || '');
            const deviceId = String(item.device_id || '').trim();
            const sessionId = String(item.session_id || '').trim();
            if (!ALLOWED_EVENT_NAMES.has(name)) {
              return json(res, 400, { error: `Disallowed analytics event name: ${name}` });
            }
            if (!/^[A-Za-z0-9_-]{8,128}$/.test(deviceId) || !/^[A-Za-z0-9_-]{8,128}$/.test(sessionId)) {
              return json(res, 400, { error: 'Invalid analytics device_id or session_id format' });
            }
            const safeProps =
              item.props === undefined || item.props === null
                ? {}
                : item.props;
            if (typeof safeProps !== 'object' || Array.isArray(safeProps)) {
              return json(res, 400, { error: 'analytics_events.props must be a JSON object' });
            }
            const allowedKeys = ALLOWED_ANALYTICS_PROPS_BY_EVENT[name] || new Set();
            for (const [k, v] of Object.entries(safeProps)) {
              if (!allowedKeys.has(k)) {
                return json(res, 400, { error: `Disallowed analytics prop key "${k}" for event "${name}"` });
              }
              if (v !== null && typeof v === 'object') {
                return json(res, 400, { error: 'Nested JSON values are not allowed in props' });
              }
              if (typeof v === 'string' && v.length > 64) {
                return json(res, 400, { error: `Analytics string prop "${k}" exceeds 64-character limit` });
              }
            }
            const normalizedProps = { ...safeProps };
            if (name === 'share_clicked' && Object.prototype.hasOwnProperty.call(normalizedProps, 'type')) {
              const st = String(normalizedProps.type || '');
              if (!['result_card', 'daily', 'duel_invite'].includes(st)) {
                return json(res, 400, { error: `Disallowed share_clicked type: ${st}` });
              }
            }
            if (name === 'push_permission_result') {
              const pr = String(normalizedProps.result || '');
              if (!['granted', 'denied', 'dismissed'].includes(pr)) {
                return json(res, 400, { error: `Disallowed push_permission_result: ${pr}` });
              }
            }
            if (name === 'board_widget_tap' && Object.prototype.hasOwnProperty.call(normalizedProps, 'screen')) {
              const sc = String(normalizedProps.screen || '');
              if (!['home', 'boards'].includes(sc)) {
                return json(res, 400, { error: `Disallowed board_widget_tap screen: ${sc}` });
              }
            }
            if (
              [
                'puzzle_start',
                'puzzle_complete',
                'duel_created',
                'duel_joined',
                'duel_finished',
                'duel_abandoned',
                'share_clicked',
              ].includes(name) &&
              Object.prototype.hasOwnProperty.call(normalizedProps, 'sponsor_id')
            ) {
              const rawSp = normalizedProps.sponsor_id;
              if (
                typeof rawSp !== 'string' ||
                !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawSp.trim())
              ) {
                return json(res, 400, { error: 'Invalid analytics sponsor_id UUID format' });
              }
              normalizedProps.sponsor_id = rawSp.trim().toLowerCase();
            }
            if (
              [
                'board_listing_created',
                'board_join_requested',
                'board_join_accepted',
                'board_join_rejected',
                'board_listing_expired',
              ].includes(name)
            ) {
              if (Object.prototype.hasOwnProperty.call(normalizedProps, 'sponsor_id')) {
                const rawSp = normalizedProps.sponsor_id;
                if (
                  typeof rawSp === 'string' &&
                  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawSp.trim())
                ) {
                  normalizedProps.sponsor_id = rawSp.trim().toLowerCase();
                } else {
                  delete normalizedProps.sponsor_id;
                }
              }
              if (Object.prototype.hasOwnProperty.call(normalizedProps, 'grid_size')) {
                if (![3, 4, 5].includes(Number(normalizedProps.grid_size))) {
                  return json(res, 400, { error: 'Invalid board grid_size property' });
                }
              }
            }
            // Audit F9: ALWAYS force server created_at (ignore caller created_at)
            analyticsEvents.push({
              id: nextAnalyticsEventId++,
              device_id: deviceId,
              session_id: sessionId,
              name,
              props: normalizedProps,
              created_at: serverNowIso,
            });
            inserted += 1;
          }
          return json(res, 201, { ok: true, inserted, serverNow: serverNowIso });
        } catch (err) {
          return json(res, 400, { error: err instanceof Error ? err.message : 'Bad request' });
        }
      }
      // Strictly mirror Supabase RLS: non-admins CANNOT read raw analytics_events
      if (req.method === 'GET') {
        if (!requireAdmin(req, res)) return;
        return json(res, 200, { events: analyticsEvents });
      }
      return json(res, 405, { error: 'Method not allowed' });
    }

    // =========================================================================
    // ADMIN API ROUTES (`/api/admin/*`)
    // =========================================================================
    if (pathname.startsWith('/api/admin')) {
      const sub = pathname.slice('/api/admin'.length) || '/';

      try {
        // Sign in (starts at aal1; admins MUST complete TOTP MFA to reach aal2 — Audit F10)
        if (sub === '/auth/sign-in' && req.method === 'POST') {
          const body = await readJson(req);
          const email = String(body.email || '').trim().toLowerCase();
          const password = String(body.password || '');
          const found = Array.from(users.values()).find(
            (u) => u.email === email && u.password === password
          );
          if (!found) {
            return json(res, 401, { error: 'Invalid email or password.' });
          }
          const token = crypto.randomBytes(24).toString('hex');
          tokens.set(token, { userId: found.id, aal: 'aal1' });
          const adm = admins.get(found.id) || null;
          return json(res, 200, {
            token,
            userId: found.id,
            email: found.email,
            isAdmin: Boolean(adm),
            role: adm?.role ?? null,
            aal: 'aal1',
            mfaVerified: false,
            mfa: adm ? buildLocalMfaPayload(found.id) : undefined,
          });
        }

        if (sub === '/auth/mfa/verify' && req.method === 'POST') {
          const ctx = authenticate(req);
          if (!ctx) return json(res, 401, { error: 'Authentication required' });
          if (!ctx.admin) return json(res, 403, { error: 'Forbidden' });
          const body = await readJson(req);
          const code = String(body.code || '').replace(/\D/g, '');
          if (code !== LOCAL_TOTP_CODE) {
            return json(res, 400, { ok: false, error: 'Invalid 6-digit authenticator code.' });
          }
          enrolledMfaUsers.add(ctx.user.id);
          const entry = tokens.get(ctx.token);
          if (entry) entry.aal = 'aal2';
          writeAudit(ctx.admin, 'admin.mfa_verified', 'admin', ctx.user.id, { aal: 'aal2' });
          return json(res, 200, { ok: true, aal: 'aal2' });
        }

        if (sub === '/auth/sign-out' && req.method === 'POST') {
          const ctx = authenticate(req);
          if (ctx) tokens.delete(ctx.token);
          return json(res, 200, { ok: true });
        }

        if (sub === '/me' && req.method === 'GET') {
          const ctx = authenticate(req);
          if (!ctx) {
            return json(res, 200, { signedIn: false, isAdmin: false, role: null, mfaVerified: false });
          }
          return json(res, 200, {
            signedIn: true,
            userId: ctx.user.id,
            email: ctx.user.email,
            isAdmin: Boolean(ctx.admin),
            role: ctx.admin?.role ?? null,
            aal: ctx.aal,
            mfaVerified: ctx.aal === 'aal2',
            mfa: ctx.admin && ctx.aal !== 'aal2' ? buildLocalMfaPayload(ctx.user.id) : undefined,
          });
        }

        // 1. Overview
        if (sub === '/overview' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const openReports = reports.filter((r) => r.status === 'open');
          const pendingPhotos = pictures.filter(
            (p) => !p.deletedAt && (p.status === 'pending' || p.status === 'flagged')
          );
          const stuckDuels = duels.filter((d) =>
            ['waiting', 'countdown', 'playing'].includes(d.status)
          );
          const needsAttention = [
            ...pendingPhotos.map((p) => ({
              id: p.id,
              kind: 'pending_photo',
              title: p.title,
              subtitle: `Pending community photo by ${p.authorName}`,
              severity: p.status === 'flagged' ? 'high' : 'medium',
              createdAt: p.createdAt,
            })),
            ...openReports.map((r) => {
              const er = enrichReport(r);
              return {
                id: r.id,
                kind: 'open_report',
                title: er.puzzleTitle,
                subtitle: `Open ${r.reason} report by ${r.reporterName}`,
                severity: r.reason === 'copyright' ? 'high' : 'medium',
                createdAt: r.createdAt,
              };
            }),
            ...stuckDuels.map((d) => ({
              id: d.id,
              kind: 'stuck_duel',
              title: `Duel Room #${d.code}`,
              subtitle: `${d.status} — ${d.hostName} vs ${d.guestName}`,
              severity: 'medium',
              createdAt: d.updatedAt,
            })),
          ];

          return json(res, 200, {
            counts: {
              players: players.size,
              newPlayersToday: 2,
              puzzlesPlayed: 69,
              duelsToday: duels.length,
              openReports: openReports.length,
              pendingPhotos: pendingPhotos.length,
              suspiciousDuels: duels.filter((d) => d.flaggedSuspicious || d.autoSuspicious).length,
            },
            needsAttention,
          });
        }

        // 1B. Privacy-Friendly Analytics Stats (Owner & Moderator read-only)
        if (sub === '/stats' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const rangeParam = urlObj.searchParams.get('range') || '7d';
          return json(res, 200, computeAnalyticsStats(rangeParam));
        }

        // 1B-2. Per-Sponsor Report (Owner & Moderator read-only, Africa/Lagos boundaries, zero PII)
        if (sub === '/sponsor-report' && req.method === 'POST') {
          if (!requireAdmin(req, res)) return;
          const body = await readJson(req);
          const rawIds = Array.isArray(body.sponsorIds) ? body.sponsorIds : [];
          const cleanIds = Array.from(
            new Set(rawIds.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean))
          );
          const cleanRange = ['7d', '30d', 'this_month', 'last_month', 'all'].includes(
            String(body.range || '').toLowerCase()
          )
            ? String(body.range).toLowerCase()
            : '30d';

          const todayKey = getTodayLagosKey();
          const [ty, tm] = todayKey.split('-').map(Number);
          const idSet = new Set(cleanIds);
          const matchedSponsors = sponsors.filter((s) => idSet.has(String(s.id).toLowerCase()));
          const brandName = matchedSponsors[0]?.name || '';

          let dateFrom;
          let dateTo;
          if (cleanRange === '7d') {
            dateFrom = addDaysKey(todayKey, -6);
            dateTo = todayKey;
          } else if (cleanRange === '30d') {
            dateFrom = addDaysKey(todayKey, -29);
            dateTo = todayKey;
          } else if (cleanRange === 'this_month') {
            dateFrom = `${ty}-${String(tm).padStart(2, '0')}-01`;
            dateTo = todayKey;
          } else if (cleanRange === 'last_month') {
            const lastPrev = new Date(Date.UTC(ty, tm - 1, 0));
            const py = lastPrev.getUTCFullYear();
            const pm = String(lastPrev.getUTCMonth() + 1).padStart(2, '0');
            const pd = String(lastPrev.getUTCDate()).padStart(2, '0');
            dateFrom = `${py}-${pm}-01`;
            dateTo = `${py}-${pm}-${pd}`;
          } else {
            let earliest = null;
            for (const ev of analyticsEvents) {
              const sid = String(ev.props?.sponsor_id || '').toLowerCase();
              if (sid && idSet.has(sid)) {
                const dk = getLagosDateForMs(new Date(ev.created_at).getTime());
                if (!earliest || dk < earliest) earliest = dk;
              }
            }
            for (const sp of matchedSponsors) {
              const dk = getLagosDateForMs(new Date(sp.startsAt).getTime());
              if (!earliest || dk < earliest) earliest = dk;
            }
            dateFrom = earliest && earliest <= todayKey ? earliest : addDaysKey(todayKey, -29);
            dateTo = todayKey;
          }

          const lagosDayStartMs = (key) => {
            const [y, m, d] = key.split('-').map(Number);
            return Date.UTC(y, m - 1, d) - LAGOS_OFFSET_MS;
          };
          const startMs = lagosDayStartMs(dateFrom);
          const endExclMs = lagosDayStartMs(addDaysKey(dateTo, 1));

          const inRangeEvents = analyticsEvents.filter((ev) => {
            const ms = new Date(ev.created_at).getTime();
            return ms >= startMs && ms < endExclMs;
          });

          const sponsorAdEvents = inRangeEvents.filter(
            (ev) =>
              (ev.name === 'sponsor_impression' || ev.name === 'sponsor_click') &&
              idSet.has(String(ev.props?.sponsor_id || '').toLowerCase())
          );

          // Migration 021: Count both impressions & clicks on the exact same session-deduplicated basis
          const makeAdKey = (ev) =>
            `${ev.session_id || ev.device_id || ''}|${String(ev.props?.sponsor_id || '').toLowerCase()}|${String(ev.props?.placement || 'unknown')}`;
          const countDistinctAd = (evs, evName) =>
            new Set(evs.filter((e) => e.name === evName).map(makeAdKey)).size;
          const safeCtrVal = (clk, imp) =>
            imp > 0 && clk <= imp ? Math.round(((clk * 100) / imp) * 100) / 100 : null;

          const totalImpressions = countDistinctAd(sponsorAdEvents, 'sponsor_impression');
          const totalClicks = countDistinctAd(sponsorAdEvents, 'sponsor_click');
          const totalCtr = safeCtrVal(totalClicks, totalImpressions);

          const activePlacements = matchedSponsors.filter((s) => !s.deletedAt);
          const configuredPack = activePlacements.some((s) => s.placement === 'sponsored_pack');
          const configuredFeatured = activePlacements.some((s) => s.placement === 'featured_community_pick');
          const configuredRace = activePlacements.some((s) => s.placement === 'branded_race_room');

          const slotSpecs = [
            { placement: 'pack', label: 'Sponsored Pack', configured: configuredPack, notTracked: false },
            { placement: 'featured', label: 'Featured Community Pick', configured: configuredFeatured, notTracked: false },
            { placement: 'race_room', label: 'Race Room', configured: configuredRace, notTracked: false },
            { placement: 'daily_share', label: 'Daily Share Card', configured: false, notTracked: true },
          ];
          const placementBreakdown = slotSpecs.map((slot) => {
            if (slot.notTracked) {
              return { ...slot, impressions: null, clicks: null, ctr: null };
            }
            const evs = sponsorAdEvents.filter((e) => e.props?.placement === slot.placement);
            const imp = countDistinctAd(evs, 'sponsor_impression');
            const clk = countDistinctAd(evs, 'sponsor_click');
            return {
              ...slot,
              impressions: imp,
              clicks: clk,
              ctr: safeCtrVal(clk, imp),
            };
          });

          // Daily trend per Africa/Lagos day (same session-deduplicated basis per day)
          const spanDays = Math.max(0, diffDaysKey(dateTo, dateFrom));
          const trendFrom = spanDays > 89 ? addDaysKey(dateTo, -89) : dateFrom;
          const trendMap = new Map();
          for (let k = trendFrom; k <= dateTo; k = addDaysKey(k, 1)) {
            trendMap.set(k, { day: k, impSet: new Set(), clkSet: new Set() });
          }
          for (const ev of sponsorAdEvents) {
            const dk = getLagosDateForMs(new Date(ev.created_at).getTime());
            const bucket = trendMap.get(dk);
            if (bucket) {
              const key = makeAdKey(ev);
              if (ev.name === 'sponsor_impression') bucket.impSet.add(key);
              if (ev.name === 'sponsor_click') bucket.clkSet.add(key);
            }
          }
          const dailyTrend = Array.from(trendMap.values()).map((b) => ({
            day: b.day,
            impressions: b.impSet.size,
            clicks: b.clkSet.size,
          }));

          // Option B: sponsor photo engagement & global first tracked date
          let photoTrackingStart = null;
          for (const ev of analyticsEvents) {
            if (
              (ev.name === 'puzzle_start' || ev.name === 'puzzle_complete') &&
              ev.props &&
              typeof ev.props.sponsor_id === 'string' &&
              ev.props.sponsor_id.length > 0
            ) {
              const dk = getLagosDateForMs(new Date(ev.created_at).getTime());
              if (!photoTrackingStart || dk < photoTrackingStart) photoTrackingStart = dk;
            }
          }

          let photoStatus = 'not_tracked';
          if (photoTrackingStart && dateTo >= photoTrackingStart) {
            photoStatus = dateFrom < photoTrackingStart ? 'partial' : 'tracked';
          }

          let photoStarts = null;
          let photoSolves = null;
          let photoCompletionRate = null;
          let photoByPlacement = [];

          if (photoStatus !== 'not_tracked') {
            const effectivePhotoStartMs = Math.max(startMs, lagosDayStartMs(photoTrackingStart));
            const photoEvs = analyticsEvents.filter((ev) => {
              if (ev.name !== 'puzzle_start' && ev.name !== 'puzzle_complete') return false;
              const sid = String(ev.props?.sponsor_id || '').toLowerCase();
              if (!idSet.has(sid)) return false;
              const ms = new Date(ev.created_at).getTime();
              return ms >= effectivePhotoStartMs && ms < endExclMs;
            });
            photoStarts = photoEvs.filter((e) => e.name === 'puzzle_start').length;
            photoSolves = photoEvs.filter((e) => e.name === 'puzzle_complete').length;
            photoCompletionRate =
              photoStarts > 0 ? Math.round(((photoSolves * 100) / photoStarts) * 10) / 10 : null;

            const sponsorById = new Map(sponsors.map((s) => [String(s.id).toLowerCase(), s]));
            const bpMap = new Map();
            const labelMap = {
              pack: 'Sponsored Pack',
              featured: 'Featured Community Pick',
              race_room: 'Race Room',
              daily_puzzle: 'Daily Puzzle',
              other: 'Linked Photo',
            };
            for (const ev of photoEvs) {
              let key = 'other';
              if (ev.props?.source === 'daily') {
                key = 'daily_puzzle';
              } else {
                const sp = sponsorById.get(String(ev.props?.sponsor_id || '').toLowerCase());
                if (sp?.placement === 'sponsored_pack') key = 'pack';
                else if (sp?.placement === 'featured_community_pick') key = 'featured';
                else if (sp?.placement === 'branded_race_room') key = 'race_room';
              }
              const row = bpMap.get(key) || { placement: key, label: labelMap[key], starts: 0, solves: 0 };
              if (ev.name === 'puzzle_start') row.starts += 1;
              if (ev.name === 'puzzle_complete') row.solves += 1;
              bpMap.set(key, row);
            }
            photoByPlacement = Array.from(bpMap.values())
              .map((r) => ({
                ...r,
                completionRate: r.starts > 0 ? Math.round(((r.solves * 100) / r.starts) * 10) / 10 : null,
              }))
              .sort((a, b) => b.starts - a.starts || b.solves - a.solves);
          }

          // Migration 021: Count each 2-player race ONCE (never once per player), finished <= started
          let duelTrackingStart = null;
          for (const ev of analyticsEvents) {
            if (
              ['duel_created', 'duel_joined', 'duel_finished', 'duel_abandoned'].includes(ev.name) &&
              ev.props &&
              typeof ev.props.sponsor_id === 'string' &&
              ev.props.sponsor_id.length > 0
            ) {
              const dk = getLagosDateForMs(new Date(ev.created_at).getTime());
              if (!duelTrackingStart || dk < duelTrackingStart) duelTrackingStart = dk;
            }
          }
          for (const sess of localOnlineDuels.values()) {
            if (sess.communityPuzzleId) {
              const dk = getLagosDateForMs(new Date(sess.createdAt || Date.now()).getTime());
              if (!duelTrackingStart || dk < duelTrackingStart) duelTrackingStart = dk;
            }
          }
          let duelStatus = 'not_tracked';
          if (duelTrackingStart && dateTo >= duelTrackingStart) {
            duelStatus = dateFrom < duelTrackingStart ? 'partial' : 'tracked';
          }
          let racesStarted = null;
          let racesFinished = null;
          if (duelStatus !== 'not_tracked') {
            const effDuelStartMs = Math.max(startMs, lagosDayStartMs(duelTrackingStart));
            // 1. Prefer authoritative server duel sessions/races when present
            const puzzleSponsorById = new Map(
              pictures
                .filter((p) => p.sponsorId)
                .map((p) => [String(p.id).toLowerCase(), String(p.sponsorId).toLowerCase()])
            );
            let serverStarted = 0;
            let serverFinished = 0;
            for (const sess of localOnlineDuels.values()) {
              if (!sess.communityPuzzleId) continue;
              const pSponsor =
                String(sess.communitySponsorId || '').toLowerCase() ||
                puzzleSponsorById.get(String(sess.communityPuzzleId).toLowerCase()) ||
                '';
              if (!pSponsor || !idSet.has(pSponsor)) continue;
              const raceList = Array.isArray(sess.races)
                ? sess.races
                : sess.race
                ? [sess.race]
                : [];
              for (const r of raceList) {
                const isFin = Boolean(r.finishedAt || r.winnerRole);
                const isStart = Boolean(r.playStartsAt || isFin);
                if (!isStart) continue;
                const tsMs = new Date(r.playStartsAt || sess.createdAt || Date.now()).getTime();
                if (tsMs >= effDuelStartMs && tsMs < endExclMs) {
                  serverStarted += 1;
                  if (isFin) serverFinished += 1;
                }
              }
            }
            // 2. Fallback to seeded local analytics events (winner-only counts each race once)
            const duelEvs = analyticsEvents.filter((ev) => {
              if (ev.name !== 'duel_created' && ev.name !== 'duel_finished') return false;
              const sid = String(ev.props?.sponsor_id || '').toLowerCase();
              if (!idSet.has(sid)) return false;
              const ms = new Date(ev.created_at).getTime();
              return ms >= effDuelStartMs && ms < endExclMs;
            });
            const evFinishedOnce = duelEvs.filter(
              (e) => e.name === 'duel_finished' && e.props?.winner === true
            ).length;
            const evStarted = Math.max(
              duelEvs.filter((e) => e.name === 'duel_created').length,
              evFinishedOnce
            );
            racesStarted = serverStarted > 0 ? serverStarted : evStarted;
            racesFinished = Math.min(
              serverStarted > 0 ? serverFinished : evFinishedOnce,
              racesStarted
            );
          }

          // Migration 020: Shares per sponsor by type (share_clicked with sponsor_id)
          let shareTrackingStart = null;
          for (const ev of analyticsEvents) {
            if (
              ev.name === 'share_clicked' &&
              ev.props &&
              typeof ev.props.sponsor_id === 'string' &&
              ev.props.sponsor_id.length > 0
            ) {
              const dk = getLagosDateForMs(new Date(ev.created_at).getTime());
              if (!shareTrackingStart || dk < shareTrackingStart) shareTrackingStart = dk;
            }
          }
          let shareStatus = 'not_tracked';
          if (shareTrackingStart && dateTo >= shareTrackingStart) {
            shareStatus = dateFrom < shareTrackingStart ? 'partial' : 'tracked';
          }
          let sponsorSharesTotal = null;
          let sponsorSharesByType = [];
          if (shareStatus !== 'not_tracked') {
            const effShareStartMs = Math.max(startMs, lagosDayStartMs(shareTrackingStart));
            const shareEvs = analyticsEvents.filter((ev) => {
              if (ev.name !== 'share_clicked') return false;
              const sid = String(ev.props?.sponsor_id || '').toLowerCase();
              if (!idSet.has(sid)) return false;
              const ms = new Date(ev.created_at).getTime();
              return ms >= effShareStartMs && ms < endExclMs;
            });
            sponsorSharesTotal = shareEvs.length;
            const shareTypeLabels = {
              duel_invite: 'Duel Invite Shares',
              result_card: 'Duel Result Shares',
              daily: 'Daily Share Cards',
            };
            const stMap = new Map();
            for (const ev of shareEvs) {
              const t = String(ev.props?.type || 'result_card');
              const cur = stMap.get(t) || { type: t, label: shareTypeLabels[t] || t, shares: 0 };
              cur.shares += 1;
              stMap.set(t, cur);
            }
            sponsorSharesByType = Array.from(stMap.values()).sort(
              (a, b) => b.shares - a.shares || a.type.localeCompare(b.type)
            );
          }

          // Daily share card shares on Lagos days where Daily photo was linked to this sponsor
          const linkedDaysSet = new Set();
          for (let k = dateFrom; k <= dateTo; k = addDaysKey(k, 1)) {
            const resolved = resolveDailyPuzzleForDate(k);
            if (resolved?.sponsorId && idSet.has(String(resolved.sponsorId).toLowerCase())) {
              linkedDaysSet.add(k);
            }
          }
          let dailyShareCount = 0;
          for (const ev of inRangeEvents) {
            if (ev.name === 'share_clicked' && ev.props?.type === 'daily') {
              const dk = getLagosDateForMs(new Date(ev.created_at).getTime());
              if (linkedDaysSet.has(dk)) dailyShareCount += 1;
            }
          }

          return json(res, 200, {
            report: {
              sponsorName: brandName,
              sponsorIds: cleanIds,
              range: cleanRange,
              timezone: 'Africa/Lagos',
              dateFrom,
              dateTo,
              generatedAt: new Date().toISOString(),
              placements: activePlacements.map((s) => ({
                id: s.id,
                placement: s.placement,
                isActive: Boolean(s.isActive && !s.deletedAt),
                startsAt: s.startsAt,
                endsAt: s.endsAt,
              })),
              totals: {
                impressions: totalImpressions,
                clicks: totalClicks,
                ctr: totalCtr,
              },
              placementBreakdown,
              photoEngagement: {
                status: photoStatus,
                trackedFromDate: photoTrackingStart,
                starts: photoStarts,
                solves: photoSolves,
                completionRate: photoCompletionRate,
                byPlacement: photoByPlacement,
              },
              duelsOnSponsorPhotos: {
                notTracked: duelStatus === 'not_tracked',
                status: duelStatus,
                trackedFromDate: duelTrackingStart,
                started: racesStarted,
                created: racesStarted,
                finished: racesFinished,
                races: racesFinished,
              },
              sponsorShares: {
                status: shareStatus,
                trackedFromDate: shareTrackingStart,
                total: sponsorSharesTotal,
                byType: sponsorSharesByType,
              },
              dailyShares: {
                shares: dailyShareCount,
                linkedDays: linkedDaysSet.size,
              },
              dailyTrend,
            },
          });
        }

        // 1B-3. Audit Log for Sponsor Report PDF Export (Owner & Moderator, zero PII)
        if (sub === '/sponsor-report-export' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          const sponsorId = String(body.sponsorId || '').trim().toLowerCase();
          const rangeVal = String(body.range || '30d').trim().toLowerCase();
          const dateFrom = String(body.dateFrom || '').trim();
          const dateTo = String(body.dateTo || '').trim();
          if (!sponsorId) {
            return json(res, 400, { error: 'sponsorId is required' });
          }
          writeAudit(ctx.user, 'export_sponsor_report', 'sponsor', sponsorId, {
            sponsorId,
            range: rangeVal,
            dateFrom,
            dateTo,
          });
          return json(res, 200, { ok: true, auditId: auditLog[0]?.id || 'local-audit' });
        }

        // 1C. Daily Puzzle 14-Day Schedule (Owner & Moderator)
        if (sub === '/daily' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const daysCount = Math.max(1, Math.min(30, Number(urlObj.searchParams.get('days') || 14)));
          const todayKey = getTodayLagosKey();
          const days = [];
          for (let i = 0; i < daysCount; i++) {
            const dKey = addDaysKey(todayKey, i);
            const resolved = resolveDailyPuzzleForDate(dKey);
            const completionsCount = dailyCompletions.filter((c) => c.dailyDate === dKey).length;
            days.push({
              ...resolved,
              isToday: i === 0,
              completionsCount,
            });
          }
          return json(res, 200, {
            today: todayKey,
            timezone: 'Africa/Lagos',
            days,
          });
        }

        if (sub === '/daily' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          const dateKey = String(body.date || '').trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
            return json(res, 400, { error: 'Valid YYYY-MM-DD date is required' });
          }
          if (!body.puzzleId) {
            dailySchedule.delete(dateKey);
            writeAudit(ctx.admin, 'daily.clear_schedule', 'daily_puzzle', dateKey, { date: dateKey });
            return json(res, 200, { day: resolveDailyPuzzleForDate(dateKey) });
          }
          const gridSize = Number(body.gridSize);
          if (![3, 4, 5].includes(gridSize)) {
            return json(res, 400, { error: 'Grid size must be 3, 4, or 5' });
          }
          const pic = pictures.find(
            (p) => p.id === body.puzzleId && !p.deletedAt && p.status === 'approved'
          );
          if (!pic) {
            return json(res, 400, { error: 'Selected picture must be an approved active puzzle' });
          }
          dailySchedule.set(dateKey, {
            puzzleId: pic.id,
            gridSize,
            createdBy: ctx.user.id,
          });
          writeAudit(ctx.admin, 'daily.schedule_puzzle', 'daily_puzzle', dateKey, {
            date: dateKey,
            puzzleId: pic.id,
            gridSize,
          });
          return json(res, 200, { day: resolveDailyPuzzleForDate(dateKey) });
        }

        // Local-preview-only simulation helper for E2E next-day / missed-day / streak-save tests
        if (sub === '/daily/simulate-offset' && req.method === 'POST') {
          if (!requireAdmin(req, res)) return;
          const body = await readJson(req);
          dailyDayOffset = Math.max(-30, Math.min(60, Math.floor(Number(body.offsetDays) || 0)));
          return json(res, 200, {
            ok: true,
            offsetDays: dailyDayOffset,
            today: getTodayLagosKey(),
          });
        }

        // 2. Pictures
        if (sub === '/pictures' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const includeDeleted = urlObj.searchParams.get('includeDeleted') === '1';
          const list = includeDeleted ? pictures : pictures.filter((p) => !p.deletedAt);
          return json(res, 200, { pictures: list });
        }

        if (sub === '/pictures' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          if (!body.rightsConfirmed) {
            return json(res, 400, { error: 'Rights confirmation is required.' });
          }
          const title = String(body.title || '').trim();
          if (title.length < 2) {
            return json(res, 400, { error: 'Title must be at least 2 characters.' });
          }
          let imageUrl = makeSvgDataUrl(title.slice(0, 8).toUpperCase(), '#26282B', '#FF8A16');
          let storagePath = `admin/${Date.now()}.png`;
          if (typeof body.dataUrl === 'string' && body.dataUrl.startsWith('data:image/')) {
            const match = body.dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
            if (match) {
              const ext = match[1].includes('png') ? 'png' : match[1].includes('webp') ? 'webp' : 'jpg';
              const fname = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
              fs.writeFileSync(path.join(UPLOAD_DIR, fname), Buffer.from(match[2], 'base64'));
              storagePath = `admin/${fname}`;
              imageUrl = `/api/admin-uploads/${fname}`;
            }
          }
          const src = body.source === 'community' ? 'community' : 'admin';
          const pic = {
            id: crypto.randomUUID(),
            authorId: ctx.user.id,
            authorName: body.creditName || ctx.admin.email,
            title,
            category: body.category || 'Art',
            tags: Array.isArray(body.tags) ? body.tags : [],
            imageUrl,
            thumbnailUrl: null,
            storagePath,
            recommendedGridSize: [3, 4, 5].includes(Number(body.recommendedGridSize))
              ? Number(body.recommendedGridSize)
              : 4,
            coinPrice: Math.max(0, Math.min(250, Number(body.coinPrice) || 0)),
            downloadCount: 0,
            flagCount: 0,
            status: src === 'admin' ? 'approved' : 'pending',
            moderationReason: null,
            creditName: body.creditName || null,
            creditLink: body.creditLink || null,
            source: src,
            rightsConfirmed: true,
            isFeatured: Boolean(body.isFeatured),
            communityPickOrder: null,
            deletedAt: null,
            createdAt: new Date().toISOString(),
          };
          pictures.unshift(pic);
          writeAudit(ctx.admin, 'picture.upload', 'puzzle', pic.id, {
            title: pic.title,
            source: pic.source,
            category: pic.category,
            rightsConfirmed: true,
          });
          return json(res, 200, { picture: pic });
        }

        if (sub === '/pictures/reorder' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          const ids = Array.isArray(body.orderedIds) ? body.orderedIds : [];
          ids.forEach((id, idx) => {
            const p = pictures.find((x) => x.id === id);
            if (p) p.communityPickOrder = idx + 1;
          });
          writeAudit(ctx.admin, 'picture.reorder_picks', 'puzzle', null, { orderedIds: ids });
          return json(res, 200, { ok: true });
        }

        const picMatch = sub.match(/^\/pictures\/([^/]+)(?:\/(review|delete|restore))?$/);
        if (picMatch) {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const [, id, op] = picMatch;
          const pic = pictures.find((p) => p.id === decodeURIComponent(id));
          if (!pic) return json(res, 404, { error: 'Picture not found' });

          if (!op && req.method === 'PATCH') {
            const body = await readJson(req);
            if (body.title) pic.title = String(body.title).trim();
            if ('creditName' in body) pic.creditName = body.creditName || null;
            if ('creditLink' in body) pic.creditLink = body.creditLink || null;
            if (body.category) pic.category = body.category;
            if (Array.isArray(body.tags)) pic.tags = body.tags;
            if (typeof body.isFeatured === 'boolean') pic.isFeatured = body.isFeatured;
            writeAudit(ctx.admin, 'picture.update', 'puzzle', pic.id, { title: pic.title });
            return json(res, 200, { picture: pic });
          }

          if (op === 'review' && req.method === 'POST') {
            const body = await readJson(req);
            const decision = String(body.decision || '');
            if (!['approved', 'rejected', 'hidden'].includes(decision)) {
              return json(res, 400, { error: 'Invalid decision' });
            }
            pic.status = decision;
            pic.moderationReason = body.reason || null;
            writeAudit(ctx.admin, `picture.${decision}`, 'puzzle', pic.id, {
              title: pic.title,
              reason: body.reason || null,
            });
            return json(res, 200, { picture: pic });
          }

          if (op === 'delete' && req.method === 'POST') {
            const body = await readJson(req);
            pic.deletedAt = new Date().toISOString();
            pic.status = 'hidden';
            pic.moderationReason = body.reason || 'Soft-deleted by admin';
            writeAudit(ctx.admin, 'picture.soft_delete', 'puzzle', pic.id, {
              title: pic.title,
              reason: pic.moderationReason,
            });
            return json(res, 200, { picture: pic });
          }

          if (op === 'restore' && req.method === 'POST') {
            pic.deletedAt = null;
            pic.status = 'approved';
            pic.moderationReason = null;
            writeAudit(ctx.admin, 'picture.restore', 'puzzle', pic.id, { title: pic.title });
            return json(res, 200, { picture: pic });
          }
        }

        // 3. Reports
        if (sub === '/reports' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const st = urlObj.searchParams.get('status');
          const list = reports
            .filter((r) => (!st || st === 'all' ? true : r.status === st))
            .map(enrichReport);
          return json(res, 200, { reports: list });
        }

        const repMatch = sub.match(/^\/reports\/([^/]+)\/resolve$/);
        if (repMatch && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const rep = reports.find((r) => r.id === decodeURIComponent(repMatch[1]));
          if (!rep) return json(res, 404, { error: 'Report not found' });
          const body = await readJson(req);
          const action = String(body.action || '');
          const note = body.note ? String(body.note).trim() : null;
          const pic = pictures.find((p) => p.id === rep.puzzleId);

          if (action === 'hide_picture' && pic) {
            pic.status = 'hidden';
            rep.status = 'resolved';
          } else if (action === 'delete_picture' && pic) {
            pic.deletedAt = new Date().toISOString();
            pic.status = 'hidden';
            rep.status = 'resolved';
          } else if (action === 'dismiss') {
            rep.status = 'dismissed';
          } else if (action === 'warn_uploader' && pic) {
            const pl = players.get(pic.authorId);
            if (pl) pl.warningsCount += 1;
            warnings.unshift({
              id: crypto.randomUUID(),
              userId: pic.authorId,
              adminId: ctx.user.id,
              reason: note || `Report warning (${rep.reason})`,
              createdAt: new Date().toISOString(),
            });
            rep.status = 'resolved';
          } else if (action === 'ban_uploader' && pic) {
            const pl = players.get(pic.authorId);
            if (pl) {
              pl.banned = true;
              pl.banReason = note || `Banned from report (${rep.reason})`;
            }
            rep.status = 'resolved';
          } else if (action === 'add_note') {
            rep.resolutionNote = note;
          } else {
            return json(res, 400, { error: 'Unsupported report action' });
          }

          if (note) rep.resolutionNote = note;
          if (action !== 'add_note') {
            rep.resolvedBy = ctx.user.id;
            rep.resolvedAt = new Date().toISOString();
          }
          writeAudit(ctx.admin, `report.${action}`, 'report', rep.id, {
            puzzleId: rep.puzzleId,
            note,
          });
          return json(res, 200, { ok: true });
        }

        // 4. Players
        if (sub === '/players' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
          const list = Array.from(players.values())
            .map(enrichPlayer)
            .filter((p) =>
              !q
                ? true
                : p.username.toLowerCase().includes(q) ||
                  p.id.toLowerCase().includes(q) ||
                  (p.email || '').toLowerCase().includes(q)
            );
          return json(res, 200, { players: list });
        }

        // Owner-only recovery code support controls (revoke / issue replacement)
        const recAdminMatch = sub.match(/^\/players\/([^/]+)\/(recovery-revoke|recovery-issue)$/);
        if (recAdminMatch && req.method === 'POST') {
          const ctx = requireOwner(req, res);
          if (!ctx) return;
          const targetId = decodeURIComponent(recAdminMatch[1]);
          const recOp = recAdminMatch[2];
          if (admins.has(targetId)) {
            return json(res, 403, { error: 'Admin accounts cannot use recovery codes.' });
          }
          const body = await readJson(req);
          const reason = String(body.reason || '').trim();
          if (reason.length < 3) {
            return json(res, 400, { error: 'Reason must be at least 3 characters.' });
          }
          const pl = players.get(targetId);
          if (!pl) return json(res, 404, { error: 'Player not found' });

          if (recOp === 'recovery-revoke') {
            const hadCode = localRecoveryCodes.delete(pl.id);
            writeAudit(ctx.admin, 'player.revoke_recovery_code', 'player', pl.id, {
              reason,
              hadCode,
            });
            return json(res, 200, { ok: true, hadCode });
          }

          // recovery-issue: generate CSPRNG code, store ONLY hashes, never log plain code
          const replaced = localRecoveryCodes.has(pl.id);
          const norm = generateLocalRecoveryCode();
          const salt = crypto.randomBytes(16).toString('hex');
          const lookupHash = recoveryHmacHex(`lookup:${norm}`);
          const verifierHash = recoveryHmacHex(`verify:${salt}:${norm}`);
          const nowIso = new Date().toISOString();
          localRecoveryCodes.set(pl.id, {
            userId: pl.id,
            lookupHash,
            salt,
            verifierHash,
            createdAt: nowIso,
            lastRestoredAt: null,
          });
          writeAudit(ctx.admin, 'player.issue_recovery_code', 'player', pl.id, {
            reason,
            replaced,
          });
          return json(res, 200, {
            ok: true,
            code: formatLocalRecoveryCode(norm),
            replaced,
            createdAt: nowIso,
          });
        }

        const plMatch = sub.match(/^\/players\/([^/]+)(?:\/(warn|mute|ban|coins))?$/);
        if (plMatch) {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const [, rawId, op] = plMatch;
          const pl = players.get(decodeURIComponent(rawId));
          if (!pl) return json(res, 404, { error: 'Player not found' });

          if (!op && req.method === 'GET') {
            const uploads = pictures.filter((p) => p.authorId === pl.id);
            const uploadIds = new Set(uploads.map((u) => u.id));
            const rc = localRecoveryCodes.get(pl.id) || null;
            return json(res, 200, {
              player: enrichPlayer(pl),
              uploads,
              reportsAgainst: reports.filter((r) => uploadIds.has(r.puzzleId)).map(enrichReport),
              warnings: warnings.filter((w) => w.userId === pl.id),
              recentTransactions: coinTransactions.filter((t) => t.userId === pl.id),
              recoveryCode: {
                hasCode: Boolean(rc),
                createdAt: rc?.createdAt || null,
                lastRestoredAt: rc?.lastRestoredAt || null,
              },
            });
          }

          const body = await readJson(req);
          if (op === 'warn' && req.method === 'POST') {
            const reason = String(body.reason || '').trim();
            if (reason.length < 2) return json(res, 400, { error: 'Reason required' });
            pl.warningsCount += 1;
            warnings.unshift({
              id: crypto.randomUUID(),
              userId: pl.id,
              adminId: ctx.user.id,
              reason,
              createdAt: new Date().toISOString(),
            });
            writeAudit(ctx.admin, 'player.warn', 'player', pl.id, { reason });
            return json(res, 200, { ok: true });
          }

          if (op === 'mute' && req.method === 'POST') {
            pl.uploadsMuted = Boolean(body.muted);
            writeAudit(
              ctx.admin,
              pl.uploadsMuted ? 'player.mute_uploads' : 'player.unmute_uploads',
              'player',
              pl.id,
              { muted: pl.uploadsMuted }
            );
            return json(res, 200, { ok: true });
          }

          if (op === 'ban' && req.method === 'POST') {
            pl.banned = Boolean(body.banned);
            pl.banReason = pl.banned ? body.reason || 'Policy violation' : null;
            writeAudit(ctx.admin, pl.banned ? 'player.ban' : 'player.unban', 'player', pl.id, {
              banned: pl.banned,
              reason: pl.banReason,
            });
            return json(res, 200, { ok: true });
          }

          if (op === 'coins' && req.method === 'POST') {
            const delta = parseInt(body.delta, 10);
            const reason = String(body.reason || '').trim();
            if (!Number.isFinite(delta) || delta === 0) {
              return json(res, 400, { error: 'Non-zero coin delta required' });
            }
            if (reason.length < 3) {
              return json(res, 400, { error: 'Reason required for coin adjustments' });
            }
            const prev = pl.coins;
            pl.coins = Math.max(0, prev + delta);
            const applied = pl.coins - prev;
            coinTransactions.unshift({
              id: crypto.randomUUID(),
              userId: pl.id,
              username: pl.username,
              delta: applied,
              balanceAfter: pl.coins,
              txType: 'admin_adjustment',
              referenceId: `admin:${Date.now()}`,
              note: reason,
              isOutlier: Math.abs(applied) >= 250,
              outlierReason: Math.abs(applied) >= 250 ? 'Large admin adjustment' : null,
              createdAt: new Date().toISOString(),
            });
            writeAudit(ctx.admin, 'player.adjust_coins', 'player', pl.id, {
              delta: applied,
              newBalance: pl.coins,
              reason,
            });
            return json(res, 200, { ok: true, newBalance: pl.coins });
          }
        }

        // 5. Duels
        if (sub === '/duels' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { duels });
        }

        // 5B. Board Room Admin Moderation (RBAC + aal2 + audit log)
        if (sub === '/board-room' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          cleanupLocalBoardState();
          const nowMs = Date.now();
          const listings = Array.from(localOnlineDuels.values())
            .filter((s) => Boolean(s.boardPostedAt))
            .sort((a, b) => String(b.boardPostedAt).localeCompare(String(a.boardPostedAt)))
            .map((s) => ({
              sessionId: s.id,
              code: s.code,
              hostName: s.host.name,
              gridSize: s.gridSize,
              status: s.status,
              isPublicBoard: Boolean(s.isPublicBoard),
              boardPostedAt: s.boardPostedAt,
              boardExpiresAt: s.boardExpiresAt,
              boardHiddenAt: s.boardHiddenAt || null,
              boardHiddenReason: s.boardHiddenReason || null,
              reportCount: s.boardReportCount || 0,
              pendingRequests: Array.from(localBoardRequests.values()).filter(
                (r) =>
                  r.sessionId === s.id &&
                  r.status === 'pending' &&
                  new Date(r.expiresAt).getTime() > nowMs
              ).length,
              communitySponsorId: s.cachedCommunitySponsorId || null,
              hostBanned: localBoardBannedDevices.has(s.host.deviceId),
            }));
          return json(res, 200, { enabled: boardRoomEnabled, listings });
        }

        const boardActionMatch = sub.match(/^\/board-room\/([^/]+)\/(hide|ban)$/);
        if (boardActionMatch && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const sid = decodeURIComponent(boardActionMatch[1]);
          const s = localOnlineDuels.get(sid);
          if (!s) return json(res, 404, { error: 'Board listing not found' });
          const body = await readJson(req);
          const nowIso = new Date().toISOString();
          if (boardActionMatch[2] === 'hide') {
            s.isPublicBoard = false;
            s.boardHiddenAt = nowIso;
            s.boardHiddenReason = String(body.reason || '').trim() || 'Hidden by admin';
            for (const r of localBoardRequests.values()) {
              if (r.sessionId === s.id && r.status === 'pending') {
                r.status = 'rejected';
                r.respondedAt = nowIso;
              }
            }
            writeAudit(ctx.admin, 'board.hide_listing', 'duel', s.id, {
              code: s.code,
              reason: s.boardHiddenReason,
            });
            return json(res, 200, { ok: true, sessionId: s.id });
          }
          // Ban host device from Board Room
          const reason = String(body.reason || '').trim() || 'Banned from Board Room by admin';
          localBoardBannedDevices.add(s.host.deviceId);
          let hiddenListings = 0;
          for (const other of localOnlineDuels.values()) {
            if (other.host.deviceId === s.host.deviceId && (other.isPublicBoard || other.id === s.id)) {
              other.isPublicBoard = false;
              other.boardHiddenAt = other.boardHiddenAt || nowIso;
              other.boardHiddenReason = reason;
              hiddenListings += 1;
            }
          }
          for (const r of localBoardRequests.values()) {
            const rs = localOnlineDuels.get(r.sessionId);
            if (
              r.status === 'pending' &&
              (r.requesterDeviceId === s.host.deviceId || rs?.host.deviceId === s.host.deviceId)
            ) {
              r.status = 'rejected';
              r.respondedAt = nowIso;
            }
          }
          writeAudit(ctx.admin, 'board.ban_host', 'duel', s.id, {
            code: s.code,
            reason,
            hiddenListings,
          });
          return json(res, 200, { ok: true, sessionId: s.id, hiddenListings });
        }

        // 5C. Owner-only Board Room Kill Switch
        if (sub === '/settings/board-room' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { enabled: boardRoomEnabled });
        }

        if (sub === '/settings/board-room' && req.method === 'POST') {
          const ctx = requireOwner(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          boardRoomEnabled = Boolean(body.enabled);
          writeAudit(ctx.admin, 'settings.board_room_toggle', 'setting', 'board_room_enabled', {
            enabled: boardRoomEnabled,
          });
          return json(res, 200, { ok: true, enabled: boardRoomEnabled });
        }

        // 5D. Owner-only Race Alerts Kill Switch
        if (sub === '/settings/race-alerts' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { enabled: raceAlertsEnabled });
        }

        if (sub === '/settings/race-alerts' && req.method === 'POST') {
          const ctx = requireOwner(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          raceAlertsEnabled = Boolean(body.enabled);
          writeAudit(ctx.admin, 'settings.race_alerts_toggle', 'setting', 'race_alerts_enabled', {
            enabled: raceAlertsEnabled,
          });
          return json(res, 200, { ok: true, enabled: raceAlertsEnabled });
        }

        const duelMatch = sub.match(/^\/duels\/([^/]+)\/(flag|end)$/);
        if (duelMatch && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const room = duels.find((d) => d.id === decodeURIComponent(duelMatch[1]));
          if (!room) return json(res, 404, { error: 'Duel room not found' });
          const body = await readJson(req);
          if (duelMatch[2] === 'flag') {
            room.flaggedSuspicious = Boolean(body.flagged);
            room.suspiciousReason = room.flaggedSuspicious ? body.reason || 'Flagged by admin' : null;
            writeAudit(
              ctx.admin,
              room.flaggedSuspicious ? 'duel.flag_suspicious' : 'duel.clear_suspicious',
              'duel',
              room.id,
              { code: room.code, reason: room.suspiciousReason }
            );
            return json(res, 200, { ok: true });
          }
          room.status = 'ended';
          room.updatedAt = new Date().toISOString();
          writeAudit(ctx.admin, 'duel.end_room', 'duel', room.id, {
            code: room.code,
            reason: body.reason || 'Ended stuck room',
          });
          return json(res, 200, { ok: true });
        }

        // 6. Coins
        if (sub === '/coins' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { transactions: coinTransactions });
        }

        // 7. Sponsors
        if (sub === '/sponsors' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { sponsors });
        }

        if (sub === '/sponsors' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          let item = body.id ? sponsors.find((s) => s.id === body.id) : null;
          if (item) {
            Object.assign(item, {
              name: body.name || item.name,
              logoUrl: body.logoUrl ?? item.logoUrl,
              creditLink: body.creditLink ?? item.creditLink,
              placement: body.placement || item.placement,
              startsAt: body.startsAt || item.startsAt,
              endsAt: body.endsAt ?? item.endsAt,
              isActive: typeof body.isActive === 'boolean' ? body.isActive : item.isActive,
              notes: body.notes ?? item.notes,
            });
            writeAudit(ctx.admin, 'sponsor.update', 'sponsor', item.id, { name: item.name });
          } else {
            item = {
              id: crypto.randomUUID(),
              name: String(body.name || '').trim(),
              logoUrl: body.logoUrl || null,
              creditLink: body.creditLink || null,
              placement: body.placement || 'sponsored_pack',
              startsAt: body.startsAt || new Date().toISOString(),
              endsAt: body.endsAt || null,
              isActive: body.isActive !== false,
              notes: body.notes || null,
              deletedAt: null,
              createdAt: new Date().toISOString(),
            };
            sponsors.unshift(item);
            writeAudit(ctx.admin, 'sponsor.create', 'sponsor', item.id, { name: item.name });
          }
          return json(res, 200, { sponsor: item });
        }

        // F11: Sponsor logo upload (rejects SVG, allows only PNG/JPEG/WebP)
        if (sub === '/sponsors/upload-logo' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          const contentType = String(body.contentType || '').toLowerCase();
          const filename = String(body.filename || '').toLowerCase();
          const allowedMime = new Set(['image/png', 'image/jpeg', 'image/webp']);
          if (
            contentType === 'image/svg+xml' ||
            filename.endsWith('.svg') ||
            !allowedMime.has(contentType)
          ) {
            return json(res, 400, {
              ok: false,
              error: 'Unsupported sponsor logo format. Only PNG, JPEG, and WebP are allowed (SVG uploads are disabled).',
            });
          }
          const publicUrl =
            typeof body.dataUrl === 'string' && body.dataUrl.startsWith('data:image/')
              ? body.dataUrl
              : makeSvgDataUrl('LOGO', '#26282B', '#FF8A16');
          return json(res, 200, { ok: true, publicUrl });
        }

        const spMatch = sub.match(/^\/sponsors\/([^/]+)\/(delete|restore)$/);
        if (spMatch && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const item = sponsors.find((s) => s.id === decodeURIComponent(spMatch[1]));
          if (!item) return json(res, 404, { error: 'Sponsor not found' });
          const restore = spMatch[2] === 'restore';
          item.deletedAt = restore ? null : new Date().toISOString();
          writeAudit(ctx.admin, restore ? 'sponsor.restore' : 'sponsor.soft_delete', 'sponsor', item.id, { name: item.name });
          return json(res, 200, { ok: true });
        }

        // 8. Announcements
        if (sub === '/announcements' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { announcements });
        }

        if (sub === '/announcements' && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          let item = body.id ? announcements.find((a) => a.id === body.id) : null;
          if (item) {
            Object.assign(item, {
              title: body.title || item.title,
              message: body.message || item.message,
              startsAt: body.startsAt || item.startsAt,
              endsAt: body.endsAt ?? item.endsAt,
              isEnabled: typeof body.isEnabled === 'boolean' ? body.isEnabled : item.isEnabled,
            });
            writeAudit(ctx.admin, 'announcement.update', 'announcement', item.id, { title: item.title });
          } else {
            item = {
              id: crypto.randomUUID(),
              title: String(body.title || '').trim(),
              message: String(body.message || '').trim(),
              startsAt: body.startsAt || new Date().toISOString(),
              endsAt: body.endsAt || null,
              isEnabled: body.isEnabled !== false,
              deletedAt: null,
              createdAt: new Date().toISOString(),
            };
            announcements.unshift(item);
            writeAudit(ctx.admin, 'announcement.create', 'announcement', item.id, { title: item.title });
          }
          return json(res, 200, { announcement: item });
        }

        const annMatch = sub.match(/^\/announcements\/([^/]+)\/(delete|restore)$/);
        if (annMatch && req.method === 'POST') {
          const ctx = requireAdmin(req, res);
          if (!ctx) return;
          const item = announcements.find((a) => a.id === decodeURIComponent(annMatch[1]));
          if (!item) return json(res, 404, { error: 'Announcement not found' });
          const restore = annMatch[2] === 'restore';
          item.deletedAt = restore ? null : new Date().toISOString();
          writeAudit(ctx.admin, restore ? 'announcement.restore' : 'announcement.soft_delete', 'announcement', item.id, { title: item.title });
          return json(res, 200, { ok: true });
        }

        // 9. Admins Roster & Owner-only Role Management
        if (sub === '/admins' && req.method === 'GET') {
          if (!requireAdmin(req, res)) return;
          return json(res, 200, { admins: Array.from(admins.values()) });
        }

        if (sub === '/admins/invite' && req.method === 'POST') {
          const ctx = requireOwner(req, res);
          if (!ctx) return;
          const body = await readJson(req);
          const email = String(body.email || '').trim().toLowerCase();
          if (!email || !email.includes('@')) {
            return json(res, 400, { error: 'Valid email is required' });
          }
          let target = Array.from(users.values()).find((u) => u.email === email);
          if (!target) {
            target = { id: crypto.randomUUID(), email, password: 'InvitedModPassword123!' };
            users.set(target.id, target);
          }
          const existing = admins.get(target.id);
          if (existing?.role === 'owner') {
            return json(res, 409, { error: 'User is already an owner' });
          }
          const entry = {
            userId: target.id,
            email,
            role: 'moderator',
            createdAt: new Date().toISOString(),
          };
          admins.set(target.id, entry);
          writeAudit(ctx.admin, 'admin.invite_moderator', 'admin', target.id, { email });
          return json(res, 200, { admin: entry });
        }

        const admDelMatch = sub.match(/^\/admins\/([^/]+)$/);
        if (admDelMatch && req.method === 'DELETE') {
          const ctx = requireOwner(req, res);
          if (!ctx) return;
          const uid = decodeURIComponent(admDelMatch[1]);
          const target = admins.get(uid);
          if (!target) return json(res, 404, { error: 'Admin not found' });
          if (target.role === 'owner' || uid === ctx.user.id) {
            return json(res, 403, { error: 'Cannot remove owner account' });
          }
          admins.delete(uid);
          writeAudit(ctx.admin, 'admin.remove_moderator', 'admin', uid, { email: target.email });
          return json(res, 200, { ok: true });
        }

        // 10. Audit Log (Strictly Read-Only — DELETE/PATCH always 403)
        if (sub.startsWith('/audit-log')) {
          if (req.method !== 'GET') {
            if (!requireAdmin(req, res)) return;
            return json(res, 403, {
              error: 'Forbidden: audit_log is immutable and cannot be modified or deleted',
            });
          }
          if (!requireAdmin(req, res)) return;
          const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
          const entries = !q
            ? auditLog
            : auditLog.filter(
                (e) =>
                  e.action.toLowerCase().includes(q) ||
                  e.targetType.toLowerCase().includes(q) ||
                  (e.adminEmail || '').toLowerCase().includes(q) ||
                  JSON.stringify(e.details).toLowerCase().includes(q)
              );
          return json(res, 200, { entries });
        }

        return json(res, 404, { error: 'Not found' });
      } catch (err) {
        return json(res, 400, { error: err instanceof Error ? err.message : 'Bad request' });
      }
    }

    // =========================================================================
    // STATIC EXPO WEB DIST/ SERVING + SPA FALLBACK
    // =========================================================================
    const cleanRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    let filePath = path.join(DIST_DIR, cleanRel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const indexInside = path.join(filePath, 'index.html');
      filePath = fs.existsSync(indexInside) ? indexInside : path.join(DIST_DIR, 'index.html');
    }
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('dist/index.html not found. Run npm run build:pwa first.');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  const port = options.port ?? Number(process.env.ADMIN_PREVIEW_PORT || 4173);
  return {
    server,
    port,
    credentials: {
      owner: { email: ownerEmail, password: ownerPassword },
      moderator: { email: modEmail, password: modPassword },
      player: { email: playerEmail, password: playerPassword },
    },
    // Test-only helpers (not exposed via HTTP) for deterministic F1/F3/F6 verification
    _backdateSoloRun: (runId, secondsAgo) => {
      const run = soloRuns.get(runId);
      if (run) run.startedAtMs = Date.now() - secondsAgo * 1000;
    },
    _backdateDailyAttempt: (playerId, secondsAgo) => {
      const todayKey = getLagosDateForMs(getServerNowMs());
      const attempt = dailyAttempts.get(`${todayKey}:${playerId}`);
      if (attempt) attempt.startedAtMs = Date.now() - secondsAgo * 1000;
    },
    _localTotpCode: LOCAL_TOTP_CODE,
    _seedTestPlayer: ({ email, password, username, ageHours = 0 }) => {
      const id = crypto.randomUUID();
      const cleanEmail = email.toLowerCase();
      users.set(id, { id, email: cleanEmail, password });
      players.set(id, {
        id,
        username,
        email: cleanEmail,
        coins: 200,
        dailyStreak: 0,
        gamesPlayed: 0,
        duelWins: 0,
        duelLosses: 0,
        warningsCount: 0,
        uploadsMuted: false,
        banned: false,
        banReason: null,
        createdAt: new Date(Date.now() - ageHours * 3600 * 1000).toISOString(),
      });
      return { id, email: cleanEmail, password };
    },
    _getPicture: (id) => pictures.find((p) => p.id === id) || null,
    _getPushSubscriptions: () => Array.from(localPushSubscriptions.values()),
    _getPushDeliveries: () => localPushSentAudit.slice(),
    _clearPushDeliveries: () => {
      localPushSentAudit.length = 0;
    },
    _getRecoveryCodeRecords: () => Array.from(localRecoveryCodes.values()),
    _getRecoveryAttempts: () => localRecoveryAttempts.slice(),
    _clearRecoveryAttempts: () => {
      localRecoveryAttempts.length = 0;
    },
    _seedCommunityPicture: ({ title = 'Test Photo', coinPrice = 30 } = {}) => {
      const id = crypto.randomUUID();
      const pic = {
        id,
        authorId: '00000000-0000-4000-8000-000000000004',
        authorName: 'ZaraFrames',
        title,
        category: 'Nature',
        tags: ['test'],
        imageUrl: makeSvgDataUrl('TEST', '#25262A', '#FF8A16'),
        thumbnailUrl: null,
        storagePath: `00000000-0000-4000-8000-000000000004/${id}.jpg`,
        recommendedGridSize: 4,
        coinPrice,
        downloadCount: 0,
        flagCount: 0,
        status: 'approved',
        moderationReason: null,
        creditName: 'ZaraFrames',
        creditLink: null,
        source: 'community',
        rightsConfirmed: true,
        isFeatured: false,
        communityPickOrder: null,
        deletedAt: null,
        createdAt: new Date().toISOString(),
      };
      pictures.push(pic);
      return pic;
    },
    _expireLocalDuel: (sessionId) => {
      const s = localOnlineDuels.get(sessionId);
      if (s) {
        const past = new Date(Date.now() - 60_000).toISOString();
        s.expiresAt = past;
        if (s.boardExpiresAt) s.boardExpiresAt = past;
      }
    },
    start: () =>
      new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => {
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      }),
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

// Run directly as CLI server
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const srv = createLocalAdminServer();
  srv.start().then((port) => {
    console.log(`TileCraft Local Admin Preview Server running at http://127.0.0.1:${port}`);
    console.log(`  Player App: http://127.0.0.1:${port}/`);
    console.log(`  Admin App:  http://127.0.0.1:${port}/admin`);
    console.log(`  Preview Accounts (local-only):`);
    console.log(`    Owner:     ${srv.credentials.owner.email} / ${srv.credentials.owner.password}`);
    console.log(`    Moderator: ${srv.credentials.moderator.email} / ${srv.credentials.moderator.password}`);
    console.log(`    Player:    ${srv.credentials.player.email} / ${srv.credentials.player.password}`);
  });
}
