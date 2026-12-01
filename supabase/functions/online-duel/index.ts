// Supabase Edge Function: `online-duel`
// Authoritative 2-player friend duel coordinator using Postgres + Storage (duel-photos).
// Deploy ONLY when explicitly approved: `supabase functions deploy online-duel --no-verify-jwt`
// Required secrets (auto-injected by Supabase): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

// @ts-ignore Deno runtime import
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.10';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MAX_PHOTO_BYTES = 8 * 1024 * 1024; // 8 MB
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const UNJOINED_TTL_MS = 15 * 60 * 1000; // 15 minutes
const JOINED_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const REJOIN_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_WRONG_TRIES_PER_MIN = 5;
const ROUND_INTERMISSION_MS = 3000;
const COUNTDOWN_TOTAL_MS = 3500;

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

function isSolvedBoard(board: unknown, gridSize: number): boolean {
  if (!Array.isArray(board) || board.length !== gridSize * gridSize) return false;
  for (let i = 0; i < board.length - 1; i++) {
    if (board[i] !== i + 1) return false;
  }
  return board[board.length - 1] === 0;
}

function minPlausibleMs(gridSize: number): number {
  return gridSize === 3 ? 400 : gridSize === 4 ? 1000 : 2000;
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
  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, errorCode: 'server_error', message: 'Backend secrets missing' }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return json({ ok: false, errorCode: 'server_error', message: 'Invalid JSON body' }, 400);
  }

  const action = String(payload.action ?? '');
  const deviceId = String(payload.deviceId ?? '').trim();
  if (!deviceId || deviceId.length < 8) {
    return json({ ok: false, errorCode: 'server_error', message: 'Missing device identifier' }, 400);
  }

  const deleteSessionPhoto = async (session: Record<string, unknown>) => {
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

  const buildSnapshot = async (
    session: Record<string, unknown>,
    myRole: 'host' | 'guest'
  ) => {
    const { data: roundRows } = await supabase
      .from('online_duel_rounds')
      .select('player_role, grid_size, started_at, completed_at, elapsed_ms, moves, hints_used')
      .eq('session_id', session.id);

    const makePlayer = (role: 'host' | 'guest') => {
      const rows = (roundRows ?? []).filter((r: any) => r.player_role === role);
      const rounds: Record<3 | 4 | 5, any> = { 3: null, 4: null, 5: null };
      for (const r of rows) {
        rounds[r.grid_size as 3 | 4 | 5] = {
          gridSize: r.grid_size,
          startedAt: r.started_at,
          completedAt: r.completed_at,
          elapsedMs: r.elapsed_ms,
          moves: r.moves,
          hintsUsed: r.hints_used ?? 0,
        };
      }
      const done3 = Boolean(rounds[3]?.completedAt);
      const done4 = Boolean(rounds[4]?.completedAt);
      const done5 = Boolean(rounds[5]?.completedAt);
      const finished = done3 && done4 && done5;
      const totalTimeMs = finished
        ? (rounds[3].elapsedMs ?? 0) + (rounds[4].elapsedMs ?? 0) + (rounds[5].elapsedMs ?? 0)
        : null;
      const currentRound = finished ? 'done' : done4 ? 5 : done3 ? 4 : 3;
      const joined = role === 'host' ? true : Boolean(session.guest_device_id);
      const leftAt = (role === 'host' ? session.host_left_at : session.guest_left_at) as string | null;
      return {
        role,
        name: String(role === 'host' ? session.host_name : session.guest_name),
        joined,
        ready: joined && Boolean(session.photo_storage_path),
        connected: joined && !leftAt,
        leftAt,
        currentRound,
        rounds,
        totalTimeMs,
        finished,
      };
    };

    let signedPhotoUrl: string | null = null;
    if (session.photo_storage_path && !session.photo_deleted_at) {
      const { data: signed } = await supabase.storage
        .from('duel-photos')
        .createSignedUrl(String(session.photo_storage_path), 60 * 60);
      signedPhotoUrl = signed?.signedUrl ?? null;
    }

    const nowMs = Date.now();
    let effectiveStatus = String(session.status);
    if (
      effectiveStatus === 'countdown' &&
      session.play_starts_at &&
      nowMs >= new Date(String(session.play_starts_at)).getTime()
    ) {
      effectiveStatus = 'playing';
      await supabase
        .from('online_duel_sessions')
        .update({ status: 'playing', updated_at: new Date().toISOString() })
        .eq('id', session.id);
    }

    return {
      id: session.id,
      code: session.code,
      status: effectiveStatus,
      myRole,
      photoUrl: signedPhotoUrl,
      photoDeleted: Boolean(session.photo_deleted_at),
      seeds: {
        3: Number(session.seed_3x3),
        4: Number(session.seed_4x4),
        5: Number(session.seed_5x5),
      },
      countdownStartsAt: session.countdown_starts_at,
      playStartsAt: session.play_starts_at,
      expiresAt: session.expires_at,
      finishedAt: session.finished_at,
      winner: session.winner_role,
      opponentLeft: Boolean(session.opponent_left),
      rematchCode: session.rematch_code,
      host: makePlayer('host'),
      guest: makePlayer('guest'),
      serverNow: new Date().toISOString(),
    };
  };

  try {
    if (action === 'create_session') {
      const hostName = cleanNickname(payload.nickname, 'Player 1');
      const expiresAt = new Date(Date.now() + UNJOINED_TTL_MS).toISOString();

      for (let attempt = 0; attempt < 10; attempt++) {
        const code = random6DigitCode();
        const { data, error } = await supabase
          .from('online_duel_sessions')
          .insert({
            code,
            status: 'created',
            host_device_id: deviceId,
            host_name: hostName,
            seed_3x3: randomSeed(),
            seed_4x4: randomSeed(),
            seed_5x5: randomSeed(),
            expires_at: expiresAt,
          })
          .select('*')
          .single();

        if (!error && data) {
          const prevId = typeof payload.previousSessionId === 'string' ? payload.previousSessionId : null;
          if (prevId) {
            await supabase
              .from('online_duel_sessions')
              .update({ rematch_code: code, updated_at: new Date().toISOString() })
              .eq('id', prevId);
          }
          return json({ ok: true, data: await buildSnapshot(data, 'host') });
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
        .eq('host_device_id', deviceId)
        .single();

      if (!session) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${session.id}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('duel-photos')
        .upload(storagePath, bytes, { contentType: mimeType, upsert: true });

      if (upErr) {
        return json({ ok: false, errorCode: 'upload_failed', message: 'Failed to upload photo.' }, 500);
      }

      const { data: updated, error: updErr } = await supabase
        .from('online_duel_sessions')
        .update({
          photo_storage_path: storagePath,
          photo_mime_type: mimeType,
          photo_size_bytes: bytes.byteLength,
          status: 'waiting',
          updated_at: new Date().toISOString(),
        })
        .eq('id', session.id)
        .select('*')
        .single();

      if (updErr || !updated) {
        return json({ ok: false, errorCode: 'upload_failed', message: 'Failed to save session photo.' }, 500);
      }

      return json({ ok: true, data: await buildSnapshot(updated, 'host') });
    }

    if (action === 'join_session') {
      const code = String(payload.code ?? '').replace(/\D/g, '').slice(0, 6);
      const guestName = cleanNickname(payload.nickname, 'Player 2');

      // Server-side rate limit: max 5 failed guesses per minute per device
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
        return json({ ok: false, errorCode: 'code_not_found', message: 'Enter a valid 6-digit friend code.' }, 404);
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

      if (session.status === 'finished') {
        await recordAttempt(false);
        return json({ ok: false, errorCode: 'session_finished', message: 'This game has already finished.' }, 410);
      }

      if (
        session.status === 'cancelled' ||
        session.status === 'expired' ||
        Date.now() > new Date(session.expires_at).getTime()
      ) {
        await deleteSessionPhoto(session);
        await supabase.from('online_duel_sessions').update({ status: 'expired' }).eq('id', session.id);
        await recordAttempt(false);
        return json({ ok: false, errorCode: 'session_expired', message: 'This friend code has expired.' }, 410);
      }

      // Rejoin support for host or guest within 10 minutes of leaving
      if (session.host_device_id === deviceId || session.guest_device_id === deviceId) {
        const role: 'host' | 'guest' = session.host_device_id === deviceId ? 'host' : 'guest';
        const leftAt = role === 'host' ? session.host_left_at : session.guest_left_at;
        if (leftAt && Date.now() - new Date(leftAt).getTime() > REJOIN_WINDOW_MS) {
          return json({ ok: false, errorCode: 'session_expired', message: 'The 10-minute rejoin window has passed.' }, 410);
        }
        const patch =
          role === 'host'
            ? { host_left_at: null, host_last_seen: new Date().toISOString() }
            : { guest_left_at: null, guest_last_seen: new Date().toISOString() };
        const { data: rejoined } = await supabase
          .from('online_duel_sessions')
          .update(patch)
          .eq('id', session.id)
          .select('*')
          .single();
        await recordAttempt(true);
        return json({ ok: true, data: await buildSnapshot(rejoined ?? session, role) });
      }

      if (session.guest_device_id) {
        await recordAttempt(false);
        return json({ ok: false, errorCode: 'session_full', message: 'This session already has 2 players.' }, 409);
      }

      if (!session.photo_storage_path) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Host is still preparing the photo. Try again in a moment.' }, 409);
      }

      // Guest joins -> extend session to 24h, start 3-2-1 countdown & Round 1 start timestamps
      const now = Date.now();
      const countdownStartsAt = new Date(now + 400).toISOString();
      const playStartsAt = new Date(now + COUNTDOWN_TOTAL_MS).toISOString();
      const newExpiresAt = new Date(now + JOINED_TTL_MS).toISOString();

      const { data: joinedSession, error: joinErr } = await supabase
        .from('online_duel_sessions')
        .update({
          guest_device_id: deviceId,
          guest_name: guestName,
          guest_joined_at: new Date(now).toISOString(),
          guest_last_seen: new Date(now).toISOString(),
          status: 'countdown',
          countdown_starts_at: countdownStartsAt,
          play_starts_at: playStartsAt,
          expires_at: newExpiresAt,
          updated_at: new Date(now).toISOString(),
        })
        .eq('id', session.id)
        .is('guest_device_id', null)
        .select('*')
        .single();

      if (joinErr || !joinedSession) {
        return json({ ok: false, errorCode: 'session_full', message: 'This session already has 2 players.' }, 409);
      }

      await supabase.from('online_duel_rounds').upsert([
        { session_id: session.id, player_role: 'host', grid_size: 3, started_at: playStartsAt },
        { session_id: session.id, player_role: 'guest', grid_size: 3, started_at: playStartsAt },
      ]);

      await recordAttempt(true);
      return json({ ok: true, data: await buildSnapshot(joinedSession, 'guest') });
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
      const myRole =
        session.host_device_id === deviceId
          ? 'host'
          : session.guest_device_id === deviceId
          ? 'guest'
          : null;
      if (!myRole) {
        return json({ ok: false, errorCode: 'session_full', message: 'Not a participant in this session.' }, 403);
      }

      if (
        session.status !== 'finished' &&
        session.status !== 'cancelled' &&
        Date.now() > new Date(session.expires_at).getTime()
      ) {
        await deleteSessionPhoto(session);
        const { data: expired } = await supabase
          .from('online_duel_sessions')
          .update({ status: 'expired' })
          .eq('id', session.id)
          .select('*')
          .single();
        return json({ ok: true, data: await buildSnapshot(expired ?? session, myRole) });
      }

      const touch = myRole === 'host'
        ? { host_last_seen: new Date().toISOString() }
        : { guest_last_seen: new Date().toISOString() };
      await supabase.from('online_duel_sessions').update(touch).eq('id', session.id);

      return json({ ok: true, data: await buildSnapshot(session, myRole) });
    }

    if (action === 'complete_round') {
      const sessionId = String(payload.sessionId ?? '');
      const gridSize = Number(payload.gridSize);
      const moves = Number(payload.moves);
      const hintsUsed = Math.max(0, Math.floor(Number(payload.hintsUsed ?? 0)));
      const finalBoard = payload.finalBoard;
      const clientElapsedMs =
        payload.clientElapsedMs != null ? Number(payload.clientElapsedMs) : null;

      if (![3, 4, 5].includes(gridSize) || !isSolvedBoard(finalBoard, gridSize) || !Number.isInteger(moves) || moves < 1) {
        return json({ ok: false, errorCode: 'tampered_submission', message: 'Invalid solved board or move count.' }, 422);
      }

      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .single();
      if (!session) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }
      const myRole =
        session.host_device_id === deviceId
          ? 'host'
          : session.guest_device_id === deviceId
          ? 'guest'
          : null;
      if (!myRole) {
        return json({ ok: false, errorCode: 'session_full', message: 'Unauthorized participant.' }, 403);
      }

      const { data: round } = await supabase
        .from('online_duel_rounds')
        .select('*')
        .eq('session_id', session.id)
        .eq('player_role', myRole)
        .eq('grid_size', gridSize)
        .single();

      if (!round) {
        return json({ ok: false, errorCode: 'tampered_submission', message: 'Round has not started yet.' }, 422);
      }

      if (round.completed_at) {
        return json({ ok: true, data: await buildSnapshot(session, myRole) });
      }

      const nowMs = Date.now();
      const startedMs = new Date(round.started_at).getTime();
      const serverElapsedMs = nowMs - startedMs;

      // Reject impossible or tampered times (server-authoritative timing)
      if (serverElapsedMs < minPlausibleMs(gridSize)) {
        return json({ ok: false, errorCode: 'tampered_submission', message: 'Completion time rejected by server.' }, 422);
      }
      if (
        clientElapsedMs !== null &&
        (!Number.isFinite(clientElapsedMs) ||
          clientElapsedMs < minPlausibleMs(gridSize) ||
          Math.abs(clientElapsedMs - serverElapsedMs) > Math.max(15000, serverElapsedMs * 0.5))
      ) {
        return json({ ok: false, errorCode: 'tampered_submission', message: 'Submitted time did not match server clock.' }, 422);
      }

      await supabase
        .from('online_duel_rounds')
        .update({
          completed_at: new Date(nowMs).toISOString(),
          elapsed_ms: serverElapsedMs,
          moves,
          hints_used: hintsUsed,
          final_board: finalBoard,
        })
        .eq('id', round.id);

      // Start next round (after the 3-second Round Complete interstitial)
      const nextGrid = gridSize === 3 ? 4 : gridSize === 4 ? 5 : null;
      if (nextGrid) {
        await supabase.from('online_duel_rounds').upsert({
          session_id: session.id,
          player_role: myRole,
          grid_size: nextGrid,
          started_at: new Date(nowMs + ROUND_INTERMISSION_MS).toISOString(),
        });
      }

      // Check if both players finished all 3 rounds (or opponent already left)
      const { data: allRounds } = await supabase
        .from('online_duel_rounds')
        .select('player_role, grid_size, elapsed_ms, completed_at')
        .eq('session_id', session.id);

      const sumFinished = (role: 'host' | 'guest') => {
        const rs = (allRounds ?? []).filter((r: any) => r.player_role === role && r.completed_at);
        if (rs.length < 3) return null;
        return rs.reduce((acc: number, r: any) => acc + (r.elapsed_ms ?? 0), 0);
      };

      const hostTotal = sumFinished('host');
      const guestTotal = sumFinished('guest');
      const otherLeftAt = myRole === 'host' ? session.guest_left_at : session.host_left_at;
      const bothFinished = hostTotal !== null && guestTotal !== null;
      const finishedWithOpponentGone =
        ((myRole === 'host' && hostTotal !== null) || (myRole === 'guest' && guestTotal !== null)) &&
        Boolean(otherLeftAt);

      let latestSession = session;
      if (bothFinished || finishedWithOpponentGone) {
        let winnerRole: 'host' | 'guest' | 'tie' = 'tie';
        if (bothFinished) {
          winnerRole = hostTotal! < guestTotal! ? 'host' : guestTotal! < hostTotal! ? 'guest' : 'tie';
        } else {
          winnerRole = myRole;
        }
        const { data: fin } = await supabase
          .from('online_duel_sessions')
          .update({
            status: 'finished',
            finished_at: new Date().toISOString(),
            winner_role: winnerRole,
            opponent_left: finishedWithOpponentGone && !bothFinished,
            updated_at: new Date().toISOString(),
          })
          .eq('id', session.id)
          .select('*')
          .single();
        if (fin) latestSession = fin;
        // Delete duel photo immediately once the session is finished
        await deleteSessionPhoto(latestSession);
        latestSession = { ...latestSession, photo_deleted_at: new Date().toISOString() };
      }

      return json({ ok: true, data: await buildSnapshot(latestSession, myRole) });
    }

    if (action === 'leave_session') {
      const sessionId = String(payload.sessionId ?? '');
      const { data: session } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .eq('id', sessionId)
        .single();
      if (!session) return json({ ok: true });

      const myRole =
        session.host_device_id === deviceId
          ? 'host'
          : session.guest_device_id === deviceId
          ? 'guest'
          : null;
      if (!myRole) return json({ ok: true });

      if (session.status === 'created' || session.status === 'waiting') {
        if (myRole === 'host') {
          await deleteSessionPhoto(session);
          await supabase
            .from('online_duel_sessions')
            .update({ status: 'cancelled', updated_at: new Date().toISOString() })
            .eq('id', session.id);
        }
        return json({ ok: true });
      }

      const patch =
        myRole === 'host'
          ? { host_left_at: new Date().toISOString() }
          : { guest_left_at: new Date().toISOString() };
      await supabase.from('online_duel_sessions').update(patch).eq('id', session.id);
      return json({ ok: true });
    }

    if (action === 'report_session') {
      const sessionId = String(payload.sessionId ?? '');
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

    if (action === 'cleanup_expired') {
      const { data: stale } = await supabase
        .from('online_duel_sessions')
        .select('*')
        .is('photo_deleted_at', null)
        .lt('expires_at', new Date().toISOString())
        .limit(50);

      for (const s of stale ?? []) {
        await deleteSessionPhoto(s);
        await supabase
          .from('online_duel_sessions')
          .update({ status: 'expired' })
          .eq('id', s.id)
          .neq('status', 'finished');
      }
      return json({ ok: true, data: { cleaned: (stale ?? []).length } });
    }

    return json({ ok: false, errorCode: 'server_error', message: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json(
      { ok: false, errorCode: 'server_error', message: err instanceof Error ? err.message : 'Server error' },
      500
    );
  }
});
