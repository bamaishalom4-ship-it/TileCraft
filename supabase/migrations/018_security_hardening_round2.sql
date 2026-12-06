-- =============================================================================
-- TileCraft Migration 018: Security Hardening Round 2 (F6, F9, F10, F11)
-- =============================================================================
-- Covers ONLY Round 2 audit findings F6, F9, F10, and F11 (F7 is in online-duel,
-- F15 is in PrivacyPolicyScreen + inject-pwa-head):
--   F6:  Daily Puzzle server-derived grid size (`_resolve_daily_puzzle_for_date`),
--        `public.daily_attempts` + `public.start_daily_attempt()` server start
--        timestamp, authoritative server elapsed time & minimum-time enforcement,
--        and atomic idempotent daily base + streak bonus coin crediting in
--        `public.coin_transactions`.
--   F9:  `BEFORE INSERT` trigger on `public.analytics_events` forcing
--        `created_at = now()`, strictly allowlisting event names, prop keys,
--        scalar value types, and string lengths (<= 64 chars) + burst throttle;
--        rate limit on `public.feedback_submissions` (5/24h per device/user);
--        180-day `purge_old_analytics_events()` scheduling (if pg_cron enabled).
--   F10: Require Supabase TOTP MFA (`aal2`) on `_assert_admin()`, `_assert_owner()`,
--        and admin RLS policies while keeping `get_my_admin_role()` callable at
--        `aal1` so `/admin` can present enrollment/verification ONLY to admins.
--   F11: Restrict `sponsor-assets` Storage bucket to `image/png`, `image/jpeg`,
--        and `image/webp` (removing SVG uploads).
--
-- OWNER MFA RECOVERY (never lock yourself out — see ADMIN_MFA_RECOVERY.md):
--   1) Save your TOTP secret key in your password manager during enrollment.
--   2) If your authenticator device is lost, open Supabase Dashboard ->
--      Authentication -> Users -> select your owner account -> remove the MFA
--      factor (or run in SQL Editor:
--      `DELETE FROM auth.mfa_factors WHERE user_id = '<owner-uuid>';`),
--      then sign into `/admin` to enroll a fresh authenticator.
--
-- Safe & idempotent to re-run. Do NOT deploy to production until approved.
-- =============================================================================

-- =============================================================================
-- F10. ADMIN TOTP MFA (`aal2`) HELPERS & ASSERTIONS
--      (Defined first so new tables in F6 can reference `is_verified_admin`)
-- =============================================================================

create or replace function public.is_aal2()
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

create or replace function public.is_verified_admin(p_uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin(coalesce(p_uid, auth.uid())) and public.is_aal2();
$$;

grant execute on function public.is_aal2() to authenticated, service_role;
revoke execute on function public.is_aal2() from public, anon;
grant execute on function public.is_verified_admin(uuid) to authenticated, service_role;
revoke execute on function public.is_verified_admin(uuid) from public, anon;

-- Keep `get_my_admin_role()` callable at aal1 so `/admin` can distinguish
-- non-admins ("Not found") from admins needing TOTP enrollment/verification.
create or replace function public.get_my_admin_role()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.admins;
  v_aal text := coalesce(auth.jwt() ->> 'aal', 'aal1');
begin
  if v_uid is null then
    return jsonb_build_object('isAdmin', false, 'role', null, 'aal', null, 'mfaVerified', false);
  end if;

  select * into v_row
    from public.admins
   where user_id = v_uid;

  if not found then
    return jsonb_build_object('isAdmin', false, 'role', null, 'aal', v_aal, 'mfaVerified', false);
  end if;

  return jsonb_build_object(
    'isAdmin', true,
    'role', v_row.role,
    'userId', v_row.user_id,
    'createdAt', v_row.created_at,
    'aal', v_aal,
    'mfaVerified', (v_aal = 'aal2')
  );
end;
$$;

-- Enforce BOTH admin role AND aal2 on every admin/owner RPC
create or replace function public._assert_admin()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_admin(v_uid) then
    raise exception 'Forbidden: admin access required' using errcode = '42501';
  end if;
  if not public.is_aal2() then
    raise exception 'Forbidden: MFA verification (aal2) required for admin actions' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

create or replace function public._assert_owner()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_owner(v_uid) then
    raise exception 'Forbidden: owner access required' using errcode = '42501';
  end if;
  if not public.is_aal2() then
    raise exception 'Forbidden: MFA verification (aal2) required for owner actions' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

revoke all on function public._assert_admin() from public, anon, authenticated;
revoke all on function public._assert_owner() from public, anon, authenticated;

-- Tighten admin-branch RLS policies across sensitive tables to require aal2
drop policy if exists "Admins can view admins roster" on public.admins;
create policy "Admins can view admins roster"
  on public.admins for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Owners can insert admins" on public.admins;
create policy "Owners can insert admins"
  on public.admins for insert
  to authenticated
  with check (public.is_owner(auth.uid()) and public.is_aal2());

drop policy if exists "Owners can update admins" on public.admins;
create policy "Owners can update admins"
  on public.admins for update
  to authenticated
  using (public.is_owner(auth.uid()) and public.is_aal2())
  with check (public.is_owner(auth.uid()) and public.is_aal2());

drop policy if exists "Owners can delete non-self moderators" on public.admins;
create policy "Owners can delete non-self moderators"
  on public.admins for delete
  to authenticated
  using (
    public.is_owner(auth.uid())
    and public.is_aal2()
    and user_id <> auth.uid()
    and role = 'moderator'
  );

drop policy if exists "Admins can view audit log" on public.audit_log;
create policy "Admins can view audit log"
  on public.audit_log for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Users and admins can view profiles" on public.profiles;
create policy "Users and admins can view profiles"
  on public.profiles for select
  to authenticated
  using (auth.uid() = id or public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view all puzzle flags" on public.puzzle_flags;
create policy "Admins can view all puzzle flags"
  on public.puzzle_flags for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view moderation review queue" on public.moderation_review_queue;
create policy "Admins can view moderation review queue"
  on public.moderation_review_queue for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view player warnings" on public.player_warnings;
create policy "Admins can view player warnings"
  on public.player_warnings for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view all coin transactions" on public.coin_transactions;
create policy "Admins can view all coin transactions"
  on public.coin_transactions for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view all duel sessions" on public.online_duel_sessions;
create policy "Admins can view all duel sessions"
  on public.online_duel_sessions for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view all duel races" on public.online_duel_races;
create policy "Admins can view all duel races"
  on public.online_duel_races for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view all duel reports" on public.online_duel_reports;
create policy "Admins can view all duel reports"
  on public.online_duel_reports for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view all duel history" on public.online_duel_history;
create policy "Admins can view all duel history"
  on public.online_duel_history for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view all sponsors" on public.sponsors;
create policy "Admins can view all sponsors"
  on public.sponsors for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view all announcements" on public.announcements;
create policy "Admins can view all announcements"
  on public.announcements for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can view analytics events" on public.analytics_events;
create policy "Admins can view analytics events"
  on public.analytics_events for select
  to authenticated
  using (public.is_verified_admin(auth.uid()));

drop policy if exists "Admins can manage daily puzzles" on public.daily_puzzles;
create policy "Admins can manage daily puzzles"
  on public.daily_puzzles for all
  to authenticated
  using (public.is_verified_admin(auth.uid()))
  with check (public.is_verified_admin(auth.uid()));

drop policy if exists "Users and admins can view own puzzle runs" on public.puzzle_runs;
create policy "Users and admins can view own puzzle runs"
  on public.puzzle_runs for select
  to authenticated
  using (auth.uid() = user_id or public.is_verified_admin(auth.uid()));

-- =============================================================================
-- F6. DAILY PUZZLE SERVER-DERIVED GRID SIZE, START ATTEMPT & ATOMIC COIN CREDIT
-- =============================================================================

create table if not exists public.daily_attempts (
  daily_date date not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  grid_size integer not null check (grid_size in (3, 4, 5)),
  started_at timestamptz not null default now(),
  completed_at timestamptz null,
  primary key (daily_date, user_id)
);

create index if not exists idx_daily_attempts_user_date
  on public.daily_attempts (user_id, daily_date desc);

alter table public.daily_attempts enable row level security;

drop policy if exists "Users and verified admins can view own daily attempts" on public.daily_attempts;
create policy "Users and verified admins can view own daily attempts"
  on public.daily_attempts for select
  to authenticated
  using (auth.uid() = user_id or public.is_verified_admin(auth.uid()));

revoke all on public.daily_attempts from public, anon, authenticated;
grant select on public.daily_attempts to authenticated;
grant all on public.daily_attempts to service_role;

-- Records an authoritative server start time for today's Africa/Lagos Daily Puzzle.
-- First start of the day is preserved (`ON CONFLICT DO NOTHING`) so reloading
-- cannot shorten or manipulate server-measured solve duration.
create or replace function public.start_daily_attempt()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_resolved jsonb;
  v_grid_size integer;
  v_attempt public.daily_attempts%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  perform public.ensure_user_profile();

  v_resolved := public._resolve_daily_puzzle_for_date(v_today);
  v_grid_size := coalesce((v_resolved ->> 'gridSize')::integer, 3);
  if v_grid_size not in (3, 4, 5) then
    v_grid_size := 3;
  end if;

  insert into public.daily_attempts (daily_date, user_id, grid_size, started_at)
  values (v_today, v_uid, v_grid_size, now())
  on conflict (daily_date, user_id) do nothing;

  select * into v_attempt
    from public.daily_attempts
   where daily_date = v_today
     and user_id = v_uid;

  return jsonb_build_object(
    'ok', true,
    'date', to_char(v_today, 'YYYY-MM-DD'),
    'gridSize', v_attempt.grid_size,
    'startedAt', v_attempt.started_at
  );
end;
$$;

revoke all on function public.start_daily_attempt() from public, anon;
grant execute on function public.start_daily_attempt() to authenticated, service_role;

-- Hardened Daily Puzzle completion:
--  - Derives grid size strictly from `_resolve_daily_puzzle_for_date(v_today)`
--    and rejects mismatched client `p_grid_size`.
--  - Requires an existing server `daily_attempts` record and computes elapsed
--    time strictly from `now() - started_at` (rejects below 8s / 20s / 45s).
--  - Credits daily base reward + streak bonus atomically in `coin_transactions`
--    (idempotent per user & Lagos day, obeying the 150/day cap & 5-win scaling).
create or replace function public.submit_daily_completion(
  p_grid_size integer,
  p_elapsed_seconds integer,
  p_moves integer,
  p_stars integer,
  p_nickname text default 'Player'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_today_text text := to_char(v_today, 'YYYY-MM-DD');
  v_resolved jsonb;
  v_grid_size integer;
  v_attempt public.daily_attempts%rowtype;
  v_elapsed_seconds integer;
  v_min_sec integer;
  v_min_moves integer;
  v_par_sec integer;
  v_stars integer;
  v_clean_nick text;
  v_existing public.daily_completions%rowtype;
  v_streak public.daily_streaks%rowtype;
  v_next_streak integer := 1;
  v_next_best integer := 1;
  v_used_save boolean := false;
  v_next_save_date date := null;
  v_save_available boolean := true;
  v_raw_bonus_coins integer := 10;
  v_base_coins integer := 0;
  v_base_awarded integer := 0;
  v_bonus_awarded integer := 0;
  v_total_awarded integer := 0;
  v_lagos_day_start timestamptz;
  v_lagos_day_end timestamptz;
  v_coins_today integer := 0;
  v_wins_today integer := 0;
  v_remaining integer := 0;
  v_scaled_base integer := 0;
  v_balance integer := 0;
  v_new_balance integer := 0;
  v_rank integer := 1;
  v_base_ref text;
  v_streak_ref text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  perform public.ensure_user_profile();

  -- Derive today's authoritative grid size from the server schedule/fallback resolver
  v_resolved := public._resolve_daily_puzzle_for_date(v_today);
  v_grid_size := coalesce((v_resolved ->> 'gridSize')::integer, 3);
  if v_grid_size not in (3, 4, 5) then
    v_grid_size := 3;
  end if;

  if p_grid_size is not null and p_grid_size <> v_grid_size then
    return jsonb_build_object(
      'ok', false,
      'rejectedReason', 'grid_size_mismatch',
      'expectedGridSize', v_grid_size,
      'message', 'Submitted grid size does not match today''s Daily Puzzle.'
    );
  end if;

  -- Lock profile row for atomic wallet & cap evaluation
  select coins into v_balance
    from public.profiles
   where id = v_uid
   for update;

  -- Idempotent replay check: return existing scored completion with 0 extra coins
  select *
    into v_existing
    from public.daily_completions
   where daily_date = v_today
     and user_id = v_uid;

  if found then
    select * into v_streak from public.daily_streaks where user_id = v_uid;
    select count(*)::integer + 1
      into v_rank
      from public.daily_completions other
     where other.daily_date = v_today
       and (
         other.elapsed_seconds < v_existing.elapsed_seconds
         or (other.elapsed_seconds = v_existing.elapsed_seconds and other.moves < v_existing.moves)
         or (
           other.elapsed_seconds = v_existing.elapsed_seconds
           and other.moves = v_existing.moves
           and other.completed_at < v_existing.completed_at
         )
       );

    return jsonb_build_object(
      'ok', true,
      'alreadyCompleted', true,
      'baseCoinsAwarded', 0,
      'streakBonusCoins', 0,
      'totalCoinsAwarded', 0,
      'newBalance', v_balance,
      'usedStreakSave', v_existing.used_streak_save,
      'rank', v_rank,
      'completion', jsonb_build_object(
        'date', to_char(v_existing.daily_date, 'YYYY-MM-DD'),
        'gridSize', v_existing.grid_size,
        'elapsedSeconds', v_existing.elapsed_seconds,
        'moves', v_existing.moves,
        'stars', v_existing.stars,
        'rank', v_rank,
        'usedStreakSave', v_existing.used_streak_save,
        'completedAt', v_existing.completed_at
      ),
      'streak', jsonb_build_object(
        'currentStreak', coalesce(v_streak.current_streak, 1),
        'bestStreak', coalesce(v_streak.best_streak, 1),
        'lastCompletedDate', v_today_text,
        'lastStreakSaveDate', case when v_streak.last_streak_save_date is not null then to_char(v_streak.last_streak_save_date, 'YYYY-MM-DD') else null end,
        'streakSaveAvailable', v_streak.last_streak_save_date is null or (v_today - v_streak.last_streak_save_date) >= 7
      )
    );
  end if;

  -- Require a server-started daily attempt and compute authoritative elapsed time
  select *
    into v_attempt
    from public.daily_attempts
   where daily_date = v_today
     and user_id = v_uid
   for update;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'rejectedReason', 'missing_attempt',
      'message', 'Daily puzzle attempt was not started on the server.'
    );
  end if;

  v_elapsed_seconds := greatest(0, floor(extract(epoch from (now() - v_attempt.started_at)))::integer);
  v_min_sec := case v_grid_size when 3 then 8 when 4 then 20 else 45 end;
  v_min_moves := case v_grid_size when 3 then 6 when 4 then 15 else 30 end;
  v_par_sec := case v_grid_size when 3 then 60 when 4 then 180 else 360 end;

  if v_elapsed_seconds < v_min_sec or coalesce(p_moves, 0) < v_min_moves then
    return jsonb_build_object(
      'ok', false,
      'rejectedReason', 'implausible_time',
      'elapsedSeconds', v_elapsed_seconds,
      'minSeconds', v_min_sec,
      'message', 'Solve time or move count is below minimum fair-play threshold.'
    );
  end if;

  v_stars := greatest(1, least(3, coalesce(p_stars, 1)));
  if v_elapsed_seconds > v_par_sec and v_stars > 2 then
    v_stars := 2;
  end if;

  select *
    into v_streak
    from public.daily_streaks
   where user_id = v_uid
   for update;

  if found then
    v_next_save_date := v_streak.last_streak_save_date;
    v_save_available :=
      v_streak.last_streak_save_date is null
      or (v_today - v_streak.last_streak_save_date) >= 7;

    if v_streak.last_completed_date = v_today - 1 then
      v_next_streak := v_streak.current_streak + 1;
    elsif v_streak.last_completed_date = v_today - 2 and v_save_available and v_streak.current_streak > 0 then
      v_next_streak := v_streak.current_streak + 1;
      v_used_save := true;
      v_next_save_date := v_today;
    else
      v_next_streak := 1;
    end if;
    v_next_best := greatest(v_streak.best_streak, v_next_streak);
  else
    v_next_streak := 1;
    v_next_best := 1;
  end if;

  v_clean_nick := left(regexp_replace(coalesce(nullif(trim(p_nickname), ''), 'Player'), '[^a-zA-Z0-9 _.-]', '', 'g'), 24);
  if char_length(trim(v_clean_nick)) = 0 then
    v_clean_nick := 'Player';
  end if;

  insert into public.daily_completions (
    daily_date, user_id, nickname, grid_size, elapsed_seconds, moves, stars, streak_after, used_streak_save
  ) values (
    v_today, v_uid, v_clean_nick, v_grid_size, v_elapsed_seconds, p_moves, v_stars, v_next_streak, v_used_save
  );

  update public.daily_attempts
     set completed_at = now()
   where daily_date = v_today
     and user_id = v_uid;

  insert into public.daily_streaks (
    user_id, current_streak, best_streak, last_completed_date, last_streak_save_date, updated_at
  ) values (
    v_uid, v_next_streak, v_next_best, v_today, v_next_save_date, now()
  )
  on conflict (user_id) do update set
    current_streak = excluded.current_streak,
    best_streak = excluded.best_streak,
    last_completed_date = excluded.last_completed_date,
    last_streak_save_date = excluded.last_streak_save_date,
    updated_at = now();

  -- Compute daily base + streak bonus coins under existing 150/day Africa/Lagos cap & 5-win scaling
  v_base_coins := (case v_grid_size when 3 then 15 when 4 then 30 else 60 end)
    + (case when v_stars >= 3 then 20 when v_stars = 2 then 10 else 0 end);
  v_raw_bonus_coins := least(50, v_next_streak * 10);

  v_lagos_day_start := (v_today::timestamp at time zone 'Africa/Lagos');
  v_lagos_day_end := ((v_today + 1)::timestamp at time zone 'Africa/Lagos');

  select
    coalesce(sum(delta), 0)::integer,
    count(*) filter (where tx_type = 'puzzle_win')::integer
    into v_coins_today, v_wins_today
    from public.coin_transactions
   where user_id = v_uid
     and delta > 0
     and created_at >= v_lagos_day_start
     and created_at < v_lagos_day_end
     and (
       tx_type = 'puzzle_win'
       or (tx_type = 'daily_reward' and reference_id like 'daily_streak:%')
     );

  v_remaining := greatest(0, 150 - v_coins_today);
  v_scaled_base := case when v_wins_today < 5 then v_base_coins else floor(v_base_coins * 0.5)::integer end;
  v_base_awarded := least(v_remaining, greatest(0, v_scaled_base));
  v_bonus_awarded := least(greatest(0, v_remaining - v_base_awarded), v_raw_bonus_coins);
  v_total_awarded := v_base_awarded + v_bonus_awarded;

  v_base_ref := 'daily:' || v_today_text;
  v_streak_ref := 'daily_streak:' || v_today_text;
  v_new_balance := v_balance;

  -- Idempotent atomic credit for base daily reward
  if v_base_awarded > 0 and not exists (
    select 1 from public.coin_transactions
     where user_id = v_uid and tx_type = 'puzzle_win' and reference_id = v_base_ref
  ) then
    update public.profiles
       set coins = coins + v_base_awarded,
           updated_at = now()
     where id = v_uid
    returning coins into v_new_balance;

    insert into public.coin_transactions (user_id, delta, balance_after, tx_type, reference_id)
    values (v_uid, v_base_awarded, v_new_balance, 'puzzle_win', v_base_ref);
  else
    v_base_awarded := 0;
  end if;

  -- Idempotent atomic credit for daily streak bonus
  if v_bonus_awarded > 0 and not exists (
    select 1 from public.coin_transactions
     where user_id = v_uid and tx_type = 'daily_reward' and reference_id = v_streak_ref
  ) then
    update public.profiles
       set coins = coins + v_bonus_awarded,
           updated_at = now()
     where id = v_uid
    returning coins into v_new_balance;

    insert into public.coin_transactions (user_id, delta, balance_after, tx_type, reference_id)
    values (v_uid, v_bonus_awarded, v_new_balance, 'daily_reward', v_streak_ref);
  else
    v_bonus_awarded := 0;
  end if;

  v_total_awarded := v_base_awarded + v_bonus_awarded;

  select count(*)::integer + 1
    into v_rank
    from public.daily_completions other
   where other.daily_date = v_today
     and (
       other.elapsed_seconds < v_elapsed_seconds
       or (other.elapsed_seconds = v_elapsed_seconds and other.moves < p_moves)
       or (
         other.elapsed_seconds = v_elapsed_seconds
         and other.moves = p_moves
         and other.user_id <> v_uid
         and other.completed_at < now()
       )
     );

  return jsonb_build_object(
    'ok', true,
    'alreadyCompleted', false,
    'baseCoinsAwarded', v_base_awarded,
    'streakBonusCoins', v_bonus_awarded,
    'totalCoinsAwarded', v_total_awarded,
    'newBalance', v_new_balance,
    'dailyCapReached', (v_coins_today + v_total_awarded) >= 150,
    'wasAlreadyAtCap', (v_remaining <= 0),
    'coinsToday', v_coins_today + v_total_awarded,
    'winsToday', v_wins_today + (case when v_base_awarded > 0 then 1 else 0 end),
    'usedStreakSave', v_used_save,
    'rank', v_rank,
    'completion', jsonb_build_object(
      'date', v_today_text,
      'gridSize', v_grid_size,
      'elapsedSeconds', v_elapsed_seconds,
      'moves', p_moves,
      'stars', v_stars,
      'rank', v_rank,
      'usedStreakSave', v_used_save,
      'completedAt', now()
    ),
    'streak', jsonb_build_object(
      'currentStreak', v_next_streak,
      'bestStreak', v_next_best,
      'lastCompletedDate', v_today_text,
      'lastStreakSaveDate', case when v_next_save_date is not null then to_char(v_next_save_date, 'YYYY-MM-DD') else null end,
      'streakSaveAvailable', v_next_save_date is null or (v_today - v_next_save_date) >= 7
    )
  );
end;
$$;

grant execute on function public.submit_daily_completion(integer, integer, integer, integer, text) to authenticated, service_role;
revoke execute on function public.submit_daily_completion(integer, integer, integer, integer, text) from public, anon;

-- =============================================================================
-- F9. ANALYTICS INTEGRITY TRIGGER, FEEDBACK RATE LIMIT & 180-DAY PURGE SCHEDULE
-- =============================================================================

create or replace function public.enforce_analytics_event_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowed_keys text[];
  v_key text;
  v_val jsonb;
  v_recent_count integer := 0;
begin
  -- Always force authoritative server timestamp (never trust caller created_at)
  new.created_at := now();

  -- Validate identifier formats
  if new.device_id is null or new.device_id !~ '^[A-Za-z0-9_-]{8,128}$' then
    raise exception 'Invalid analytics device_id format' using errcode = '23514';
  end if;
  if new.session_id is null or new.session_id !~ '^[A-Za-z0-9_-]{8,128}$' then
    raise exception 'Invalid analytics session_id format' using errcode = '23514';
  end if;

  -- Strict event name & per-event property key allowlist (matches analyticsSanitizer.ts)
  case new.name
    when 'app_open' then
      v_allowed_keys := array['first_open', 'install_mode'];
    when 'puzzle_start' then
      v_allowed_keys := array['size', 'source'];
    when 'puzzle_complete' then
      v_allowed_keys := array['size', 'source', 'seconds', 'moves', 'coins_awarded'];
    when 'puzzle_abandon' then
      v_allowed_keys := array['size', 'source', 'seconds'];
    when 'duel_finished' then
      v_allowed_keys := array['winner'];
    when 'coins_earned', 'coins_spent' then
      v_allowed_keys := array['reason'];
    when 'sponsor_impression', 'sponsor_click' then
      v_allowed_keys := array['sponsor_id', 'placement'];
    when 'share_clicked' then
      v_allowed_keys := array['type'];
    when 'photo_publish_started',
         'photo_published',
         'photo_reported',
         'duel_created',
         'duel_joined',
         'duel_abandoned',
         'install_prompt_shown',
         'install_completed' then
      v_allowed_keys := array[]::text[];
    else
      raise exception 'Disallowed analytics event name: %', coalesce(new.name, '<null>') using errcode = '23514';
  end case;

  if new.props is null then
    new.props := '{}'::jsonb;
  end if;

  if jsonb_typeof(new.props) <> 'object' then
    raise exception 'analytics_events.props must be a JSON object' using errcode = '23514';
  end if;

  for v_key, v_val in select key, value from jsonb_each(new.props) loop
    if not (v_key = any(v_allowed_keys)) then
      raise exception 'Disallowed analytics prop key "%" for event "%"', v_key, new.name using errcode = '23514';
    end if;

    if jsonb_typeof(v_val) in ('object', 'array') then
      raise exception 'Nested JSON values are not allowed in analytics_events.props' using errcode = '23514';
    end if;

    if jsonb_typeof(v_val) = 'string' and char_length(v_val #>> '{}') > 64 then
      raise exception 'Analytics string prop "%" exceeds 64-character limit', v_key using errcode = '23514';
    end if;
  end loop;

  -- Burst throttle: max 120 analytics events per device per rolling minute
  select count(*)::integer
    into v_recent_count
    from public.analytics_events
   where device_id = new.device_id
     and created_at >= now() - interval '1 minute';

  if v_recent_count >= 120 then
    raise exception 'Analytics rate limit exceeded for device' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_analytics_events_sanitize on public.analytics_events;
create trigger trg_analytics_events_sanitize
  before insert on public.analytics_events
  for each row execute function public.enforce_analytics_event_integrity();

-- Feedback submission rate limit: max 5 per device (and per user) per rolling 24h
create index if not exists idx_feedback_submissions_device_created
  on public.feedback_submissions (device_id, created_at desc)
  where device_id <> '';

create index if not exists idx_feedback_submissions_user_created
  on public.feedback_submissions (user_id, created_at desc)
  where user_id is not null;

create or replace function public.enforce_feedback_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_device text := left(trim(coalesce(new.device_id, '')), 128);
  v_device_count integer := 0;
  v_user_count integer := 0;
begin
  new.created_at := now();
  new.user_id := coalesce(v_uid, new.user_id);

  if v_device = '' and v_uid is not null then
    v_device := 'uid_' || v_uid::text;
  end if;
  new.device_id := v_device;

  if v_device = '' then
    raise exception 'Feedback device identifier required' using errcode = '23514';
  end if;

  select count(*)::integer
    into v_device_count
    from public.feedback_submissions
   where device_id = v_device
     and created_at >= now() - interval '24 hours';

  if v_device_count >= 5 then
    raise exception 'Feedback rate limit reached (5 per 24 hours)' using errcode = '42501';
  end if;

  if v_uid is not null then
    select count(*)::integer
      into v_user_count
      from public.feedback_submissions
     where user_id = v_uid
       and created_at >= now() - interval '24 hours';

    if v_user_count >= 5 then
      raise exception 'Feedback rate limit reached (5 per 24 hours)' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_feedback_submissions_rate_limit on public.feedback_submissions;
create trigger trg_feedback_submissions_rate_limit
  before insert on public.feedback_submissions
  for each row execute function public.enforce_feedback_rate_limit();

-- Automatically schedule 180-day analytics purge at 03:15 UTC daily if `pg_cron`
-- is enabled on this Supabase project. If `pg_cron` is not enabled, run
-- `select public.purge_old_analytics_events();` weekly or via a scheduled
-- Supabase Edge Function using service_role.
do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.unschedule('tilecraft-purge-analytics-180d')
      where exists (
        select 1 from cron.job where jobname = 'tilecraft-purge-analytics-180d'
      );
    perform cron.schedule(
      'tilecraft-purge-analytics-180d',
      '15 3 * * *',
      'select public.purge_old_analytics_events();'
    );
  end if;
exception when others then
  -- Non-fatal if pg_cron extension is not enabled on this project tier
  null;
end;
$$;

-- =============================================================================
-- F11. STORAGE: REMOVE SVG UPLOADS FROM `sponsor-assets` BUCKET
--      Allow ONLY raster image formats: image/png, image/jpeg, image/webp
-- =============================================================================

update storage.buckets
   set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp']
 where id = 'sponsor-assets';

notify pgrst, 'reload schema';
