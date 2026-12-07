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
      serverNow: new Date().toISOString(),
    };
  };

  try {
    if (action === 'create_session') {
      const hostName = cleanNickname(payload.nickname, 'Player 1');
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
        }
        const { data: session, error } = await supabase
          .from('online_duel_sessions')
          .insert(insertRow)
          .select('*')
          .single();

        if (!error && session) {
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
        console.error('[online-duel] upload_photo storage error:', upErr);
        return json({ ok: false, errorCode: 'upload_failed', message: `Failed to upload photo: ${upErr.message}` }, 500);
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

      // Rejoin within 10 minutes
      if (session.host_device_id === deviceId || session.guest_device_id === deviceId) {
        const myRole = session.host_device_id === deviceId ? 'host' : 'guest';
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
          guest_name: guestName,
          guest_joined_at: new Date(now).toISOString(),
          guest_last_seen: new Date(now).toISOString(),
          host_last_seen: new Date(now).toISOString(),
          status: 'countdown',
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

      const myRole =
        session.host_device_id === deviceId
          ? 'host'
          : session.guest_device_id === deviceId
          ? 'guest'
          : null;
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

      const myRole =
        session.host_device_id === deviceId
          ? 'host'
          : session.guest_device_id === deviceId
          ? 'guest'
          : null;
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

      const myRole =
        session.host_device_id === deviceId
          ? 'host'
          : session.guest_device_id === deviceId
          ? 'guest'
          : null;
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

      const myRole =
        session.host_device_id === deviceId
          ? 'host'
          : session.guest_device_id === deviceId
          ? 'guest'
          : null;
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
        .select('id, host_device_id, guest_device_id')
        .eq('id', sessionId)
        .maybeSingle();

      if (!session) {
        return json({ ok: false, errorCode: 'code_not_found', message: 'Session not found.' }, 404);
      }

      const isParticipant =
        session.host_device_id === deviceId || session.guest_device_id === deviceId;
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
          .neq('status', 'ended');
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
