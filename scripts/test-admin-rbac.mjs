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
  const mig018 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/018_security_hardening_round2.sql'),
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
  const duelFn = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/functions/online-duel/index.ts'),
    'utf8'
  );
  const privacyScreen = fs.readFileSync(
    path.join(REPO_ROOT, 'src/screens/PrivacyPolicyScreen.tsx'),
    'utf8'
  );
  const pwaInject = fs.readFileSync(
    path.join(REPO_ROOT, 'scripts/inject-pwa-head.mjs'),
    'utf8'
  );
  const shopScreen = fs.readFileSync(
    path.join(REPO_ROOT, 'src/screens/ShopScreen.tsx'),
    'utf8'
  );
  const mfaRecoveryDoc = fs.readFileSync(
    path.join(REPO_ROOT, 'ADMIN_MFA_RECOVERY.md'),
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

  // Migration 018 Security Hardening Round 2 assertions (F6, F7, F9, F10, F11, F15)
  // F6: Daily Puzzle server-derived grid size, start_daily_attempt & atomic coin credit
  assert.match(mig018, /create table if not exists public\.daily_attempts/i);
  assert.match(mig018, /create or replace function public\.start_daily_attempt\(\)/i);
  assert.match(mig018, /_resolve_daily_puzzle_for_date\(v_today\)/i);
  assert.match(mig018, /grid_size_mismatch/i);
  assert.match(mig018, /missing_attempt/i);
  assert.match(mig018, /'daily:' \|\| v_today_text/i);
  assert.match(mig018, /'daily_streak:' \|\| v_today_text/i);
  // F7: online-duel move replay + realistic minPlausibleMs (4s/12s/30s) + participant-only report_session + rate limit
  assert.match(duelFn, /verifyMoveSequenceAgainstSeed/);
  assert.match(duelFn, /gridSize === 3 \? 4000 : gridSize === 4 \? 12000 : 30000/);
  assert.match(duelFn, /Only participants of this duel session can submit a report/);
  assert.match(duelFn, /MAX_DUEL_REPORTS_PER_24H/);
  // F9: analytics_events BEFORE INSERT trigger + feedback_submissions rate limit + 180-day purge schedule
  assert.match(mig018, /before insert on public\.analytics_events/i);
  assert.match(mig018, /new\.created_at := now\(\)/i);
  assert.match(mig018, /Disallowed analytics event name/i);
  assert.match(mig018, /before insert on public\.feedback_submissions/i);
  assert.match(mig018, /Feedback rate limit reached/i);
  assert.match(mig018, /purge_old_analytics_events/i);
  // F10: Admin TOTP MFA (aal2) required in DB + admin-api + moderate-puzzle + owner recovery guide
  assert.match(mig018, /create or replace function public\.is_aal2\(\)/i);
  assert.match(mig018, /create or replace function public\.is_verified_admin/i);
  assert.match(mig018, /MFA verification \(aal2\) required/i);
  assert.match(edgeFn, /extractVerifiedJwtAal\(jwt\) !== 'aal2'/);
  assert.match(moderateFn, /extractVerifiedJwtAal\(jwt\) !== 'aal2'/);
  assert.match(mfaRecoveryDoc, /auth\.mfa_factors/i);
  // F11: sponsor-assets restricted to png, jpeg, webp (no svg)
  assert.match(mig018, /update storage\.buckets[\s\S]*array\['image\/png', 'image\/jpeg', 'image\/webp'\][\s\S]*where id = 'sponsor-assets'/i);
  assert.ok(!/image\/svg\+xml/i.test(mig018), 'Migration 018 must not allow image/svg+xml');
  // F15: Privacy Policy + static noscript disclose Daily leaderboard, streaks, cloud wallet, exact analytics events & 180-day retention
  assert.match(privacyScreen, /Daily Puzzle leaderboard/i);
  assert.match(privacyScreen, /Cloud wallet/i);
  assert.match(privacyScreen, /180 days/i);
  assert.match(pwaInject, /Daily Puzzle completions/i);
  assert.match(pwaInject, /180 days/i);
  // Small Fix (a): Shop rewarded ad shows Coming soon
  assert.match(shopScreen, /COMING SOON/);

  // Migration 019: Sponsor Reports RBAC/aal2, Option B UUID sponsor_id & Audit Log export
  const mig019 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/019_sponsor_reports.sql'),
    'utf8'
  );
  assert.match(mig019, /create or replace function public\.enforce_analytics_event_integrity/i);
  assert.match(mig019, /when 'puzzle_start' then[\s\S]*array\['size', 'source', 'sponsor_id'\]/i);
  assert.match(mig019, /when 'puzzle_complete' then[\s\S]*array\['size', 'source', 'seconds', 'moves', 'coins_awarded', 'sponsor_id'\]/i);
  assert.match(mig019, /Invalid analytics sponsor_id UUID format/i);
  assert.match(mig019, /create or replace function public\.admin_get_sponsor_report[\s\S]*perform public\._assert_admin\(\)/i);
  assert.match(mig019, /create or replace function public\.admin_log_sponsor_report_export[\s\S]*perform public\._assert_admin\(\)/i);
  assert.match(mig019, /revoke execute on function public\.admin_get_sponsor_report\(uuid\[\], text\) from public, anon/i);
  assert.match(mig019, /revoke execute on function public\.admin_log_sponsor_report_export\(uuid, text, date, date\) from public, anon/i);

  // Migration 020: Community photos in online duels + sponsor tracking for duels & shares
  const mig020 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/020_community_duels_and_sponsor_shares.sql'),
    'utf8'
  );
  assert.match(mig020, /alter table public\.online_duel_sessions[\s\S]*add column if not exists community_puzzle_id uuid/i);
  assert.match(mig020, /when 'duel_created', 'duel_joined', 'duel_abandoned' then[\s\S]*array\['sponsor_id'\]/i);
  assert.match(mig020, /when 'duel_finished' then[\s\S]*array\['winner', 'sponsor_id'\]/i);
  assert.match(mig020, /when 'share_clicked' then[\s\S]*array\['type', 'sponsor_id'\]/i);
  assert.match(mig020, /duel_invite/);
  assert.match(mig020, /'sponsorShares'/);
  assert.match(mig020, /create or replace function public\.admin_get_sponsor_report[\s\S]*perform public\._assert_admin\(\)/i);

  // Migration 022 & 023: Board Room RBAC/aal2, RLS deny-all & zero-PII net_hash hardening
  const mig022 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/022_board_room.sql'),
    'utf8'
  );
  assert.match(mig022, /create or replace function public\.admin_list_board_room[\s\S]*perform public\._assert_admin\(\)/i);
  assert.match(mig022, /create or replace function public\.admin_hide_board_listing[\s\S]*public\._assert_admin\(\)/i);
  assert.match(mig022, /create or replace function public\.admin_ban_board_host[\s\S]*public\._assert_admin\(\)/i);
  assert.match(mig022, /create or replace function public\.admin_set_board_room_enabled[\s\S]*public\._assert_owner\(\)/i);
  assert.match(mig022, /revoke execute on function public\.admin_list_board_room\(\) from public, anon/i);
  assert.match(mig022, /revoke execute on function public\.admin_hide_board_listing\(uuid, text\) from public, anon/i);
  assert.match(mig022, /revoke execute on function public\.admin_ban_board_host\(uuid, text\) from public, anon/i);
  assert.match(mig022, /revoke execute on function public\.admin_set_board_room_enabled\(boolean\) from public, anon/i);

  const mig023 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/023_board_room_hardening.sql'),
    'utf8'
  );
  assert.match(mig023, /add column if not exists reporter_net_hash text/i);
  assert.match(mig023, /add column if not exists net_hash text/i);
  assert.match(mig023, /\^net_\[a-f0-9\]\{16\}\$/);
  assert.match(mig023, /set reporter_net_hash = null/i);
  assert.match(mig023, /revoke all on function public\.cleanup_expired_board_room\(\) from public, anon, authenticated/i);

  // Migration 024: Push subscriptions RLS deny-all, 60-day prune, owner-only race_alerts_enabled & new analytics events
  const mig024 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/024_live_races_and_push_alerts.sql'),
    'utf8'
  );
  assert.match(mig024, /create table if not exists public\.push_subscriptions/i);
  assert.match(mig024, /alter table public\.push_subscriptions enable row level security/i);
  assert.match(mig024, /create policy "Deny direct client access to push_subscriptions"[\s\S]*using \(false\)[\s\S]*with check \(false\)/i);
  assert.match(mig024, /revoke all on table public\.push_subscriptions from public, anon, authenticated/i);
  assert.match(mig024, /create table if not exists public\.push_delivery_log/i);
  assert.match(mig024, /request_id uuid not null unique/i);
  assert.match(mig024, /last_used_at < now\(\) - interval '60 days'/i);
  assert.match(mig024, /create or replace function public\.admin_set_race_alerts_enabled[\s\S]*public\._assert_owner\(\)/i);
  assert.match(mig024, /revoke execute on function public\.admin_set_race_alerts_enabled\(boolean\) from public, anon/i);
  assert.match(mig024, /'push_prompt_shown'/);
  assert.match(mig024, /'push_permission_result'/);
  assert.match(mig024, /'board_widget_tap'/);
  assert.match(mig024, /'raceAlertsFunnel'/);

  // Migration 025: admin_get_analytics_stats exact `summary` contract + Board Room & Race Alerts funnels
  const mig025 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/025_fix_admin_stats_rpc.sql'),
    'utf8'
  );
  assert.match(mig025, /create or replace function public\.admin_get_analytics_stats[\s\S]*public\._assert_admin\(\)/i);
  assert.match(mig025, /'summary',\s*jsonb_build_object\(/i);
  assert.match(mig025, /'totalEvents'/);
  assert.match(mig025, /'boardRoomFunnel'/);
  assert.match(mig025, /'raceAlertsFunnel'/);
  assert.match(mig025, /'dailySeries'/);
  assert.match(mig025, /'sponsorReport'/);
  assert.match(mig025, /revoke execute on function public\.admin_get_analytics_stats\(text\) from public, anon/i);

  // Migration 026: Recovery Codes RLS deny-all, atomic transfer, admin block, zero plaintext & rollback
  const mig026 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/026_recovery_codes.sql'),
    'utf8'
  );
  assert.match(mig026, /create table if not exists public\.player_recovery_codes/i);
  assert.match(mig026, /create policy "Deny direct client access to player_recovery_codes"[\s\S]*using \(false\)[\s\S]*with check \(false\)/i);
  assert.match(mig026, /revoke all on table public\.player_recovery_codes from public, anon, authenticated/i);
  assert.match(mig026, /create table if not exists public\.recovery_restore_attempts/i);
  assert.match(mig026, /create policy "Deny direct client access to recovery_restore_attempts"[\s\S]*using \(false\)[\s\S]*with check \(false\)/i);
  assert.match(mig026, /revoke all on table public\.recovery_restore_attempts from public, anon, authenticated/i);
  assert.match(mig026, /create or replace function public\._transfer_player_account/i);
  assert.match(mig026, /from public\.admins where user_id in/i);
  assert.match(mig026, /revoke all on function public\._transfer_player_account\(uuid, uuid\) from public, anon, authenticated/i);
  assert.match(mig026, /grant execute on function public\._transfer_player_account\(uuid, uuid\) to service_role/i);
  assert.match(mig026, /'recovery_code_created'/);
  assert.match(mig026, /'recovery_restore_success'/);
  assert.match(mig026, /'recovery_restore_fail'/);
  assert.match(mig026, /ROLLBACK/);

  // Migration 027: Admin Recovery Code Visibility & Support Controls (status only, owner-only revoke, stats funnel)
  const mig027 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/027_admin_recovery_visibility.sql'),
    'utf8'
  );
  const recoveryFn = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/functions/recovery-code/index.ts'),
    'utf8'
  );
  assert.match(mig027, /create or replace function public\.admin_get_player_recovery_status[\s\S]*public\._assert_admin\(\)/i);
  assert.match(mig027, /'hasCode'/);
  assert.match(mig027, /'createdAt'/);
  assert.match(mig027, /'lastRestoredAt'/);
  const statusFnBody = mig027.match(/create or replace function public\.admin_get_player_recovery_status[\s\S]*?\$\$;/i);
  assert.ok(statusFnBody, 'Migration 027 must define admin_get_player_recovery_status');
  assert.ok(
    !/lookup_hash|verifier_hash|salt/i.test(statusFnBody[0]),
    'admin_get_player_recovery_status must NEVER select or return code hashes or salt'
  );
  assert.match(mig027, /revoke execute on function public\.admin_get_player_recovery_status\(uuid\) from public, anon/i);
  assert.match(mig027, /create or replace function public\.admin_revoke_player_recovery_code[\s\S]*public\._assert_owner\(\)/i);
  assert.match(mig027, /'player\.revoke_recovery_code'/);
  assert.match(mig027, /revoke execute on function public\.admin_revoke_player_recovery_code\(uuid, text\) from public, anon/i);
  assert.match(mig027, /create or replace function public\.admin_get_analytics_stats[\s\S]*public\._assert_admin\(\)/i);
  assert.match(mig027, /'summary',\s*jsonb_build_object\(/i);
  assert.match(mig027, /'totalEvents'/);
  assert.match(mig027, /'boardRoomFunnel'/);
  assert.match(mig027, /'raceAlertsFunnel'/);
  assert.match(mig027, /'recoveryCodesFunnel'/);
  assert.match(mig027, /'dailySeries'/);
  assert.match(mig027, /'sponsorReport'/);
  assert.match(mig027, /ROLLBACK/);
  assert.match(recoveryFn, /action === 'admin_issue'/);
  assert.match(recoveryFn, /extractJwtAal\(jwt\) !== 'aal2'/);
  assert.match(recoveryFn, /'player\.issue_recovery_code'/);

  // Migration 028 + online-duel server-truth host identity, open_by_code, get_my_open_race & conflict recovery
  const mig028 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/028_online_duel_host_user_index.sql'),
    'utf8'
  );
  assert.match(mig028, /create index if not exists idx_online_duel_host_user_open/i);
  assert.match(mig028, /on public\.online_duel_sessions \(host_user_id/i);
  assert.match(mig028, /ROLLBACK/);
  assert.match(duelFn, /supabase\.auth\.getUser\(callerJwt\)/);
  assert.match(duelFn, /const isCallerHost =/);
  assert.match(duelFn, /if \(action === 'open_by_code'\)/);
  assert.match(duelFn, /if \(action === 'get_my_open_race'\)/);
  assert.match(duelFn, /existingSessionId:/);
  assert.ok(
    !duelFn.includes('payload.isHost') && !duelFn.includes('payload.role'),
    'online-duel must NEVER trust a client-sent isHost or role flag'
  );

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
  let mockPushNextStatus = 201;
  let mockPushThrow = false;
  const mockPushCalls = [];
  const srv = createLocalAdminServer({
    port: 0,
    pushFetch: async (endpoint, init) => {
      mockPushCalls.push({
        endpoint: String(endpoint),
        headers: init?.headers || {},
        bodyLen: init?.body ? init.body.length : 0,
      });
      if (mockPushThrow) throw new Error('Simulated push service outage');
      return new Response('', { status: mockPushNextStatus });
    },
  });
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

    // 3. Moderator -> MUST be blocked at aal1 before MFA (403 mfa_required), then allowed after TOTP aal2
    const modSignIn = await req('/auth/sign-in', {
      method: 'POST',
      body: srv.credentials.moderator,
    });
    assert.equal(modSignIn.status, 200);
    assert.equal(modSignIn.data.role, 'moderator');
    assert.equal(modSignIn.data.mfaVerified, false);
    const modToken = modSignIn.data.token;

    // F10: Moderator at aal1 MUST be blocked from admin endpoints before completing MFA
    const modPreMfa = await req('/overview', { token: modToken });
    assert.equal(modPreMfa.status, 403, 'Moderator at aal1 must be blocked before MFA');
    assert.equal(modPreMfa.data.code, 'mfa_required');

    const modBadMfa = await req('/auth/mfa/verify', {
      method: 'POST',
      token: modToken,
      body: { factorId: modSignIn.data.mfa.factorId, code: '000000' },
    });
    assert.equal(modBadMfa.status, 400, 'Invalid TOTP code must be rejected');

    const modGoodMfa = await req('/auth/mfa/verify', {
      method: 'POST',
      token: modToken,
      body: { factorId: modSignIn.data.mfa.factorId, code: srv._localTotpCode },
    });
    assert.equal(modGoodMfa.status, 200);
    assert.equal(modGoodMfa.data.aal, 'aal2');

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

    // 4. Owner -> MUST be blocked at aal1 before MFA (403 mfa_required), then full access after TOTP aal2
    const ownerSignIn = await req('/auth/sign-in', {
      method: 'POST',
      body: srv.credentials.owner,
    });
    assert.equal(ownerSignIn.status, 200);
    assert.equal(ownerSignIn.data.role, 'owner');
    assert.equal(ownerSignIn.data.mfaVerified, false);
    assert.equal(ownerSignIn.data.mfa.mode, 'enroll');
    const ownerToken = ownerSignIn.data.token;

    // F10: Owner at aal1 MUST be blocked from admin & owner endpoints before MFA
    const ownerPreMfa = await req('/admins', { token: ownerToken });
    assert.equal(ownerPreMfa.status, 403, 'Owner at aal1 must be blocked before MFA');
    assert.equal(ownerPreMfa.data.code, 'mfa_required');

    const ownerMfaVerify = await req('/auth/mfa/verify', {
      method: 'POST',
      token: ownerToken,
      body: { factorId: ownerSignIn.data.mfa.factorId, code: srv._localTotpCode },
    });
    assert.equal(ownerMfaVerify.status, 200);
    assert.equal(ownerMfaVerify.data.aal, 'aal2');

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

    // =========================================================================
    // 6. MIGRATION 018 ROUND 2 SECURITY HARDENING TESTS (F6, F7, F9, F10, F11)
    // =========================================================================

    // --- F6: Daily Puzzle rejects missing attempt, wrong grid size, and faked fast time; credits coins idempotently ---
    const dailyPlayerHdr = { 'X-Daily-Player-Id': 'lp_round2_sec_test' };
    const dailyTodayRes = await rootFetch('/api/daily/today', { headers: dailyPlayerHdr });
    assert.equal(dailyTodayRes.status, 200);
    const todayGridSize = dailyTodayRes.data.puzzle.gridSize;
    const wrongGridSize = todayGridSize === 3 ? 4 : 3;

    // Submitting without start_daily_attempt MUST be rejected
    const missingAttempt = await rootFetch('/api/daily/complete', {
      method: 'POST',
      headers: dailyPlayerHdr,
      body: { gridSize: todayGridSize, elapsedSeconds: 99, moves: 40, stars: 3, nickname: 'Faker' },
    });
    assert.equal(missingAttempt.data.ok, false);
    assert.equal(missingAttempt.data.rejectedReason, 'missing_attempt');

    // Start attempt on server
    const startedDaily = await rootFetch('/api/daily/start-attempt', {
      method: 'POST',
      headers: dailyPlayerHdr,
      body: {},
    });
    assert.equal(startedDaily.data.ok, true);
    assert.equal(startedDaily.data.gridSize, todayGridSize);

    // Wrong gridSize MUST be rejected
    const wrongSizeDaily = await rootFetch('/api/daily/complete', {
      method: 'POST',
      headers: dailyPlayerHdr,
      body: { gridSize: wrongGridSize, elapsedSeconds: 99, moves: 40, stars: 3, nickname: 'Faker' },
    });
    assert.equal(wrongSizeDaily.data.ok, false);
    assert.equal(wrongSizeDaily.data.rejectedReason, 'grid_size_mismatch');

    // Faked client elapsedSeconds=99 right after start MUST be rejected by server clock (< min time)
    const fakedFastDaily = await rootFetch('/api/daily/complete', {
      method: 'POST',
      headers: dailyPlayerHdr,
      body: { gridSize: todayGridSize, elapsedSeconds: 99, moves: 40, stars: 3, nickname: 'Faker' },
    });
    assert.equal(fakedFastDaily.data.ok, false);
    assert.equal(fakedFastDaily.data.rejectedReason, 'implausible_time');

    // Legitimate elapsed time after backdating server attempt succeeds & credits base + streak bonus once
    srv._backdateDailyAttempt('lp_round2_sec_test', 55);
    const validDaily = await rootFetch('/api/daily/complete', {
      method: 'POST',
      headers: dailyPlayerHdr,
      body: { gridSize: todayGridSize, elapsedSeconds: 1, moves: 40, stars: 3, nickname: 'HonestDaily' },
    });
    assert.equal(validDaily.data.ok, true);
    assert.equal(validDaily.data.alreadyCompleted, false);
    assert.ok(validDaily.data.completion.elapsedSeconds >= 50, 'Server must compute elapsed time from started_at');
    assert.ok(validDaily.data.totalCoinsAwarded > 0, 'Daily completion must credit coins server-side');

    // Replay same day MUST award 0 coins
    const replayDaily = await rootFetch('/api/daily/complete', {
      method: 'POST',
      headers: dailyPlayerHdr,
      body: { gridSize: todayGridSize, elapsedSeconds: 55, moves: 40, stars: 3, nickname: 'HonestDaily' },
    });
    assert.equal(replayDaily.data.alreadyCompleted, true);
    assert.equal(replayDaily.data.totalCoinsAwarded, 0);
    console.log('[PASS] F6 Daily Puzzle: missing attempt, wrong grid size, faked time rejected; server coins idempotent');

    // --- F7: Non-participant cannot report a duel session; participant duplicate & rate limit enforced ---
    const nonPartRep = await rootFetch('/api/duel/report-session', {
      method: 'POST',
      body: {
        sessionId: '30000000-0000-4000-8000-000000000001',
        deviceId: 'dev-outsider-9999',
        reason: 'spam',
      },
    });
    assert.equal(nonPartRep.status, 403, 'Non-participant must NOT report a duel session');

    const hostRep = await rootFetch('/api/duel/report-session', {
      method: 'POST',
      body: {
        sessionId: '30000000-0000-4000-8000-000000000001',
        deviceId: 'dev-host-3001',
        reason: 'harassment',
      },
    });
    assert.equal(hostRep.status, 200);

    const dupHostRep = await rootFetch('/api/duel/report-session', {
      method: 'POST',
      body: {
        sessionId: '30000000-0000-4000-8000-000000000001',
        deviceId: 'dev-host-3001',
        reason: 'spam',
      },
    });
    assert.equal(dupHostRep.status, 409, 'Duplicate duel session report must be rejected');
    console.log('[PASS] F7 Duel report_session: non-participant blocked (403), participant allowed, duplicates blocked (409)');

    // --- F9: Analytics rejects fake event names, unknown prop keys, oversized strings; forces server created_at; feedback rate-limited ---
    const fakeEventName = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_f9_tester_01',
        session_id: 'sess_f9_tester_01',
        name: 'forged_custom_event',
        props: {},
      },
    });
    assert.equal(fakeEventName.status, 400, 'Fake analytics event name must be rejected');

    const badPropKey = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_f9_tester_01',
        session_id: 'sess_f9_tester_01',
        name: 'puzzle_start',
        props: { size: 3, email: 'leak@example.com' },
      },
    });
    assert.equal(badPropKey.status, 400, 'Unknown prop key in analytics_events must be rejected');

    const longStringProp = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_f9_tester_01',
        session_id: 'sess_f9_tester_01',
        name: 'sponsor_click',
        props: { sponsor_id: 'x'.repeat(80), placement: 'pack' },
      },
    });
    assert.equal(longStringProp.status, 400, 'Oversized string prop (>64 chars) must be rejected');

    const backdatedEvent = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_f9_tester_01',
        session_id: 'sess_f9_tester_01',
        name: 'app_open',
        props: { first_open: true, install_mode: 'browser' },
        created_at: '2020-01-01T00:00:00.000Z',
      },
    });
    assert.equal(backdatedEvent.status, 201);
    const rawEvents = await rootFetch('/api/analytics/events', { token: ownerToken });
    const latestEv = rawEvents.data.events[rawEvents.data.events.length - 1];
    assert.notEqual(latestEv.created_at, '2020-01-01T00:00:00.000Z', 'Server must overwrite caller created_at');

    // Feedback rate limit (5 allowed per 24h, 6th blocked with 429)
    for (let i = 1; i <= 5; i++) {
      const fb = await rootFetch('/api/feedback', {
        method: 'POST',
        body: { device_id: 'dev_feedback_rl_1', category: 'Idea', message: `Feedback test #${i}` },
      });
      assert.equal(fb.status, 201);
    }
    const fbBlocked = await rootFetch('/api/feedback', {
      method: 'POST',
      body: { device_id: 'dev_feedback_rl_1', category: 'Idea', message: 'Sixth feedback spam' },
    });
    assert.equal(fbBlocked.status, 429, '6th feedback in 24h must be rate-limited');
    console.log('[PASS] F9 Analytics & Feedback: fake event names/props/lengths rejected, created_at server-forced, feedback 5/24h cap');

    // --- F11: SVG upload to sponsor-assets MUST be rejected; PNG accepted ---
    const svgUpload = await req('/sponsors/upload-logo', {
      method: 'POST',
      token: ownerToken,
      body: {
        filename: 'evil.svg',
        contentType: 'image/svg+xml',
        dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
      },
    });
    assert.equal(svgUpload.status, 400, 'SVG upload to sponsor-assets must be rejected');

    const pngUpload = await req('/sponsors/upload-logo', {
      method: 'POST',
      token: ownerToken,
      body: {
        filename: 'kubo.png',
        contentType: 'image/png',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      },
    });
    assert.equal(pngUpload.status, 200, 'PNG upload to sponsor-assets must succeed');
    console.log('[PASS] F10 Admin MFA (aal2) & F11 Sponsor SVG upload rejection verified');

    // --- Sponsor Reports (Migration 019) & Option B Analytics Tests ---
    const kuboIds = [
      '50000000-0000-4000-8000-000000000001',
      '50000000-0000-4000-8000-000000000002',
      '50000000-0000-4000-8000-000000000003',
    ];
    const quietIds = ['50000000-0000-4000-8000-000000000004'];

    // 1. Role & MFA checks: signed-out (401), normal player (403), unverified aal1 admin (403 mfa_required)
    const srAnon = await req('/sponsor-report', {
      method: 'POST',
      body: { sponsorIds: kuboIds, range: '30d' },
    });
    assert.equal(srAnon.status, 401, 'Signed-out visitor must be blocked from sponsor-report');

    const srPlayer = await req('/sponsor-report', {
      method: 'POST',
      token: playerToken,
      body: { sponsorIds: kuboIds, range: '30d' },
    });
    assert.equal(srPlayer.status, 403, 'Normal player must be blocked from sponsor-report');

    const srExportPlayer = await req('/sponsor-report-export', {
      method: 'POST',
      token: playerToken,
      body: { sponsorId: kuboIds[0], range: '30d', dateFrom: '2026-11-08', dateTo: '2026-12-07' },
    });
    assert.equal(srExportPlayer.status, 403, 'Normal player must be blocked from sponsor-report-export');

    const freshAdminSignIn = await req('/auth/sign-in', {
      method: 'POST',
      body: { email: 'mod@tilecraft.local', password: 'ModPass123!' },
    });
    assert.equal(freshAdminSignIn.status, 200);
    const aal1Report = await req('/sponsor-report', {
      method: 'POST',
      token: freshAdminSignIn.data.token,
      body: { sponsorIds: kuboIds, range: '30d' },
    });
    assert.equal(aal1Report.status, 403, 'Unverified aal1 admin must be blocked from sponsor-report');
    assert.equal(aal1Report.data.code, 'mfa_required');

    // 2. Option B analytics ingestion: valid UUID accepted, malformed UUID rejected, omitted sponsor_id still accepted
    const optBValidStart = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_optb_test_01',
        session_id: 'sess_optb_test_01',
        name: 'puzzle_start',
        props: { size: 4, source: 'community', sponsor_id: kuboIds[1].toUpperCase() },
      },
    });
    assert.equal(optBValidStart.status, 201, 'Valid UUID sponsor_id on puzzle_start must be accepted');

    const optBValidComplete = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_optb_test_01',
        session_id: 'sess_optb_test_01',
        name: 'puzzle_complete',
        props: { size: 4, source: 'community', seconds: 48, moves: 34, coins_awarded: 35, sponsor_id: kuboIds[1] },
      },
    });
    assert.equal(optBValidComplete.status, 201, 'Valid UUID sponsor_id on puzzle_complete must be accepted');

    const optBBadUuid = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_optb_test_01',
        session_id: 'sess_optb_test_01',
        name: 'puzzle_start',
        props: { size: 4, source: 'community', sponsor_id: 'not-a-uuid' },
      },
    });
    assert.equal(optBBadUuid.status, 400, 'Malformed sponsor_id UUID must be rejected by DB trigger');

    const optBOldClient = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_optb_test_01',
        session_id: 'sess_optb_test_01',
        name: 'puzzle_start',
        props: { size: 3, source: 'quick' },
      },
    });
    assert.equal(optBOldClient.status, 201, 'Old client puzzle_start without sponsor_id must keep working');

    // 3. Verified aal2 Moderator & Owner can fetch report, verify Tracked from / Not tracked / zero-denom / Daily shares
    const kubo30 = await req('/sponsor-report', {
      method: 'POST',
      token: modToken,
      body: { sponsorIds: kuboIds, range: '30d' },
    });
    assert.equal(kubo30.status, 200, 'Verified aal2 moderator must read Sponsor Reports');
    const rep = kubo30.data.report;
    assert.equal(rep.timezone, 'Africa/Lagos');
    assert.ok(rep.totals.impressions > 0, 'Kubo Studio should have impressions in 30d');
    assert.equal(rep.photoEngagement.status, 'partial', '30d range straddling tracking start must be partial');
    assert.ok(rep.photoEngagement.trackedFromDate, 'Must include trackedFromDate');
    assert.ok(rep.photoEngagement.starts >= 5 && rep.photoEngagement.solves >= 4, 'Must count Option B starts & solves');
    assert.equal(rep.duelsOnSponsorPhotos.notTracked, false, 'Migration 020: Races on sponsor photos must now be tracked in 30d');
    assert.equal(rep.duelsOnSponsorPhotos.status, 'partial');
    assert.ok(rep.duelsOnSponsorPhotos.trackedFromDate, 'Duels must include trackedFromDate');
    assert.ok(rep.duelsOnSponsorPhotos.created >= 2 && rep.duelsOnSponsorPhotos.finished >= 2, 'Must count sponsor duels created & finished');
    assert.equal(rep.sponsorShares.status, 'partial');
    assert.ok(rep.sponsorShares.trackedFromDate, 'Sponsor shares must include trackedFromDate');
    assert.ok(rep.sponsorShares.total >= 4, 'Must count sponsor-attributed shares');
    assert.ok(rep.sponsorShares.byType.some((t) => t.type === 'duel_invite' && t.shares >= 2));
    assert.ok(rep.sponsorShares.byType.some((t) => t.type === 'result_card' && t.shares >= 2));
    const dailySlot = rep.placementBreakdown.find((p) => p.placement === 'daily_share');
    assert.equal(dailySlot?.notTracked, true, 'Daily Share Card impressions/clicks must stay Not tracked');
    assert.ok(rep.dailyShares.shares >= 3, 'Daily share card shares on Kubo-linked day must be counted');

    // Pre-tracking range (last_month) MUST return Not tracked (never 0) for photos, duels, AND shares
    const kuboLastMonth = await req('/sponsor-report', {
      method: 'POST',
      token: ownerToken,
      body: { sponsorIds: kuboIds, range: 'last_month' },
    });
    assert.equal(kuboLastMonth.status, 200);
    assert.equal(kuboLastMonth.data.report.photoEngagement.status, 'not_tracked');
    assert.equal(kuboLastMonth.data.report.photoEngagement.starts, null);
    assert.equal(kuboLastMonth.data.report.photoEngagement.solves, null);
    assert.equal(kuboLastMonth.data.report.duelsOnSponsorPhotos.status, 'not_tracked');
    assert.equal(kuboLastMonth.data.report.duelsOnSponsorPhotos.created, null);
    assert.equal(kuboLastMonth.data.report.duelsOnSponsorPhotos.finished, null);
    assert.equal(kuboLastMonth.data.report.sponsorShares.status, 'not_tracked');
    assert.equal(kuboLastMonth.data.report.sponsorShares.total, null);

    // --- Migration 020: Online Duel server-side validation, 2-player community photo duel, mid-duel hide resilience & My Photo flow ---
    const duelCall = (body) =>
      rootFetch('/api/online-duel', { method: 'POST', body });

    // Server-side rejection tests: hidden, removed, unapproved/pending, non-existent, malformed UUID, disallowed size
    const rejHidden = await duelCall({
      action: 'create_session',
      deviceId: 'dev_host_val_001',
      nickname: 'HostOne',
      gridSize: 3,
      communityPuzzleId: '10000000-0000-4000-8000-000000000004', // hidden
    });
    assert.equal(rejHidden.status, 400, 'Hidden community photo must be rejected');

    const rejRemoved = await duelCall({
      action: 'create_session',
      deviceId: 'dev_host_val_001',
      nickname: 'HostOne',
      gridSize: 3,
      communityPuzzleId: '10000000-0000-4000-8000-000000000005', // soft-deleted
    });
    assert.equal(rejRemoved.status, 400, 'Removed/soft-deleted community photo must be rejected');

    const rejPending = await duelCall({
      action: 'create_session',
      deviceId: 'dev_host_val_001',
      nickname: 'HostOne',
      gridSize: 3,
      communityPuzzleId: '10000000-0000-4000-8000-000000000002', // pending/unapproved
    });
    assert.equal(rejPending.status, 400, 'Unapproved/pending community photo must be rejected');

    const rejMissing = await duelCall({
      action: 'create_session',
      deviceId: 'dev_host_val_001',
      nickname: 'HostOne',
      gridSize: 3,
      communityPuzzleId: '99999999-9999-4999-8999-999999999999', // non-existent
    });
    assert.equal(rejMissing.status, 404, 'Non-existent community photo must be rejected');

    const rejBadSize = await duelCall({
      action: 'create_session',
      deviceId: 'dev_host_val_001',
      nickname: 'HostOne',
      gridSize: 6, // disallowed size
      communityPuzzleId: '10000000-0000-4000-8000-000000000001',
    });
    assert.equal(rejBadSize.status, 400, 'Disallowed grid size must be rejected');

    // Two-player community photo duel flow (sponsor-linked Neon Arcade Alley)
    const commCreate = await duelCall({
      action: 'create_session',
      deviceId: 'dev_host_comm_01',
      nickname: 'HostKubo',
      gridSize: 3,
      communityPuzzleId: '10000000-0000-4000-8000-000000000001',
    });
    assert.equal(commCreate.status, 200, 'Approved sponsor-linked community photo duel must succeed');
    const hostSnap = commCreate.data.data;
    assert.equal(hostSnap.status, 'waiting');
    assert.equal(hostSnap.communityPuzzleId, '10000000-0000-4000-8000-000000000001');
    assert.equal(hostSnap.communitySponsorId, '50000000-0000-4000-8000-000000000001');
    assert.ok(hostSnap.photoUrl, 'Host must receive public community photoUrl');

    const commJoin = await duelCall({
      action: 'join_session',
      deviceId: 'dev_guest_comm_02',
      nickname: 'GuestKubo',
      code: hostSnap.code,
    });
    assert.equal(commJoin.status, 200, 'Guest must join community photo duel');
    const guestSnap = commJoin.data.data;
    assert.equal(guestSnap.photoUrl, hostSnap.photoUrl, 'Host and Guest must load the exact same public community photo');
    assert.equal(guestSnap.communitySponsorId, hostSnap.communitySponsorId, 'Guest must receive sponsor linkage for Race presented by bar');

    // Finish race cleanly: Host solves 3x3 -> winnerRole must be 'host'
    const commFinish = await duelCall({
      action: 'submit_finish',
      deviceId: 'dev_host_comm_01',
      sessionId: hostSnap.id,
      moves: 18,
      hintsUsed: 0,
      finalBoard: [1, 2, 3, 4, 5, 6, 7, 8, 0],
      clientElapsedMs: 12400,
    });
    assert.equal(commFinish.status, 200);
    assert.equal(commFinish.data.data.race.winnerRole, 'host', 'Host finishing first must be recorded as winner');
    assert.equal(commFinish.data.data.hostWins, 1);

    // Existing "My photo" duel flow must still work cleanly
    const myPhotoCreate = await duelCall({
      action: 'create_session',
      deviceId: 'dev_host_myphoto_1',
      nickname: 'PhotoHost',
      gridSize: 3,
    });
    assert.equal(myPhotoCreate.status, 200);
    assert.equal(myPhotoCreate.data.data.status, 'created');
    const myPhotoUpload = await duelCall({
      action: 'upload_photo',
      deviceId: 'dev_host_myphoto_1',
      sessionId: myPhotoCreate.data.data.id,
      mimeType: 'image/png',
      base64Data: 'iVBORw0KGgo=',
    });
    assert.equal(myPhotoUpload.status, 200);
    assert.equal(myPhotoUpload.data.data.status, 'waiting');
    assert.equal(myPhotoUpload.data.data.communityPuzzleId, null);
    const myPhotoJoin = await duelCall({
      action: 'join_session',
      deviceId: 'dev_guest_myphoto_2',
      nickname: 'PhotoGuest',
      code: myPhotoUpload.data.data.code,
    });
    assert.equal(myPhotoJoin.status, 200);
    assert.equal(myPhotoJoin.data.data.photoUrl, myPhotoUpload.data.data.photoUrl);

    // Migration 020 analytics ingestion: duel_* and share_clicked with valid UUID accepted, bad UUID rejected
    const duelEvOk = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_020_test_01',
        session_id: 'sess_020_test_01',
        name: 'duel_created',
        props: { sponsor_id: kuboIds[0] },
      },
    });
    assert.equal(duelEvOk.status, 201);
    const shareEvOk = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_020_test_01',
        session_id: 'sess_020_test_01',
        name: 'share_clicked',
        props: { type: 'duel_invite', sponsor_id: kuboIds[0] },
      },
    });
    assert.equal(shareEvOk.status, 201);
    const shareEvBadUuid = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_020_test_01',
        session_id: 'sess_020_test_01',
        name: 'share_clicked',
        props: { type: 'duel_invite', sponsor_id: 'not-a-uuid' },
      },
    });
    assert.equal(shareEvBadUuid.status, 400);
    console.log('[PASS] Migration 020: Community-photo duels validation, 2-player flow, My Photo flow & sponsor duel/share analytics verified');

    // Empty sponsor must return null CTR (never NaN)
    const quiet30 = await req('/sponsor-report', {
      method: 'POST',
      token: ownerToken,
      body: { sponsorIds: quietIds, range: '30d' },
    });
    assert.equal(quiet30.status, 200);
    assert.equal(quiet30.data.report.totals.impressions, 0);
    assert.equal(quiet30.data.report.totals.ctr, null);

    // 4. PDF export writes audit_log entry with sponsorId, range, dateFrom, dateTo & adminId only
    const exportRes = await req('/sponsor-report-export', {
      method: 'POST',
      token: ownerToken,
      body: { sponsorId: kuboIds[0], range: '30d', dateFrom: rep.dateFrom, dateTo: rep.dateTo },
    });
    assert.equal(exportRes.status, 200);
    const auditAfterExport = await req('/audit-log?q=export_sponsor_report', { token: ownerToken });
    assert.equal(auditAfterExport.status, 200);
    assert.ok(
      auditAfterExport.data.entries.some(
        (e) =>
          e.action === 'export_sponsor_report' &&
          e.targetId === kuboIds[0] &&
          e.details?.range === '30d' &&
          e.details?.dateFrom === rep.dateFrom &&
          e.details?.dateTo === rep.dateTo
      ),
      'Exporting a sponsor PDF must write an immutable audit_log entry'
    );
    console.log('[PASS] Sponsor Reports (019): RBAC/aal2, Option B UUID attribution, Tracked-from/Not-tracked, Lagos ranges & PDF export audit log verified');

    // =========================================================================
    // 9. MIGRATION 022: BOARD ROOM SERVER-SIDE SAFETY, FLOWS, RBAC & KILL SWITCH
    // =========================================================================
    const boardCall = (action, body = {}, headers = {}) =>
      rootFetch('/api/online-duel', {
        method: 'POST',
        headers,
        body: { action, ...body },
      });

    const approvedCommRes = await rootFetch('/api/public/puzzles');
    const boardPic = approvedCommRes.data.puzzles[0];
    assert.ok(boardPic?.id, 'Need an approved community photo for Board Room tests');

    const hostDev = 'dev_board_host_001';
    const joinerA = 'dev_board_join_001';
    const joinerB = 'dev_board_join_002';
    const joinerC = 'dev_board_join_003';

    // 9.1 Private duel (postToBoard: false) NEVER appears on Board Room
    const privDuel = await boardCall('create_session', {
      deviceId: hostDev,
      nickname: 'HostAlpha',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: false,
    });
    assert.equal(privDuel.status, 200);
    const boardAfterPriv = await boardCall('list_board', { deviceId: joinerA });
    assert.equal(boardAfterPriv.status, 200);
    assert.equal(
      boardAfterPriv.data.data.listings.some((l) => l.sessionId === privDuel.data.data.id),
      false,
      'Private code-only duel must never appear on Board Room'
    );

    // 9.2 Server-side nickname filter rejects links, @handles, and offensive nicknames
    const badNick1 = await boardCall('create_session', {
      deviceId: hostDev,
      nickname: 'https://scam.com',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(badNick1.status, 400, 'Link-only nickname must be rejected server-side');

    const badNick2 = await boardCall('create_session', {
      deviceId: hostDev,
      nickname: 'fuckthis',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(badNick2.status, 400, 'Offensive nickname must be rejected server-side');

    // 9.3 Create public Board Room listing -> visible to others, NEVER to host, zero PII fields
    const pubDuel = await boardCall('create_session', {
      deviceId: hostDev,
      nickname: 'HostAlpha',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(pubDuel.status, 200);
    assert.equal(pubDuel.data.data.boardRoom?.isPublicBoard, true);
    const pubId = pubDuel.data.data.id;

    // Host must NOT see their own session in Board Room
    const hostBoardView = await boardCall('list_board', { deviceId: hostDev });
    assert.equal(
      hostBoardView.data.data.listings.some((l) => l.sessionId === pubId),
      false,
      'Host must never see their own session in their Board Room'
    );

    // Joiner sees listing with strictly safe keys only (NO deviceId, userId, email, ip)
    const joinerBoardView = await boardCall('list_board', { deviceId: joinerA });
    const listedRow = joinerBoardView.data.data.listings.find((l) => l.sessionId === pubId);
    assert.ok(listedRow, 'Joiner must see open public Board Room listing');
    assert.deepEqual(
      Object.keys(listedRow).sort(),
      ['expiresAt', 'gridSize', 'nickname', 'photoThumbUrl', 'postedAt', 'sessionId', 'sponsorId'],
      'Board Room listing must expose strictly safe fields with zero PII or IDs'
    );

    // 9.4 One open listing per player enforced server-side
    const secondOpen = await boardCall('create_session', {
      deviceId: hostDev,
      nickname: 'HostAlpha',
      gridSize: 4,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(secondOpen.status, 429, 'Player must not have >1 open Board Room listing at a time');

    // 9.5 Joiner bad nickname rejected on request_join
    const badJoinNick = await boardCall('request_join', {
      deviceId: joinerA,
      sessionId: pubId,
      nickname: 'sh1tplayer',
    });
    assert.equal(badJoinNick.status, 400, 'Offensive joiner nickname must be rejected');

    // 9.6 Joiner A requests -> Host rejects -> Joiner A CANNOT re-request same session
    const reqA = await boardCall('request_join', {
      deviceId: joinerA,
      sessionId: pubId,
      nickname: 'ChallengerA',
    });
    assert.equal(reqA.status, 200);
    const reqAId = reqA.data.data.request.id;

    // Joiner A cannot open a second pending request while one is active
    const dupPendingA = await boardCall('request_join', {
      deviceId: joinerA,
      sessionId: pubId,
      nickname: 'ChallengerA',
    });
    assert.equal(dupPendingA.status, 409, 'Joiner may only have 1 pending request at a time');

    // Host sees ChallengerA in pendingRequests queue and rejects
    const hostPoll1 = await boardCall('get_session', { deviceId: hostDev, sessionId: pubId });
    assert.equal(hostPoll1.data.data.boardRoom.pendingRequests.length, 1);
    assert.equal(hostPoll1.data.data.boardRoom.pendingRequests[0].nickname, 'ChallengerA');

    const rejRes = await boardCall('respond_join_request', {
      deviceId: hostDev,
      sessionId: pubId,
      requestId: reqAId,
      decision: 'reject',
    });
    assert.equal(rejRes.status, 200);
    assert.equal(rejRes.data.data.status, 'waiting', 'Rejecting must keep listing open and waiting');

    const pollAStatus = await boardCall('get_join_request_status', {
      deviceId: joinerA,
      requestId: reqAId,
    });
    assert.equal(pollAStatus.data.data.status, 'rejected');

    // Joiner A cannot re-request the same session after rejection
    const reReqAfterReject = await boardCall('request_join', {
      deviceId: joinerA,
      sessionId: pubId,
      nickname: 'ChallengerA',
    });
    assert.equal(reReqAfterReject.status, 403, 'Joiner must not re-request after rejection');

    // 9.7 Request timeout (60s expiry) -> status becomes expired & cannot re-request
    const reqBExp = await boardCall('request_join', {
      deviceId: joinerB,
      sessionId: pubId,
      nickname: 'TimeoutPlayer',
      _testRequestTtlMs: 30,
    });
    assert.equal(reqBExp.status, 200);
    await new Promise((r) => setTimeout(r, 60));
    const pollBStatus = await boardCall('get_join_request_status', {
      deviceId: joinerB,
      requestId: reqBExp.data.data.request.id,
    });
    assert.equal(pollBStatus.data.data.status, 'expired');
    const reReqAfterTimeout = await boardCall('request_join', {
      deviceId: joinerB,
      sessionId: pubId,
      nickname: 'TimeoutPlayer',
    });
    assert.equal(reReqAfterTimeout.status, 403, 'Joiner must not re-request after timeout');

    // 9.8 Cancel join request + listing expiry + Post again (relist) + Accept -> countdown
    const reqCCancel = await boardCall('request_join', {
      deviceId: joinerC,
      sessionId: pubId,
      nickname: 'ChallengerC',
    });
    assert.equal(reqCCancel.status, 200);
    await boardCall('cancel_join_request', {
      deviceId: joinerC,
      requestId: reqCCancel.data.data.request.id,
    });

    // Listing expires -> removed from Board Room, friend code still works, host can relist
    await boardCall('_test_expire_listing', { deviceId: hostDev, sessionId: pubId });
    const afterExpireView = await boardCall('list_board', { deviceId: joinerC });
    assert.equal(
      afterExpireView.data.data.listings.some((l) => l.sessionId === pubId),
      false,
      'Expired listing must be removed from Board Room'
    );
    const relisted = await boardCall('relist_board', { deviceId: hostDev, sessionId: pubId });
    assert.equal(relisted.status, 200);
    assert.equal(relisted.data.data.boardRoom?.isPublicBoard, true);

    // Joiner C asks again (allowed since previous was cancelled, not rejected/expired) -> Host accepts
    const reqC2 = await boardCall('request_join', {
      deviceId: joinerC,
      sessionId: pubId,
      nickname: 'ChallengerC',
    });
    assert.equal(reqC2.status, 200);
    const acceptRes = await boardCall('respond_join_request', {
      deviceId: hostDev,
      sessionId: pubId,
      requestId: reqC2.data.data.request.id,
      decision: 'accept',
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.data.status, 'countdown');
    assert.equal(acceptRes.data.data.boardRoom?.isPublicBoard, false, 'Accepting must close Board Room listing');

    const joinerCAccepted = await boardCall('get_join_request_status', {
      deviceId: joinerC,
      requestId: reqC2.data.data.request.id,
    });
    assert.equal(joinerCAccepted.data.data.status, 'accepted');
    assert.equal(joinerCAccepted.data.data.session.myRole, 'guest');

    // 9.9 Device-only block token hides blocked host listings without exposing device IDs
    const host2 = 'dev_board_host_002';
    const pub2 = await boardCall('create_session', {
      deviceId: host2,
      nickname: 'HostTwo',
      gridSize: 4,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(pub2.status, 200);
    const pub2Id = pub2.data.data.id;
    const blkTokRes = await boardCall('get_block_token', {
      deviceId: joinerA,
      sessionId: pub2Id,
    });
    assert.equal(blkTokRes.status, 200);
    assert.match(blkTokRes.data.data.blockToken, /^blk_[a-f0-9]{16}$/);
    const filteredBoard = await boardCall('list_board', {
      deviceId: joinerA,
      blockedTokens: [blkTokRes.data.data.blockToken],
    });
    assert.equal(
      filteredBoard.data.data.listings.some((l) => l.sessionId === pub2Id),
      false,
      'Blocked player listing must never appear for blocking device'
    );

    // 9.10 Auto-hide after 3 reports
    const r1 = await boardCall('report_board_listing', { deviceId: 'dev_rep_0001', sessionId: pub2Id, reason: 'spam' });
    const r2 = await boardCall('report_board_listing', { deviceId: 'dev_rep_0002', sessionId: pub2Id, reason: 'spam' });
    const r3 = await boardCall('report_board_listing', { deviceId: 'dev_rep_0003', sessionId: pub2Id, reason: 'spam' });
    assert.equal(r1.data.data.autoHidden, false);
    assert.equal(r2.data.data.autoHidden, false);
    assert.equal(r3.data.data.autoHidden, true, '3rd report must auto-hide listing');
    const boardAfterAutoHide = await boardCall('list_board', { deviceId: joinerC });
    assert.equal(
      boardAfterAutoHide.data.data.listings.some((l) => l.sessionId === pub2Id),
      false,
      'Auto-hidden listing must never appear on Board Room'
    );

    // 9.11 Rate limits: max 5 listings per hour & max 10 join requests per hour
    const spamHost = 'dev_board_spam_host';
    for (let i = 0; i < 5; i++) {
      const created = await boardCall('create_session', {
        deviceId: spamHost,
        nickname: 'RateHost',
        gridSize: 3,
        communityPuzzleId: boardPic.id,
        postToBoard: true,
      });
      assert.equal(created.status, 200, `Listing ${i + 1}/5 should succeed`);
      await boardCall('make_private', { deviceId: spamHost, sessionId: created.data.data.id });
    }
    const sixthListing = await boardCall('create_session', {
      deviceId: spamHost,
      nickname: 'RateHost',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(sixthListing.status, 429, '6th listing within 1 hour must be rate-limited');

    const reqTargetHost = 'dev_board_req_target';
    const targetDuel = await boardCall('create_session', {
      deviceId: reqTargetHost,
      nickname: 'TargetHost',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(targetDuel.status, 200);
    const spamJoiner = 'dev_board_spam_join';
    for (let i = 0; i < 10; i++) {
      const jr = await boardCall('request_join', {
        deviceId: spamJoiner,
        sessionId: targetDuel.data.data.id,
        nickname: 'SpamJoiner',
      });
      assert.equal(jr.status, 200, `Join request ${i + 1}/10 should succeed`);
      await boardCall('cancel_join_request', {
        deviceId: spamJoiner,
        requestId: jr.data.data.request.id,
      });
    }
    const eleventhReq = await boardCall('request_join', {
      deviceId: spamJoiner,
      sessionId: targetDuel.data.data.id,
      nickname: 'SpamJoiner',
    });
    assert.equal(eleventhReq.status, 429, '11th join request within 1 hour must be rate-limited');

    // 9.12 RBAC + aal2 (MFA) on Board Room admin endpoints + Owner-only Kill Switch + Audit Log
    const unauthBoardAdmin = await req('/board-room');
    assert.equal(unauthBoardAdmin.status, 401);
    assert.equal((await req(`/board-room/${encodeURIComponent(targetDuel.data.data.id)}/hide`, { method: 'POST', body: { reason: 'x' } })).status, 401);
    assert.equal((await req(`/board-room/${encodeURIComponent(targetDuel.data.data.id)}/ban`, { method: 'POST', body: { reason: 'x' } })).status, 401);
    assert.equal((await req('/settings/board-room', { method: 'POST', body: { enabled: false } })).status, 401);

    const playerBoardAdmin = await req('/board-room', { token: playerToken });
    assert.equal(playerBoardAdmin.status, 403, 'Non-admin must be blocked from Board Room admin list');
    assert.equal((await req(`/board-room/${encodeURIComponent(targetDuel.data.data.id)}/hide`, { method: 'POST', token: playerToken, body: { reason: 'x' } })).status, 403);
    assert.equal((await req(`/board-room/${encodeURIComponent(targetDuel.data.data.id)}/ban`, { method: 'POST', token: playerToken, body: { reason: 'x' } })).status, 403);
    assert.equal((await req('/settings/board-room', { method: 'POST', token: playerToken, body: { enabled: false } })).status, 403);

    // Explicit aal1 (signed-in admin BEFORE 2FA) must be blocked (403 mfa_required) on EVERY Board Room admin action
    const aal1OwnerSignIn = await req('/auth/sign-in', {
      method: 'POST',
      body: { email: 'owner@tilecraft.local', password: 'OwnerPass123!' },
    });
    assert.equal(aal1OwnerSignIn.status, 200);
    const aal1OwnerToken = aal1OwnerSignIn.data.token;
    const aal1List = await req('/board-room', { token: aal1OwnerToken });
    assert.equal(aal1List.status, 403, 'aal1 admin must be blocked from Board Room list');
    assert.equal(aal1List.data.code, 'mfa_required');
    const aal1Hide = await req(`/board-room/${encodeURIComponent(targetDuel.data.data.id)}/hide`, {
      method: 'POST',
      token: aal1OwnerToken,
      body: { reason: 'aal1 attempt' },
    });
    assert.equal(aal1Hide.status, 403, 'aal1 admin must be blocked from Hide');
    assert.equal(aal1Hide.data.code, 'mfa_required');
    const aal1Ban = await req(`/board-room/${encodeURIComponent(targetDuel.data.data.id)}/ban`, {
      method: 'POST',
      token: aal1OwnerToken,
      body: { reason: 'aal1 attempt' },
    });
    assert.equal(aal1Ban.status, 403, 'aal1 admin must be blocked from Ban');
    assert.equal(aal1Ban.data.code, 'mfa_required');
    const aal1Kill = await req('/settings/board-room', {
      method: 'POST',
      token: aal1OwnerToken,
      body: { enabled: false },
    });
    assert.equal(aal1Kill.status, 403, 'aal1 owner must be blocked from Kill Switch before 2FA');
    assert.equal(aal1Kill.data.code, 'mfa_required');

    const modBoardAdmin = await req('/board-room', { token: modToken });
    assert.equal(modBoardAdmin.status, 200);
    assert.ok(modBoardAdmin.data.listings.length >= 1);

    // Moderator blocked from owner-only kill switch
    const modKillSwitch = await req('/settings/board-room', {
      method: 'POST',
      token: modToken,
      body: { enabled: false },
    });
    assert.equal(modKillSwitch.status, 403, 'Moderator must not toggle owner-only kill switch');

    // Owner toggles kill switch OFF -> Board Room disappears & blocks requests, code-only duel still works
    const ownerKillOff = await req('/settings/board-room', {
      method: 'POST',
      token: ownerToken,
      body: { enabled: false },
    });
    assert.equal(ownerKillOff.status, 200);
    assert.equal(ownerKillOff.data.enabled, false);

    const statusOff = await boardCall('board_status', { deviceId: joinerA });
    assert.equal(statusOff.data.data.enabled, false);
    const listOff = await boardCall('list_board', { deviceId: joinerA });
    assert.equal(listOff.data.data.enabled, false);
    assert.equal(listOff.data.data.listings.length, 0);
    const reqWhileOff = await boardCall('request_join', {
      deviceId: 'dev_fresh_joiner_99',
      sessionId: targetDuel.data.data.id,
      nickname: 'FreshJoiner',
    });
    assert.equal(reqWhileOff.status, 403, 'Join requests must fail when kill switch is off');

    // Code-only friend duel STILL works while kill switch is off!
    const codeOnlyWhileOff = await boardCall('create_session', {
      deviceId: 'dev_code_only_host_1',
      nickname: 'CodeHost',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: false,
    });
    assert.equal(codeOnlyWhileOff.status, 200, 'Code-only duel must keep working while kill switch is off');
    const codeOnlyJoin = await boardCall('join_session', {
      deviceId: 'dev_code_only_guest_1',
      code: codeOnlyWhileOff.data.data.code,
      nickname: 'CodeGuest',
    });
    assert.equal(codeOnlyJoin.status, 200);
    assert.equal(codeOnlyJoin.data.data.status, 'countdown');

    // Owner turns kill switch back ON & tests admin Hide + Ban + Stats funnel
    const ownerKillOn = await req('/settings/board-room', {
      method: 'POST',
      token: ownerToken,
      body: { enabled: true },
    });
    assert.equal(ownerKillOn.status, 200);
    assert.equal(ownerKillOn.data.enabled, true);

    const hideAdminRes = await req(`/board-room/${encodeURIComponent(targetDuel.data.data.id)}/hide`, {
      method: 'POST',
      token: modToken,
      body: { reason: 'Mod hide check' },
    });
    assert.equal(hideAdminRes.status, 200);

    const banAdminRes = await req(`/board-room/${encodeURIComponent(targetDuel.data.data.id)}/ban`, {
      method: 'POST',
      token: ownerToken,
      body: { reason: 'Owner ban check' },
    });
    assert.equal(banAdminRes.status, 200);

    const bannedTry = await boardCall('create_session', {
      deviceId: reqTargetHost,
      nickname: 'TargetHost',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(bannedTry.status, 403, 'Banned host must be blocked from posting to Board Room');

    // Board Room analytics funnel events ingest & show in Admin Stats
    const funnelIngest = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: [
        { device_id: 'dev_funnel_01', session_id: 'sess_funnel_01', name: 'board_listing_created', props: { grid_size: 3, photo_source: 'community', sponsor_id: kuboIds[0] } },
        { device_id: 'dev_funnel_02', session_id: 'sess_funnel_02', name: 'board_join_requested', props: { grid_size: 3, sponsor_id: kuboIds[0] } },
        { device_id: 'dev_funnel_01', session_id: 'sess_funnel_01', name: 'board_join_accepted', props: { grid_size: 3, sponsor_id: kuboIds[0] } },
        { device_id: 'dev_funnel_03', session_id: 'sess_funnel_03', name: 'board_listing_expired', props: { grid_size: 4 } },
      ],
    });
    assert.equal(funnelIngest.status, 201);
    const statsAfterFunnel = await req('/stats?range=7d', { token: ownerToken });
    assert.equal(statsAfterFunnel.status, 200);
    assert.ok(statsAfterFunnel.data.boardRoomFunnel.listings >= 1);
    assert.ok(statsAfterFunnel.data.boardRoomFunnel.requests >= 1);
    assert.ok(statsAfterFunnel.data.boardRoomFunnel.accepted >= 1);
    assert.ok(statsAfterFunnel.data.boardRoomFunnel.expired >= 1);
    assert.equal(statsAfterFunnel.data.boardRoomFunnel.acceptanceRate, 100);

    const boardAudit = await req('/audit-log', { token: ownerToken });
    const boardActions = new Set(boardAudit.data.entries.map((e) => e.action));
    assert.ok(boardActions.has('settings.board_room_toggle'), 'Kill switch must be audit-logged');
    assert.ok(boardActions.has('board.hide_listing'), 'Hide must be audit-logged');
    assert.ok(boardActions.has('board.ban_host'), 'Ban must be audit-logged');

    // 9.13 Hardening (Migration 023): Cross-player authz, Sybil report dedupe, network burst cap & cleanup throttle
    const victimHost = 'dev_victim_host_01';
    const legitJoiner = 'dev_legit_join_01';
    const attackerDev = 'dev_attacker_9999';

    // Invalid deviceId format rejected
    const badDevRes = await boardCall('list_board', { deviceId: 'bad id with spaces!' });
    assert.equal(badDevRes.status, 400, 'Malformed deviceId must be rejected');

    const victimDuel = await boardCall('create_session', {
      deviceId: victimHost,
      nickname: 'VictimHost',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(victimDuel.status, 200);
    const victimId = victimDuel.data.data.id;

    const legitReq = await boardCall('request_join', {
      deviceId: legitJoiner,
      sessionId: victimId,
      nickname: 'LegitJoiner',
    });
    assert.equal(legitReq.status, 200);
    const legitReqId = legitReq.data.data.request.id;

    // Cross-player negative tests: attacker CANNOT accept, reject, make_private, relist, cancel session, cancel/read join request, or fetch requester block token
    assert.equal(
      (await boardCall('respond_join_request', { deviceId: attackerDev, sessionId: victimId, requestId: legitReqId, decision: 'accept' })).status,
      404,
      'Non-host attacker must NOT accept another host join request'
    );
    assert.equal(
      (await boardCall('respond_join_request', { deviceId: attackerDev, sessionId: victimId, requestId: legitReqId, decision: 'reject' })).status,
      404,
      'Non-host attacker must NOT reject another host join request'
    );
    assert.equal(
      (await boardCall('make_private', { deviceId: attackerDev, sessionId: victimId })).status,
      404,
      'Non-host attacker must NOT make another host listing private'
    );
    assert.equal(
      (await boardCall('relist_board', { deviceId: attackerDev, sessionId: victimId })).status,
      404,
      'Non-host attacker must NOT relist another host session'
    );
    assert.equal(
      (await boardCall('leave_session', { deviceId: attackerDev, sessionId: victimId })).status,
      403,
      'Non-participant attacker must NOT cancel another host session'
    );
    assert.equal(
      (await boardCall('get_join_request_status', { deviceId: attackerDev, requestId: legitReqId })).status,
      404,
      'Non-requester attacker must NOT inspect another joiner request'
    );
    await boardCall('cancel_join_request', { deviceId: attackerDev, requestId: legitReqId });
    const legitStillPending = await boardCall('get_join_request_status', { deviceId: legitJoiner, requestId: legitReqId });
    assert.equal(legitStillPending.data.data.status, 'pending', 'Non-requester attacker must NOT cancel another joiner request');
    assert.equal(
      (await boardCall('get_block_token', { deviceId: attackerDev, requestId: legitReqId })).status,
      404,
      'Non-host attacker must NOT fetch block token for a join request'
    );

    // Victim session must STILL be open and waiting after all attacker attempts
    const victimStillOpen = await boardCall('get_session', { deviceId: victimHost, sessionId: victimId });
    assert.equal(victimStillOpen.data.data.status, 'waiting');
    assert.equal(victimStillOpen.data.data.boardRoom?.isPublicBoard, true);
    assert.equal(victimStillOpen.data.data.boardRoom?.pendingRequests?.length, 1);

    // Host cannot self-report own listing
    const selfReport = await boardCall('report_board_listing', {
      deviceId: victimHost,
      sessionId: victimId,
      reason: 'spam',
    });
    assert.equal(selfReport.status, 400, 'Host must not report their own Board Room listing');

    // Sybil attack defense: 3 different fake deviceIds from the SAME IP cannot auto-hide a listing
    const syb1 = await boardCall(
      'report_board_listing',
      { deviceId: 'dev_sybil_fake_01', sessionId: victimId, reason: 'spam' },
      { 'X-Forwarded-For': '203.0.113.50' }
    );
    assert.equal(syb1.status, 200);
    assert.equal(syb1.data.data.autoHidden, false);

    const syb2 = await boardCall(
      'report_board_listing',
      { deviceId: 'dev_sybil_fake_02', sessionId: victimId, reason: 'spam' },
      { 'X-Forwarded-For': '203.0.113.50' }
    );
    assert.equal(syb2.status, 409, '2nd fake deviceId from same network must be blocked from duplicate reporting');

    const syb3 = await boardCall(
      'report_board_listing',
      { deviceId: 'dev_sybil_fake_03', sessionId: victimId, reason: 'spam' },
      { 'X-Forwarded-For': '203.0.113.50' }
    );
    assert.equal(syb3.status, 409, '3rd fake deviceId from same network must be blocked from Sybil auto-hide');

    // Listing must STILL be visible on Board Room after Sybil attempt
    const afterSybilList = await boardCall('list_board', { deviceId: 'dev_observer_0001' });
    assert.equal(
      afterSybilList.data.data.listings.some((l) => l.sessionId === victimId),
      true,
      'Sybil single-network reports must NOT auto-hide a listing'
    );

    // 2 additional reports from DISTINCT networks complete the genuine 3-report auto-hide
    const dist2 = await boardCall(
      'report_board_listing',
      { deviceId: 'dev_distinct_rep_2', sessionId: victimId, reason: 'spam' },
      { 'X-Forwarded-For': '203.0.113.51' }
    );
    assert.equal(dist2.status, 200);
    assert.equal(dist2.data.data.autoHidden, false);

    const dist3 = await boardCall(
      'report_board_listing',
      { deviceId: 'dev_distinct_rep_3', sessionId: victimId, reason: 'spam' },
      { 'X-Forwarded-For': '203.0.113.52' }
    );
    assert.equal(dist3.status, 200);
    assert.equal(dist3.data.data.autoHidden, true, '3 reports from distinct networks must auto-hide listing');

    // Network-level burst ceiling stops deviceId-rotation listing flood (15/hr/net allowed, 16th -> 429)
    for (let i = 1; i <= 15; i++) {
      const rotHost = `dev_rot_host_${String(i).padStart(3, '0')}`;
      const r = await boardCall(
        'create_session',
        { deviceId: rotHost, nickname: `RotHost${i}`, gridSize: 3, communityPuzzleId: boardPic.id, postToBoard: true },
        { 'X-Forwarded-For': '198.51.100.77' }
      );
      assert.equal(r.status, 200, `Rotated host ${i}/15 within NAT ceiling should succeed`);
      await boardCall('make_private', { deviceId: rotHost, sessionId: r.data.data.id });
    }
    const sixteenthNetListing = await boardCall(
      'create_session',
      { deviceId: 'dev_rot_host_016', nickname: 'RotHost16', gridSize: 3, communityPuzzleId: boardPic.id, postToBoard: true },
      { 'X-Forwarded-For': '198.51.100.77' }
    );
    assert.equal(sixteenthNetListing.status, 429, '16th listing in 1 hour from same network must hit burst ceiling');

    // cleanup_expired action is throttled (1st runs, immediate 2nd returns throttled: true)
    const clean1 = await boardCall('cleanup_expired', { deviceId: 'dev_cleanup_probe_1' });
    assert.equal(clean1.status, 200);
    assert.equal(clean1.data.data.throttled, false);
    const clean2 = await boardCall('cleanup_expired', { deviceId: 'dev_cleanup_probe_2' });
    assert.equal(clean2.status, 200);
    assert.equal(clean2.data.data.throttled, true, 'Immediate repeat cleanup_expired must be throttled');

    console.log('[PASS] Migration 022 & 023 (Board Room): safety, nickname filter, cross-player authz, Sybil report defense, rate/burst limits, aal2 RBAC, kill switch & Stats funnel verified');

    // =========================================================================
    // 10. MIGRATION 024: HOST PUSH ALERTS, ABUSE LIMITS, 410 PRUNE & KILL SWITCH
    // =========================================================================
    const makeMockSubKeys = async (endpoint) => {
      const pair = await globalThis.crypto.subtle.generateKey(
        { name: 'ECDH', namedCurve: 'P-256' },
        true,
        ['deriveBits']
      );
      const rawPub = Buffer.from(await globalThis.crypto.subtle.exportKey('raw', pair.publicKey));
      const b64u = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const authBytes = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(16)));
      return { endpoint, p256dh: b64u(rawPub), auth: b64u(authBytes) };
    };

    const pushHostDev = 'dev_push_host_001';
    const pushJoinerDev = 'dev_push_join_001';
    const pushHostSub = await makeMockSubKeys('https://fcm.googleapis.com/fcm/send/host-sub-001');
    const pushJoinerSub = await makeMockSubKeys('https://fcm.googleapis.com/fcm/send/joiner-sub-001');

    // Save subscriptions for BOTH host and joiner (1 active per device)
    assert.equal((await boardCall('save_push_subscription', { deviceId: pushHostDev, ...pushHostSub })).status, 200);
    assert.equal((await boardCall('save_push_subscription', { deviceId: pushJoinerDev, ...pushJoinerSub })).status, 200);
    const hostPushStatus = await boardCall('push_status', { deviceId: pushHostDev });
    assert.equal(hostPushStatus.status, 200);
    assert.equal(hostPushStatus.data.data.raceAlertsEnabled, true);
    assert.equal(hostPushStatus.data.data.subscribed, true);
    assert.ok(hostPushStatus.data.data.vapidPublicKey.length >= 80);

    // Host posts a Board Room race; Joiner requests -> push goes ONLY to host (NEVER to joiner)
    const pushDuel = await boardCall('create_session', {
      deviceId: pushHostDev,
      nickname: 'PushHost',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    assert.equal(pushDuel.status, 200);
    const pushSessId = pushDuel.data.data.id;

    mockPushCalls.length = 0;
    srv._clearPushDeliveries();
    const firstPushReq = await boardCall('request_join', {
      deviceId: pushJoinerDev,
      sessionId: pushSessId,
      nickname: 'PushJoiner',
    });
    assert.equal(firstPushReq.status, 200);
    assert.equal(mockPushCalls.length, 1, 'Exactly one push must be sent on join request');
    assert.equal(mockPushCalls[0].endpoint, pushHostSub.endpoint, 'Push must go ONLY to host, never joiner');
    assert.equal(mockPushCalls[0].headers.TTL, '60');
    assert.ok(String(mockPushCalls[0].headers.Topic || '').startsWith('tc-board-'));
    assert.equal(srv._getPushDeliveries()[0].payload.body, 'PushJoiner wants to race you');

    // Blocked joiner must NOT trigger a push to host
    const joinerTokRes = await boardCall('get_block_token', {
      deviceId: pushHostDev,
      requestId: firstPushReq.data.data.request.id,
    });
    assert.equal(joinerTokRes.status, 200);
    await boardCall('save_push_subscription', {
      deviceId: pushHostDev,
      ...pushHostSub,
      blockedTokens: [joinerTokRes.data.data.blockToken],
    });
    await boardCall('cancel_join_request', {
      deviceId: pushJoinerDev,
      requestId: firstPushReq.data.data.request.id,
    });
    mockPushCalls.length = 0;
    const blockedJoinReq = await boardCall('request_join', {
      deviceId: pushJoinerDev,
      sessionId: pushSessId,
      nickname: 'PushJoiner',
    });
    assert.equal(blockedJoinReq.status, 200);
    assert.equal(mockPushCalls.length, 0, 'Blocked joiner must NEVER trigger a push to host');
    await boardCall('cancel_join_request', {
      deviceId: pushJoinerDev,
      requestId: blockedJoinReq.data.data.request.id,
    });
    // Clear host blocklist for remaining push tests
    await boardCall('save_push_subscription', {
      deviceId: pushHostDev,
      ...pushHostSub,
      blockedTokens: [],
    });

    // Push service failure (network throw) must NEVER fail or block request_join
    mockPushThrow = true;
    const reqDuringOutage = await boardCall('request_join', {
      deviceId: 'dev_push_outage_01',
      sessionId: pushSessId,
      nickname: 'OutageGuest',
    });
    mockPushThrow = false;
    assert.equal(reqDuringOutage.status, 200, 'Failed push must NEVER break request_join');
    await boardCall('cancel_join_request', {
      deviceId: 'dev_push_outage_01',
      requestId: reqDuringOutage.data.data.request.id,
    });

    // Host push rate limit: max 10 pushes per host per hour (we already sent 2: firstPushReq + reqDuringOutage)
    mockPushCalls.length = 0;
    for (let i = 1; i <= 8; i++) {
      const jd = `dev_push_rl_${String(i).padStart(3, '0')}`;
      const r = await boardCall('request_join', {
        deviceId: jd,
        sessionId: pushSessId,
        nickname: `Guest${i}`,
      });
      assert.equal(r.status, 200);
      await boardCall('cancel_join_request', { deviceId: jd, requestId: r.data.data.request.id });
    }
    assert.equal(mockPushCalls.length, 8, 'Pushes 3..10 within the hour should be delivered');
    const eleventhPushReq = await boardCall('request_join', {
      deviceId: 'dev_push_rl_011',
      sessionId: pushSessId,
      nickname: 'GuestEleven',
    });
    assert.equal(eleventhPushReq.status, 200, 'Join request still succeeds even when host push cap is reached');
    assert.equal(mockPushCalls.length, 8, '11th push to same host in 1 hour must be suppressed');
    await boardCall('cancel_join_request', {
      deviceId: 'dev_push_rl_011',
      requestId: eleventhPushReq.data.data.request.id,
    });

    // Expired subscription (HTTP 410) is automatically deleted from push_subscriptions
    const host410 = 'dev_push_host_410';
    const sub410 = await makeMockSubKeys('https://fcm.googleapis.com/fcm/send/expired-410-sub');
    await boardCall('save_push_subscription', { deviceId: host410, ...sub410 });
    const duel410 = await boardCall('create_session', {
      deviceId: host410,
      nickname: 'Host410',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    mockPushNextStatus = 410;
    const req410 = await boardCall('request_join', {
      deviceId: 'dev_join_410_001',
      sessionId: duel410.data.data.id,
      nickname: 'Guest410',
    });
    mockPushNextStatus = 201;
    assert.equal(req410.status, 200);
    const statusAfter410 = await boardCall('push_status', { deviceId: host410 });
    assert.equal(statusAfter410.data.data.subscribed, false, '410 Gone response must auto-delete push subscription');

    // No push for hidden, expired, or cancelled sessions (request_join rejects with 410 & 0 pushes)
    mockPushCalls.length = 0;
    await boardCall('make_private', { deviceId: pushHostDev, sessionId: pushSessId });
    const reqOnPrivate = await boardCall('request_join', {
      deviceId: 'dev_join_priv_001',
      sessionId: pushSessId,
      nickname: 'LateGuest',
    });
    assert.equal(reqOnPrivate.status, 410);
    assert.equal(mockPushCalls.length, 0);

    // Owner-only Race Alerts kill switch RBAC & aal2 checks
    assert.equal((await req('/settings/race-alerts', { method: 'POST', body: { enabled: false } })).status, 401);
    assert.equal((await req('/settings/race-alerts', { method: 'POST', token: playerToken, body: { enabled: false } })).status, 403);
    const aal1AlertsKill = await req('/settings/race-alerts', {
      method: 'POST',
      token: aal1OwnerToken,
      body: { enabled: false },
    });
    assert.equal(aal1AlertsKill.status, 403);
    assert.equal(aal1AlertsKill.data.code, 'mfa_required');
    assert.equal(
      (await req('/settings/race-alerts', { method: 'POST', token: modToken, body: { enabled: false } })).status,
      403,
      'Moderator must NOT toggle owner-only race alerts kill switch'
    );

    // Owner turns Race Alerts OFF -> no pushes sent, save_push_subscription blocked, push_status disabled
    const killAlertsOff = await req('/settings/race-alerts', {
      method: 'POST',
      token: ownerToken,
      body: { enabled: false },
    });
    assert.equal(killAlertsOff.status, 200);
    assert.equal(killAlertsOff.data.enabled, false);
    const statusAlertsOff = await boardCall('push_status', { deviceId: pushHostDev });
    assert.equal(statusAlertsOff.data.data.raceAlertsEnabled, false);
    assert.equal(
      (await boardCall('save_push_subscription', { deviceId: host410, ...sub410 })).status,
      403,
      'Saving push subscription must fail when Race Alerts kill switch is off'
    );

    const hostOffTest = 'dev_push_off_host';
    // Turn back ON briefly to save sub, then OFF to verify zero push on join request
    await req('/settings/race-alerts', { method: 'POST', token: ownerToken, body: { enabled: true } });
    await boardCall('save_push_subscription', { deviceId: hostOffTest, ...sub410 });
    const duelOffTest = await boardCall('create_session', {
      deviceId: hostOffTest,
      nickname: 'KillTestHost',
      gridSize: 3,
      communityPuzzleId: boardPic.id,
      postToBoard: true,
    });
    await req('/settings/race-alerts', { method: 'POST', token: ownerToken, body: { enabled: false } });
    mockPushCalls.length = 0;
    const reqWhileAlertsOff = await boardCall('request_join', {
      deviceId: 'dev_push_off_join',
      sessionId: duelOffTest.data.data.id,
      nickname: 'KillTestJoin',
    });
    assert.equal(reqWhileAlertsOff.status, 200, 'Join request still works when Race Alerts kill switch is off');
    assert.equal(mockPushCalls.length, 0, 'Zero pushes may be sent while Race Alerts kill switch is off');

    // Delete subscription works cleanly
    await req('/settings/race-alerts', { method: 'POST', token: ownerToken, body: { enabled: true } });
    await boardCall('delete_push_subscription', { deviceId: hostOffTest });
    assert.equal((await boardCall('push_status', { deviceId: hostOffTest })).data.data.subscribed, false);

    // New analytics events + Stats raceAlertsFunnel card + audit log
    const pushEventsRes = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: [
        { device_id: 'dev_push_an_01', session_id: 'sess_push_an_01', name: 'push_prompt_shown', props: {} },
        { device_id: 'dev_push_an_01', session_id: 'sess_push_an_01', name: 'push_permission_result', props: { result: 'granted' } },
        { device_id: 'dev_push_an_02', session_id: 'sess_push_an_02', name: 'push_prompt_shown', props: {} },
        { device_id: 'dev_push_an_02', session_id: 'sess_push_an_02', name: 'push_permission_result', props: { result: 'dismissed' } },
        { device_id: 'dev_push_an_03', session_id: 'sess_push_an_03', name: 'board_widget_tap', props: { screen: 'home' } },
      ],
    });
    assert.equal(pushEventsRes.status, 201);
    const badPushEnum = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: { device_id: 'dev_push_an_04', session_id: 'sess_push_an_04', name: 'push_permission_result', props: { result: 'bogus' } },
    });
    assert.equal(badPushEnum.status, 400);

    const statsWithPush = await req('/stats?range=7d', { token: ownerToken });
    assert.equal(statsWithPush.status, 200);
    assert.equal(statsWithPush.data.raceAlertsFunnel.promptsShown, 2);
    assert.equal(statsWithPush.data.raceAlertsFunnel.granted, 1);
    assert.equal(statsWithPush.data.raceAlertsFunnel.dismissed, 1);
    assert.equal(statsWithPush.data.raceAlertsFunnel.grantedRate, 50);
    assert.equal(statsWithPush.data.raceAlertsFunnel.widgetTaps, 1);

    const alertsAudit = await req('/audit-log', { token: ownerToken });
    assert.ok(
      alertsAudit.data.entries.some((e) => e.action === 'settings.race_alerts_toggle'),
      'Race alerts kill switch toggle must be audit-logged'
    );
    console.log('[PASS] Migration 024 (Live Races & Host Push Alerts): host-only delivery, blocked-joiner skip, rate limit, 410 prune, outage safety, aal2 kill switch & Stats funnel verified');

    // -------------------------------------------------------------------------
    // 11. MIGRATION 026: RECOVERY CODES (Create, Hash-only, Transfer, Revoke,
    //     Rotate, Rate-limit Lockout, Cap Integrity, Admin Block, Zero-PII)
    // -------------------------------------------------------------------------
    const recoveryFetch = async (urlPath, { method = 'POST', body, localToken, bearer, ip } = {}) => {
      const headers = { 'Content-Type': 'application/json' };
      if (localToken) headers['X-Local-Player-Token'] = localToken;
      if (bearer) headers.Authorization = `Bearer ${bearer}`;
      if (ip) headers['X-Test-IP'] = ip;
      const r = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await r.text();
      return { status: r.status, data: text ? JSON.parse(text) : null };
    };

    // Unauthenticated rejected (401); Admin accounts hard-blocked (403)
    const anonRec = await recoveryFetch('/api/recovery-code', { body: { action: 'create' } });
    assert.equal(anonRec.status, 401);
    const ownerRec = await recoveryFetch('/api/recovery-code', {
      bearer: ownerToken,
      body: { action: 'create' },
    });
    assert.equal(ownerRec.status, 403);
    const modRec = await recoveryFetch('/api/recovery-code', {
      bearer: modToken,
      body: { action: 'create' },
    });
    assert.equal(modRec.status, 403);

    // Browser 1 creates progress (coins, display name, streak, duel history, published puzzle) + creates code
    const browser1Tok = 'lps_browser1_recovery_test_0001';
    const seedB1 = await recoveryFetch('/api/local-player/seed', {
      localToken: browser1Tok,
      body: {
        username: 'PixelHero',
        coins: 475,
        dailyStreak: 6,
        publishTitle: 'Sunset Arcade Alley',
        history: [
          {
            id: 'race_rec_1',
            sessionId: '00000000-0000-4000-8000-000000000901',
            raceNumber: 1,
            code: '123456',
            gridSize: 4,
            myName: 'PixelHero',
            opponentName: 'TileBot',
            winnerName: 'PixelHero',
            outcome: 'win',
            winningTimeMs: 42100,
            myTilesCorrect: 15,
            opponentTilesCorrect: 12,
            myHintsUsed: 0,
            opponentHintsUsed: 1,
            mySessionScore: 1,
            opponentSessionScore: 0,
            playedAt: new Date().toISOString(),
          },
        ],
      },
    });
    assert.equal(seedB1.status, 200);
    assert.equal(seedB1.data.player.coins, 475);

    const statusBefore = await recoveryFetch('/api/recovery-code', {
      localToken: browser1Tok,
      body: { action: 'status' },
    });
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.data.hasCode, false);

    const created1 = await recoveryFetch('/api/recovery-code', {
      localToken: browser1Tok,
      body: { action: 'create' },
    });
    assert.equal(created1.status, 200);
    assert.match(
      created1.data.code,
      /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/
    );
    assert.equal(created1.data.replaced, false);

    // Verify server stores ONLY hashes + salt — NEVER plaintext code
    const storedCodeRecords = srv._getRecoveryCodeRecords();
    const rawNoDash = created1.data.code.replace(/-/g, '');
    assert.ok(storedCodeRecords.length >= 1);
    for (const rec of storedCodeRecords) {
      const serialized = JSON.stringify(rec);
      assert.ok(!serialized.includes(created1.data.code), 'Plain recovery code must never be stored');
      assert.ok(!serialized.includes(rawNoDash), 'Normalized recovery code must never be stored');
      assert.equal(rec.lookupHash.length, 64);
      assert.equal(rec.verifierHash.length, 64);
      assert.ok(rec.salt.length >= 32);
    }

    // status never returns any hash
    const statusAfter = await recoveryFetch('/api/recovery-code', {
      localToken: browser1Tok,
      body: { action: 'status' },
    });
    assert.equal(statusAfter.data.hasCode, true);
    assert.equal('lookupHash' in statusAfter.data, false);
    assert.equal('verifierHash' in statusAfter.data, false);

    // Browser 2 (fresh cleared browser with default 200 coins) restores with Browser 1's code
    const browser2Tok = 'lps_browser2_recovery_test_0002';
    const restoreB2 = await recoveryFetch('/api/recovery-code', {
      localToken: browser2Tok,
      ip: '198.51.100.11',
      body: { action: 'restore', code: created1.data.code, deviceId: 'dev_rec_b2' },
    });
    assert.equal(restoreB2.status, 200);
    assert.equal(restoreB2.data.ok, true);
    assert.equal(restoreB2.data.restored.username, 'PixelHero');
    // NO coin duplication (475, NOT 475 + 200)
    assert.equal(restoreB2.data.restored.coins, 475);
    assert.equal(restoreB2.data.restored.dailyStreak, 6);
    assert.equal(restoreB2.data.restored.historyCount, 1);
    assert.equal(restoreB2.data.restored.publishedCount, 1);

    // Browser 1 immediately loses access to the record!
    const b1AfterTakeover = await recoveryFetch('/api/local-player/state', {
      method: 'GET',
      localToken: browser1Tok,
    });
    assert.equal(b1AfterTakeover.status, 401);
    assert.equal(b1AfterTakeover.data.revoked, true);

    // Used code remains valid until rotated -> Browser 3 can still restore with it (and Browser 2 loses access)
    const browser3Tok = 'lps_browser3_recovery_test_0003';
    const restoreB3 = await recoveryFetch('/api/recovery-code', {
      localToken: browser3Tok,
      ip: '198.51.100.12',
      body: { action: 'restore', code: created1.data.code, deviceId: 'dev_rec_b3' },
    });
    assert.equal(restoreB3.status, 200);
    assert.equal(restoreB3.data.restored.coins, 475);
    const b2AfterTakeover = await recoveryFetch('/api/local-player/state', {
      method: 'GET',
      localToken: browser2Tok,
    });
    assert.equal(b2AfterTakeover.status, 401);

    // Make a new code -> old code stops working with exact generic error
    const created2 = await recoveryFetch('/api/recovery-code', {
      localToken: browser3Tok,
      body: { action: 'create' },
    });
    assert.equal(created2.status, 200);
    assert.equal(created2.data.replaced, true);
    assert.notEqual(created2.data.code, created1.data.code);

    const browser4Tok = 'lps_browser4_recovery_test_0004';
    const oldCodeTry = await recoveryFetch('/api/recovery-code', {
      localToken: browser4Tok,
      ip: '198.51.100.13',
      body: { action: 'restore', code: created1.data.code, deviceId: 'dev_rec_b4' },
    });
    assert.equal(oldCodeTry.status, 400);
    assert.equal(oldCodeTry.data.error, 'Code not found or expired');

    // Wrong code & malformed code return the EXACT same generic error; 5 failures -> 15-min lockout (429)
    const lockTok = 'lps_lockout_recovery_test_0005';
    for (let i = 0; i < 5; i++) {
      const bad = await recoveryFetch('/api/recovery-code', {
        localToken: lockTok,
        ip: '198.51.100.99',
        body: {
          action: 'restore',
          code: i === 0 ? 'INVALID!' : `AAAA-BBBB-CCC${i + 2}`,
          deviceId: 'dev_rec_lock',
        },
      });
      assert.equal(bad.status, 400);
      assert.equal(bad.data.error, 'Code not found or expired');
    }
    const locked = await recoveryFetch('/api/recovery-code', {
      localToken: lockTok,
      ip: '198.51.100.99',
      body: { action: 'restore', code: created2.data.code, deviceId: 'dev_rec_lock' },
    });
    assert.equal(locked.status, 429);
    assert.equal(locked.data.lockedOut, true);
    assert.ok(locked.data.retryAfterSeconds > 0);

    // Same IP from a different device is ALSO locked out
    const lockedByIp = await recoveryFetch('/api/recovery-code', {
      localToken: 'lps_lockout_other_dev_0006',
      ip: '198.51.100.99',
      body: { action: 'restore', code: created2.data.code, deviceId: 'dev_rec_other' },
    });
    assert.equal(lockedByIp.status, 429);

    // Solo 150/day cap & 5-win scaling CANNOT be bypassed by creating a code or restoring!
    // Sign in as a dedicated fresh player, hit 5 wins + 150/day cap, create code, restore to another player, verify cap still holds!
    const capPlayerA = srv._seedTestPlayer({
      email: 'cap_a@tilecraft.local',
      password: 'CapPass123!',
      username: 'CapPlayerA',
      ageHours: 48,
    });
    const capPlayerB = srv._seedTestPlayer({
      email: 'cap_b@tilecraft.local',
      password: 'CapPass123!',
      username: 'CapPlayerB',
      ageHours: 48,
    });
    const capAToken = (
      await req('/auth/sign-in', {
        method: 'POST',
        body: { email: capPlayerA.email, password: capPlayerA.password },
      })
    ).data.token;
    const capBToken = (
      await req('/auth/sign-in', {
        method: 'POST',
        body: { email: capPlayerB.email, password: capPlayerB.password },
      })
    ).data.token;
    assert.ok(capAToken && capBToken);

    // Earn 5 full 1★ 3x3 wins (5 × 15 = 75 coins) on CapPlayerA, then restore onto CapPlayerB:
    // Win #6 on CapPlayerB MUST trigger 50% scaling (floor(15 * 0.5) = 7, NOT 15)!
    let capAwardedTotal = 0;
    for (let w = 0; w < 5; w++) {
      const startRun = await recoveryFetch('/api/solo/start-run', {
        bearer: capAToken,
        body: { gridSize: 3 },
      });
      assert.equal(startRun.status, 200);
      srv._backdateSoloRun(startRun.data.runId, 20);
      const winRes = await recoveryFetch('/api/solo/win-reward', {
        bearer: capAToken,
        body: { gridSize: 3, stars: 1, runId: startRun.data.runId },
      });
      assert.equal(winRes.status, 200);
      assert.equal(winRes.data.coinsAwarded, 15);
      capAwardedTotal += Number(winRes.data.coinsAwarded || 0);
    }
    assert.equal(capAwardedTotal, 75);

    const capCode = await recoveryFetch('/api/recovery-code', {
      bearer: capAToken,
      body: { action: 'create' },
    });
    assert.equal(capCode.status, 200);

    const capRestore = await recoveryFetch('/api/recovery-code', {
      bearer: capBToken,
      ip: '198.51.100.77',
      body: { action: 'restore', code: capCode.data.code, deviceId: 'dev_cap_restore' },
    });
    assert.equal(capRestore.status, 200);

    // Win #6 after restore MUST be scaled to 50% (7 coins, NOT 15)!
    const win6Run = await recoveryFetch('/api/solo/start-run', {
      bearer: capBToken,
      body: { gridSize: 3 },
    });
    srv._backdateSoloRun(win6Run.data.runId, 20);
    const win6Res = await recoveryFetch('/api/solo/win-reward', {
      bearer: capBToken,
      body: { gridSize: 3, stars: 1, runId: win6Run.data.runId },
    });
    assert.equal(win6Res.status, 200);
    assert.equal(
      win6Res.data.coinsAwarded,
      7,
      '5-win 50% scaling must carry over after recovery restore'
    );
    capAwardedTotal += win6Res.data.coinsAwarded;

    // Finish hitting exact 150/day cap on CapPlayerB (5x5 3★ scaled 50% = 40 -> 82+40=122, +28=150)
    for (let k = 0; k < 2; k++) {
      const r = await recoveryFetch('/api/solo/start-run', {
        bearer: capBToken,
        body: { gridSize: 5 },
      });
      srv._backdateSoloRun(r.data.runId, 55);
      const w = await recoveryFetch('/api/solo/win-reward', {
        bearer: capBToken,
        body: { gridSize: 5, stars: 3, runId: r.data.runId },
      });
      capAwardedTotal += Number(w.data.coinsAwarded || 0);
    }
    assert.equal(capAwardedTotal, 150, 'Total solo coins today must stop at exact 150 cap');

    // Now restore AGAIN onto CapPlayerC -> MUST still earn 0 coins today!
    const capPlayerC = srv._seedTestPlayer({
      email: 'cap_c@tilecraft.local',
      password: 'CapPass123!',
      username: 'CapPlayerC',
      ageHours: 48,
    });
    const capCToken = (
      await req('/auth/sign-in', {
        method: 'POST',
        body: { email: capPlayerC.email, password: capPlayerC.password },
      })
    ).data.token;
    const capRestore2 = await recoveryFetch('/api/recovery-code', {
      bearer: capCToken,
      ip: '198.51.100.78',
      body: { action: 'restore', code: capCode.data.code, deviceId: 'dev_cap_restore2' },
    });
    assert.equal(capRestore2.status, 200);

    const postRestoreRun = await recoveryFetch('/api/solo/start-run', {
      bearer: capCToken,
      body: { gridSize: 3 },
    });
    srv._backdateSoloRun(postRestoreRun.data.runId, 20);
    const postRestoreWin = await recoveryFetch('/api/solo/win-reward', {
      bearer: capCToken,
      body: { gridSize: 3, stars: 3, runId: postRestoreRun.data.runId },
    });
    assert.equal(postRestoreWin.status, 200);
    assert.equal(
      postRestoreWin.data.coinsAwarded,
      0,
      '150/day solo coin cap must NOT reset or be bypassable after recovery restore'
    );

    // Analytics events allowlisted with zero props, reject any prop
    const recAnalytics = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: [
        { device_id: 'dev_rec_an_01', session_id: 'sess_rec_an_01', name: 'recovery_code_created', props: {} },
        { device_id: 'dev_rec_an_01', session_id: 'sess_rec_an_01', name: 'recovery_restore_success', props: {} },
        { device_id: 'dev_rec_an_01', session_id: 'sess_rec_an_01', name: 'recovery_restore_fail', props: {} },
      ],
    });
    assert.equal(recAnalytics.status, 201);
    const badRecAnalytics = await rootFetch('/api/analytics/events', {
      method: 'POST',
      body: {
        device_id: 'dev_rec_an_02',
        session_id: 'sess_rec_an_02',
        name: 'recovery_code_created',
        props: { code: 'ABCD-EFGH-2345' },
      },
    });
    assert.equal(badRecAnalytics.status, 400);

    console.log('[PASS] Migration 026 (Recovery Codes): CSPRNG hash-only storage, admin block, atomic transfer, old-session revocation, no coin duplication, code rotation, 5-fail lockout & zero-PII analytics verified');

    // =========================================================================
    // 12. MIGRATION 027: ADMIN RECOVERY CODE VISIBILITY & SUPPORT CONTROLS
    // =========================================================================
    const targetPlayerId = '00000000-0000-4000-8000-000000000003';
    const targetAdminId = '00000000-0000-4000-8000-000000000002';

    // Moderator (aal2) CAN view player recovery status (status + timestamps ONLY, never hashes)
    const modDetailBefore = await req(`/players/${targetPlayerId}`, { token: modToken });
    assert.equal(modDetailBefore.status, 200);
    assert.ok(modDetailBefore.data.recoveryCode, 'Player detail must include recoveryCode status');
    assert.equal(modDetailBefore.data.recoveryCode.hasCode, false);
    assert.equal(modDetailBefore.data.recoveryCode.createdAt, null);
    assert.equal(modDetailBefore.data.recoveryCode.lastRestoredAt, null);
    const modDetailSerialized = JSON.stringify(modDetailBefore.data.recoveryCode);
    assert.ok(
      !modDetailSerialized.includes('lookupHash') &&
        !modDetailSerialized.includes('verifierHash') &&
        !modDetailSerialized.includes('salt'),
      'Player detail recoveryCode must never expose hashes or salt'
    );

    // Moderator (aal2) MUST be blocked (403) from revoking or issuing replacement codes
    const modRevoke = await req(`/players/${targetPlayerId}/recovery-revoke`, {
      method: 'POST',
      token: modToken,
      body: { reason: 'Mod attempting revoke' },
    });
    assert.equal(modRevoke.status, 403, 'Moderator must not revoke recovery codes');

    const modIssue = await req(`/players/${targetPlayerId}/recovery-issue`, {
      method: 'POST',
      token: modToken,
      body: { reason: 'Mod attempting issue' },
    });
    assert.equal(modIssue.status, 403, 'Moderator must not issue replacement recovery codes');

    // Owner at aal1 (fresh sign-in before MFA) MUST be blocked (403 mfa_required)
    const ownerAal1SignIn = await req('/auth/sign-in', {
      method: 'POST',
      body: { email: 'owner@tilecraft.local', password: 'OwnerPass123!' },
    });
    assert.equal(ownerAal1SignIn.status, 200);
    const ownerAal1Token = ownerAal1SignIn.data.token;
    const aal1Revoke = await req(`/players/${targetPlayerId}/recovery-revoke`, {
      method: 'POST',
      token: ownerAal1Token,
      body: { reason: 'Owner aal1 revoke' },
    });
    assert.equal(aal1Revoke.status, 403, 'Owner at aal1 must be blocked from revoking');
    assert.equal(aal1Revoke.data.code, 'mfa_required');
    const aal1Issue = await req(`/players/${targetPlayerId}/recovery-issue`, {
      method: 'POST',
      token: ownerAal1Token,
      body: { reason: 'Owner aal1 issue' },
    });
    assert.equal(aal1Issue.status, 403, 'Owner at aal1 must be blocked from issuing');
    assert.equal(aal1Issue.data.code, 'mfa_required');

    // Owner (aal2) CANNOT issue a recovery code for an admin account (403)
    const ownerIssueAdmin = await req(`/players/${targetAdminId}/recovery-issue`, {
      method: 'POST',
      token: ownerToken,
      body: { reason: 'Should fail for admin target' },
    });
    assert.equal(ownerIssueAdmin.status, 403, 'Owner must not issue recovery code for an admin account');

    // Owner (aal2) MUST supply reason >= 3 chars
    const shortReasonIssue = await req(`/players/${targetPlayerId}/recovery-issue`, {
      method: 'POST',
      token: ownerToken,
      body: { reason: 'hi' },
    });
    assert.equal(shortReasonIssue.status, 400);

    // Owner (aal2) CAN issue replacement recovery code for a player
    const issued = await req(`/players/${targetPlayerId}/recovery-issue`, {
      method: 'POST',
      token: ownerToken,
      body: { reason: 'Player lost code on support ticket #402' },
    });
    assert.equal(issued.status, 200);
    assert.equal(issued.data.ok, true);
    assert.match(issued.data.code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/);
    assert.equal(issued.data.replaced, false);
    assert.ok(issued.data.createdAt);

    // Verify stored hash record NEVER contains plaintext issued code
    const issuedNoDash = issued.data.code.replace(/-/g, '');
    for (const rec of srv._getRecoveryCodeRecords()) {
      const s = JSON.stringify(rec);
      assert.ok(!s.includes(issued.data.code) && !s.includes(issuedNoDash), 'Issued code must never be stored in plaintext');
    }

    // Verify player detail now shows ACTIVE status (and still zero hashes/code)
    const ownerDetailAfterIssue = await req(`/players/${targetPlayerId}`, { token: ownerToken });
    assert.equal(ownerDetailAfterIssue.status, 200);
    assert.equal(ownerDetailAfterIssue.data.recoveryCode.hasCode, true);
    assert.equal(ownerDetailAfterIssue.data.recoveryCode.createdAt, issued.data.createdAt);
    assert.ok(
      !JSON.stringify(ownerDetailAfterIssue.data).includes(issued.data.code) &&
        !JSON.stringify(ownerDetailAfterIssue.data).includes(issuedNoDash),
      'Player detail must never return the plaintext issued code'
    );

    // Verify audit_log logged player.issue_recovery_code WITHOUT the code
    const auditAfterIssue = await req('/audit-log', { token: ownerToken });
    assert.equal(auditAfterIssue.status, 200);
    const issueAuditEntry = auditAfterIssue.data.entries.find(
      (e) => e.action === 'player.issue_recovery_code' && e.targetId === targetPlayerId
    );
    assert.ok(issueAuditEntry, 'Audit log must record player.issue_recovery_code');
    assert.ok(
      !JSON.stringify(issueAuditEntry).includes(issued.data.code) &&
        !JSON.stringify(issueAuditEntry).includes(issuedNoDash),
      'Audit log must NEVER contain the plaintext recovery code'
    );

    // Verify issued code ACTUALLY works for a restore, then Owner revokes it and it stops working
    const supportRestoreTok = 'lps_support_issued_restore_001';
    const supportRestore = await recoveryFetch('/api/recovery-code', {
      localToken: supportRestoreTok,
      ip: '198.51.100.81',
      body: { action: 'restore', code: issued.data.code, deviceId: 'dev_support_restore_1' },
    });
    assert.equal(supportRestore.status, 200);
    const restoredState = await recoveryFetch('/api/local-player/state', {
      method: 'GET',
      localToken: supportRestoreTok,
    });
    assert.equal(restoredState.status, 200);
    const restoredUid = restoredState.data.player?.userId || restoredState.data.player?.id;
    assert.ok(restoredUid, 'Restored session must resolve to a userId');

    // Restored player's detail now shows lastRestoredAt populated
    const detailAfterRestore = await req(`/players/${restoredUid}`, { token: ownerToken });
    assert.equal(detailAfterRestore.status, 200);
    assert.equal(detailAfterRestore.data.recoveryCode.hasCode, true);
    assert.ok(detailAfterRestore.data.recoveryCode.lastRestoredAt, 'lastRestoredAt must be populated after restore');

    // Owner revokes the active recovery code
    const revoked = await req(`/players/${restoredUid}/recovery-revoke`, {
      method: 'POST',
      token: ownerToken,
      body: { reason: 'Suspected shared code — player requested revoke' },
    });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.data.ok, true);
    assert.equal(revoked.data.hadCode, true);

    // Detail now shows NOT SET
    const detailAfterRevoke = await req(`/players/${restoredUid}`, { token: ownerToken });
    assert.equal(detailAfterRevoke.status, 200);
    assert.equal(detailAfterRevoke.data.recoveryCode.hasCode, false);
    assert.equal(detailAfterRevoke.data.recoveryCode.createdAt, null);

    // Revoked code MUST fail to restore with exact generic error
    const afterRevokeTry = await recoveryFetch('/api/recovery-code', {
      localToken: 'lps_support_after_revoke_002',
      ip: '198.51.100.82',
      body: { action: 'restore', code: issued.data.code, deviceId: 'dev_support_restore_2' },
    });
    assert.equal(afterRevokeTry.status, 400);
    assert.equal(afterRevokeTry.data.error, 'Code not found or expired');

    // Verify audit_log logged player.revoke_recovery_code
    const auditAfterRevoke = await req('/audit-log', { token: ownerToken });
    const revokeAuditEntry = auditAfterRevoke.data.entries.find(
      (e) => e.action === 'player.revoke_recovery_code' && e.targetId === restoredUid
    );
    assert.ok(revokeAuditEntry, 'Audit log must record player.revoke_recovery_code');

    // Verify /stats returns accurate recoveryCodesFunnel counts (from analytics events logged above)
    const statsAfterRec = await req('/stats?range=7d', { token: modToken });
    assert.equal(statsAfterRec.status, 200);
    assert.ok(statsAfterRec.data.recoveryCodesFunnel, 'Stats must include recoveryCodesFunnel');
    assert.ok(statsAfterRec.data.recoveryCodesFunnel.codesCreated >= 1, 'recoveryCodesFunnel.codesCreated >= 1');
    assert.ok(statsAfterRec.data.recoveryCodesFunnel.restoresSucceeded >= 1, 'recoveryCodesFunnel.restoresSucceeded >= 1');
    assert.ok(statsAfterRec.data.recoveryCodesFunnel.restoresFailed >= 1, 'recoveryCodesFunnel.restoresFailed >= 1');

    console.log('[PASS] Migration 027 (Admin Recovery Visibility): status-only view, mod/aal1/admin-target blocks, owner issue/revoke + audit log, and recoveryCodesFunnel stats verified');

    // =========================================================================
    // 13. MIGRATION 028: CREATOR HOST RECOGNITION, OPEN RACE RESUME & CONFLICT
    // =========================================================================
    const hostReturnDuelCall = async (body, { localToken, ip = '198.51.100.140' } = {}) => {
      const headers = {
        'Content-Type': 'application/json',
        'X-Test-Ip': ip,
      };
      if (localToken) headers['X-Local-Player-Token'] = localToken;
      const res = await fetch(`http://127.0.0.1:${port}/api/online-duel`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data };
    };

    const hostTok = 'lps_host_return_test_0001';
    const guestTok = 'lps_guest_return_test_0002';
    const hostDevA = 'dev_host_return_aaa11111';
    const hostDevB = 'dev_host_return_bbb22222'; // different deviceId, SAME authenticated user!
    const guestDev = 'dev_guest_return_ccc33333';
    const duelPic = srv._seedCommunityPicture({ title: 'Host Return Photo', coinPrice: 0 });

    // 1. Host creates a Board Room race
    const createdHostRace = await hostReturnDuelCall(
      {
        action: 'create_session',
        deviceId: hostDevA,
        nickname: 'HostKubo',
        gridSize: 3,
        communityPuzzleId: duelPic.id,
        postToBoard: true,
      },
      { localToken: hostTok }
    );
    assert.equal(createdHostRace.status, 200);
    const hostRaceId = createdHostRace.data.data.id;
    const hostRaceCode = createdHostRace.data.data.code;
    assert.equal(createdHostRace.data.data.myRole, 'host');
    assert.equal(createdHostRace.data.data.boardRoom.isPublicBoard, true);

    // 2. Fix B: get_my_open_race returns the open race even with a fresh client (or different deviceId for same user)
    const myOpen = await hostReturnDuelCall(
      { action: 'get_my_open_race', deviceId: hostDevB },
      { localToken: hostTok }
    );
    assert.equal(myOpen.status, 200);
    assert.equal(myOpen.data.data.openRace?.id, hostRaceId);
    assert.equal(myOpen.data.data.openRace?.code, hostRaceCode);
    assert.equal(myOpen.data.data.openRace?.myRole, 'host');

    // Different player MUST see openRace === null
    const guestOpen = await hostReturnDuelCall(
      { action: 'get_my_open_race', deviceId: guestDev },
      { localToken: guestTok }
    );
    assert.equal(guestOpen.status, 200);
    assert.equal(guestOpen.data.data.openRace, null);

    // 3. Fix A: open_by_code recognizes creator by verified user id (even if deviceId differs)
    const hostByCode = await hostReturnDuelCall(
      { action: 'open_by_code', deviceId: hostDevB, code: hostRaceCode },
      { localToken: hostTok }
    );
    assert.equal(hostByCode.status, 200);
    assert.equal(hostByCode.data.data.role, 'host');
    assert.equal(hostByCode.data.data.session?.id, hostRaceId);
    assert.equal(hostByCode.data.data.session?.boardRoom?.isPublicBoard, true);

    // Different player opening invite link MUST get role='joiner' and null session,
    // EVEN if they spoof isHost: true or pass the host's deviceId!
    const spoofedGuestByCode = await hostReturnDuelCall(
      { action: 'open_by_code', deviceId: hostDevA, code: hostRaceCode, isHost: true, role: 'host' },
      { localToken: guestTok }
    );
    assert.equal(spoofedGuestByCode.status, 200);
    assert.equal(spoofedGuestByCode.data.data.role, 'joiner');
    assert.equal(spoofedGuestByCode.data.data.session, null);

    // 4. Fix C: Creating a second Board Room race returns 429 with exact message + existingSessionId & existingCode
    const dupRace = await hostReturnDuelCall(
      {
        action: 'create_session',
        deviceId: hostDevA,
        nickname: 'HostKubo',
        gridSize: 4,
        communityPuzzleId: duelPic.id,
        postToBoard: true,
      },
      { localToken: hostTok }
    );
    assert.equal(dupRace.status, 429);
    assert.match(dupRace.data.message, /already have an open race/i);
    assert.equal(dupRace.data.existingSessionId, hostRaceId);
    assert.equal(dupRace.data.existingCode, hostRaceCode);

    // 5. Cancel open race via leave_session (exit) -> myOpenRace becomes null & second race succeeds cleanly!
    const cancelledRace = await hostReturnDuelCall(
      { action: 'leave_session', deviceId: hostDevA, sessionId: hostRaceId, mode: 'exit' },
      { localToken: hostTok }
    );
    assert.equal(cancelledRace.status, 200);

    const openAfterCancel = await hostReturnDuelCall(
      { action: 'get_my_open_race', deviceId: hostDevA },
      { localToken: hostTok }
    );
    assert.equal(openAfterCancel.data.data.openRace, null, 'Cancelled race must disappear from get_my_open_race');

    // Create a second race now succeeds; expire it -> disappears from get_my_open_race!
    const createdRace2 = await hostReturnDuelCall(
      {
        action: 'create_session',
        deviceId: hostDevA,
        nickname: 'HostKubo',
        gridSize: 4,
        communityPuzzleId: duelPic.id,
        postToBoard: true,
      },
      { localToken: hostTok }
    );
    assert.equal(createdRace2.status, 200);
    const race2Id = createdRace2.data.data.id;
    srv._expireLocalDuel(race2Id);
    const openAfterExpire = await hostReturnDuelCall(
      { action: 'get_my_open_race', deviceId: hostDevA },
      { localToken: hostTok }
    );
    assert.equal(openAfterExpire.data.data.openRace, null, 'Expired race must disappear from get_my_open_race');

    console.log('[PASS] Migration 028 (Creator Host Return): server-truth open_by_code, spoof block, get_my_open_race, conflict recovery & cancel/expire cleanup verified');
  } finally {
    await srv.stop();
  }
}

await runStaticSecurityAudit();
await runDirectApiRbacTests();
console.log('ALL ADMIN SECURITY & RBAC TESTS PASSED.');
