/**
 * Direct-API RBAC Security & SQL Migration Verification Suite for TileCraft Admin.
 *
 * Tests:
 *   1. Static security checks on migrations 008–010 and client bundle (no service-role key,
 *      no hardcoded owner email in client code, RLS + is_admin/is_owner checks + audit_log immutability).
 *   2. Direct HTTP API calls (bypassing UI completely) as:
 *      - Signed-out visitor -> MUST receive HTTP 401 on every admin endpoint.
 *      - Normal player -> MUST receive HTTP 403 on every admin endpoint.
 *      - Moderator -> Allowed moderation reads/writes, MUST receive HTTP 403 on audit_log delete
 *                     and owner-only invite/remove moderator endpoints.
 *      - Owner -> Full access + every write appends an audit_log entry.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalAdminServer } from './local-admin-server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

async function runStaticSecurityAudit() {
  const mig008 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/008_admin_rbac_and_audit.sql'),
    'utf8'
  );
  const mig009 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/009_admin_content_moderation_columns.sql'),
    'utf8'
  );
  const mig010 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/010_admin_rpcs.sql'),
    'utf8'
  );
  const mig013 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/013_privacy_analytics.sql'),
    'utf8'
  );
  const mig014 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/014_daily_puzzle_system.sql'),
    'utf8'
  );
  const mig017 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/017_security_hardening.sql'),
    'utf8'
  );
  const edgeFn = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/functions/admin-api/index.ts'),
    'utf8'
  );
  const moderateFn = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/functions/moderate-puzzle/index.ts'),
    'utf8'
  );
  const economySvc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/services/economyService.ts'),
    'utf8'
  );
  const marketplaceSvc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/services/marketplaceService.ts'),
    'utf8'
  );

  // RLS & immutability assertions
  assert.match(mig008, /alter table public\.admins enable row level security/i);
  assert.match(mig008, /alter table public\.audit_log enable row level security/i);
  assert.match(mig008, /before update or delete on public\.audit_log/i);
  assert.match(mig008, /revoke all on public\.admins from anon/i);
  assert.match(mig008, /revoke all on public\.audit_log from anon/i);
  assert.match(mig009, /public\.is_admin\(auth\.uid\(\)\)/i);
  assert.match(mig009, /deleted_at is null/i);
  assert.match(mig010, /public\._assert_admin\(\)/i);
  assert.match(mig010, /public\._assert_owner\(\)/i);
  assert.match(mig010, /public\._write_audit_log\(/i);
  // Migration 013 privacy analytics RLS + 180-day retention assertions
  assert.match(mig013, /alter table public\.analytics_events enable row level security/i);
  assert.match(mig013, /on public\.analytics_events for insert/i);
  assert.match(mig013, /on public\.analytics_events for select[\s\S]*public\.is_admin\(auth\.uid\(\)\)/i);
  assert.match(mig013, /revoke all on public\.analytics_events from public, anon, authenticated/i);
  assert.match(mig013, /admin_get_analytics_stats/i);
  assert.match(mig013, /purge_old_analytics_events/i);
  assert.match(mig013, /interval '180 days'/i);
  // Migration 014 daily puzzle, Africa/Lagos server time, streaks & admin RLS assertions
  assert.match(mig014, /alter table public\.daily_puzzles enable row level security/i);
  assert.match(mig014, /alter table public\.daily_completions enable row level security/i);
  assert.match(mig014, /alter table public\.daily_streaks enable row level security/i);
  assert.match(mig014, /Africa\/Lagos/i);
  assert.match(mig014, /admin_set_daily_puzzle/i);
  assert.match(mig014, /submit_daily_completion/i);
  assert.match(edgeFn, /Deno\.env\.get\('SUPABASE_SERVICE_ROLE_KEY'\)/);

  // Migration 017 Security Hardening assertions (F1, F2, F3, F5, F8)
  // F1: puzzle_runs + start_puzzle_run + hardened grant_puzzle_win_reward
  assert.match(mig017, /create table if not exists public\.puzzle_runs/i);
  assert.match(mig017, /alter table public\.puzzle_runs enable row level security/i);
  assert.match(mig017, /create or replace function public\.start_puzzle_run\(p_grid_size integer\)/i);
  assert.match(mig017, /create or replace function public\.grant_puzzle_win_reward/i);
  assert.match(mig017, /v_lagos_day := \(now\(\) at time zone 'Africa\/Lagos'\)::date/i);
  assert.match(mig017, /greatest\(0, 150 - v_coins_today\)/i);
  assert.match(mig017, /v_wins_today < 5/i);
  // F2: Revoke client EXECUTE on IAP & rewarded ad coin RPCs
  assert.match(mig017, /revoke all on function public\.credit_iap_coin_pack\(text, text\) from public, anon, authenticated/i);
  assert.match(mig017, /revoke all on function public\.grant_rewarded_ad_coins\(text\) from public, anon, authenticated/i);
  assert.ok(
    !economySvc.includes("rpc('credit_iap_coin_pack'") &&
      !economySvc.includes("rpc('grant_rewarded_ad_coins'"),
    'Client economyService must never directly invoke revoked IAP/ad coin RPCs'
  );
  assert.match(economySvc, /start_puzzle_run/);
  assert.match(economySvc, /isProductionPreviewGrantBlocked/);
  // F3: Reports hardening (no anon, no legacy 3-arg overload, no direct puzzle_flags INSERT, 24h account age, no auto-zero coin_price)
  assert.match(mig017, /drop function if exists public\.submit_puzzle_report\(uuid, text, text\)/i);
  assert.match(mig017, /revoke all on function public\.submit_puzzle_report\(uuid, text, text, text\) from public, anon/i);
  assert.match(mig017, /revoke insert on public\.puzzle_flags from public, anon, authenticated/i);
  assert.match(mig017, /interval '24 hours'/i);
  assert.match(mig017, /v_mature_reporters >= 3/i);
  const triggerBodyMatch = mig017.match(/create or replace function public\.handle_puzzle_flag_insert\(\)[\s\S]*?\$\$;/i);
  assert.ok(triggerBodyMatch, 'Migration 017 must redefine handle_puzzle_flag_insert()');
  assert.ok(
    !/coin_price\s*=/i.test(triggerBodyMatch[0]),
    'handle_puzzle_flag_insert() must NEVER auto-zero coin_price on copyright reports'
  );
  assert.ok(
    !marketplaceSvc.includes(".from('puzzle_flags').insert"),
    'Client marketplaceService must not fall back to direct puzzle_flags INSERT'
  );
  // F4: Retire handleAdminAction & static x-admin-token in moderate-puzzle
  assert.ok(!moderateFn.includes('handleAdminAction'), 'handleAdminAction must be retired');
  assert.ok(!moderateFn.includes('ADMIN_REVIEW_TOKEN'), 'ADMIN_REVIEW_TOKEN must be retired');
  assert.ok(!moderateFn.includes('x-admin-token'), 'x-admin-token header must be retired');
  assert.match(moderateFn, /adminClient\.auth\.getUser\(jwt\)/);
  assert.match(moderateFn, /\.from\('admins'\)/);
  assert.match(moderateFn, /\.from\('audit_log'\)\.insert/);
  assert.match(moderateFn, /validatePuzzleThumbPath/);
  // F5: SET search_path = public on all 001–006 SECURITY DEFINER functions
  for (const fnSig of [
    'ensure_user_profile(text)',
    'purchase_marketplace_puzzle(uuid)',
    'spend_coins(integer, text, text)',
    'claim_daily_login_reward()',
    'grant_rewarded_ad_coins(text)',
    'unlock_shop_upgrade(text)',
    'credit_iap_coin_pack(text, text)',
    'check_upload_rate_limit(text)',
    'handle_puzzle_flag_insert()',
    'grant_puzzle_win_reward(integer, integer, text)',
    'submit_puzzle_report(uuid, text, text, text)',
  ]) {
    assert.ok(
      mig017.toLowerCase().includes(`alter function public.${fnSig} set search_path = public`),
      `Migration 017 must set search_path = public on ${fnSig}`
    );
  }
  // F8: Restrict profiles SELECT to owner & admins + public view/RPC exposing only id & display_name
  assert.match(mig017, /drop policy if exists "Profiles are viewable by everyone" on public\.profiles/i);
  assert.match(mig017, /revoke select on public\.profiles from anon/i);
  assert.match(mig017, /auth\.uid\(\) = id or public\.is_admin\(auth\.uid\(\)\)/i);
  assert.match(mig017, /create or replace view public\.public_profiles/i);
  assert.match(mig017, /create or replace function public\.get_public_profiles/i);

  // Verify NO service_role key or admin links exist in client `src/`
  const walk = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (fs.statSync(full).isDirectory()) out.push(...walk(full));
      else if (/\.(ts|tsx|js)$/.test(entry)) out.push(full);
    }
    return out;
  };
  for (const file of walk(path.join(REPO_ROOT, 'src'))) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(
      !content.includes('SERVICE_ROLE_KEY'),
      `Client code must never reference SERVICE_ROLE_KEY (${file})`
    );
    if (!file.includes(`${path.sep}admin${path.sep}`)) {
      assert.ok(
        !content.includes("'/admin'") && !content.includes('"/admin"'),
        `Player app must not link to /admin (${file})`
      );
    }
  }
  console.log('[PASS] Static SQL RLS, audit immutability & zero client secret checks');
}

async function runDirectApiRbacTests() {
  const srv = createLocalAdminServer({ port: 0 });
  const port = await srv.start();
  const base = `http://127.0.0.1:${port}/api/admin`;

  const req = async (p, { method = 'GET', token, body } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${p}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  try {
    // 1. Signed-out visitor -> HTTP 401 on EVERY protected endpoint
    const endpoints = [
      ['/overview', 'GET'],
      ['/stats?range=7d', 'GET'],
      ['/daily?days=14', 'GET'],
      ['/pictures', 'GET'],
      ['/reports', 'GET'],
      ['/players', 'GET'],
      ['/duels', 'GET'],
      ['/coins', 'GET'],
      ['/sponsors', 'GET'],
      ['/announcements', 'GET'],
      ['/admins', 'GET'],
      ['/audit-log', 'GET'],
    ];
    for (const [ep, method] of endpoints) {
      const r = await req(ep, { method });
      assert.equal(r.status, 401, `Signed-out ${method} ${ep} must return 401`);
    }
    // Signed-out visitor CAN insert anonymous analytics events, CANNOT read them
    const anonInsert = await fetch(`http://127.0.0.1:${port}/api/analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            device_id: 'dev_rbac_test_001',
            session_id: 'sess_rbac_test_001',
            name: 'puzzle_start',
            props: { size: 3, source: 'quick' },
          },
        ],
      }),
    });
    assert.equal(anonInsert.status, 201, 'Signed-out visitor must be able to insert anonymous analytics events');
    const anonReadRaw = await fetch(`http://127.0.0.1:${port}/api/analytics/events`);
    assert.equal(anonReadRaw.status, 401, 'Signed-out visitor must NOT read raw analytics_events');
    console.log('[PASS] Signed-out visitor blocked with HTTP 401 across all admin + analytics read endpoints (insert allowed)');

    // 2. Normal player -> valid auth token, MUST receive HTTP 403 on every admin endpoint
    const playerSignIn = await req('/auth/sign-in', {
      method: 'POST',
      body: srv.credentials.player,
    });
    assert.equal(playerSignIn.status, 200);
    assert.equal(playerSignIn.data.isAdmin, false);
    const playerToken = playerSignIn.data.token;

    for (const [ep, method] of endpoints) {
      const r = await req(ep, { method, token: playerToken });
      assert.equal(r.status, 403, `Normal player ${method} ${ep} must return 403`);
    }
    const playerCoinHack = await req(
      '/players/00000000-0000-4000-8000-000000000003/coins',
      {
        method: 'POST',
        token: playerToken,
        body: { delta: 9999, reason: 'self-grant attempt' },
      }
    );
    assert.equal(playerCoinHack.status, 403, 'Normal player coin grant must return 403');
    const playerReadRaw = await fetch(`http://127.0.0.1:${port}/api/analytics/events`, {
      headers: { Authorization: `Bearer ${playerToken}` },
    });
    assert.equal(playerReadRaw.status, 403, 'Normal player must NOT read raw analytics_events');
    console.log('[PASS] Normal player blocked with HTTP 403 on all read & write admin + analytics endpoints');

    // 3. Moderator -> allowed moderation, MUST be blocked (403) on audit delete & role changes
    const modSignIn = await req('/auth/sign-in', {
      method: 'POST',
      body: srv.credentials.moderator,
    });
    assert.equal(modSignIn.status, 200);
    assert.equal(modSignIn.data.role, 'moderator');
    const modToken = modSignIn.data.token;

    const modOverview = await req('/overview', { token: modToken });
    assert.equal(modOverview.status, 200);

    const modStats = await req('/stats?range=7d', { token: modToken });
    assert.equal(modStats.status, 200, 'Moderator must be able to read Stats');
    assert.ok(modStats.data.summary.totalEvents > 0, 'Stats must return seeded + live events');
    assert.ok(Array.isArray(modStats.data.sponsorReport), 'Stats must include sponsorReport');

    const modAuditDelete = await req('/audit-log/70000000-0000-4000-8000-000000000001', {
      method: 'DELETE',
      token: modToken,
    });
    assert.equal(modAuditDelete.status, 403, 'Moderator cannot delete audit_log');

    const modInvite = await req('/admins/invite', {
      method: 'POST',
      token: modToken,
      body: { email: 'hacker@example.com' },
    });
    assert.equal(modInvite.status, 403, 'Moderator cannot invite moderators');

    const modRemove = await req('/admins/00000000-0000-4000-8000-000000000001', {
      method: 'DELETE',
      token: modToken,
    });
    assert.equal(modRemove.status, 403, 'Moderator cannot remove admins');

    // Moderator moderation write succeeds and writes audit_log
    const modNote = await req('/reports/20000000-0000-4000-8000-000000000001/resolve', {
      method: 'POST',
      token: modToken,
      body: { action: 'add_note', note: 'Checking copyright provenance' },
    });
    assert.equal(modNote.status, 200);
    console.log('[PASS] Moderator permitted on moderation actions, blocked (403) on audit delete & role changes');

    // 4. Owner -> full access, audit log records every write, audit delete still 403
    const ownerSignIn = await req('/auth/sign-in', {
      method: 'POST',
      body: srv.credentials.owner,
    });
    assert.equal(ownerSignIn.status, 200);
    assert.equal(ownerSignIn.data.role, 'owner');
    const ownerToken = ownerSignIn.data.token;

    const ownerOverview = await req('/stats?range=all', { token: ownerToken });
    assert.equal(ownerOverview.status, 200, 'Owner must be able to read Stats');
    assert.ok(ownerOverview.data.summary.day7Eligible >= 1, 'All-time stats should compute D7 cohort');

    const ownerInvite = await req('/admins/invite', {
      method: 'POST',
      token: ownerToken,
      body: { email: 'newmod@tilecraft.local' },
    });
    assert.equal(ownerInvite.status, 200);
    const invitedId = ownerInvite.data.admin.userId;

    const ownerCoin = await req(
      '/players/00000000-0000-4000-8000-000000000003/coins',
      {
        method: 'POST',
        token: ownerToken,
        body: { delta: 50, reason: 'Community bug bounty reward' },
      }
    );
    assert.equal(ownerCoin.status, 200);
    assert.equal(ownerCoin.data.newBalance, 335);

    const ownerRemove = await req(`/admins/${invitedId}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.equal(ownerRemove.status, 200);

    const ownerAuditDel = await req('/audit-log/70000000-0000-4000-8000-000000000001', {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.equal(ownerAuditDel.status, 403, 'Even owner cannot delete audit_log rows');

    const audit = await req('/audit-log', { token: ownerToken });
    assert.equal(audit.status, 200);
    const actions = audit.data.entries.map((e) => e.action);
    assert.ok(actions.includes('admin.invite_moderator'));
    assert.ok(actions.includes('player.adjust_coins'));
    assert.ok(actions.includes('admin.remove_moderator'));
    assert.ok(actions.includes('report.add_note'));
    console.log(`[PASS] Owner full access verified; ${audit.data.entries.length} immutable audit rows recorded`);

    // =========================================================================
    // 5. MIGRATION 017 & F4 SECURITY HARDENING TESTS (F1, F2, F3, F4, F8)
    // =========================================================================
    const rootFetch = async (p, { method = 'GET', token, headers = {}, body } = {}) => {
      const hdrs = { 'Content-Type': 'application/json', ...headers };
      if (token) hdrs.Authorization = `Bearer ${token}`;
      const res = await fetch(`http://127.0.0.1:${port}${p}`, {
        method,
        headers: hdrs,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, data };
    };

    // --- F1: Modified client CANNOT mint coins with a fresh runId, fast solve, or grid override ---
    const soloPlayer = srv._seedTestPlayer({
      email: 'solohardening@tilecraft.local',
      password: 'SoloPass123!',
      username: 'SoloTester',
      ageHours: 48,
    });
    const soloSignIn = await req('/auth/sign-in', { method: 'POST', body: soloPlayer });
    const soloToken = soloSignIn.data.token;

    // Fresh forged non-UUID & random UUID runIds MUST grant 0 coins
    const forgedStrRes = await rootFetch('/api/solo/win-reward', {
      method: 'POST',
      token: soloToken,
      body: { gridSize: 5, stars: 3, runId: 'run_forged_123456' },
    });
    assert.equal(forgedStrRes.data.ok, false);
    assert.equal(forgedStrRes.data.coinsAwarded, 0);
    assert.equal(forgedStrRes.data.rejectedReason, 'invalid_run');

    const forgedUuidRes = await rootFetch('/api/solo/win-reward', {
      method: 'POST',
      token: soloToken,
      body: { gridSize: 5, stars: 3, runId: '11111111-2222-4333-8444-555555555555' },
    });
    assert.equal(forgedUuidRes.data.ok, false);
    assert.equal(forgedUuidRes.data.coinsAwarded, 0);
    assert.equal(forgedUuidRes.data.rejectedReason, 'invalid_run');

    // Immediate finish (< 8s for 3x3) MUST be rejected and mark run used
    const fastRun = await rootFetch('/api/solo/start-run', {
      method: 'POST',
      token: soloToken,
      body: { gridSize: 3 },
    });
    assert.equal(fastRun.data.ok, true);
    const fastWin = await rootFetch('/api/solo/win-reward', {
      method: 'POST',
      token: soloToken,
      body: { gridSize: 3, stars: 3, runId: fastRun.data.runId },
    });
    assert.equal(fastWin.data.ok, false);
    assert.equal(fastWin.data.implausibleSolve, true);
    assert.equal(fastWin.data.coinsAwarded, 0);

    // Server derives gridSize from run (client claiming gridSize 5 on a 3x3 run still gets 3x3 payout = 35)
    // and enforces idempotency + 5-win full / 50% scaling + 150/day cap!
    const validAwards = [];
    let firstValidRunId = null;
    for (let i = 0; i < 8; i++) {
      const started = await rootFetch('/api/solo/start-run', {
        method: 'POST',
        token: soloToken,
        body: { gridSize: 3 },
      });
      srv._backdateSoloRun(started.data.runId, 15);
      if (i === 0) firstValidRunId = started.data.runId;
      // Intentionally tamper client gridSize to 5; server must ignore and pay 3x3 (15 base + 20 3-star = 35, wait: 35*4=140, 5th=10 -> 150!)
      const won = await rootFetch('/api/solo/win-reward', {
        method: 'POST',
        token: soloToken,
        body: { gridSize: 5, stars: 2, runId: started.data.runId }, // 3x3 2-star = 15 + 10 = 25 coins!
      });
      assert.equal(won.data.ok, true);
      assert.equal(won.data.gridSize, 3, 'Server must derive gridSize from puzzle_runs, not client');
      validAwards.push(won.data.coinsAwarded);
    }
    // 5 full wins of 25 (=125), win 6 half (floor(25*0.5)=12 -> 137), win 7 half (12 -> 149), win 8 capped to remaining 1 (=150)
    assert.deepEqual(validAwards, [25, 25, 25, 25, 25, 12, 12, 1]);

    // 9th win after cap MUST award 0
    const afterCap = await rootFetch('/api/solo/start-run', {
      method: 'POST',
      token: soloToken,
      body: { gridSize: 3 },
    });
    srv._backdateSoloRun(afterCap.data.runId, 20);
    const cappedRes = await rootFetch('/api/solo/win-reward', {
      method: 'POST',
      token: soloToken,
      body: { gridSize: 3, stars: 3, runId: afterCap.data.runId },
    });
    assert.equal(cappedRes.data.coinsAwarded, 0);
    assert.equal(cappedRes.data.wasAlreadyAtCap, true);

    // Replaying an already-used runId MUST return duplicate with 0 coins
    const replayRes = await rootFetch('/api/solo/win-reward', {
      method: 'POST',
      token: soloToken,
      body: { gridSize: 3, stars: 2, runId: firstValidRunId },
    });
    assert.equal(replayRes.data.duplicate, true);
    assert.equal(replayRes.data.coinsAwarded, 0);
    console.log('[PASS] F1 Solo runs: forged runId, fast solve, grid tamper, replay, 5-win scaling & 150/day cap verified');

    // --- F2: Modified client CANNOT call credit_iap_coin_pack or grant_rewarded_ad_coins ---
    for (const rpcPath of ['/api/rpc/credit_iap_coin_pack', '/api/rpc/grant_rewarded_ad_coins']) {
      const anonCall = await rootFetch(rpcPath, { method: 'POST', body: {} });
      assert.equal(anonCall.status, 403, `anon ${rpcPath} must be denied (403)`);
      const playerCall = await rootFetch(rpcPath, { method: 'POST', token: soloToken, body: {} });
      assert.equal(playerCall.status, 403, `authenticated ${rpcPath} must be denied (403)`);
    }
    console.log('[PASS] F2 IAP & rewarded ad RPCs blocked (403) for anon & authenticated clients');

    // --- F3: Reports — no anon, no direct INSERT, fake device IDs cannot quarantine, <24h accounts cannot auto-hide, copyright never zeroes coin_price ---
    const targetPic = srv._seedCommunityPicture({ title: 'Paid Landscape', coinPrice: 35 });

    // Signed-out anon cannot report
    const anonReport = await rootFetch('/api/reports/submit', {
      method: 'POST',
      body: { puzzleId: targetPic.id, reason: 'inappropriate', deviceId: 'fake_dev_1' },
    });
    assert.equal(anonReport.status, 401, 'anon submit_puzzle_report must be rejected');

    // Direct INSERT into puzzle_flags is revoked
    const directFlag = await rootFetch('/api/reports/direct-insert', {
      method: 'POST',
      token: soloToken,
      body: { puzzleId: targetPic.id, reason: 'spam' },
    });
    assert.equal(directFlag.status, 403, 'direct puzzle_flags INSERT must be denied');

    // Same user trying 3 fake device IDs -> 1st succeeds, 2nd & 3rd deduped by user; single copyright NEVER zeroes coinPrice!
    const rep1 = await rootFetch('/api/reports/submit', {
      method: 'POST',
      token: soloToken,
      body: { puzzleId: targetPic.id, reason: 'copyright', deviceId: 'fake_dev_A' },
    });
    assert.equal(rep1.data.ok, true);
    assert.equal(rep1.data.quarantined, false);
    assert.equal(srv._getPicture(targetPic.id).coinPrice, 35, 'Single copyright report must NOT zero coin_price');

    for (const fakeDev of ['fake_dev_B', 'fake_dev_C']) {
      const dupRep = await rootFetch('/api/reports/submit', {
        method: 'POST',
        token: soloToken,
        body: { puzzleId: targetPic.id, reason: 'inappropriate', deviceId: fakeDev },
      });
      assert.equal(dupRep.data.ok, false);
      assert.equal(dupRep.data.duplicate, true, 'Changing deviceId must NOT bypass per-user dedupe');
    }
    assert.equal(srv._getPicture(targetPic.id).status, 'approved', 'Fake device IDs must NOT quarantine puzzle');

    // 3 brand-new accounts (< 24h old) reporting a fresh puzzle MUST NOT auto-hide it
    const youngPic = srv._seedCommunityPicture({ title: 'Young Sybil Target', coinPrice: 20 });
    for (let i = 1; i <= 3; i++) {
      const acct = srv._seedTestPlayer({
        email: `young${i}@tilecraft.local`,
        password: 'YoungPass123!',
        username: `YoungUser${i}`,
        ageHours: 2, // < 24h old
      });
      const sign = await req('/auth/sign-in', { method: 'POST', body: acct });
      const resRep = await rootFetch('/api/reports/submit', {
        method: 'POST',
        token: sign.data.token,
        body: { puzzleId: youngPic.id, reason: 'spam', deviceId: `young_dev_${i}` },
      });
      assert.equal(resRep.data.ok, true);
      assert.equal(resRep.data.quarantined, false, 'Accounts < 24h old must NOT auto-hide puzzles');
    }
    assert.equal(srv._getPicture(youngPic.id).status, 'approved');

    // 3 distinct established accounts (>= 24h old) DO auto-hide community puzzle
    for (let i = 1; i <= 3; i++) {
      const acct = srv._seedTestPlayer({
        email: `mature${i}@tilecraft.local`,
        password: 'MaturePass123!',
        username: `MatureUser${i}`,
        ageHours: 36, // >= 24h old
      });
      const sign = await req('/auth/sign-in', { method: 'POST', body: acct });
      const resRep = await rootFetch('/api/reports/submit', {
        method: 'POST',
        token: sign.data.token,
        body: { puzzleId: youngPic.id, reason: 'inappropriate', deviceId: `mature_dev_${i}` },
      });
      assert.equal(resRep.data.ok, true);
      if (i === 3) assert.equal(resRep.data.quarantined, true);
    }
    assert.equal(srv._getPicture(youngPic.id).status, 'flagged');
    console.log('[PASS] F3 Reports: anon/direct-insert blocked, fake device IDs & <24h Sybils blocked, copyright preserves coin_price');

    // --- F4: Old static x-admin-token is rejected; requires verified admin JWT + audit_log + thumbPath validation ---
    const oldTokenOnly = await rootFetch('/api/moderate-puzzle', {
      method: 'POST',
      headers: { 'x-admin-token': 'legacy-static-secret-token' },
      body: { action: 'list_queue', status: 'pending' },
    });
    assert.equal(oldTokenOnly.status, 401, 'Legacy x-admin-token without admin JWT must be rejected (401)');

    const playerWithOldToken = await rootFetch('/api/moderate-puzzle', {
      method: 'POST',
      token: playerToken,
      headers: { 'x-admin-token': 'legacy-static-secret-token' },
      body: { action: 'list_queue', status: 'pending' },
    });
    assert.equal(playerWithOldToken.status, 403, 'Normal player JWT with x-admin-token must be rejected (403)');

    // Verified admin with invalid traversal thumbPath -> 400
    const badThumb = await rootFetch('/api/moderate-puzzle', {
      method: 'POST',
      token: modToken,
      body: {
        action: 'save_backfilled_thumbnail',
        puzzleId: targetPic.id,
        thumbPath: '../evil/overwrite.png',
      },
    });
    assert.equal(badThumb.status, 400, 'Invalid thumbPath must be rejected (400)');

    // Verified admin with valid thumbPath -> 200 and recorded in audit_log
    const goodThumb = await rootFetch('/api/moderate-puzzle', {
      method: 'POST',
      token: modToken,
      body: {
        action: 'save_backfilled_thumbnail',
        puzzleId: targetPic.id,
        thumbPath: `00000000-0000-4000-8000-000000000004/${targetPic.id}_thumb.webp`,
      },
    });
    assert.equal(goodThumb.status, 200);
    const auditAfterMod = await req('/audit-log', { token: ownerToken });
    assert.ok(
      auditAfterMod.data.entries.some(
        (e) => e.action === 'moderate_puzzle.save_backfilled_thumbnail'
      ),
      'moderate-puzzle admin action must write to audit_log'
    );
    console.log('[PASS] F4 moderate-puzzle: legacy x-admin-token rejected, thumbPath validated, JWT RBAC + audit_log verified');

    // --- F8: profiles NOT publicly readable; own row + admins allowed; public-profiles exposes ONLY id & display_name ---
    const anonProfiles = await rootFetch('/api/profiles');
    assert.equal(anonProfiles.status, 401, 'anon must NOT read public.profiles');

    const playerProfiles = await rootFetch('/api/profiles', { token: soloToken });
    assert.equal(playerProfiles.status, 200);
    assert.equal(playerProfiles.data.profiles.length, 1, 'Normal player may only read their own profile');
    assert.equal(playerProfiles.data.profiles[0].id, soloPlayer.id);

    const adminProfiles = await rootFetch('/api/profiles', { token: ownerToken });
    assert.equal(adminProfiles.status, 200);
    assert.ok(adminProfiles.data.profiles.length >= 3, 'Admins must still read all profiles for Players page');

    const publicProfiles = await rootFetch('/api/public-profiles');
    assert.equal(publicProfiles.status, 200);
    assert.ok(publicProfiles.data.profiles.length >= 3);
    for (const row of publicProfiles.data.profiles) {
      assert.deepEqual(
        Object.keys(row).sort(),
        ['display_name', 'id'],
        'public_profiles must expose ONLY id and display_name'
      );
    }
    console.log('[PASS] F8 Profiles: anon blocked, player self-only, admin full access, public_profiles strictly (id, display_name)');
  } finally {
    await srv.stop();
  }
}

await runStaticSecurityAudit();
await runDirectApiRbacTests();
console.log('ALL ADMIN SECURITY & RBAC TESTS PASSED.');
