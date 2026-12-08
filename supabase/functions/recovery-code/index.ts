// Supabase Edge Function: `recovery-code`
// LOCAL ONLY — Do NOT deploy to production without explicit approval.
//
// Zero-PII Recovery Code creation, rotation, and atomic account ownership
// transfer for anonymous TileCraft players.
//
// Security guarantees:
// - Runs strictly with `SUPABASE_SERVICE_ROLE_KEY`; clients never see hashes.
// - Authenticates caller from their Supabase JWT (`auth.getUser`).
// - Hard-blocks accounts listed in `public.admins`.
// - CSPRNG 12-char code (32-char unambiguous alphabet = 60 bits entropy).
// - Stores ONLY peppered lookup HMAC + per-code random salt + salted verifier HMAC.
// - Constant-time byte comparison on every restore (including dummy check on miss).
// - Rate limits restore failures per hashed IP AND per device:
//     5 failed attempts per 15 minutes -> 15-minute lockout.
// - Returns the exact same generic error ("Code not found or expired") for every
//   code failure. Never logs plain codes or hashes.
// - Revokes old anonymous auth user (`auth.admin.deleteUser`) after atomic
//   `_transfer_player_account` so the previous browser immediately loses access.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const RECOVERY_PEPPER = Deno.env.get('RECOVERY_CODE_PEPPER') ?? '';

const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const RECOVERY_ALLOWED = new Set(RECOVERY_ALPHABET.split(''));
const CODE_LENGTH = 12;

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const GENERIC_RESTORE_ERROR = 'Code not found or expired';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function timingSafeEqualHex(aHex: string, bHex: string): boolean {
  const a = hexToBytes(aHex);
  const b = hexToBytes(bHex);
  const maxLen = Math.max(a.length, b.length, 32);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

let cachedPepperBytes: Uint8Array | null = null;
async function getPepperKey(): Promise<CryptoKey> {
  if (!cachedPepperBytes) {
    const rawMaterial = RECOVERY_PEPPER.trim()
      ? `tilecraft-recovery-pepper-v1:${RECOVERY_PEPPER.trim()}`
      : `tilecraft-recovery-derived-v1:${SERVICE_ROLE_KEY}`;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawMaterial));
    cachedPepperBytes = new Uint8Array(digest);
  }
  return crypto.subtle.importKey(
    'raw',
    cachedPepperBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

async function hmacHex(message: string): Promise<string> {
  const key = await getPepperKey();
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return bytesToHex(new Uint8Array(sig));
}

async function computeIpHash(req: Request): Promise<string> {
  const forwarded = req.headers.get('x-forwarded-for') ?? '';
  const cfIp = req.headers.get('cf-connecting-ip') ?? '';
  const realIp = req.headers.get('x-real-ip') ?? '';
  const rawIp = (cfIp || forwarded.split(',')[0] || realIp || 'unknown').trim();
  const full = await hmacHex(`ip:${rawIp}`);
  return `net_${full.slice(0, 16)}`;
}

function normalizeCode(raw: unknown): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

function isValidNormalizedCode(normalized: string): boolean {
  if (normalized.length !== CODE_LENGTH) return false;
  for (let i = 0; i < normalized.length; i++) {
    if (!RECOVERY_ALLOWED.has(normalized[i])) return false;
  }
  return true;
}

function formatCode(normalized: string): string {
  return `${normalized.slice(0, 4)}-${normalized.slice(4, 8)}-${normalized.slice(8, 12)}`;
}

function generateRandomCode(): string {
  const alphaLen = RECOVERY_ALPHABET.length; // 31
  const maxUnbiased = Math.floor(256 / alphaLen) * alphaLen; // 248
  const buf = new Uint8Array(24);
  let out = '';
  while (out.length < CODE_LENGTH) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < CODE_LENGTH; i++) {
      if (buf[i] < maxUnbiased) {
        out += RECOVERY_ALPHABET[buf[i] % alphaLen];
      }
    }
  }
  return out;
}

function generateSaltHex(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function sanitizeDeviceId(raw: unknown, fallbackUid: string): string {
  const clean = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_.:-]/g, '')
    .slice(0, 96);
  return clean.length >= 4 ? clean : `uid_${fallbackUid}`;
}

function extractJwtAal(jwt: string): string | null {
  try {
    const parts = jwt.split('.');
    if (parts.length < 2) return null;
    const pad = '='.repeat((4 - (parts[1].length % 4)) % 4);
    const b64 = (parts[1] + pad).replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(atob(b64)) as { aal?: unknown };
    return typeof parsed.aal === 'string' ? parsed.aal : null;
  } catch {
    return null;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return jsonResponse({ ok: false, error: 'Recovery service unavailable' }, 503);
  }

  const authHeader = req.headers.get('authorization') ?? '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!jwt) {
    return jsonResponse({ ok: false, error: 'Authentication required' }, 401);
  }

  const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: authErr } = await adminClient.auth.getUser(jwt);
  const callerUid = userData?.user?.id ?? null;
  if (authErr || !callerUid) {
    return jsonResponse({ ok: false, error: 'Invalid or expired session' }, 401);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const action = String(body.action ?? '').trim().toLowerCase();

  const { data: adminRow } = await adminClient
    .from('admins')
    .select('user_id, role, email')
    .eq('user_id', callerUid)
    .maybeSingle();

  // ---------------------------------------------------------------------------
  // ACTION: admin_issue (Owner + aal2 ONLY: issues one-time replacement code
  // for a non-admin player, hashes immediately, writes immutable audit_log)
  // ---------------------------------------------------------------------------
  if (action === 'admin_issue') {
    if (!adminRow || adminRow.role !== 'owner') {
      return jsonResponse({ ok: false, error: 'Forbidden: owner role required' }, 403);
    }
    if (extractJwtAal(jwt) !== 'aal2') {
      return jsonResponse(
        {
          ok: false,
          code: 'mfa_required',
          error: 'Forbidden: MFA verification (aal2) required for admin actions',
        },
        403
      );
    }

    const targetUserId = String(body.targetUserId ?? '').trim();
    const reason = String(body.reason ?? '').trim();
    if (!UUID_RE.test(targetUserId)) {
      return jsonResponse({ ok: false, error: 'Valid targetUserId is required' }, 400);
    }
    if (reason.length < 3) {
      return jsonResponse(
        { ok: false, error: 'A reason (at least 3 characters) is required' },
        400
      );
    }

    const { data: targetAdmin } = await adminClient
      .from('admins')
      .select('user_id')
      .eq('user_id', targetUserId)
      .maybeSingle();
    if (targetAdmin) {
      return jsonResponse(
        { ok: false, error: 'Admin accounts cannot use player recovery codes.' },
        403
      );
    }

    const { data: targetProf } = await adminClient
      .from('profiles')
      .select('id')
      .eq('id', targetUserId)
      .maybeSingle();
    if (!targetProf) {
      return jsonResponse({ ok: false, error: 'Player not found' }, 404);
    }

    const { data: prior } = await adminClient
      .from('player_recovery_codes')
      .select('user_id')
      .eq('user_id', targetUserId)
      .maybeSingle();

    const normalized = generateRandomCode();
    const salt = generateSaltHex();
    const lookupHash = await hmacHex(`lookup:${normalized}`);
    const verifierHash = await hmacHex(`verify:${salt}:${normalized}`);
    const nowIso = new Date().toISOString();

    const { error: upsertErr } = await adminClient
      .from('player_recovery_codes')
      .upsert(
        {
          user_id: targetUserId,
          lookup_hash: lookupHash,
          salt,
          verifier_hash: verifierHash,
          created_at: nowIso,
          last_restored_at: null,
        },
        { onConflict: 'user_id' }
      );

    if (upsertErr) {
      return jsonResponse(
        { ok: false, error: 'Could not issue replacement recovery code.' },
        500
      );
    }

    await adminClient.from('audit_log').insert({
      admin_id: callerUid,
      admin_email: adminRow.email ?? 'owner',
      admin_role: adminRow.role,
      action: 'player.issue_recovery_code',
      target_type: 'player',
      target_id: targetUserId,
      details: {
        reason: reason.slice(0, 200),
        replaced: Boolean(prior),
      },
    });

    // Returned ONCE to the Owner; never stored in plaintext or logged
    return jsonResponse({
      ok: true,
      code: formatCode(normalized),
      replaced: Boolean(prior),
      createdAt: nowIso,
    });
  }

  // Hard security guard: admins cannot create or restore via player recovery codes
  if (adminRow) {
    return jsonResponse(
      { ok: false, error: 'Admin accounts cannot use player recovery codes.' },
      403
    );
  }

  // ---------------------------------------------------------------------------
  // ACTION: status (returns whether caller has an active code — never hashes)
  // ---------------------------------------------------------------------------
  if (action === 'status') {
    const { data: existing } = await adminClient
      .from('player_recovery_codes')
      .select('created_at, last_restored_at')
      .eq('user_id', callerUid)
      .maybeSingle();

    return jsonResponse({
      ok: true,
      hasCode: Boolean(existing),
      createdAt: existing?.created_at ?? null,
    });
  }

  // ---------------------------------------------------------------------------
  // ACTION: create (generates CSPRNG code, replaces & invalidates any old one)
  // ---------------------------------------------------------------------------
  if (action === 'create') {
    // Ensure caller profile exists before saving code
    const { data: existingProf } = await adminClient
      .from('profiles')
      .select('id')
      .eq('id', callerUid)
      .maybeSingle();

    if (!existingProf) {
      const fallbackName = `Player_${callerUid.replace(/-/g, '').slice(0, 8)}`;
      await adminClient
        .from('profiles')
        .insert({ id: callerUid, username: fallbackName })
        .select('id')
        .maybeSingle();
    }

    const { data: prior } = await adminClient
      .from('player_recovery_codes')
      .select('user_id')
      .eq('user_id', callerUid)
      .maybeSingle();

    const normalized = generateRandomCode();
    const salt = generateSaltHex();
    const lookupHash = await hmacHex(`lookup:${normalized}`);
    const verifierHash = await hmacHex(`verify:${salt}:${normalized}`);
    const nowIso = new Date().toISOString();

    const { error: upsertErr } = await adminClient
      .from('player_recovery_codes')
      .upsert(
        {
          user_id: callerUid,
          lookup_hash: lookupHash,
          salt,
          verifier_hash: verifierHash,
          created_at: nowIso,
          last_restored_at: null,
        },
        { onConflict: 'user_id' }
      );

    if (upsertErr) {
      return jsonResponse({ ok: false, error: 'Could not save recovery code right now.' }, 500);
    }

    // Never log `normalized` or hashes
    return jsonResponse({
      ok: true,
      code: formatCode(normalized),
      replaced: Boolean(prior),
      createdAt: nowIso,
    });
  }

  // ---------------------------------------------------------------------------
  // ACTION: restore (rate-limited, constant-time verified, atomic takeover)
  // ---------------------------------------------------------------------------
  if (action === 'restore') {
    const ipHash = await computeIpHash(req);
    const deviceId = sanitizeDeviceId(body.deviceId, callerUid);
    const windowStartIso = new Date(Date.now() - LOCKOUT_WINDOW_MS).toISOString();

    // Check rate limit across BOTH hashed IP and device_id (5 failures / 15 min)
    const [ipRes, devRes] = await Promise.all([
      adminClient
        .from('recovery_restore_attempts')
        .select('created_at')
        .eq('ip_hash', ipHash)
        .eq('succeeded', false)
        .gte('created_at', windowStartIso)
        .order('created_at', { ascending: true }),
      adminClient
        .from('recovery_restore_attempts')
        .select('created_at')
        .eq('device_id', deviceId)
        .eq('succeeded', false)
        .gte('created_at', windowStartIso)
        .order('created_at', { ascending: true }),
    ]);

    const ipRows = ipRes.data ?? [];
    const devRows = devRes.data ?? [];
    if (ipRows.length >= MAX_FAILED_ATTEMPTS || devRows.length >= MAX_FAILED_ATTEMPTS) {
      const oldestTs = Math.min(
        ipRows.length >= MAX_FAILED_ATTEMPTS
          ? new Date(ipRows[0].created_at).getTime()
          : Number.POSITIVE_INFINITY,
        devRows.length >= MAX_FAILED_ATTEMPTS
          ? new Date(devRows[0].created_at).getTime()
          : Number.POSITIVE_INFINITY
      );
      const retryAfterSeconds = Number.isFinite(oldestTs)
        ? Math.max(1, Math.ceil((oldestTs + LOCKOUT_WINDOW_MS - Date.now()) / 1000))
        : 900;

      return jsonResponse(
        {
          ok: false,
          lockedOut: true,
          retryAfterSeconds,
          error: 'Too many failed attempts. Please wait 15 minutes and try again.',
        },
        429
      );
    }

    const normalized = normalizeCode(body.code);
    const formatOk = isValidNormalizedCode(normalized);

    // Always run lookup + verifier HMAC + constant-time compare for uniform timing
    const lookupHash = await hmacHex(`lookup:${formatOk ? normalized : 'INVALID00000'}`);
    const { data: candidate } = formatOk
      ? await adminClient
          .from('player_recovery_codes')
          .select('user_id, salt, verifier_hash')
          .eq('lookup_hash', lookupHash)
          .maybeSingle()
      : { data: null };

    const effectiveSalt = candidate?.salt ?? '00000000000000000000000000000000';
    const expectedVerifier = candidate?.verifier_hash ?? '0'.repeat(64);
    const computedVerifier = await hmacHex(`verify:${effectiveSalt}:${normalized}`);
    const matched =
      formatOk &&
      Boolean(candidate?.user_id) &&
      timingSafeEqualHex(computedVerifier, expectedVerifier);

    if (!matched || !candidate?.user_id) {
      await adminClient.from('recovery_restore_attempts').insert({
        ip_hash: ipHash,
        device_id: deviceId,
        succeeded: false,
      });
      return jsonResponse({ ok: false, error: GENERIC_RESTORE_ERROR }, 400);
    }

    const oldUid = String(candidate.user_id);

    // Perform atomic ownership transfer inside Postgres (all player tables + cap history)
    const { data: transferData, error: transferErr } = await adminClient.rpc(
      '_transfer_player_account',
      {
        p_old_uid: oldUid,
        p_new_uid: callerUid,
      }
    );

    if (transferErr || !transferData?.ok) {
      await adminClient.from('recovery_restore_attempts').insert({
        ip_hash: ipHash,
        device_id: deviceId,
        succeeded: false,
      });
      return jsonResponse({ ok: false, error: GENERIC_RESTORE_ERROR }, 400);
    }

    await adminClient.from('recovery_restore_attempts').insert({
      ip_hash: ipHash,
      device_id: deviceId,
      succeeded: true,
    });

    // Immediately revoke the old anonymous session so the previous browser loses access
    if (oldUid !== callerUid) {
      try {
        await adminClient.auth.admin.deleteUser(oldUid);
      } catch {
        // Profile & all owned rows are already deleted/transferred; best-effort auth cleanup
      }
    }

    // Return recent cloud-synced duel history so the restored browser repopulates Game History
    const { data: historyRows } = await adminClient
      .from('online_duel_history')
      .select(
        'race_key, session_id, race_number, code, grid_size, my_name, opponent_name, winner_name, outcome, winning_time_ms, my_tiles_correct, opponent_tiles_correct, my_hints_used, opponent_hints_used, my_session_score, opponent_session_score, played_at'
      )
      .eq('user_id', callerUid)
      .order('played_at', { ascending: false })
      .limit(50);

    return jsonResponse({
      ok: true,
      restored: {
        userId: callerUid,
        username: transferData.username,
        coins: Number(transferData.coins ?? 200),
        unlockedGridSizes: Array.isArray(transferData.unlockedGridSizes)
          ? transferData.unlockedGridSizes
          : [3, 4],
        unlockedAllFrames: Boolean(transferData.unlockedAllFrames),
        dailyStreak: Number(transferData.dailyStreak ?? 0),
        loginStreak: Number(transferData.loginStreak ?? 0),
        historyCount: Number(transferData.historyCount ?? 0),
        publishedCount: Number(transferData.publishedCount ?? 0),
        history: (historyRows ?? []).map((r) => ({
          id: r.race_key,
          sessionId: r.session_id,
          raceNumber: r.race_number,
          code: String(r.code ?? '').trim(),
          gridSize: r.grid_size,
          myName: r.my_name ?? transferData.username ?? 'Player',
          opponentName: r.opponent_name ?? 'Opponent',
          winnerName: r.winner_name ?? '',
          outcome: r.outcome,
          winningTimeMs: r.winning_time_ms ?? null,
          myTilesCorrect: r.my_tiles_correct ?? 0,
          opponentTilesCorrect: r.opponent_tiles_correct ?? 0,
          myHintsUsed: r.my_hints_used ?? 0,
          opponentHintsUsed: r.opponent_hints_used ?? 0,
          mySessionScore: r.my_session_score ?? 0,
          opponentSessionScore: r.opponent_session_score ?? 0,
          playedAt: r.played_at,
        })),
      },
    });
  }

  return jsonResponse({ ok: false, error: 'Unknown action' }, 400);
});
