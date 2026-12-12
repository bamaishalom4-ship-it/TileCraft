// Supabase Edge Function: `online-duel`
// Authoritative 2-player head-to-head single-size photo race coordinator.
// Deploy ONLY when explicitly approved: `npx supabase functions deploy online-duel --no-verify-jwt`
// Required secrets (auto-injected by Supabase): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

// @ts-ignore Deno runtime import
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MAX_PHOTO_BYTES = 8 * 1024 * 1024; // 8 MB
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const UNJOINED_TTL_MS = 15 * 60 * 1000; // 15 minutes
const JOINED_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const DISCONNECT_FORFEIT_MS = 30 * 1000; // 30 seconds mid-race disconnect forfeit
const REJOIN_WINDOW_MS = 10 * 60 * 1000; // 10 minutes rejoin window
const MAX_WRONG_TRIES_PER_MIN = 5;
const COUNTDOWN_TOTAL_MS = 3400;

// Board Room constants (all enforced server-side)
const BOARD_LISTING_TTL_MS = 5 * 60 * 1000; // 5 minutes
const BOARD_REQUEST_TTL_MS = 60 * 1000; // 60 seconds
const BOARD_AUTO_HIDE_REPORT_THRESHOLD = 3; // Configurable auto-hide threshold
const BOARD_MAX_LISTINGS_PER_HOUR = 5;
const BOARD_MAX_REQUESTS_PER_HOUR = 10;
const BOARD_MAX_LISTINGS_PER_HOUR_PER_NET = 15; // NAT-friendly burst ceiling against deviceId rotation
const BOARD_MAX_REQUESTS_PER_HOUR_PER_NET = 30; // NAT-friendly burst ceiling against deviceId rotation
const BOARD_MAX_REPORTS_PER_24H_PER_NET = 15;
const BOARD_MAX_PUSHES_PER_HOST_PER_HOUR = 10;
const PUSH_TTL_SECONDS = 60;
const CLEANUP_MIN_INTERVAL_MS = 60 * 1000; // Throttle cleanup_expired to once per minute per isolate
const DEVICE_ID_RE = /^[A-Za-z0-9_.:-]{8,128}$/;

let lastCleanupAtMs = 0;

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Uint8Array {
  const clean = str.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const binary = atob(clean + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
  );
  return new Uint8Array(sig);
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const prk = await hmacSha256(salt, ikm);
  const t = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return t.slice(0, length);
}

async function buildVapidAuthHeader(
  endpoint: string,
  vapidPublicKey: string,
  vapidPrivateKey: string,
  vapidSubject: string
): Promise<string> {
  const origin = new URL(endpoint).origin;
  const pubBytes = base64UrlDecode(vapidPublicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID public key');
  }
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: base64UrlEncode(pubBytes.slice(1, 33)),
      y: base64UrlEncode(pubBytes.slice(33, 65)),
      d: vapidPrivateKey,
      ext: false,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const enc = new TextEncoder();
  const headerB64 = base64UrlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;
  const payloadB64 = base64UrlEncode(
    enc.encode(JSON.stringify({ aud: origin, exp, sub: vapidSubject }))
  );
  const unsigned = `${headerB64}.${payloadB64}`;
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    enc.encode(unsigned)
  );
  return `vapid t=${unsigned}.${base64UrlEncode(new Uint8Array(sigBuf))}, k=${vapidPublicKey}`;
}

async function encryptPushPayload(
  plaintext: string,
  p256dh: string,
  auth: string
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlDecode(p256dh);
  const authSecret = base64UrlDecode(auth);
  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04 || authSecret.length !== 16) {
    throw new Error('Invalid subscription encryption keys');
  }
  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes.buffer.slice(uaPublicBytes.byteOffset, uaPublicBytes.byteOffset + uaPublicBytes.byteLength) as ArrayBuffer,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256)
  );
  const enc = new TextEncoder();
  const ikm = await hkdf(
    authSecret,
    ecdhSecret,
    concatBytes(enc.encode('WebPush: info\0'), uaPublicBytes, asPublicRaw),
    32
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aesKey = await crypto.subtle.importKey(
    'raw',
    cek.buffer.slice(cek.byteOffset, cek.byteOffset + cek.byteLength) as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const padded = concatBytes(enc.encode(plaintext), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce.buffer.slice(nonce.byteOffset, nonce.byteOffset + nonce.byteLength) as ArrayBuffer },
      aesKey,
      padded.buffer.slice(padded.byteOffset, padded.byteOffset + padded.byteLength) as ArrayBuffer
    )
  );
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  return concatBytes(salt, rs, new Uint8Array([asPublicRaw.length]), asPublicRaw, ciphertext);
}

const BLOCKED_NICKNAME_TERMS = [
  'fuck', 'shit', 'bitch', 'bastard', 'asshole', 'dick', 'cock', 'pussy', 'cunt',
  'whore', 'slut', 'faggot', 'fag', 'nigger', 'nigga', 'retard', 'rape', 'rapist',
  'nazi', 'hitler', 'porn', 'sex', 'nude', 'nudes', 'onlyfans', 'kys', 'killurself',
  'suicide', 'pedo', 'molest', 'scam', 'telegram', 'whatsapp',
];
const NICK_URL_RE = /(?:https?:\/\/|www\.)\S+/gi;
const NICK_DOMAIN_RE = /\b[a-z0-9-]{2,}\.(?:com|net|org|io|gg|me|app|co|xyz|tv|ly|ng|uk|us|ru|cn|link|shop|site|online)\b(?:\/\S*)?/gi;
const NICK_HANDLE_RE = /@[a-z0-9._-]{2,}/gi;

function normalizeProfanity(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/[4@]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/(.)\1{2,}/g, '$1');
}

function validateBoardNickname(
  raw: unknown,
  fallback?: string
): { ok: true; nickname: string } | { ok: false; reason: string } {
  const input = typeof raw === 'string' ? raw : '';
  let stripped = input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(NICK_URL_RE, ' ')
    .replace(NICK_DOMAIN_RE, ' ')
    .replace(NICK_HANDLE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const candidates = [
    normalizeProfanity(input),
    normalizeProfanity(stripped),
    normalizeProfanity(stripped).replace(/\s+/g, ''),
  ];
  for (const text of candidates) {
    if (!text) continue;
    const words = text.split(/\s+/).filter(Boolean);
    for (const term of BLOCKED_NICKNAME_TERMS) {
      if (term.length <= 3 ? words.includes(term) : text.includes(term)) {
        return { ok: false, reason: 'Please choose a friendly nickname without offensive words.' };
      }
    }
  }

  if (input.trim().length > 0 && stripped.length === 0) {
    return { ok: false, reason: 'Nicknames cannot be links or social handles.' };
  }

  stripped = stripped.slice(0, 18).trim();
  if (stripped.length === 0 && fallback) {
    stripped = fallback.trim().slice(0, 18);
  }
  if (stripped.length < 2) {
    return { ok: false, reason: 'Nickname must be at least 2 characters.' };
  }
  return { ok: true, nickname: stripped };
}

async function computeBlockToken(targetDeviceId: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`tc-board-blk:${salt}:${targetDeviceId}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `blk_${hex.slice(0, 16)}`;
}

async function computeNetHash(req: Request, salt: string): Promise<string | null> {
  const raw =
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-real-ip') ??
    (req.headers.get('x-forwarded-for') ?? '').split(',')[0] ??
    '';
  const ip = raw.trim().toLowerCase();
  if (!ip || ip.length > 64) return null;
  const data = new TextEncoder().encode(`tc-board-net:${salt}:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `net_${hex.slice(0, 16)}`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function random6DigitCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1000000).padStart(6, '0');
}

function randomSeed(): number {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return (arr[0] % 2147483640) + 1;
}

function cleanNickname(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 18);
  return cleaned.length > 0 ? cleaned : fallback;
}

function parseGridSize(raw: unknown): 3 | 4 | 5 {
  const n = Number(raw);
  if (n === 4 || n === 5) return n;
  return 3;
}

function isSolvedBoard(board: unknown, gridSize: number): boolean {
  if (!Array.isArray(board) || board.length !== gridSize * gridSize) return false;
  for (let i = 0; i < board.length - 1; i++) {
    if (board[i] !== i + 1) return false;
  }
  return board[board.length - 1] === 0;
}

function minPlausibleMs(gridSize: number): number {
  return gridSize === 3 ? 4000 : gridSize === 4 ? 12000 : 30000;
}

const MAX_DUEL_MOVE_HISTORY = 50000;
const MAX_DUEL_REPORTS_PER_24H = 5;

function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function countInversions(board: number[]): number {
  let inv = 0;
  for (let i = 0; i < board.length - 1; i++) {
    const l = board[i];
    if (l === 0) continue;
    for (let j = i + 1; j < board.length; j++) {
      const r = board[j];
      if (r !== 0 && l > r) inv++;
    }
  }
  return inv;
}

function isSolvableBoard(board: number[], gridSize: number): boolean {
  const inversions = countInversions(board);
  const blankIdx = board.indexOf(0);
  const blankRowFromBottom = gridSize - Math.floor(blankIdx / gridSize);
  return gridSize % 2 === 1
    ? inversions % 2 === 0
    : (inversions + blankRowFromBottom) % 2 === 1;
}

function ensureSolvableBoard(board: number[], gridSize: number): number[] {
  const copy = [...board];
  if (isSolvableBoard(copy, gridSize)) return copy;
  let first = -1;
  let second = -1;
  for (let i = 0; i < copy.length; i++) {
    if (copy[i] !== 0) {
      if (first === -1) first = i;
      else {
        second = i;
        break;
      }
    }
  }
  if (first !== -1 && second !== -1) {
    const tmp = copy[first];
    copy[first] = copy[second];
    copy[second] = tmp;
  }
  return copy;
}

function computeManhattan(board: number[], gridSize: number): number {
  let d = 0;
  for (let i = 0; i < board.length; i++) {
    const tile = board[i];
    if (tile === 0) continue;
    d +=
      Math.abs(Math.floor(i / gridSize) - Math.floor((tile - 1) / gridSize)) +
      Math.abs((i % gridSize) - ((tile - 1) % gridSize));
  }
  return d;
}

function applySlideTile(board: number[], tileIndex: number, gridSize: number): boolean {
  if (!Number.isInteger(tileIndex) || tileIndex < 0 || tileIndex >= board.length) return false;
  if (board[tileIndex] === 0) return false;
  const blankIndex = board.indexOf(0);
  const tileRow = Math.floor(tileIndex / gridSize);
  const tileCol = tileIndex % gridSize;
  const blankRow = Math.floor(blankIndex / gridSize);
  const blankCol = blankIndex % gridSize;
  if (tileRow !== blankRow && tileCol !== blankCol) return false;

  if (tileRow === blankRow) {
    const step = tileCol < blankCol ? -1 : 1;
    for (let col = blankCol; col !== tileCol; col += step) {
      board[tileRow * gridSize + col] = board[tileRow * gridSize + col + step];
    }
    board[tileIndex] = 0;
  } else {
    const step = tileRow < blankRow ? -1 : 1;
    for (let row = blankRow; row !== tileRow; row += step) {
      board[row * gridSize + tileCol] = board[(row + step) * gridSize + tileCol];
    }
    board[tileIndex] = 0;
  }
  return true;
}

function generateSeededDuelBoard(gridSize: number, seed: number): number[] {
  const rng = createSeededRng(seed);
  const total = gridSize * gridSize;
  for (let attempt = 0; attempt < 20; attempt++) {
    const board = new Array<number>(total);
    for (let i = 0; i < total - 1; i++) board[i] = i + 1;
    board[total - 1] = 0;
    for (let i = total - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = board[i];
      board[i] = board[j];
      board[j] = tmp;
    }
    const candidate = ensureSolvableBoard(board, gridSize);
    if (!isSolvedBoard(candidate, gridSize) && computeManhattan(candidate, gridSize) >= gridSize) {
      return candidate;
    }
  }
  const fallback = new Array<number>(total);
  for (let i = 0; i < total - 1; i++) fallback[i] = i + 1;
  fallback[total - 1] = 0;
  applySlideTile(fallback, total - 2, gridSize);
  applySlideTile(fallback, total - 2 - gridSize, gridSize);
  return fallback;
}

function verifyMoveSequenceAgainstSeed(
  gridSize: number,
  seed: number,
  moveHistory: unknown,
  finalBoard: unknown,
  claimedMoves: number
): { ok: true } | { ok: false; reason: string } {
  if (!Array.isArray(moveHistory) || moveHistory.length < 1 || moveHistory.length > MAX_DUEL_MOVE_HISTORY) {
    return { ok: false, reason: 'A valid move sequence is required to verify duel completion.' };
  }
  if (claimedMoves !== moveHistory.length) {
    return { ok: false, reason: 'Reported move count does not match submitted move sequence.' };
  }
  const board = generateSeededDuelBoard(gridSize, seed);
  for (let i = 0; i < moveHistory.length; i++) {
    const idx = Number(moveHistory[i]);
    if (!applySlideTile(board, idx, gridSize)) {
      return { ok: false, reason: `Illegal move at step ${i + 1}.` };
    }
  }
  if (!isSolvedBoard(board, gridSize)) {
    return { ok: false, reason: 'Submitted move sequence does not reach the solved board.' };
  }
  if (!Array.isArray(finalBoard) || finalBoard.length !== board.length) {
    return { ok: false, reason: 'Final board mismatch.' };
  }
  for (let i = 0; i < board.length; i++) {
    if (finalBoard[i] !== board[i]) {
      return { ok: false, reason: 'Final board does not match replayed moves.' };
    }
  }
  return { ok: true };
}

// @ts-ignore Deno.serve global
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ ok: false, errorCode: 'server_error', message: 'Method not allowed' }, 405);
  }

  // @ts-ignore Deno.env
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  // @ts-ignore Deno.env
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  // @ts-ignore Deno.env
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim();
  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, errorCode: 'server_error', message: 'Backend secrets missing' }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
      },
    },
  });

  // Server-truth caller identity from verified Supabase Auth JWT (never trust client-sent role/userId)
  const rawAuthHeader = req.headers.get('Authorization') ?? '';
  const bearerMatch = rawAuthHeader.match(/^Bearer\s+(.+)$/i);
  const callerJwt = bearerMatch ? bearerMatch[1].trim() : '';
  let callerUserId: string | null = null;
  if (callerJwt && callerJwt !== anonKey && callerJwt !== serviceKey) {
    try {
      const { data: userData } = await supabase.auth.getUser(callerJwt);
      if (userData?.user?.id) {
        callerUserId = String(userData.user.id);
      }
    } catch {
      callerUserId = null;
    }
  }

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return json({ ok: false, errorCode: 'server_error', message: 'Invalid JSON body' }, 400);
  }

  const action = String(payload.action ?? '');
  const deviceId = String(payload.deviceId ?? '').trim();
  const blockSalt = serviceKey.slice(0, 24);
  const netHash = await computeNetHash(req, blockSalt);
  const blockedTokenSet = new Set<string>(
    Array.isArray(payload.blockedTokens)
      ? payload.blockedTokens
          .filter((t): t is string => typeof t === 'string' && /^blk_[a-f0-9]{12,32}$/i.test(t))
          .slice(0, 200)
      : []
  );

  const isBoardRoomEnabled = async (): Promise<boolean> => {
    const { data } = await supabase
      .from('app_settings')
      .select('value_bool')
      .eq('key', 'board_room_enabled')
      .maybeSingle();
    return data?.value_bool !== false;
  };

  const isRaceAlertsEnabled = async (): Promise<boolean> => {
    const { data } = await supabase
      .from('app_settings')
      .select('value_bool')
      .eq('key', 'race_alerts_enabled')
      .maybeSingle();
    return data?.value_bool !== false;
  };

  // @ts-ignore Deno.env
  const vapidPublicKey = (Deno.env.get('VAPID_PUBLIC_KEY') ?? '').trim();
  // @ts-ignore Deno.env
  const vapidPrivateKey = (Deno.env.get('VAPID_PRIVATE_KEY') ?? '').trim();
  // @ts-ignore Deno.env
  const vapidSubject = (Deno.env.get('VAPID_SUBJECT') ?? 'mailto:madebykubo@gmail.com').trim();

  if (action === 'board_status') {
    const [enabled, raceAlertsEnabled] = await Promise.all([
      isBoardRoomEnabled(),
      isRaceAlertsEnabled(),
    ]);
    return json({ ok: true, data: { enabled, raceAlertsEnabled } });
  }

  if (!DEVICE_ID_RE.test(deviceId)) {
    return json({ ok: false, errorCode: 'server_error', message: 'Missing or invalid device identifier' }, 400);
  }

  // Server-truth role helpers: when host_user_id / guest_user_id is recorded, require
  // verified JWT user id match (never trust any client-sent host flag or spoofed deviceId).
  // Legacy rows without host_user_id/guest_user_id fall back to deviceId.
  const isCallerHost = (session: Record<string, unknown>): boolean => {
    const hostUid = session.host_user_id ? String(session.host_user_id) : null;
    if (hostUid) {
      return Boolean(callerUserId && callerUserId === hostUid);
    }
    return String(session.host_device_id ?? '') === deviceId;
  };

  const isCallerGuest = (session: Record<string, unknown>): boolean => {
    const guestUid = session.guest_user_id ? String(session.guest_user_id) : null;
    if (guestUid) {
      return Boolean(callerUserId && callerUserId === guestUid);
    }
    return Boolean(session.guest_device_id && String(session.guest_device_id) === deviceId);
  };

  const resolveCallerRole = (session: Record<string, unknown>): 'host' | 'guest' | null => {
    if (isCallerHost(session)) return 'host';
    if (isCallerGuest(session)) return 'guest';
    return null;
  };

  const sendHostJoinRequestPush = async (params: {
    session: Record<string, unknown>;
    requestId: string;
    requesterDeviceId: string;
    requesterName: string;
    expiresAt: string;
  }): Promise<void> => {
    try {
      if (!vapidPublicKey || !vapidPrivateKey) return;
      if (!(await isRaceAlertsEnabled())) return;

      const hostDeviceId = String(params.session.host_device_id ?? '');
      if (!hostDeviceId || hostDeviceId === params.requesterDeviceId) return;

      // Double-check session is open, unhidden, unexpired, and host is not banned
      const nowMs = Date.now();
      if (
        !params.session.is_public_board ||
        params.session.board_hidden_at ||
        params.session.status !== 'waiting' ||
        params.session.guest_device_id ||
        !params.session.board_expires_at ||
        new Date(String(params.session.board_expires_at)).getTime() <= nowMs ||
        new Date(String(params.session.expires_at)).getTime() <= nowMs
      ) {
        return;
      }
      if (await isDeviceBoardBanned(hostDeviceId)) return;

      // Load host's subscription ONLY (never the joiner or anyone else)
      const { data: sub } = await supabase
        .from('push_subscriptions')
        .select('device_id, endpoint, p256dh, auth, blocked_tokens')
        .eq('device_id', hostDeviceId)
        .maybeSingle();

      if (!sub?.endpoint || !sub?.p256dh || !sub?.auth) return;

      // Skip if joiner is blocked on host's device (opaque salted token match)
      const blockedArr = Array.isArray(sub.blocked_tokens)
        ? (sub.blocked_tokens as string[])
        : [];
      if (blockedArr.length > 0) {
        const reqTok = await computeBlockToken(params.requesterDeviceId, blockSalt);
        if (blockedArr.includes(reqTok)) return;
      }

      // Enforce <= 10 pushes per host per rolling hour
      const oneHourAgo = new Date(nowMs - 60 * 60 * 1000).toISOString();
      const { count: hostPushCount } = await supabase
        .from('push_delivery_log')
        .select('id', { count: 'exact', head: true })
        .eq('host_device_id', hostDeviceId)
        .gte('created_at', oneHourAgo);

      if ((hostPushCount ?? 0) >= BOARD_MAX_PUSHES_PER_HOST_PER_HOUR) return;

      // Enforce <= 1 push per join request via unique(request_id)
      const { error: logErr } = await supabase.from('push_delivery_log').insert({
        host_device_id: hostDeviceId,
        request_id: params.requestId,
        session_id: String(params.session.id),
      });
      if (logErr) return;

      const sessionIdStr = String(params.session.id);
      const tag = `tc-board-${sessionIdStr.slice(0, 16)}`;
      const qs = new URLSearchParams({
        boardRequest: '1',
        sessionId: sessionIdStr,
        requestId: params.requestId,
        expiresAt: params.expiresAt,
      });
      const pushPayload = {
        title: 'TileCraft',
        body: `${params.requesterName} wants to race you`,
        sessionId: sessionIdStr,
        requestId: params.requestId,
        expiresAt: params.expiresAt,
        tag,
        url: `/?${qs.toString()}`,
      };

      const authHeader = await buildVapidAuthHeader(
        String(sub.endpoint),
        vapidPublicKey,
        vapidPrivateKey,
        vapidSubject
      );
      const bodyBytes = await encryptPushPayload(
        JSON.stringify(pushPayload),
        String(sub.p256dh),
        String(sub.auth)
      );

      const pushRes = await fetch(String(sub.endpoint), {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(PUSH_TTL_SECONDS),
          Urgency: 'high',
          Topic: tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32),
        },
        body: bodyBytes.buffer.slice(bodyBytes.byteOffset, bodyBytes.byteOffset + bodyBytes.byteLength) as ArrayBuffer,
      });

      if (pushRes.status === 404 || pushRes.status === 410) {
        await supabase.from('push_subscriptions').delete().eq('device_id', hostDeviceId);
        console.warn(`[online-duel] push_subscription_pruned status=${pushRes.status}`);
      } else if (pushRes.ok) {
        await supabase
          .from('push_subscriptions')
          .update({ last_used_at: new Date().toISOString() })
          .eq('device_id', hostDeviceId);
      } else {
        console.warn(`[online-duel] push_send_failed status=${pushRes.status}`);
      }
    } catch {
      // Never block or fail join requests if Web Push delivery fails; log without PII
      console.warn('[online-duel] push_send_error');
    }
  };

  const isDeviceBoardBanned = async (devId: string): Promise<boolean> => {
    const { data } = await supabase
      .from('board_banned_devices')
      .select('device_id')
      .eq('device_id', devId)
      .maybeSingle();
    return Boolean(data?.device_id);
  };

  const cleanupStaleBoardEntries = async () => {
    const nowIso = new Date().toISOString();
    await supabase
      .from('board_join_requests')
      .update({ status: 'expired', responded_at: nowIso })
      .eq('status', 'pending')
      .lte('expires_at', nowIso);

    await supabase
      .from('online_duel_sessions')
      .update({ is_public_board: false, updated_at: nowIso })
      .eq('is_public_board', true)
      .lte('board_expires_at', nowIso);
  };

  const validateCanPostToBoard = async (
    hostDevId: string,
    excludeSessionId?: string
  ): Promise<
    | { ok: true }
    | {
        ok: false;
        errorCode: string;
        message: string;
        status: number;
        existingSessionId?: string;
        existingCode?: string;
      }
  > => {
    if (!(await isBoardRoomEnabled())) {
      return {
        ok: false,
        errorCode: 'board_disabled',
        message: 'The Board Room is currently turned off. You can still share a 6-digit friend code.',
        status: 403,
      };
    }
    if (await isDeviceBoardBanned(hostDevId)) {
      return {
        ok: false,
        errorCode: 'banned',
        message: 'This device is temporarily restricted from posting to the Board Room.',
        status: 403,
      };
    }
    await cleanupStaleBoardEntries();

    const nowIso = new Date().toISOString();
    let openQuery = supabase
      .from('online_duel_sessions')
      .select('id, code, host_user_id, host_device_id')
      .eq('is_public_board', true)
      .eq('status', 'waiting')
      .is('board_hidden_at', null)
      .is('guest_device_id', null)
      .gt('board_expires_at', nowIso)
      .gt('expires_at', nowIso)
      .order('created_at', { ascending: false })
      .limit(5);
    if (callerUserId) {
      openQuery = openQuery.or(`host_user_id.eq.${callerUserId},host_device_id.eq.${hostDevId}`);
    } else {
      openQuery = openQuery.eq('host_device_id', hostDevId);
    }
    if (excludeSessionId) {
      openQuery = openQuery.neq('id', excludeSessionId);
    }
    const { data: openRows } = await openQuery;
    const existingOpen = (openRows ?? [])[0] as
      | { id: string; code: string; host_user_id: string | null; host_device_id: string }
      | undefined;
    if (existingOpen) {
      const ownedByCaller = isCallerHost(existingOpen as unknown as Record<string, unknown>);
      return {
        ok: false,
        errorCode: 'rate_limited',
        message: 'You already have an open race in the Board Room. Finish or make it private before posting another.',
        status: 429,
        ...(ownedByCaller
          ? {
              existingSessionId: String(existingOpen.id),
              existingCode: String(existingOpen.code ?? '').trim(),
            }
          : {}),
      };
    }

    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count: hourlyListings } = await supabase
      .from('board_listing_events')
      .select('id', { count: 'exact', head: true })
      .eq('device_id', hostDevId)
      .gte('created_at', oneHourAgo);

    if ((hourlyListings ?? 0) >= BOARD_MAX_LISTINGS_PER_HOUR) {
      return {
        ok: false,
        errorCode: 'rate_limited',
        message: `You can post up to ${BOARD_MAX_LISTINGS_PER_HOUR} Board Room races per hour. Try again later or share a private friend code.`,
        status: 429,
      };
    }

    if (netHash) {
      const { count: netListings } = await supabase
        .from('board_listing_events')
        .select('id', { count: 'exact', head: true })
        .eq('net_hash', netHash)
        .gte('created_at', oneHourAgo);
      if ((netListings ?? 0) >= BOARD_MAX_LISTINGS_PER_HOUR_PER_NET) {
        return {
          ok: false,
          errorCode: 'rate_limited',
          message: 'Too many Board Room races posted from this network recently. Please try again later or share a private friend code.',
          status: 429,
        };
      }
    }
    return { ok: true };
  };

  const deleteSessionPhoto = async (session: Record<string, unknown>) => {
    // Public community photos live in puzzle-images and are never copied to or deleted from duel-photos
    if (session.community_puzzle_id) return;
    const path = session.photo_storage_path as string | null;
    if (!path || session.photo_deleted_at) return;
    try {
      await supabase.storage.from('duel-photos').remove([path]);
    } catch {
      // Best-effort remove
    }
    await supabase
      .from('online_duel_sessions')
      .update({ photo_deleted_at: new Date().toISOString() })
      .eq('id', session.id);
  };

  const getCurrentRace = async (session: Record<string, unknown>) => {
    const raceNumber = Number(session.current_race_number ?? 1);
    const { data } = await supabase
      .from('online_duel_races')
      .select('*')
      .eq('session_id', session.id)
      .eq('race_number', raceNumber)
      .single();
    return data as Record<string, unknown> | null;
  };

  const evaluateLifecycle = async (
    session: Record<string, unknown>,
    race: Record<string, unknown> | null
  ): Promise<{ session: Record<string, unknown>; race: Record<string, unknown> | null }> => {
    let curSession = session;
    let curRace = race;
    const nowMs = Date.now();

    // 1. Check expiry
    if (
      !['ended', 'cancelled', 'expired'].includes(String(curSession.status)) &&
      nowMs > new Date(String(curSession.expires_at)).getTime()
    ) {
      await deleteSessionPhoto(curSession);
      const { data: exp } = await supabase
        .from('online_duel_sessions')
        .update({
          status: 'expired',
          photo_deleted_at: new Date(nowMs).toISOString(),
          updated_at: new Date(nowMs).toISOString(),
        })
        .eq('id', curSession.id)
        .select('*')
        .single();
      if (exp) curSession = exp;
      return { session: curSession, race: curRace };
    }

    // 2. Promote countdown -> playing once play_starts_at has passed
    if (
      curSession.status === 'countdown' &&
      curRace?.play_starts_at &&
      nowMs >= new Date(String(curRace.play_starts_at)).getTime()
    ) {
      const { data: playing } = await supabase
        .from('online_duel_sessions')
        .update({ status: 'playing', updated_at: new Date(nowMs).toISOString() })
        .eq('id', curSession.id)
        .eq('status', 'countdown')
        .select('*')
        .single();
      if (playing) curSession = playing;
    }

    // 3. Evaluate disconnect timers (30s mid-race forfeit, 10m session end)
    if (
      curSession.guest_device_id &&
      ['countdown', 'playing', 'race_finished'].includes(String(curSession.status))
    ) {
      const awayDuration = (role: 'host' | 'guest'): number => {
        const leftAt = curSession[`${role}_left_at`] as string | null;
        if (leftAt) return Math.max(0, nowMs - new Date(leftAt).getTime());
        const lastSeen = curSession[`${role}_last_seen`] as string | null;
        if (!lastSeen) return 0;
        return Math.max(0, nowMs - new Date(lastSeen).getTime());
      };

      const hostAway = awayDuration('host');
      const guestAway = awayDuration('guest');

      // 10-minute absence ends the session completely
      if (hostAway > REJOIN_WINDOW_MS || guestAway > REJOIN_WINDOW_MS) {
        await deleteSessionPhoto(curSession);
        const { data: ended } = await supabase
          .from('online_duel_sessions')
          .update({
            status: 'ended',
            opponent_left: true,
            photo_deleted_at: new Date(nowMs).toISOString(),
            updated_at: new Date(nowMs).toISOString(),
          })
          .eq('id', curSession.id)
          .select('*')
          .single();
        if (ended) curSession = ended;
        return { session: curSession, race: curRace };
      }

      // 30-second mid-race disconnect forfeit -> active player wins the race
      if (curSession.status === 'playing' && curRace && !curRace.winner_role) {
        let winnerRole: 'host' | 'guest' | null = null;
        if (guestAway > DISCONNECT_FORFEIT_MS && hostAway <= DISCONNECT_FORFEIT_MS) {
          winnerRole = 'host';
        } else if (hostAway > DISCONNECT_FORFEIT_MS && guestAway <= DISCONNECT_FORFEIT_MS) {
          winnerRole = 'guest';
        }

        if (winnerRole) {
          const startMs = curRace.play_starts_at
            ? new Date(String(curRace.play_starts_at)).getTime()
            : nowMs;
          const elapsedMs = Math.max(0, nowMs - startMs);
          const { data: wonRace } = await supabase
            .from('online_duel_races')
            .update({
              winner_role: winnerRole,
              win_reason: 'opponent_disconnected',
              finished_at: new Date(nowMs).toISOString(),
              winning_time_ms: elapsedMs,
            })
            .eq('id', curRace.id)
            .is('winner_role', null)
            .select('*')
            .single();

          if (wonRace) {
            curRace = wonRace;
            const nextHostWins = Number(curSession.host_wins ?? 0) + (winnerRole === 'host' ? 1 : 0);
            const nextGuestWins = Number(curSession.guest_wins ?? 0) + (winnerRole === 'guest' ? 1 : 0);
            const { data: finSession } = await supabase
              .from('online_duel_sessions')
              .update({
                status: 'race_finished',
                host_wins: nextHostWins,
                guest_wins: nextGuestWins,
                host_wants_rematch: false,
                guest_wants_rematch: false,
                updated_at: new Date(nowMs).toISOString(),
              })
              .eq('id', curSession.id)
              .select('*')
              .single();
            if (finSession) curSession = finSession;
          }
        }
      }
    }

    return { session: curSession, race: curRace };
  };

  const buildSnapshot = async (
    rawSession: Record<string, unknown>,
    myRole: 'host' | 'guest',
    providedRace?: Record<string, unknown> | null
  ) => {
    const initialRace = providedRace !== undefined ? providedRace : await getCurrentRace(rawSession);
    const { session, race } = await evaluateLifecycle(rawSession, initialRace);
    const gridSize = parseGridSize(session.grid_size);
    const totalTiles = gridSize * gridSize - 1;
    const nowMs = Date.now();

    const hasPhoto = Boolean(session.photo_storage_path) || Boolean(session.community_puzzle_id);

    const makePlayer = (role: 'host' | 'guest') => {
      const joined = role === 'host' ? true : Boolean(session.guest_device_id);
      const leftAt = (session[`${role}_left_at`] as string | null) ?? null;
      const lastSeenAt = (session[`${role}_last_seen`] as string | null) ?? null;
      const stale =
        lastSeenAt != null && nowMs - new Date(lastSeenAt).getTime() > DISCONNECT_FORFEIT_MS;
      return {
        role,
        name: String(session[`${role}_name`] ?? (role === 'host' ? 'Player 1' : 'Player 2')),
        joined,
        ready: joined && hasPhoto,
        connected: joined && !leftAt && !stale,
        leftAt,
        lastSeenAt,
        tilesCorrect: Number(race?.[`${role}_tiles_correct`] ?? 0),
        moves: Number(race?.[`${role}_moves`] ?? 0),
        hintsUsed: Number(race?.[`${role}_hints_used`] ?? 0),
        finishedAt: (race?.[`${role}_finished_at`] as string | null) ?? null,
        elapsedMs: (race?.[`${role}_elapsed_ms`] as number | null) ?? null,
        wantsRematch: Boolean(session[`${role}_wants_rematch`]),
      };
    };

    let resolvedPhotoUrl: string | null = null;
    let communityPuzzleTitle: string | null = null;
    let communitySponsorId: string | null = null;
    const communityPuzzleId = (session.community_puzzle_id as string | null) ?? null;

    if (communityPuzzleId) {
      // Public community image loaded directly by puzzle ID (never copied to duel-photos).
      // Service-role read keeps an in-progress duel running cleanly even if hidden/removed mid-race.
      const { data: pubPuzzle } = await supabase
        .from('puzzles')
        .select('id, title, image_url, sponsor_id')
        .eq('id', communityPuzzleId)
        .maybeSingle();
      resolvedPhotoUrl = pubPuzzle?.image_url ? String(pubPuzzle.image_url) : null;
      communityPuzzleTitle = pubPuzzle?.title ? String(pubPuzzle.title) : null;
      communitySponsorId = pubPuzzle?.sponsor_id ? String(pubPuzzle.sponsor_id) : null;
    } else if (session.photo_storage_path && !session.photo_deleted_at) {
      const { data: signed } = await supabase.storage
        .from('duel-photos')
        .createSignedUrl(String(session.photo_storage_path), 60 * 60);
      resolvedPhotoUrl = signed?.signedUrl ?? null;
    }

    const winnerRole = (race?.winner_role as 'host' | 'guest' | null) ?? null;
    const loserTilesCorrect =
      winnerRole === 'host'
        ? Number(race?.guest_tiles_correct ?? 0)
        : winnerRole === 'guest'
        ? Number(race?.host_tiles_correct ?? 0)
        : null;

    let boardRoomMeta: Record<string, unknown> | undefined = undefined;
    if (session.board_posted_at || session.is_public_board) {
      const boardExpiresAt = (session.board_expires_at as string | null) ?? null;
      const boardExpired =
        Boolean(boardExpiresAt) && new Date(boardExpiresAt!).getTime() <= nowMs;
      const boardHidden = Boolean(session.board_hidden_at);
      let isPublicNow =
        Boolean(session.is_public_board) &&
        !boardExpired &&
        !boardHidden &&
        session.status === 'waiting' &&
        !session.guest_device_id;

      if (Boolean(session.is_public_board) && !isPublicNow) {
        await supabase
          .from('online_duel_sessions')
          .update({ is_public_board: false, updated_at: new Date(nowMs).toISOString() })
          .eq('id', session.id);
      }

      const pendingRequests: Array<{
        id: string;
        nickname: string;
        createdAt: string;
        expiresAt: string;
      }> = [];

      if (myRole === 'host' && session.status === 'waiting' && !session.guest_device_id) {
        const nowIso = new Date(nowMs).toISOString();
        await supabase
          .from('board_join_requests')
          .update({ status: 'expired', responded_at: nowIso })
          .eq('session_id', session.id)
          .eq('status', 'pending')
          .lte('expires_at', nowIso);

        const { data: reqRows } = await supabase
          .from('board_join_requests')
          .select('id, requester_device_id, requester_name, created_at, expires_at')
          .eq('session_id', session.id)
          .eq('status', 'pending')
          .gt('expires_at', nowIso)
          .order('created_at', { ascending: true })
          .limit(20);

        for (const reqRow of reqRows ?? []) {
          if (blockedTokenSet.size > 0) {
            const tok = await computeBlockToken(String(reqRow.requester_device_id), blockSalt);
            if (blockedTokenSet.has(tok)) continue;
          }
          pendingRequests.push({
            id: String(reqRow.id),
            nickname: String(reqRow.requester_name),
            createdAt: String(reqRow.created_at),
            expiresAt: String(reqRow.expires_at),
          });
        }
      }

      boardRoomMeta = {
        isPublicBoard: isPublicNow,
        boardPostedAt: (session.board_posted_at as string | null) ?? null,
        boardExpiresAt,
        boardExpired,
        boardHidden,
        pendingRequests,
      };
    }

    return {
      id: session.id,
      code: String(session.code).trim(),
      status: session.status,
      myRole,
      gridSize,
      photoUrl: resolvedPhotoUrl,
      photoDeleted: communityPuzzleId ? false : Boolean(session.photo_deleted_at),
      communityPuzzleId,
      communityPuzzleTitle,
      communitySponsorId,
      expiresAt: session.expires_at,
      opponentLeft: Boolean(session.opponent_left),
      hostWins: Number(session.host_wins ?? 0),
      guestWins: Number(session.guest_wins ?? 0),
      race: {
        raceNumber: Number(race?.race_number ?? session.current_race_number ?? 1),
        gridSize,
        totalTiles,
        seed: Number(race?.seed ?? 1),
        countdownStartsAt: (race?.countdown_starts_at as string | null) ?? null,
        playStartsAt: (race?.play_starts_at as string | null) ?? null,
        finishedAt: (race?.finished_at as string | null) ?? null,
        winnerRole,
        winReason: (race?.win_reason as 'solved' | 'opponent_disconnected' | null) ?? null,
        winningTimeMs: (race?.winning_time_ms as number | null) ?? null,
        loserTilesCorrect,
      },
      host: makePlayer('host'),
      guest: makePlayer('guest'),
      ...(boardRoomMeta ? { boardRoom: boardRoomMeta } : {}),
      serverNow: new Date().toISOString(),
    };
  };

  try {
    if (action === 'create_session') {
      const wantBoard = payload.postToBoard === true;
      let hostName = cleanNickname(payload.nickname, 'Player 1');
      if (wantBoard) {
        const nickCheck = validateBoardNickname(payload.nickname, 'Player 1');
        if (!nickCheck.ok) {
          return json({ ok: false, errorCode: 'invalid_nickname', message: nickCheck.reason }, 400);
        }
        hostName = nickCheck.nickname;
        const canPost = await validateCanPostToBoard(deviceId);
        if (!canPost.ok) {
          return json(
            {
              ok: false,
              errorCode: canPost.errorCode,
              message: canPost.message,
              ...(canPost.existingSessionId ? { existingSessionId: canPost.existingSessionId } : {}),
              ...(canPost.existingCode ? { existingCode: canPost.existingCode } : {}),
            },
            canPost.status
          );
        }
      }
      if (
        payload.gridSize !== undefined &&
        payload.gridSize !== null &&
        ![3, 4, 5].includes(Number(payload.gridSize))
      ) {
        return json(
          { ok: false, errorCode: 'invalid_photo', message: 'Grid size must be 3, 4, or 5.' },
          400
        );
      }
      const gridSize = parseGridSize(payload.gridSize);
      const rawCommunityPuzzleId =
        typeof payload.communityPuzzleId === 'string' ? payload.communityPuzzleId.trim() : '';

      let validatedCommunityPuzzleId: string | null = null;
      if (rawCommunityPuzzleId.length > 0) {
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawCommunityPuzzleId)) {
          return json(
            { ok: false, errorCode: 'invalid_photo', message: 'Invalid community photo identifier.' },
            400
          );
        }
        const { data: pubPuzzle, error: pubErr } = await supabase
          .from('puzzles')
          .select('id, status, moderation_status, deleted_at, image_url')
          .eq('id', rawCommunityPuzzleId)
          .maybeSingle();

        if (pubErr || !pubPuzzle) {
          return json(
            { ok: false, errorCode: 'invalid_photo', message: 'Community photo not found.' },
            404
          );
        }
        const effectiveStatus = String(pubPuzzle.status ?? pubPuzzle.moderation_status ?? '').toLowerCase();
        const modStatus = String(pubPuzzle.moderation_status ?? '').toLowerCase();
        const isPublicApproved =
          !pubPuzzle.deleted_at &&
          effectiveStatus === 'approved' &&
          !['hidden', 'rejected', 'flagged', 'pending', 'removed'].includes(modStatus) &&
          Boolean(pubPuzzle.image_url);

        if (!isPublicApproved) {
          return json(
            {
              ok: false,
              errorCode: 'invalid_photo',
              message: 'This community photo is hidden, removed, or not approved for duels.',
            },
            400
          );
        }
        validatedCommunityPuzzleId = String(pubPuzzle.id);
      }

      const expiresAt = new Date(Date.now() + UNJOINED_TTL_MS).toISOString();

      for (let attempt = 0; attempt < 10; attempt++) {
        const code = random6DigitCode();
        const insertRow: Record<string, unknown> = {
          code,
          grid_size: gridSize,
          status: validatedCommunityPuzzleId ? 'waiting' : 'created',
          host_device_id: deviceId,
          ...(callerUserId ? { host_user_id: callerUserId } : {}),
          host_name: hostName,
          host_last_seen: new Date().toISOString(),
          current_race_number: 1,
          host_wins: 0,
          guest_wins: 0,
          expires_at: expiresAt,
          // Legacy NOT NULL columns compatibility if upgrading in-place
          seed_3x3: randomSeed(),
          seed_4x4: randomSeed(),
          seed_5x5: randomSeed(),
        };
        if (validatedCommunityPuzzleId) {
          insertRow.community_puzzle_id = validatedCommunityPuzzleId;
          if (wantBoard) {
            const nowMs = Date.now();
            insertRow.is_public_board = true;
            insertRow.board_posted_at = new Date(nowMs).toISOString();
            insertRow.board_expires_at = new Date(nowMs + BOARD_LISTING_TTL_MS).toISOString();
          }
        }
        const { data: session, error } = await supabase
          .from('online_duel_sessions')
          .insert(insertRow)
          .select('*')
          .single();

        if (!error && session) {
          if (validatedCommunityPuzzleId && wantBoard) {
            await supabase.from('board_listing_events').insert({
              device_id: deviceId,
              session_id: session.id,
              net_hash: netHash,
            });
          }
          const { data: race, error: raceErr } = await supabase
            .from('online_duel_races')
            .insert({
              session_id: session.id,
              race_number: 1,
              grid_size: gridSize,
              seed: randomSeed(),
            })
            .select('*')
            .single();

          if (raceErr) {
            console.error('[online-duel] create race error:', raceErr);
            return json(
              { ok: false, errorCode: 'server_error', message: `Database error: ${raceErr.message}` },
              500
            );
          }

          return json({ ok: true, data: await buildSnapshot(session, 'host', race) });
        }

        if (error && error.code !== '23505') {
          console.error('[online-duel] create_session insert error:', error);
          return json(
            {
              ok: false,
              errorCode: 'server_error',
              message: `Database error (${error.code ?? 'unknown'}): ${error.message}`,
            },
            500
          );
        }
      }
      return json({ ok: false, errorCode: 'server_error', message: 'Could not allocate unique code' }, 500);
    }

    if (action === 'upload_photo') {
      const sessionId = String(payload.sessionId ?? '');
      const mimeType = String(payload.mimeType ?? 'image/jpeg').toLowerCase();
      const base64Data = String(payload.base64Data ?? '');

      if (!ALLOWED_MIME.has(mimeType)) {
        return json({ ok: false, errorCode: 'invalid_photo', message: 'Only JPEG, PNG, and WebP images are allowed.' }, 400);
      }

      const rawStr = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      const bytes = Uint8Array.from(atob(rawStr), (c) => c.charCodeAt(0));
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) {
        return json({ ok: false, errorCode: 'invalid_photo', message: 'Photo must be under 8 MB.' }, 400);
      }

      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (!session || !isCallerHost(session)) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${session.id}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('duel-photos')
        .upload(storagePath, bytes, { contentType: mimeType, upsert: true });

      if (upErr) {
        console.error('[online-duel] upload_photo storage error:', upErr);
        return json({ ok: false, errorCode: 'upload_failed', message: `Failed to upload photo: ${upErr.message}` }, 500);
      }

      const wantBoard = payload.postToBoard === true;
      let boardPatch: Record<string, unknown> = {};
      if (wantBoard) {
        const canPost = await validateCanPostToBoard(deviceId, String(session.id));
        if (!canPost.ok) {
          return json(
            {
              ok: false,
              errorCode: canPost.errorCode,
              message: canPost.message,
              ...(canPost.existingSessionId ? { existingSessionId: canPost.existingSessionId } : {}),
              ...(canPost.existingCode ? { existingCode: canPost.existingCode } : {}),
            },
            canPost.status
          );
        }
        const nowMs = Date.now();
        boardPatch = {
          is_public_board: true,
          board_posted_at: new Date(nowMs).toISOString(),
          board_expires_at: new Date(nowMs + BOARD_LISTING_TTL_MS).toISOString(),
        };
      }

      const { data: updated, error: updErr } = await supabase
        .from('online_duel_sessions')
        .update({
          photo_storage_path: storagePath,
          photo_mime_type: mimeType,
          photo_size_bytes: bytes.byteLength,
          status: 'waiting',
          host_last_seen: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...boardPatch,
        })
        .eq('id', session.id)
        .select('*')
        .single();

      if (updErr || !updated) {
        return json({ ok: false, errorCode: 'upload_failed', message: 'Failed to save session photo.' }, 500);
      }

      if (wantBoard) {
        await supabase.from('board_listing_events').insert({
          device_id: deviceId,
          session_id: updated.id,
          net_hash: netHash,
        });
      }

      return json({ ok: true, data: await buildSnapshot(updated, 'host') });
    }

    // Fix A: Server-truth invite-link recognition.
    // Compares verified auth.uid() against host_user_id (legacy fallback: host_device_id).
    // Returns host snapshot ONLY when caller truly owns the race; otherwise returns role='joiner' with no leak.
    if (action === 'open_by_code') {
      const code = String(payload.code ?? '').replace(/\D/g, '').slice(0, 6);
      if (code.length !== 6) {
        return json({ ok: true, data: { role: 'joiner', session: null } });
      }

      const { data: sessions } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('code', code)
        .order('created_at', { ascending: false })
        .limit(1);

      const session = sessions?.[0];
      if (!session) {
        return json({ ok: true, data: { role: 'joiner', session: null } });
      }

      const now = Date.now();
      const myRole = resolveCallerRole(session);
      if (!myRole) {
        return json({ ok: true, data: { role: 'joiner', session: null } });
      }

      if (
        session.status === 'ended' ||
        session.status === 'finished' ||
        session.status === 'cancelled' ||
        session.status === 'expired' ||
        now > new Date(session.expires_at).getTime()
      ) {
        if (!['ended', 'finished', 'cancelled', 'expired'].includes(String(session.status))) {
          await deleteSessionPhoto(session);
          await supabase
            .from('online_duel_sessions')
            .update({ status: 'expired', is_public_board: false, updated_at: new Date().toISOString() })
            .eq('id', session.id);
        }
        return json({ ok: true, data: { role: 'joiner', session: null } });
      }

      const leftAt = myRole === 'host' ? session.host_left_at : session.guest_left_at;
      if (leftAt && now - new Date(leftAt).getTime() > REJOIN_WINDOW_MS) {
        await deleteSessionPhoto(session);
        await supabase
          .from('online_duel_sessions')
          .update({ status: 'ended', is_public_board: false, opponent_left: true, updated_at: new Date().toISOString() })
          .eq('id', session.id);
        return json({ ok: true, data: { role: 'joiner', session: null } });
      }

      const patch =
        myRole === 'host'
          ? { host_left_at: null, host_last_seen: new Date().toISOString() }
          : { guest_left_at: null, guest_last_seen: new Date().toISOString() };
      const { data: rejoined } = await supabase
        .from('online_duel_sessions')
        .update(patch)
        .eq('id', session.id)
        .select('*')
        .single();

      return json({
        ok: true,
        data: {
          role: myRole,
          session: await buildSnapshot(rejoined ?? session, myRole),
        },
      });
    }

    // Fix B: Server-side lookup of the caller's latest open or in-progress host race.
    if (action === 'get_my_open_race') {
      await cleanupStaleBoardEntries();
      const now = Date.now();
      let q = supabase
        .from('online_duel_sessions')
        .select('*')
        .in('status', ['waiting', 'countdown', 'playing'])
        .order('created_at', { ascending: false })
        .limit(5);

      if (callerUserId) {
        q = q.or(`host_user_id.eq.${callerUserId},and(host_user_id.is.null,host_device_id.eq.${deviceId})`);
      } else {
        q = q.is('host_user_id', null).eq('host_device_id', deviceId);
      }

      const { data: rows } = await q;
      for (const row of rows ?? []) {
        if (!isCallerHost(row)) continue;
        if (now > new Date(String(row.expires_at)).getTime()) {
          await deleteSessionPhoto(row);
          await supabase
            .from('online_duel_sessions')
            .update({ status: 'expired', is_public_board: false, updated_at: new Date(now).toISOString() })
            .eq('id', row.id);
          continue;
        }
        const snap = await buildSnapshot(row, 'host');
        if (['waiting', 'countdown', 'playing'].includes(String(snap.status))) {
          return json({ ok: true, data: { openRace: snap } });
        }
      }
      return json({ ok: true, data: { openRace: null } });
    }

    if (action === 'join_session') {
      const code = String(payload.code ?? '').replace(/\D/g, '').slice(0, 6);
      const guestName = cleanNickname(payload.nickname, 'Player 2');

      const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
      const { count: recentFailures } = await supabase
        .from('online_code_attempts')
        .select('*', { count: 'exact', head: true })
        .eq('device_id', deviceId)
        .eq('succeeded', false)
        .gte('created_at', oneMinuteAgo);

      if ((recentFailures ?? 0) >= MAX_WRONG_TRIES_PER_MIN) {
        return json(
          {
            ok: false,
            errorCode: 'rate_limited',
            message: 'Too many wrong code attempts. Please wait a minute and try again.',
            retryAfterSeconds: 60,
          },
          429
        );
      }

      const recordAttempt = async (succeeded: boolean) => {
        await supabase.from('online_code_attempts').insert({
          device_id: deviceId,
          attempted_code: code || 'empty',
          succeeded,
        });
      };

      if (code.length !== 6) {
        await recordAttempt(false);
        return json({ ok: false, errorCode: 'code_not_found', message: 'Enter all 6 digits of the friend code.' }, 400);
      }

      const { data: sessions } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('code', code)
        .order('created_at', { ascending: false })
        .limit(1);

      const session = sessions?.[0];
      if (!session) {
        await recordAttempt(false);
        return json({ ok: false, errorCode: 'code_not_found', message: 'Code not found. Check the 6 digits and try again.' }, 404);
      }

      const now = Date.now();
      if (session.status === 'ended' || session.status === 'finished') {
        await recordAttempt(false);
        return json({ ok: false, errorCode: 'session_finished', message: 'This session has already finished.' }, 410);
      }

      if (
        session.status === 'cancelled' ||
        session.status === 'expired' ||
        now > new Date(session.expires_at).getTime()
      ) {
        await deleteSessionPhoto(session);
        await supabase
          .from('online_duel_sessions')
          .update({ status: 'expired', updated_at: new Date().toISOString() })
          .eq('id', session.id);
        await recordAttempt(false);
        return json({ ok: false, errorCode: 'session_expired', message: 'This friend code has expired.' }, 410);
      }

      // Rejoin within 10 minutes (server-truth role check)
      const existingRole = resolveCallerRole(session);
      if (existingRole) {
        const myRole = existingRole;
        const leftAt = myRole === 'host' ? session.host_left_at : session.guest_left_at;
        if (leftAt && now - new Date(leftAt).getTime() > REJOIN_WINDOW_MS) {
          await deleteSessionPhoto(session);
          await supabase
            .from('online_duel_sessions')
            .update({ status: 'ended', opponent_left: true })
            .eq('id', session.id);
          return json({ ok: false, errorCode: 'session_expired', message: 'The 10-minute rejoin window has passed.' }, 410);
        }

        const patch =
          myRole === 'host'
            ? { host_left_at: null, host_last_seen: new Date().toISOString() }
            : { guest_left_at: null, guest_last_seen: new Date().toISOString() };
        const { data: rejoined } = await supabase
          .from('online_duel_sessions')
          .update(patch)
          .eq('id', session.id)
          .select('*')
          .single();
        await recordAttempt(true);
        return json({ ok: true, data: await buildSnapshot(rejoined ?? session, myRole) });
      }

      if (session.guest_device_id) {
        await recordAttempt(false);
        return json({ ok: false, errorCode: 'session_full', message: 'This session already has 2 players.' }, 409);
      }

      if (!session.photo_storage_path && !session.community_puzzle_id) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Host is still preparing the photo. Try again in a moment.' }, 409);
      }

      const countdownStartsAt = new Date(now + 200).toISOString();
      const playStartsAt = new Date(now + COUNTDOWN_TOTAL_MS).toISOString();
      const extendedExpiresAt = new Date(now + JOINED_TTL_MS).toISOString();

      const { data: joined, error: joinErr } = await supabase
        .from('online_duel_sessions')
        .update({
          guest_device_id: deviceId,
          ...(callerUserId ? { guest_user_id: callerUserId } : {}),
          guest_name: guestName,
          guest_joined_at: new Date(now).toISOString(),
          guest_last_seen: new Date(now).toISOString(),
          host_last_seen: new Date(now).toISOString(),
          status: 'countdown',
          is_public_board: false,
          expires_at: extendedExpiresAt,
          updated_at: new Date(now).toISOString(),
        })
        .eq('id', session.id)
        .is('guest_device_id', null)
        .select('*')
        .single();

      if (joinErr || !joined) {
        await recordAttempt(false);
        return json({ ok: false, errorCode: 'session_full', message: 'This session already has 2 players.' }, 409);
      }

      // Close any pending Board Room join requests now that the room is full
      await supabase
        .from('board_join_requests')
        .update({ status: 'rejected', responded_at: new Date(now).toISOString() })
        .eq('session_id', joined.id)
        .eq('status', 'pending');

      const { data: updatedRace } = await supabase
        .from('online_duel_races')
        .update({
          countdown_starts_at: countdownStartsAt,
          play_starts_at: playStartsAt,
        })
        .eq('session_id', joined.id)
        .eq('race_number', joined.current_race_number ?? 1)
        .select('*')
        .single();

      await recordAttempt(true);
      return json({ ok: true, data: await buildSnapshot(joined, 'guest', updatedRace) });
    }

    if (action === 'get_session') {
      const sessionId = String(payload.sessionId ?? '');
      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .single();

      if (!session) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const myRole = resolveCallerRole(session);
      if (!myRole) {
        return json({ ok: false, errorCode: 'session_full', message: 'Not a participant in this session.' }, 403);
      }

      // Heartbeat update for caller
      const hbPatch =
        myRole === 'host'
          ? { host_last_seen: new Date().toISOString() }
          : { guest_last_seen: new Date().toISOString() };
      const { data: fresh } = await supabase
        .from('online_duel_sessions')
        .update(hbPatch)
        .eq('id', session.id)
        .select('*')
        .single();

      return json({ ok: true, data: await buildSnapshot(fresh ?? session, myRole) });
    }

    if (action === 'update_progress') {
      const sessionId = String(payload.sessionId ?? '');
      const raceNumber = Number(payload.raceNumber ?? 1);
      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .single();
      if (!session) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const myRole = resolveCallerRole(session);
      if (!myRole) {
        return json({ ok: false, errorCode: 'session_full', message: 'Unauthorized.' }, 403);
      }

      const gridSize = parseGridSize(session.grid_size);
      const maxTiles = gridSize * gridSize - 1;
      const tilesCorrect = Math.max(0, Math.min(maxTiles, Math.floor(Number(payload.tilesCorrect ?? 0))));
      const moves = Math.max(0, Math.floor(Number(payload.moves ?? 0)));
      const hintsUsed = Math.max(0, Math.floor(Number(payload.hintsUsed ?? 0)));

      const hbPatch =
        myRole === 'host'
          ? { host_last_seen: new Date().toISOString() }
          : { guest_last_seen: new Date().toISOString() };
      const { data: freshSession } = await supabase
        .from('online_duel_sessions')
        .update(hbPatch)
        .eq('id', session.id)
        .select('*')
        .single();

      if (raceNumber === Number(session.current_race_number ?? 1)) {
        const racePatch =
          myRole === 'host'
            ? { host_tiles_correct: tilesCorrect, host_moves: moves, host_hints_used: hintsUsed }
            : { guest_tiles_correct: tilesCorrect, guest_moves: moves, guest_hints_used: hintsUsed };
        await supabase
          .from('online_duel_races')
          .update(racePatch)
          .eq('session_id', session.id)
          .eq('race_number', raceNumber)
          .is('winner_role', null);
      }

      return json({ ok: true, data: await buildSnapshot(freshSession ?? session, myRole) });
    }

    if (action === 'submit_finish') {
      const sessionId = String(payload.sessionId ?? '');
      const raceNumber = Number(payload.raceNumber ?? 1);
      const moves = Number(payload.moves);
      const hintsUsed = Math.max(0, Math.floor(Number(payload.hintsUsed ?? 0)));
      const finalBoard = payload.finalBoard;
      const clientElapsedMs =
        payload.clientElapsedMs != null ? Number(payload.clientElapsedMs) : null;

      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .single();

      if (!session) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const myRole = resolveCallerRole(session);
      if (!myRole) {
        return json({ ok: false, errorCode: 'session_full', message: 'Unauthorized.' }, 403);
      }

      const gridSize = parseGridSize(session.grid_size);
      const totalTiles = gridSize * gridSize - 1;
      if (!isSolvedBoard(finalBoard, gridSize) || !Number.isInteger(moves) || moves < 1) {
        return json({ ok: false, errorCode: 'tampered_submission', message: 'Submitted board is not solved or move count is invalid.' }, 422);
      }

      const { data: race } = await supabase
        .from('online_duel_races')
        .select('*')
        .eq('session_id', session.id)
        .eq('race_number', raceNumber)
        .single();

      if (!race || !race.play_starts_at) {
        return json({ ok: false, errorCode: 'tampered_submission', message: 'Race has not started yet.' }, 422);
      }

      // F7: Replay submitted move list against the deterministic server race seed
      const replayCheck = verifyMoveSequenceAgainstSeed(
        gridSize,
        Number(race.seed),
        payload.moveHistory,
        finalBoard,
        moves
      );
      if (!replayCheck.ok) {
        return json({ ok: false, errorCode: 'tampered_submission', message: replayCheck.reason }, 422);
      }

      const nowMs = Date.now();
      const serverElapsedMs = nowMs - new Date(String(race.play_starts_at)).getTime();
      const minMs = minPlausibleMs(gridSize);
      if (serverElapsedMs < minMs) {
        return json({ ok: false, errorCode: 'tampered_submission', message: 'Completion time rejected by server.' }, 422);
      }
      if (
        clientElapsedMs !== null &&
        (!Number.isFinite(clientElapsedMs) ||
          clientElapsedMs < minMs * 0.5 ||
          Math.abs(clientElapsedMs - serverElapsedMs) > 60_000)
      ) {
        return json({ ok: false, errorCode: 'tampered_submission', message: 'Client timer failed server verification.' }, 422);
      }

      // Record this player's finish metrics
      const playerFinishPatch =
        myRole === 'host'
          ? {
              host_tiles_correct: totalTiles,
              host_moves: moves,
              host_hints_used: hintsUsed,
              host_finished_at: new Date(nowMs).toISOString(),
              host_elapsed_ms: Math.round(serverElapsedMs),
            }
          : {
              guest_tiles_correct: totalTiles,
              guest_moves: moves,
              guest_hints_used: hintsUsed,
              guest_finished_at: new Date(nowMs).toISOString(),
              guest_elapsed_ms: Math.round(serverElapsedMs),
            };

      await supabase
        .from('online_duel_races')
        .update(playerFinishPatch)
        .eq('id', race.id);

      // Atomic first-to-finish winner claim (earlier server timestamp wins even within 100ms!)
      const { data: claimedRace } = await supabase
        .from('online_duel_races')
        .update({
          winner_role: myRole,
          win_reason: 'solved',
          finished_at: new Date(nowMs).toISOString(),
          winning_time_ms: Math.round(serverElapsedMs),
        })
        .eq('id', race.id)
        .is('winner_role', null)
        .select('*')
        .single();

      let latestSession = session;
      if (claimedRace) {
        const nextHostWins = Number(session.host_wins ?? 0) + (myRole === 'host' ? 1 : 0);
        const nextGuestWins = Number(session.guest_wins ?? 0) + (myRole === 'guest' ? 1 : 0);
        const { data: fin } = await supabase
          .from('online_duel_sessions')
          .update({
            status: 'race_finished',
            host_wins: nextHostWins,
            guest_wins: nextGuestWins,
            host_wants_rematch: false,
            guest_wants_rematch: false,
            updated_at: new Date(nowMs).toISOString(),
          })
          .eq('id', session.id)
          .select('*')
          .single();
        if (fin) latestSession = fin;
      }

      return json({ ok: true, data: await buildSnapshot(latestSession, myRole) });
    }

    if (action === 'request_rematch') {
      const sessionId = String(payload.sessionId ?? '');
      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .single();
      if (!session) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const myRole = resolveCallerRole(session);
      if (!myRole) {
        return json({ ok: false, errorCode: 'session_full', message: 'Unauthorized.' }, 403);
      }

      if (session.status === 'ended' || session.opponent_left) {
        return json({ ok: true, data: await buildSnapshot(session, myRole) });
      }

      const patch =
        myRole === 'host'
          ? { host_wants_rematch: true, host_last_seen: new Date().toISOString() }
          : { guest_wants_rematch: true, guest_last_seen: new Date().toISOString() };

      const { data: updated } = await supabase
        .from('online_duel_sessions')
        .update(patch)
        .eq('id', session.id)
        .select('*')
        .single();

      const s = updated ?? session;
      if (s.host_wants_rematch && s.guest_wants_rematch && s.status === 'race_finished') {
        const nextRaceNumber = Number(s.current_race_number ?? 1) + 1;
        const now = Date.now();
        const countdownStartsAt = new Date(now + 200).toISOString();
        const playStartsAt = new Date(now + COUNTDOWN_TOTAL_MS).toISOString();

        const { data: newRace } = await supabase
          .from('online_duel_races')
          .insert({
            session_id: s.id,
            race_number: nextRaceNumber,
            grid_size: parseGridSize(s.grid_size),
            seed: randomSeed(),
            countdown_starts_at: countdownStartsAt,
            play_starts_at: playStartsAt,
          })
          .select('*')
          .single();

        const { data: restarted } = await supabase
          .from('online_duel_sessions')
          .update({
            status: 'countdown',
            current_race_number: nextRaceNumber,
            host_wants_rematch: false,
            guest_wants_rematch: false,
            host_last_seen: new Date(now).toISOString(),
            guest_last_seen: new Date(now).toISOString(),
            updated_at: new Date(now).toISOString(),
          })
          .eq('id', s.id)
          .select('*')
          .single();

        return json({ ok: true, data: await buildSnapshot(restarted ?? s, myRole, newRace) });
      }

      return json({ ok: true, data: await buildSnapshot(s, myRole) });
    }

    if (action === 'leave_session') {
      const sessionId = String(payload.sessionId ?? '');
      const mode = String(payload.mode ?? 'drop'); // 'drop' = mid-race rejoinable drop, 'exit' = permanent exit
      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .single();
      if (!session) return json({ ok: true });

      const myRole = resolveCallerRole(session);
      if (!myRole) {
        return json({ ok: false, errorCode: 'session_full', message: 'Unauthorized.' }, 403);
      }

      if (session.status === 'created' || session.status === 'waiting') {
        if (myRole === 'host') {
          await deleteSessionPhoto(session);
          await supabase
            .from('online_duel_sessions')
            .update({
              status: 'cancelled',
              is_public_board: false,
              updated_at: new Date().toISOString(),
            })
            .eq('id', session.id);
          await supabase
            .from('board_join_requests')
            .update({ status: 'cancelled', responded_at: new Date().toISOString() })
            .eq('session_id', session.id)
            .eq('status', 'pending');
        }
        return json({ ok: true });
      }

      if (mode === 'exit' || session.status === 'race_finished') {
        await deleteSessionPhoto(session);
        await supabase
          .from('online_duel_sessions')
          .update({
            status: 'ended',
            opponent_left: true,
            host_wants_rematch: false,
            guest_wants_rematch: false,
            updated_at: new Date().toISOString(),
          })
          .eq('id', session.id);
        return json({ ok: true });
      }

      // Mid-race drop: keep session alive for 10m rejoin (30s disconnect forfeit)
      const patch =
        myRole === 'host'
          ? { host_left_at: new Date().toISOString() }
          : { guest_left_at: new Date().toISOString() };
      await supabase.from('online_duel_sessions').update(patch).eq('id', session.id);
      return json({ ok: true });
    }

    if (action === 'report_session') {
      const sessionId = String(payload.sessionId ?? '').trim();
      if (!sessionId) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      // F7: Verify caller is the host or guest of this duel session
      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('id, host_device_id, host_user_id, guest_device_id, guest_user_id')
        .eq('id', sessionId)
        .maybeSingle();

      if (!session) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const isParticipant = resolveCallerRole(session) !== null;
      if (!isParticipant) {
        return json(
          {
            ok: false,
            errorCode: 'session_full',
            message: 'Only participants of this duel session can submit a report.',
          },
          403
        );
      }

      // F7: Prevent duplicate reports per session per participant
      const { count: existingCount } = await supabase
        .from('online_duel_reports')
        .select('id', { count: 'exact', head: true })
        .eq('session_id', sessionId)
        .eq('reporter_device_id', deviceId);

      if ((existingCount ?? 0) > 0) {
        return json(
          {
            ok: false,
            errorCode: 'rate_limited',
            message: 'You have already reported this duel session.',
          },
          409
        );
      }

      // F7: Rate limit duel reports (max 5 per device per rolling 24h)
      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { count: dailyReports } = await supabase
        .from('online_duel_reports')
        .select('id', { count: 'exact', head: true })
        .eq('reporter_device_id', deviceId)
        .gte('created_at', since24h);

      if ((dailyReports ?? 0) >= MAX_DUEL_REPORTS_PER_24H) {
        return json(
          {
            ok: false,
            errorCode: 'rate_limited',
            message: `Daily duel report limit reached (${MAX_DUEL_REPORTS_PER_24H} per 24 hours).`,
          },
          429
        );
      }

      const reason = String(payload.reason ?? 'other');
      const details = typeof payload.details === 'string' ? payload.details.slice(0, 300) : null;
      await supabase.from('online_duel_reports').insert({
        session_id: sessionId,
        reporter_device_id: deviceId,
        reason: ['nsfw', 'harassment', 'copyright', 'spam', 'other'].includes(reason)
          ? reason
          : 'other',
        details,
      });
      return json({ ok: true, data: { reported: true } });
    }

    // =========================================================================
    // BOARD ROOM ACTIONS (All safety, privacy & rate limits enforced server-side)
    // =========================================================================
    if (action === 'list_board') {
      const enabled = await isBoardRoomEnabled();
      if (!enabled) {
        return json({ ok: true, data: { enabled: false, listings: [], serverNow: new Date().toISOString() } });
      }

      await cleanupStaleBoardEntries();
      const nowIso = new Date().toISOString();

      const { data: bannedRows } = await supabase
        .from('board_banned_devices')
        .select('device_id');
      const bannedSet = new Set<string>(
        (bannedRows ?? []).map((r: Record<string, unknown>) => String(r.device_id))
      );

      const { data: rows } = await supabase
        .from('online_duel_sessions')
        .select('id, grid_size, host_device_id, host_user_id, host_name, photo_storage_path, photo_deleted_at, community_puzzle_id, board_posted_at, board_expires_at, expires_at')
        .eq('is_public_board', true)
        .eq('status', 'waiting')
        .is('guest_device_id', null)
        .is('board_hidden_at', null)
        .gt('board_expires_at', nowIso)
        .gt('expires_at', nowIso)
        .order('board_posted_at', { ascending: false })
        .limit(40);

      const communityIds = Array.from(
        new Set(
          (rows ?? [])
            .map((r: Record<string, unknown>) => (r.community_puzzle_id ? String(r.community_puzzle_id) : null))
            .filter(Boolean) as string[]
        )
      );

      const puzzleMap = new Map<string, { imageUrl: string; thumbUrl: string | null; sponsorId: string | null }>();
      if (communityIds.length > 0) {
        const { data: puzzles } = await supabase
          .from('puzzles')
          .select('id, image_url, thumbnail_url, sponsor_id')
          .in('id', communityIds);
        for (const p of puzzles ?? []) {
          puzzleMap.set(String(p.id), {
            imageUrl: String(p.image_url ?? ''),
            thumbUrl: p.thumbnail_url ? String(p.thumbnail_url) : null,
            sponsorId: p.sponsor_id ? String(p.sponsor_id) : null,
          });
        }
      }

      const listings: Array<{
        sessionId: string;
        nickname: string;
        gridSize: 3 | 4 | 5;
        photoThumbUrl: string | null;
        sponsorId: string | null;
        postedAt: string;
        expiresAt: string;
      }> = [];

      for (const row of rows ?? []) {
        const hostDevId = String(row.host_device_id ?? '');
        // Never show a player's own session, banned host, or device-blocked host
        if (!hostDevId || hostDevId === deviceId || isCallerHost(row) || bannedSet.has(hostDevId)) continue;
        if (blockedTokenSet.size > 0) {
          const hostTok = await computeBlockToken(hostDevId, blockSalt);
          if (blockedTokenSet.has(hostTok)) continue;
        }

        let photoThumbUrl: string | null = null;
        let sponsorId: string | null = null;
        if (row.community_puzzle_id) {
          const pMeta = puzzleMap.get(String(row.community_puzzle_id));
          if (!pMeta || !pMeta.imageUrl) continue;
          photoThumbUrl = pMeta.thumbUrl || pMeta.imageUrl;
          sponsorId = pMeta.sponsorId;
        } else if (row.photo_storage_path && !row.photo_deleted_at) {
          const { data: signed } = await supabase.storage
            .from('duel-photos')
            .createSignedUrl(String(row.photo_storage_path), 60 * 15);
          photoThumbUrl = signed?.signedUrl ?? null;
        } else {
          continue;
        }

        // Public listing exposes ONLY nickname, gridSize, photoThumbUrl, sponsorId, postedAt, expiresAt
        listings.push({
          sessionId: String(row.id),
          nickname: String(row.host_name ?? 'Player 1'),
          gridSize: parseGridSize(row.grid_size),
          photoThumbUrl,
          sponsorId,
          postedAt: String(row.board_posted_at),
          expiresAt: String(row.board_expires_at),
        });
      }

      return json({
        ok: true,
        data: {
          enabled: true,
          listings,
          serverNow: new Date().toISOString(),
        },
      });
    }

    if (action === 'make_private') {
      const sessionId = String(payload.sessionId ?? '').trim();
      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (!session || !isCallerHost(session)) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const nowIso = new Date().toISOString();
      const { data: updated } = await supabase
        .from('online_duel_sessions')
        .update({
          is_public_board: false,
          updated_at: nowIso,
        })
        .eq('id', session.id)
        .select('*')
        .single();

      await supabase
        .from('board_join_requests')
        .update({ status: 'cancelled', responded_at: nowIso })
        .eq('session_id', session.id)
        .eq('status', 'pending');

      return json({ ok: true, data: await buildSnapshot(updated ?? session, 'host') });
    }

    if (action === 'relist_board') {
      const sessionId = String(payload.sessionId ?? '').trim();
      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (!session || !isCallerHost(session)) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }
      if (session.status !== 'waiting' || session.guest_device_id) {
        return json({ ok: false, errorCode: 'session_full', message: 'This race is no longer waiting for a player.' }, 409);
      }
      if (session.board_hidden_at) {
        return json({ ok: false, errorCode: 'banned', message: 'This listing was hidden and cannot be posted again.' }, 403);
      }
      if (Date.now() > new Date(String(session.expires_at)).getTime()) {
        return json({ ok: false, errorCode: 'session_expired', message: 'This race session has expired.' }, 410);
      }

      const nickCheck = validateBoardNickname(session.host_name, 'Player 1');
      if (!nickCheck.ok) {
        return json({ ok: false, errorCode: 'invalid_nickname', message: nickCheck.reason }, 400);
      }

      const canPost = await validateCanPostToBoard(deviceId, String(session.id));
      if (!canPost.ok) {
        return json(
          {
            ok: false,
            errorCode: canPost.errorCode,
            message: canPost.message,
            ...(canPost.existingSessionId ? { existingSessionId: canPost.existingSessionId } : {}),
            ...(canPost.existingCode ? { existingCode: canPost.existingCode } : {}),
          },
          canPost.status
        );
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + BOARD_LISTING_TTL_MS).toISOString();

      const { data: updated } = await supabase
        .from('online_duel_sessions')
        .update({
          is_public_board: true,
          board_posted_at: nowIso,
          board_expires_at: expiresIso,
          host_last_seen: nowIso,
          updated_at: nowIso,
        })
        .eq('id', session.id)
        .select('*')
        .single();

      await supabase.from('board_listing_events').insert({
        device_id: deviceId,
        session_id: session.id,
        net_hash: netHash,
      });

      return json({ ok: true, data: await buildSnapshot(updated ?? session, 'host') });
    }

    if (action === 'request_join') {
      if (!(await isBoardRoomEnabled())) {
        return json(
          { ok: false, errorCode: 'board_disabled', message: 'The Board Room is currently turned off.' },
          403
        );
      }
      if (await isDeviceBoardBanned(deviceId)) {
        return json(
          { ok: false, errorCode: 'banned', message: 'This device is temporarily restricted from joining Board Room races.' },
          403
        );
      }

      const nickCheck = validateBoardNickname(payload.nickname, 'Player 2');
      if (!nickCheck.ok) {
        return json({ ok: false, errorCode: 'invalid_nickname', message: nickCheck.reason }, 400);
      }
      const requesterName = nickCheck.nickname;
      const sessionId = String(payload.sessionId ?? '').trim();
      if (!sessionId) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Race not found.' }, 404);
      }

      await cleanupStaleBoardEntries();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // Enforce: only 1 pending join request at a time per joiner
      const { count: activePendingCount } = await supabase
        .from('board_join_requests')
        .select('id', { count: 'exact', head: true })
        .eq('requester_device_id', deviceId)
        .eq('status', 'pending')
        .gt('expires_at', nowIso);

      if ((activePendingCount ?? 0) >= 1) {
        return json(
          {
            ok: false,
            errorCode: 'request_already_exists',
            message: 'You already have a pending join request. Cancel it or wait for the host first.',
          },
          409
        );
      }

      // Enforce: max 10 join requests per hour per device
      const oneHourAgo = new Date(nowMs - 60 * 60 * 1000).toISOString();
      const { count: hourlyReqs } = await supabase
        .from('board_join_requests')
        .select('id', { count: 'exact', head: true })
        .eq('requester_device_id', deviceId)
        .gte('created_at', oneHourAgo);

      if ((hourlyReqs ?? 0) >= BOARD_MAX_REQUESTS_PER_HOUR) {
        return json(
          {
            ok: false,
            errorCode: 'rate_limited',
            message: `You can send up to ${BOARD_MAX_REQUESTS_PER_HOUR} join requests per hour. Please try again soon.`,
          },
          429
        );
      }

      if (netHash) {
        const { count: netReqs } = await supabase
          .from('board_join_requests')
          .select('id', { count: 'exact', head: true })
          .eq('net_hash', netHash)
          .gte('created_at', oneHourAgo);
        if ((netReqs ?? 0) >= BOARD_MAX_REQUESTS_PER_HOUR_PER_NET) {
          return json(
            {
              ok: false,
              errorCode: 'rate_limited',
              message: 'Too many join requests from this network recently. Please try again soon.',
            },
            429
          );
        }
      }

      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (!session) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'This race is no longer available.' }, 404);
      }
      if (isCallerHost(session) || session.host_device_id === deviceId) {
        return json({ ok: false, errorCode: 'session_full', message: 'You cannot join your own Board Room race.' }, 400);
      }
      if (
        !session.is_public_board ||
        session.board_hidden_at ||
        session.status !== 'waiting' ||
        session.guest_device_id ||
        !session.board_expires_at ||
        new Date(String(session.board_expires_at)).getTime() <= nowMs ||
        new Date(String(session.expires_at)).getTime() <= nowMs
      ) {
        return json({ ok: false, errorCode: 'session_expired', message: 'This Board Room listing is no longer open.' }, 410);
      }
      if (await isDeviceBoardBanned(String(session.host_device_id))) {
        return json({ ok: false, errorCode: 'session_expired', message: 'This Board Room listing is no longer open.' }, 410);
      }

      // Enforce: joiner cannot re-request the same session after a rejection or timeout
      const { count: priorBlockedCount } = await supabase
        .from('board_join_requests')
        .select('id', { count: 'exact', head: true })
        .eq('session_id', sessionId)
        .eq('requester_device_id', deviceId)
        .in('status', ['rejected', 'expired']);

      if ((priorBlockedCount ?? 0) > 0) {
        return json(
          {
            ok: false,
            errorCode: 'request_already_exists',
            message: 'You cannot request this race again after a rejection or timeout.',
          },
          403
        );
      }

      const reqExpiresAt = new Date(nowMs + BOARD_REQUEST_TTL_MS).toISOString();
      const { data: reqRow, error: reqErr } = await supabase
        .from('board_join_requests')
        .insert({
          session_id: sessionId,
          requester_device_id: deviceId,
          requester_name: requesterName,
          status: 'pending',
          expires_at: reqExpiresAt,
          net_hash: netHash,
        })
        .select('*')
        .single();

      if (reqErr || !reqRow) {
        return json({ ok: false, errorCode: 'server_error', message: 'Could not send join request.' }, 500);
      }

      // Send one host-only Web Push alert (non-blocking error handling; never fails request_join)
      await sendHostJoinRequestPush({
        session,
        requestId: String(reqRow.id),
        requesterDeviceId: deviceId,
        requesterName,
        expiresAt: reqExpiresAt,
      });

      let sponsorId: string | null = null;
      if (session.community_puzzle_id) {
        const { data: pz } = await supabase
          .from('puzzles')
          .select('sponsor_id')
          .eq('id', session.community_puzzle_id)
          .maybeSingle();
        sponsorId = pz?.sponsor_id ? String(pz.sponsor_id) : null;
      }

      return json({
        ok: true,
        data: {
          request: {
            id: String(reqRow.id),
            sessionId: String(session.id),
            hostNickname: String(session.host_name ?? 'Player 1'),
            gridSize: parseGridSize(session.grid_size),
            sponsorId,
            status: 'pending',
            expiresAt: reqExpiresAt,
            serverNow: nowIso,
          },
        },
      });
    }

    if (action === 'get_join_request_status') {
      const requestId = String(payload.requestId ?? '').trim();
      const { data: reqRow } = await supabase
        .from('board_join_requests')
        .select('*')
        .eq('id', requestId)
        .eq('requester_device_id', deviceId)
        .maybeSingle();

      if (!reqRow) {
        return json({ ok: false, errorCode: 'request_not_found', message: 'Join request not found.' }, 404);
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      let status = String(reqRow.status);

      if (status === 'pending' && new Date(String(reqRow.expires_at)).getTime() <= nowMs) {
        status = 'expired';
        await supabase
          .from('board_join_requests')
          .update({ status: 'expired', responded_at: nowIso })
          .eq('id', reqRow.id)
          .eq('status', 'pending');
      }

      if (status === 'accepted') {
        const { data: session } = await supabase
          .from('online_duel_sessions')
          .select('*')
          .eq('id', reqRow.session_id)
          .maybeSingle();
        if (session) {
          return json({
            ok: true,
            data: {
              status: 'accepted',
              session: await buildSnapshot(session, 'guest'),
              serverNow: nowIso,
            },
          });
        }
      }

      return json({
        ok: true,
        data: {
          status,
          expiresAt: String(reqRow.expires_at),
          serverNow: nowIso,
        },
      });
    }

    if (action === 'cancel_join_request') {
      const requestId = String(payload.requestId ?? '').trim();
      await supabase
        .from('board_join_requests')
        .update({ status: 'cancelled', responded_at: new Date().toISOString() })
        .eq('id', requestId)
        .eq('requester_device_id', deviceId)
        .eq('status', 'pending');
      return json({ ok: true, data: { cancelled: true } });
    }

    if (action === 'respond_join_request') {
      const sessionId = String(payload.sessionId ?? '').trim();
      const requestId = String(payload.requestId ?? '').trim();
      const decision = String(payload.decision ?? '').toLowerCase();
      if (decision !== 'accept' && decision !== 'reject') {
        return json({ ok: false, errorCode: 'server_error', message: 'Decision must be accept or reject.' }, 400);
      }

      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (!session || !isCallerHost(session)) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const { data: reqRow } = await supabase
        .from('board_join_requests')
        .select('*')
        .eq('id', requestId)
        .eq('session_id', sessionId)
        .maybeSingle();

      if (!reqRow) {
        return json({ ok: false, errorCode: 'request_not_found', message: 'Join request not found.' }, 404);
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      if (decision === 'reject') {
        await supabase
          .from('board_join_requests')
          .update({ status: 'rejected', responded_at: nowIso })
          .eq('id', reqRow.id)
          .eq('status', 'pending');
        return json({ ok: true, data: await buildSnapshot(session, 'host') });
      }

      // Accept path
      if (!(await isBoardRoomEnabled())) {
        return json(
          { ok: false, errorCode: 'board_disabled', message: 'The Board Room is currently turned off.' },
          403
        );
      }
      if (reqRow.status !== 'pending' || new Date(String(reqRow.expires_at)).getTime() <= nowMs) {
        await supabase
          .from('board_join_requests')
          .update({ status: 'expired', responded_at: nowIso })
          .eq('id', reqRow.id)
          .eq('status', 'pending');
        return json(
          { ok: false, errorCode: 'session_expired', message: 'That join request has already expired.' },
          410
        );
      }
      if (session.status !== 'waiting' || session.guest_device_id) {
        return json({ ok: false, errorCode: 'session_full', message: 'This race already has 2 players.' }, 409);
      }

      const countdownStartsAt = new Date(nowMs + 200).toISOString();
      const playStartsAt = new Date(nowMs + COUNTDOWN_TOTAL_MS).toISOString();
      const extendedExpiresAt = new Date(nowMs + JOINED_TTL_MS).toISOString();

      const { data: joined, error: joinErr } = await supabase
        .from('online_duel_sessions')
        .update({
          guest_device_id: reqRow.requester_device_id,
          guest_name: reqRow.requester_name,
          guest_joined_at: nowIso,
          guest_last_seen: nowIso,
          host_last_seen: nowIso,
          status: 'countdown',
          is_public_board: false,
          expires_at: extendedExpiresAt,
          updated_at: nowIso,
        })
        .eq('id', session.id)
        .is('guest_device_id', null)
        .select('*')
        .single();

      if (joinErr || !joined) {
        return json({ ok: false, errorCode: 'session_full', message: 'This race already has 2 players.' }, 409);
      }

      await supabase
        .from('board_join_requests')
        .update({ status: 'accepted', responded_at: nowIso })
        .eq('id', reqRow.id);

      // Reject any other queued pending requests for this session
      await supabase
        .from('board_join_requests')
        .update({ status: 'rejected', responded_at: nowIso })
        .eq('session_id', session.id)
        .eq('status', 'pending')
        .neq('id', reqRow.id);

      const { data: updatedRace } = await supabase
        .from('online_duel_races')
        .update({
          countdown_starts_at: countdownStartsAt,
          play_starts_at: playStartsAt,
        })
        .eq('session_id', joined.id)
        .eq('race_number', joined.current_race_number ?? 1)
        .select('*')
        .single();

      return json({ ok: true, data: await buildSnapshot(joined, 'host', updatedRace) });
    }

    if (action === 'report_board_listing') {
      const sessionId = String(payload.sessionId ?? '').trim();
      if (!sessionId) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Listing not found.' }, 404);
      }

      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('id, host_device_id, host_user_id, board_posted_at, board_report_count')
        .eq('id', sessionId)
        .maybeSingle();

      if (!session || !session.board_posted_at) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Board Room listing not found.' }, 404);
      }
      if (isCallerHost(session) || session.host_device_id === deviceId) {
        return json(
          { ok: false, errorCode: 'server_error', message: 'You cannot report your own Board Room listing.' },
          400
        );
      }

      const { count: existingCount } = await supabase
        .from('online_duel_reports')
        .select('id', { count: 'exact', head: true })
        .eq('session_id', sessionId)
        .eq('reporter_device_id', deviceId);

      if ((existingCount ?? 0) > 0) {
        return json(
          { ok: false, errorCode: 'rate_limited', message: 'You have already reported this listing.' },
          409
        );
      }

      // Sybil protection: 1 report per salted network bucket per listing
      if (netHash) {
        const { count: existingNetCount } = await supabase
          .from('online_duel_reports')
          .select('id', { count: 'exact', head: true })
          .eq('session_id', sessionId)
          .eq('reporter_net_hash', netHash);

        if ((existingNetCount ?? 0) > 0) {
          return json(
            { ok: false, errorCode: 'rate_limited', message: 'This listing has already been reported from your network.' },
            409
          );
        }
      }

      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { count: dailyReports } = await supabase
        .from('online_duel_reports')
        .select('id', { count: 'exact', head: true })
        .eq('reporter_device_id', deviceId)
        .gte('created_at', since24h);

      if ((dailyReports ?? 0) >= MAX_DUEL_REPORTS_PER_24H) {
        return json(
          {
            ok: false,
            errorCode: 'rate_limited',
            message: `Daily report limit reached (${MAX_DUEL_REPORTS_PER_24H} per 24 hours).`,
          },
          429
        );
      }

      if (netHash) {
        const { count: netDailyReports } = await supabase
          .from('online_duel_reports')
          .select('id', { count: 'exact', head: true })
          .eq('reporter_net_hash', netHash)
          .gte('created_at', since24h);

        if ((netDailyReports ?? 0) >= BOARD_MAX_REPORTS_PER_24H_PER_NET) {
          return json(
            {
              ok: false,
              errorCode: 'rate_limited',
              message: 'Too many reports submitted from this network in the last 24 hours.',
            },
            429
          );
        }
      }

      const reason = String(payload.reason ?? 'other');
      const details = typeof payload.details === 'string' ? payload.details.slice(0, 300) : null;
      await supabase.from('online_duel_reports').insert({
        session_id: sessionId,
        reporter_device_id: deviceId,
        reporter_net_hash: netHash,
        reason: ['nsfw', 'harassment', 'copyright', 'spam', 'other'].includes(reason) ? reason : 'other',
        details,
      });

      const { count: totalReportsForSession } = await supabase
        .from('online_duel_reports')
        .select('id', { count: 'exact', head: true })
        .eq('session_id', sessionId);

      const nextCount = totalReportsForSession ?? Number(session.board_report_count ?? 0) + 1;
      const shouldAutoHide = nextCount >= BOARD_AUTO_HIDE_REPORT_THRESHOLD;
      const nowIso = new Date().toISOString();

      await supabase
        .from('online_duel_sessions')
        .update({
          board_report_count: nextCount,
          ...(shouldAutoHide
            ? {
                is_public_board: false,
                board_hidden_at: nowIso,
                board_hidden_reason: `Auto-hidden after ${nextCount} player reports`,
              }
            : {}),
          updated_at: nowIso,
        })
        .eq('id', sessionId);

      if (shouldAutoHide) {
        await supabase
          .from('board_join_requests')
          .update({ status: 'rejected', responded_at: nowIso })
          .eq('session_id', sessionId)
          .eq('status', 'pending');
      }

      return json({ ok: true, data: { reported: true, autoHidden: shouldAutoHide } });
    }

    if (action === 'get_block_token') {
      const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : '';
      const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : '';
      let targetDeviceId: string | null = null;

      if (requestId) {
        const { data: reqRow } = await supabase
          .from('board_join_requests')
          .select('session_id, requester_device_id')
          .eq('id', requestId)
          .maybeSingle();
        if (reqRow) {
          const { data: s } = await supabase
            .from('online_duel_sessions')
            .select('host_device_id, host_user_id')
            .eq('id', reqRow.session_id)
            .maybeSingle();
          if (s && isCallerHost(s)) {
            targetDeviceId = String(reqRow.requester_device_id);
          }
        }
      } else if (sessionId) {
        const { data: s } = await supabase
          .from('online_duel_sessions')
          .select('host_device_id, host_user_id, board_posted_at')
          .eq('id', sessionId)
          .maybeSingle();
        if (s?.board_posted_at && s.host_device_id && !isCallerHost(s) && s.host_device_id !== deviceId) {
          targetDeviceId = String(s.host_device_id);
        }
      }

      if (!targetDeviceId) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Target not found.' }, 404);
      }

      const blockToken = await computeBlockToken(targetDeviceId, blockSalt);
      return json({ ok: true, data: { blockToken } });
    }

    // =========================================================================
    // HOST WEB PUSH SUBSCRIPTION ACTIONS (Zero PII, 1 active sub per device)
    // =========================================================================
    if (action === 'push_status') {
      const raceAlertsEnabled = await isRaceAlertsEnabled();
      const { data: existingSub } = await supabase
        .from('push_subscriptions')
        .select('device_id')
        .eq('device_id', deviceId)
        .maybeSingle();

      return json({
        ok: true,
        data: {
          raceAlertsEnabled,
          vapidPublicKey: raceAlertsEnabled && vapidPublicKey ? vapidPublicKey : null,
          subscribed: Boolean(existingSub?.device_id),
        },
      });
    }

    if (action === 'save_push_subscription') {
      if (!(await isRaceAlertsEnabled())) {
        return json(
          { ok: false, errorCode: 'board_disabled', message: 'Race alerts are currently turned off.' },
          403
        );
      }
      const endpoint = String(payload.endpoint ?? '').trim();
      const p256dh = String(payload.p256dh ?? '').trim();
      const auth = String(payload.auth ?? '').trim();

      if (
        endpoint.length < 16 ||
        endpoint.length > 2048 ||
        !/^https:\/\//i.test(endpoint) ||
        p256dh.length < 16 ||
        p256dh.length > 256 ||
        auth.length < 8 ||
        auth.length > 128
      ) {
        return json(
          { ok: false, errorCode: 'server_error', message: 'Invalid push subscription payload.' },
          400
        );
      }

      const nowIso = new Date().toISOString();
      const { error: upsertErr } = await supabase
        .from('push_subscriptions')
        .upsert(
          {
            device_id: deviceId,
            endpoint,
            p256dh,
            auth,
            blocked_tokens: Array.from(blockedTokenSet),
            last_used_at: nowIso,
          },
          { onConflict: 'device_id' }
        );

      if (upsertErr) {
        return json({ ok: false, errorCode: 'server_error', message: 'Could not save push subscription.' }, 500);
      }
      return json({ ok: true, data: { saved: true } });
    }

    if (action === 'delete_push_subscription') {
      await supabase.from('push_subscriptions').delete().eq('device_id', deviceId);
      return json({ ok: true, data: { deleted: true } });
    }

    if (action === 'cleanup_expired') {
      const nowMs = Date.now();
      if (nowMs - lastCleanupAtMs < CLEANUP_MIN_INTERVAL_MS) {
        return json({ ok: true, data: { cleaned: 0, throttled: true } });
      }
      lastCleanupAtMs = nowMs;

      const { data: stale } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .is('photo_deleted_at', null)
        .lt('expires_at', new Date(nowMs).toISOString())
        .limit(50);

      for (const s of stale ?? []) {
        await deleteSessionPhoto(s);
        await supabase
          .from('online_duel_sessions')
          .update({ status: 'expired', is_public_board: false })
          .eq('id', s.id)
          .neq('status', 'ended');
      }
      await supabase.rpc('cleanup_expired_board_room');
      return json({ ok: true, data: { cleaned: (stale ?? []).length, throttled: false } });
    }

    return json({ ok: false, errorCode: 'server_error', message: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json(
      { ok: false, errorCode: 'server_error', message: err instanceof Error ? err.message : 'Server error' },
      500
    );
  }
});
