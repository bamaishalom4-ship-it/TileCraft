-- =============================================================================
-- TileCraft Migration 017: Security Hardening (F1, F2, F3, F5, F8)
-- =============================================================================
-- Covers ONLY audit findings F1, F2, F3, F5, and F8 (F4 is in moderate-puzzle):
--   F1: Server-side `puzzle_runs` + `start_puzzle_run` + hardened
--       `grant_puzzle_win_reward` (server grid size & elapsed time, minimum
--       solve times, 150/day Africa/Lagos cap, 5-win scaling, idempotency).
--   F2: Revoke client EXECUTE on `credit_iap_coin_pack` and
--       `grant_rewarded_ad_coins` (service_role only after server verification).
--   F3: Revoke anon EXECUTE on `submit_puzzle_report`, drop legacy 3-arg
--       overload, remove direct INSERT on `puzzle_flags`, dedupe by auth.uid(),
--       auto-hide ONLY on >=3 distinct accounts aged >=24h, and never
--       auto-zero `coin_price` on single copyright reports.
--   F5: Enforce `SET search_path = public` on all SECURITY DEFINER functions
--       from migrations 001–006 and the `handle_puzzle_flag_insert` trigger.
--   F8: Restrict `public.profiles` SELECT to owner (`auth.uid() = id`) and
--       admins (`public.is_admin(auth.uid())`), and expose only `(id, display_name)`
--       via `public.public_profiles` view and `public.get_public_profiles` RPC.
--
-- Safe & idempotent to re-run. Do NOT run on production until staged & verified.
-- =============================================================================

-- =============================================================================
-- F1. SERVER-SIDE SOLO PUZZLE RUNS & HARDENED `grant_puzzle_win_reward`
-- =============================================================================

create table if not exists public.puzzle_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  grid_size integer not null check (grid_size in (3, 4, 5)),
  started_at timestamptz not null default now(),
  used_at timestamptz null,
  stars integer null check (stars is null or stars between 1 and 3),
  coins_awarded integer null check (coins_awarded is null or coins_awarded >= 0)
);

create index if not exists idx_puzzle_runs_user_started
  on public.puzzle_runs (user_id, started_at desc);

create index if not exists idx_puzzle_runs_user_used
  on public.puzzle_runs (user_id, used_at desc)
  where used_at is not null;

alter table public.puzzle_runs enable row level security;

drop policy if exists "Users and admins can view own puzzle runs" on public.puzzle_runs;
create policy "Users and admins can view own puzzle runs"
  on public.puzzle_runs for select
  to authenticated
  using (auth.uid() = user_id or public.is_admin(auth.uid()));

revoke all on public.puzzle_runs from public, anon, authenticated;
grant select on public.puzzle_runs to authenticated;
grant all on public.puzzle_runs to service_role;

-- Creates an authoritative server-side run record before solo play begins.
create or replace function public.start_puzzle_run(p_grid_size integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_run_id uuid;
  v_started_at timestamptz;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_grid_size not in (3, 4, 5) then
    return jsonb_build_object('ok', false, 'error', 'Invalid grid size');
  end if;

  perform public.ensure_user_profile();

  insert into public.puzzle_runs (user_id, grid_size)
  values (v_uid, p_grid_size)
  returning id, started_at into v_run_id, v_started_at;

  return jsonb_build_object(
    'ok', true,
    'runId', v_run_id::text,
    'gridSize', p_grid_size,
    'startedAt', v_started_at
  );
end;
$$;

revoke all on function public.start_puzzle_run(integer) from public, anon;
grant execute on function public.start_puzzle_run(integer) to authenticated, service_role;

-- Hardened solo win payout:
--  - Requires an unused server-created `puzzle_runs` row owned by `auth.uid()`
--  - Derives grid size and elapsed time strictly from the server run record
--  - Rejects solves faster than existing minimums (3x3: 8s, 4x4: 20s, 5x5: 45s)
--  - Enforces 150 coins/day (Africa/Lagos calendar day) & 5-win full / 50% scaling
--  - Marks the run used and preserves `coin_transactions` runId idempotency
create or replace function public.grant_puzzle_win_reward(
  p_grid_size integer,
  p_stars integer,
  p_run_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_balance integer;
  v_new_balance integer;
  v_run_uuid uuid;
  v_run public.puzzle_runs;
  v_grid_size integer;
  v_elapsed_seconds integer;
  v_min_seconds integer;
  v_par_seconds integer;
  v_stars integer;
  v_base integer;
  v_bonus integer;
  v_full_reward integer;
  v_lagos_day date;
  v_lagos_day_start timestamptz;
  v_lagos_day_end timestamptz;
  v_coins_today integer;
  v_wins_today integer;
  v_remaining integer;
  v_is_full boolean;
  v_scaled integer;
  v_awarded integer;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  perform public.ensure_user_profile();

  -- Lock user profile row to prevent concurrent cap/scaling race conditions
  select coins into v_balance
    from public.profiles
   where id = v_uid
   for update;

  -- Preserve existing idempotency on repeated reference_id
  if p_run_id is not null and trim(p_run_id) <> '' and exists (
    select 1 from public.coin_transactions
     where user_id = v_uid
       and tx_type = 'puzzle_win'
       and reference_id = trim(p_run_id)
  ) then
    return jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'coinsAwarded', 0,
      'newBalance', v_balance
    );
  end if;

  -- Require a valid UUID matching a server-created run owned by this user
  begin
    v_run_uuid := trim(coalesce(p_run_id, ''))::uuid;
  exception when others then
    return jsonb_build_object(
      'ok', false,
      'coinsAwarded', 0,
      'rejectedReason', 'invalid_run',
      'error', 'A valid server puzzle run id is required',
      'newBalance', v_balance
    );
  end;

  select * into v_run
    from public.puzzle_runs
   where id = v_run_uuid
     and user_id = v_uid
   for update;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'coinsAwarded', 0,
      'rejectedReason', 'invalid_run',
      'error', 'Puzzle run not found or does not belong to caller',
      'newBalance', v_balance
    );
  end if;

  if v_run.used_at is not null then
    return jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'coinsAwarded', 0,
      'newBalance', v_balance
    );
  end if;

  -- Derive grid size and elapsed time strictly from the server run (ignore client p_grid_size)
  v_grid_size := v_run.grid_size;
  v_elapsed_seconds := greatest(0, floor(extract(epoch from (now() - v_run.started_at)))::integer);
  v_min_seconds := case v_grid_size when 3 then 8 when 4 then 20 when 5 then 45 else 8 end;
  v_par_seconds := case v_grid_size when 3 then 60 when 4 then 180 when 5 then 360 else 60 end;

  v_stars := greatest(1, least(3, coalesce(p_stars, 1)));
  if v_elapsed_seconds > v_par_seconds and v_stars > 2 then
    v_stars := 2;
  end if;

  -- Reject solves below minimum plausible time and consume the run
  if v_elapsed_seconds < v_min_seconds then
    update public.puzzle_runs
       set used_at = now(),
           stars = v_stars,
           coins_awarded = 0
     where id = v_run_uuid;

    return jsonb_build_object(
      'ok', false,
      'coinsAwarded', 0,
      'implausibleSolve', true,
      'rejectedReason', 'implausible_time',
      'gridSize', v_grid_size,
      'elapsedSeconds', v_elapsed_seconds,
      'minSeconds', v_min_seconds,
      'newBalance', v_balance
    );
  end if;

  -- Preserve existing coin reward table (3x3: 15, 4x4: 30, 5x5: 60; +20 3★, +10 2★)
  v_base := case v_grid_size when 3 then 15 when 4 then 30 when 5 then 60 else 15 end;
  v_bonus := case when v_stars >= 3 then 20 when v_stars = 2 then 10 else 0 end;
  v_full_reward := v_base + v_bonus;

  -- Enforce 150 coins/day cap and 5-win full / 50% scaling in Africa/Lagos day
  v_lagos_day := (now() at time zone 'Africa/Lagos')::date;
  v_lagos_day_start := (v_lagos_day::timestamp at time zone 'Africa/Lagos');
  v_lagos_day_end := ((v_lagos_day + 1)::timestamp at time zone 'Africa/Lagos');

  select coalesce(sum(delta), 0)::integer, count(*)::integer
    into v_coins_today, v_wins_today
    from public.coin_transactions
   where user_id = v_uid
     and tx_type = 'puzzle_win'
     and delta > 0
     and created_at >= v_lagos_day_start
     and created_at < v_lagos_day_end;

  v_remaining := greatest(0, 150 - v_coins_today);

  if v_remaining <= 0 then
    update public.puzzle_runs
       set used_at = now(),
           stars = v_stars,
           coins_awarded = 0
     where id = v_run_uuid;

    return jsonb_build_object(
      'ok', true,
      'coinsAwarded', 0,
      'scaleApplied', 'capped',
      'dailyCapReached', true,
      'wasAlreadyAtCap', true,
      'coinsToday', v_coins_today,
      'winsToday', v_wins_today,
      'gridSize', v_grid_size,
      'elapsedSeconds', v_elapsed_seconds,
      'newBalance', v_balance
    );
  end if;

  v_is_full := (v_wins_today < 5);
  v_scaled := case when v_is_full then v_full_reward else floor(v_full_reward * 0.5)::integer end;
  v_awarded := least(v_remaining, greatest(0, v_scaled));

  update public.puzzle_runs
     set used_at = now(),
         stars = v_stars,
         coins_awarded = v_awarded
   where id = v_run_uuid;

  v_new_balance := v_balance;
  if v_awarded > 0 then
    update public.profiles
       set coins = coins + v_awarded,
           updated_at = now()
     where id = v_uid
    returning coins into v_new_balance;

    insert into public.coin_transactions (user_id, delta, balance_after, tx_type, reference_id)
    values (v_uid, v_awarded, v_new_balance, 'puzzle_win', v_run_uuid::text);
  end if;

  return jsonb_build_object(
    'ok', true,
    'coinsAwarded', v_awarded,
    'scaleApplied', case when v_is_full then 'full' else 'half' end,
    'dailyCapReached', (v_coins_today + v_awarded) >= 150,
    'wasAlreadyAtCap', false,
    'coinsToday', v_coins_today + v_awarded,
    'winsToday', v_wins_today + 1,
    'gridSize', v_grid_size,
    'elapsedSeconds', v_elapsed_seconds,
    'newBalance', v_new_balance
  );
end;
$$;

revoke all on function public.grant_puzzle_win_reward(integer, integer, text) from public, anon;
grant execute on function public.grant_puzzle_win_reward(integer, integer, text) to authenticated, service_role;

-- =============================================================================
-- F2. REVOKE DIRECT CLIENT EXECUTE ON IAP & REWARDED AD COIN RPCs
--     (Must only be invoked by a service_role Edge Function after verification)
-- =============================================================================

revoke all on function public.credit_iap_coin_pack(text, text) from public, anon, authenticated;
grant execute on function public.credit_iap_coin_pack(text, text) to service_role;

revoke all on function public.grant_rewarded_ad_coins(text) from public, anon, authenticated;
grant execute on function public.grant_rewarded_ad_coins(text) to service_role;

-- =============================================================================
-- F3. REPORT SYSTEM HARDENING
--     - Drop legacy 3-arg `submit_puzzle_report` overload
--     - Revoke anon EXECUTE on 4-arg `submit_puzzle_report`
--     - Remove direct INSERT policy & privilege on `public.puzzle_flags`
--     - Require `auth.uid()`, dedupe by user (device ID is secondary metadata only)
--     - Auto-hide ONLY when >= 3 distinct accounts aged >= 24h report a puzzle
--     - Single copyright reports enqueue for moderators & NEVER auto-zero coin_price
-- =============================================================================

drop function if exists public.submit_puzzle_report(uuid, text, text);

drop policy if exists "Authenticated users can flag puzzles" on public.puzzle_flags;
revoke insert on public.puzzle_flags from public, anon, authenticated;

create unique index if not exists uq_puzzle_flags_puzzle_reporter
  on public.puzzle_flags (puzzle_id, reporter_id)
  where reporter_id is not null;

create or replace function public.handle_puzzle_flag_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_puzzle public.puzzles;
  v_distinct_reporters integer := 0;
  v_mature_reporters integer := 0;
  v_source text := 'user_report';
begin
  -- Count distinct authenticated reporting accounts (NOT client device IDs alone)
  select count(distinct pf.reporter_id)::integer
    into v_distinct_reporters
    from public.puzzle_flags pf
   where pf.puzzle_id = new.puzzle_id
     and pf.reporter_id is not null;

  -- Count distinct reporting accounts that are at least 24 hours old
  select count(distinct pf.reporter_id)::integer
    into v_mature_reporters
    from public.puzzle_flags pf
    join public.profiles p on p.id = pf.reporter_id
    left join auth.users u on u.id = pf.reporter_id
   where pf.puzzle_id = new.puzzle_id
     and pf.reporter_id is not null
     and p.created_at <= now() - interval '24 hours'
     and (u.id is null or u.created_at <= now() - interval '24 hours');

  -- Update flag count only; NEVER auto-zero coin_price or auto-lock copyright on single reports
  update public.puzzles
     set flag_count = greatest(flag_count, v_distinct_reporters)
   where id = new.puzzle_id
  returning * into v_puzzle;

  if not found then
    return new;
  end if;

  -- Auto-hide community puzzles ONLY when >= 3 distinct accounts aged >= 24h report them
  if v_mature_reporters >= 3 and coalesce(v_puzzle.source, 'community') <> 'admin' then
    v_source := 'auto_quarantine';
    update public.puzzles
       set moderation_status = 'flagged',
           moderation_reason = coalesce(
             moderation_reason,
             'Hidden after reaching 3 reports from established accounts pending review'
           )
     where id = new.puzzle_id
       and moderation_status = 'approved';
  end if;

  -- Route every report (including single copyright reports) into the moderator review queue
  if exists (
    select 1 from public.moderation_review_queue
     where puzzle_id = v_puzzle.id and status = 'pending'
  ) then
    update public.moderation_review_queue
       set source = case when v_source = 'auto_quarantine' then 'auto_quarantine' else source end,
           report_reasons = case
             when new.reason = any(report_reasons) then report_reasons
             else array_append(report_reasons, new.reason)
           end,
           report_count = v_distinct_reporters,
           updated_at = now()
     where puzzle_id = v_puzzle.id
       and status = 'pending';
  else
    insert into public.moderation_review_queue (
      puzzle_id,
      source,
      image_url,
      title,
      creator_id,
      creator_name,
      scores,
      report_reasons,
      report_count,
      proposed_content_label,
      status
    )
    values (
      v_puzzle.id,
      v_source,
      v_puzzle.image_url,
      v_puzzle.title,
      v_puzzle.author_id,
      v_puzzle.author_name,
      coalesce(v_puzzle.moderation_scores, '{}'::jsonb),
      array[new.reason],
      v_distinct_reporters,
      v_puzzle.content_label,
      'pending'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_puzzle_flag_insert on public.puzzle_flags;
create trigger trg_puzzle_flag_insert
  after insert on public.puzzle_flags
  for each row execute function public.handle_puzzle_flag_insert();

create or replace function public.submit_puzzle_report(
  p_puzzle_id uuid,
  p_reason text,
  p_details text default null,
  p_device_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_device text := left(coalesce(nullif(trim(coalesce(p_device_id, '')), ''), ''), 128);
  v_clean_reason text := lower(trim(coalesce(p_reason, 'other')));
  v_note text := left(nullif(trim(coalesce(p_details, '')), ''), 200);
  v_user_daily_count integer := 0;
  v_device_daily_count integer := 0;
  v_puzzle public.puzzles;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if v_clean_reason not in ('copyright', 'inappropriate', 'spam', 'other', 'nsfw', 'violence', 'hate') then
    return jsonb_build_object('ok', false, 'error', 'Invalid report reason');
  end if;

  if not exists (
    select 1 from public.puzzles where id = p_puzzle_id and deleted_at is null
  ) then
    return jsonb_build_object('ok', false, 'error', 'Puzzle not found');
  end if;

  perform public.ensure_user_profile();

  -- Rate limit primarily by authenticated user (10 reports / rolling 24h)
  select count(*)::integer into v_user_daily_count
    from public.puzzle_flags
   where reporter_id = v_uid
     and created_at >= now() - interval '24 hours';

  if v_user_daily_count >= 10 then
    return jsonb_build_object(
      'ok', false,
      'rateLimited', true,
      'error', 'Daily report limit reached (10 per day). Please try again tomorrow.'
    );
  end if;

  -- Optional secondary device throttle (cannot weaken user throttle)
  if v_device <> '' then
    select count(*)::integer into v_device_daily_count
      from public.puzzle_flags
     where reporter_device_id = v_device
       and created_at >= now() - interval '24 hours';

    if v_device_daily_count >= 10 then
      return jsonb_build_object(
        'ok', false,
        'rateLimited', true,
        'error', 'Daily report limit reached (10 per day). Please try again tomorrow.'
      );
    end if;
  end if;

  -- Deduplicate strictly by authenticated user (changing device ID never bypasses this)
  if exists (
    select 1 from public.puzzle_flags
     where puzzle_id = p_puzzle_id
       and (
         reporter_id = v_uid
         or (v_device <> '' and reporter_device_id = v_device)
       )
  ) then
    return jsonb_build_object(
      'ok', false,
      'duplicate', true,
      'error', 'You have already reported this puzzle.'
    );
  end if;

  begin
    insert into public.puzzle_flags (puzzle_id, reporter_id, reporter_device_id, reason, details)
    values (p_puzzle_id, v_uid, v_device, v_clean_reason, v_note);
  exception when unique_violation then
    return jsonb_build_object(
      'ok', false,
      'duplicate', true,
      'error', 'You have already reported this puzzle.'
    );
  end;

  select * into v_puzzle from public.puzzles where id = p_puzzle_id;

  return jsonb_build_object(
    'ok', true,
    'flagCount', coalesce(v_puzzle.flag_count, 1),
    'quarantined', (v_puzzle.moderation_status = 'flagged'),
    'copyrightFlagged', coalesce(v_puzzle.copyright_flagged, false)
  );
end;
$$;

revoke all on function public.submit_puzzle_report(uuid, text, text, text) from public, anon;
grant execute on function public.submit_puzzle_report(uuid, text, text, text) to authenticated, service_role;

-- =============================================================================
-- F5. SET `search_path = public` ON ALL REMAINING 001–006 SECURITY DEFINER FUNCS
-- =============================================================================

alter function public.ensure_user_profile(text) set search_path = public;
alter function public.purchase_marketplace_puzzle(uuid) set search_path = public;
alter function public.spend_coins(integer, text, text) set search_path = public;
alter function public.claim_daily_login_reward() set search_path = public;
alter function public.grant_rewarded_ad_coins(text) set search_path = public;
alter function public.unlock_shop_upgrade(text) set search_path = public;
alter function public.credit_iap_coin_pack(text, text) set search_path = public;
alter function public.check_upload_rate_limit(text) set search_path = public;
alter function public.handle_puzzle_flag_insert() set search_path = public;
alter function public.grant_puzzle_win_reward(integer, integer, text) set search_path = public;
alter function public.submit_puzzle_report(uuid, text, text, text) set search_path = public;

-- =============================================================================
-- F8. RESTRICT `public.profiles` SELECT + PUBLIC `(id, display_name)` VIEW/RPC
-- =============================================================================

drop policy if exists "Profiles are viewable by everyone" on public.profiles;
drop policy if exists "Users and admins can view profiles" on public.profiles;

create policy "Users and admins can view profiles"
  on public.profiles for select
  to authenticated
  using (auth.uid() = id or public.is_admin(auth.uid()));

revoke select on public.profiles from anon;
grant select on public.profiles to authenticated;

-- Public-safe view exposing ONLY id and display_name (never email, coins, bans, or warnings)
create or replace view public.public_profiles as
select
  p.id,
  p.username as display_name
from public.profiles p
where p.deleted_at is null;

revoke all on public.public_profiles from public;
grant select on public.public_profiles to anon, authenticated, service_role;

-- Public-safe RPC alternative for batch/single creator display name lookups
create or replace function public.get_public_profiles(p_ids uuid[] default null)
returns table (
  id uuid,
  display_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.username as display_name
    from public.profiles p
   where p.deleted_at is null
     and (p_ids is null or p.id = any(p_ids))
   limit 200;
$$;

revoke all on function public.get_public_profiles(uuid[]) from public;
grant execute on function public.get_public_profiles(uuid[]) to anon, authenticated, service_role;
