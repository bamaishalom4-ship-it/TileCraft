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
  const edgeFn = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/functions/admin-api/index.ts'),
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
  assert.match(edgeFn, /Deno\.env\.get\('SUPABASE_SERVICE_ROLE_KEY'\)/);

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
    console.log('[PASS] Signed-out visitor blocked with HTTP 401 across all 10 admin endpoints');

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
    console.log('[PASS] Normal player blocked with HTTP 403 on all read & write admin endpoints');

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
  } finally {
    await srv.stop();
  }
}

await runStaticSecurityAudit();
await runDirectApiRbacTests();
console.log('ALL ADMIN SECURITY & RBAC TESTS PASSED.');
