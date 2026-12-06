-- =============================================================================
-- TileCraft Migration 014: Daily Puzzle, Server Streaks (Africa/Lagos) & Leaderboard
-- =============================================================================
-- IMPORTANT:
--   * Back up your Supabase database before applying migrations.
--   * Do NOT run automatically against production; apply manually via SQL Editor.
--   * Day boundary is strictly server-side midnight in 'Africa/Lagos' (WAT, UTC+1).
--   * One scored attempt per player per Lagos day; replays are practice-only.
--   * Enforces existing minimum-time/move anti-cheat rules on leaderboard & rewards.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. DAILY PUZZLES SCHEDULE TABLE (Admin-managed, public readable)
-- -----------------------------------------------------------------------------
create table if not exists public.daily_puzzles (
  date date primary key,
  puzzle_id uuid not null references public.puzzles(id) on delete restrict,
  grid_size integer not null check (grid_size in (3, 4, 5)),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_daily_puzzles_puzzle_id
  on public.daily_puzzles (puzzle_id);

alter table public.daily_puzzles enable row level security;

drop policy if exists "Public can read daily puzzles" on public.daily_puzzles;
create policy "Public can read daily puzzles"
  on public.daily_puzzles for select
  to anon, authenticated
  using (true);

drop policy if exists "Only admins can write daily puzzles" on public.daily_puzzles;
create policy "Only admins can write daily puzzles"
  on public.daily_puzzles for all
  to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

grant select on public.daily_puzzles to anon, authenticated;
grant insert, update, delete on public.daily_puzzles to authenticated;
grant all on public.daily_puzzles to service_role;

-- -----------------------------------------------------------------------------
-- 2. DAILY COMPLETIONS TABLE (One scored attempt per player per Lagos day)
-- -----------------------------------------------------------------------------
create table if not exists public.daily_completions (
  id bigserial primary key,
  daily_date date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  nickname text not null default 'Player' check (char_length(trim(nickname)) between 1 and 24),
  grid_size integer not null check (grid_size in (3, 4, 5)),
  elapsed_seconds integer not null check (elapsed_seconds >= 1 and elapsed_seconds <= 86400),
  moves integer not null check (moves >= 1 and moves <= 100000),
  stars integer not null check (stars in (1, 2, 3)),
  streak_after integer not null default 1 check (streak_after >= 1),
  used_streak_save boolean not null default false,
  completed_at timestamptz not null default now(),
  unique (daily_date, user_id)
);

create index if not exists idx_daily_completions_leaderboard
  on public.daily_completions (daily_date, elapsed_seconds asc, moves asc, completed_at asc);

create index if not exists idx_daily_completions_user
  on public.daily_completions (user_id, daily_date desc);

alter table public.daily_completions enable row level security;

drop policy if exists "Public can read daily leaderboard entries" on public.daily_completions;
create policy "Public can read daily leaderboard entries"
  on public.daily_completions for select
  to anon, authenticated
  using (true);

-- Direct client writes blocked; all completions go through submit_daily_completion RPC
revoke all on public.daily_completions from public, anon, authenticated;
grant select on public.daily_completions to anon, authenticated;
grant all on public.daily_completions to service_role;
grant usage, select on sequence public.daily_completions_id_seq to service_role;

-- -----------------------------------------------------------------------------
-- 3. SERVER-SIDE DAILY STREAKS TABLE (With 1 free streak save per 7 days)
-- -----------------------------------------------------------------------------
create table if not exists public.daily_streaks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_streak integer not null default 0 check (current_streak >= 0),
  best_streak integer not null default 0 check (best_streak >= 0),
  last_completed_date date,
  last_streak_save_date date,
  updated_at timestamptz not null default now()
);

alter table public.daily_streaks enable row level security;

drop policy if exists "Users can read own daily streak" on public.daily_streaks;
create policy "Users can read own daily streak"
  on public.daily_streaks for select
  to authenticated
  using (auth.uid() = user_id or public.is_admin(auth.uid()));

revoke all on public.daily_streaks from public, anon, authenticated;
grant select on public.daily_streaks to authenticated;
grant all on public.daily_streaks to service_role;

-- -----------------------------------------------------------------------------
-- 4. INTERNAL HELPER: RESOLVE A LAGOS DATE TO SCHEDULED OR AUTO-FALLBACK PUZZLE
-- -----------------------------------------------------------------------------
create or replace function public._resolve_daily_puzzle_for_date(p_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sched record;
  v_fallback record;
  v_total integer := 0;
  v_pick_offset integer := 0;
  v_rotated_size integer := 3;
  v_day_idx integer := 0;
begin
  -- 1. Prefer explicitly scheduled puzzle if it is still approved and not deleted
  select dp.date,
         dp.puzzle_id,
         dp.grid_size,
         dp.created_by,
         p.title,
         p.image_url,
         p.thumbnail_url,
         p.author_name,
         p.category,
         p.credit_name,
         p.credit_link,
         p.recommended_grid_size,
         p.content_label,
         p.sponsor_id
    into v_sched
    from public.daily_puzzles dp
    join public.puzzles p on p.id = dp.puzzle_id
   where dp.date = p_date
     and p.deleted_at is null
     and coalesce(p.status, p.moderation_status, 'approved') = 'approved'
   limit 1;

  if found then
    return jsonb_build_object(
      'date', to_char(p_date, 'YYYY-MM-DD'),
      'puzzleId', v_sched.puzzle_id,
      'gridSize', v_sched.grid_size,
      'title', v_sched.title,
      'imageUrl', v_sched.image_url,
      'thumbnailUrl', v_sched.thumbnail_url,
      'authorName', coalesce(v_sched.credit_name, v_sched.author_name, 'Community'),
      'category', coalesce(v_sched.category, 'Art'),
      'creditName', v_sched.credit_name,
      'creditLink', v_sched.credit_link,
      'contentLabel', v_sched.content_label,
      'sponsorId', v_sched.sponsor_id,
      'isScheduled', true,
      'isAutoFallback', false
    );
  end if;

  -- 2. Empty-schedule automatic fallback: deterministic approved picture + rotated size (3, 4, 5)
  v_day_idx := greatest(0, (p_date - date '2026-12-01'));
  v_rotated_size := (array[3, 4, 5])[((v_day_idx % 3) + 1)];

  select count(*)::integer
    into v_total
    from public.puzzles p
   where p.deleted_at is null
     and coalesce(p.status, p.moderation_status, 'approved') = 'approved';

  if v_total > 0 then
    v_pick_offset := abs(hashtext('tilecraft-daily:' || to_char(p_date, 'YYYY-MM-DD'))) % v_total;
    select p.id,
           p.title,
           p.image_url,
           p.thumbnail_url,
           p.author_name,
           p.category,
           p.credit_name,
           p.credit_link,
           p.content_label,
           p.sponsor_id
      into v_fallback
      from public.puzzles p
     where p.deleted_at is null
       and coalesce(p.status, p.moderation_status, 'approved') = 'approved'
     order by p.created_at asc, p.id asc
     offset v_pick_offset
     limit 1;

    if found then
      return jsonb_build_object(
        'date', to_char(p_date, 'YYYY-MM-DD'),
        'puzzleId', v_fallback.id,
        'gridSize', v_rotated_size,
        'title', v_fallback.title,
        'imageUrl', v_fallback.image_url,
        'thumbnailUrl', v_fallback.thumbnail_url,
        'authorName', coalesce(v_fallback.credit_name, v_fallback.author_name, 'Community'),
        'category', coalesce(v_fallback.category, 'Art'),
        'creditName', v_fallback.credit_name,
        'creditLink', v_fallback.credit_link,
        'contentLabel', v_fallback.content_label,
        'sponsorId', v_fallback.sponsor_id,
        'isScheduled', false,
        'isAutoFallback', true
      );
    end if;
  end if;

  -- 3. Graceful empty catalog fallback (handled client-side with deterministic artwork)
  return jsonb_build_object(
    'date', to_char(p_date, 'YYYY-MM-DD'),
    'puzzleId', null,
    'gridSize', v_rotated_size,
    'title', null,
    'imageUrl', null,
    'thumbnailUrl', null,
    'authorName', 'TileCraft',
    'category', 'Arcade',
    'sponsorId', null,
    'isScheduled', false,
    'isAutoFallback', true
  );
end;
$$;

revoke all on function public._resolve_daily_puzzle_for_date(date) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. PUBLIC RPC: GET TODAY'S DAILY PUZZLE (SERVER AFRICA/LAGOS TIME)
-- -----------------------------------------------------------------------------
create or replace function public.get_daily_puzzle_today()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_today date := (v_now at time zone 'Africa/Lagos')::date;
  v_next_midnight timestamptz := (((v_today + 1)::timestamp) at time zone 'Africa/Lagos');
  v_puzzle jsonb;
  v_uid uuid := auth.uid();
  v_my_comp public.daily_completions%rowtype;
  v_streak public.daily_streaks%rowtype;
  v_has_my_comp boolean := false;
  v_has_streak boolean := false;
  v_display_streak integer := 0;
  v_best_streak integer := 0;
  v_save_available boolean := true;
  v_my_rank integer := null;
  v_total_solves integer := 0;
begin
  v_puzzle := public._resolve_daily_puzzle_for_date(v_today);

  select count(*)::integer
    into v_total_solves
    from public.daily_completions
   where daily_date = v_today;

  if v_uid is not null then
    select *
      into v_streak
      from public.daily_streaks
     where user_id = v_uid;

    if found then
      v_has_streak := true;
      v_best_streak := v_streak.best_streak;
      v_save_available :=
        v_streak.last_streak_save_date is null
        or (v_today - v_streak.last_streak_save_date) >= 7;

      if v_streak.last_completed_date = v_today
         or v_streak.last_completed_date = v_today - 1
         or (v_streak.last_completed_date = v_today - 2 and v_save_available) then
        v_display_streak := v_streak.current_streak;
      else
        v_display_streak := 0;
      end if;
    end if;

    select dc.*
      into v_my_comp
      from public.daily_completions dc
     where dc.daily_date = v_today
       and dc.user_id = v_uid;

    if found then
      v_has_my_comp := true;
      select count(*)::integer + 1
        into v_my_rank
        from public.daily_completions other
       where other.daily_date = v_today
         and (
           other.elapsed_seconds < v_my_comp.elapsed_seconds
           or (other.elapsed_seconds = v_my_comp.elapsed_seconds and other.moves < v_my_comp.moves)
           or (
             other.elapsed_seconds = v_my_comp.elapsed_seconds
             and other.moves = v_my_comp.moves
             and other.completed_at < v_my_comp.completed_at
           )
         );
    end if;
  end if;

  return jsonb_build_object(
    'date', to_char(v_today, 'YYYY-MM-DD'),
    'timezone', 'Africa/Lagos',
    'serverNow', v_now,
    'nextMidnightIso', v_next_midnight,
    'puzzle', v_puzzle,
    'totalSolvesToday', v_total_solves,
    'myCompletion', case when v_has_my_comp then jsonb_build_object(
      'date', to_char(v_my_comp.daily_date, 'YYYY-MM-DD'),
      'gridSize', v_my_comp.grid_size,
      'elapsedSeconds', v_my_comp.elapsed_seconds,
      'moves', v_my_comp.moves,
      'stars', v_my_comp.stars,
      'rank', v_my_rank,
      'usedStreakSave', v_my_comp.used_streak_save,
      'completedAt', v_my_comp.completed_at
    ) else null end,
    'streak', jsonb_build_object(
      'currentStreak', v_display_streak,
      'bestStreak', v_best_streak,
      'lastCompletedDate', case when v_has_streak and v_streak.last_completed_date is not null then to_char(v_streak.last_completed_date, 'YYYY-MM-DD') else null end,
      'lastStreakSaveDate', case when v_has_streak and v_streak.last_streak_save_date is not null then to_char(v_streak.last_streak_save_date, 'YYYY-MM-DD') else null end,
      'streakSaveAvailable', v_save_available
    )
  );
end;
$$;

grant execute on function public.get_daily_puzzle_today() to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. AUTHENTICATED RPC: SUBMIT DAILY COMPLETION (ONE SCORED ATTEMPT PER DAY)
-- -----------------------------------------------------------------------------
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
  v_min_sec integer;
  v_min_moves integer;
  v_clean_nick text;
  v_existing public.daily_completions%rowtype;
  v_streak public.daily_streaks%rowtype;
  v_next_streak integer := 1;
  v_next_best integer := 1;
  v_used_save boolean := false;
  v_next_save_date date := null;
  v_save_available boolean := true;
  v_bonus_coins integer := 10;
  v_rank integer := 1;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_grid_size not in (3, 4, 5) then
    raise exception 'Invalid grid size';
  end if;

  -- Enforce existing minimum-time and minimum-move rules to reject impossible times
  v_min_sec := case p_grid_size when 3 then 8 when 4 then 20 else 45 end;
  v_min_moves := case p_grid_size when 3 then 6 when 4 then 15 else 30 end;

  if p_elapsed_seconds < v_min_sec or p_moves < v_min_moves then
    return jsonb_build_object(
      'ok', false,
      'rejectedReason', 'implausible_time',
      'message', 'Solve time or move count is below minimum fair-play threshold.'
    );
  end if;

  -- Check if already completed today (replays are practice-only: no score overwrite, no extra coins)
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
      'streakBonusCoins', 0,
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
        'lastCompletedDate', to_char(v_today, 'YYYY-MM-DD'),
        'lastStreakSaveDate', case when v_streak.last_streak_save_date is not null then to_char(v_streak.last_streak_save_date, 'YYYY-MM-DD') else null end,
        'streakSaveAvailable', v_streak.last_streak_save_date is null or (v_today - v_streak.last_streak_save_date) >= 7
      )
    );
  end if;

  -- Compute server-side streak + automatic 1-free-save-per-7-days rule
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
    v_today, v_uid, v_clean_nick, p_grid_size, p_elapsed_seconds, p_moves, greatest(1, least(3, p_stars)), v_next_streak, v_used_save
  );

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

  -- Streak bonus: +10 coins per streak day, capped at +50 (still obeys 150/day cap)
  v_bonus_coins := least(50, v_next_streak * 10);

  select count(*)::integer + 1
    into v_rank
    from public.daily_completions other
   where other.daily_date = v_today
     and (
       other.elapsed_seconds < p_elapsed_seconds
       or (other.elapsed_seconds = p_elapsed_seconds and other.moves < p_moves)
       or (
         other.elapsed_seconds = p_elapsed_seconds
         and other.moves = p_moves
         and other.user_id <> v_uid
         and other.completed_at < now()
       )
     );

  return jsonb_build_object(
    'ok', true,
    'alreadyCompleted', false,
    'streakBonusCoins', v_bonus_coins,
    'usedStreakSave', v_used_save,
    'rank', v_rank,
    'completion', jsonb_build_object(
      'date', to_char(v_today, 'YYYY-MM-DD'),
      'gridSize', p_grid_size,
      'elapsedSeconds', p_elapsed_seconds,
      'moves', p_moves,
      'stars', greatest(1, least(3, p_stars)),
      'rank', v_rank,
      'usedStreakSave', v_used_save,
      'completedAt', now()
    ),
    'streak', jsonb_build_object(
      'currentStreak', v_next_streak,
      'bestStreak', v_next_best,
      'lastCompletedDate', to_char(v_today, 'YYYY-MM-DD'),
      'lastStreakSaveDate', case when v_next_save_date is not null then to_char(v_next_save_date, 'YYYY-MM-DD') else null end,
      'streakSaveAvailable', v_next_save_date is null or (v_today - v_next_save_date) >= 7
    )
  );
end;
$$;

grant execute on function public.submit_daily_completion(integer, integer, integer, integer, text) to authenticated, service_role;
revoke execute on function public.submit_daily_completion(integer, integer, integer, integer, text) from public, anon;

-- -----------------------------------------------------------------------------
-- 7. PUBLIC RPC: DAILY LEADERBOARD (TOP 20 FASTEST + PLAYER'S OWN RANK)
-- -----------------------------------------------------------------------------
create or replace function public.get_daily_leaderboard(p_date date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_date date := coalesce(p_date, (now() at time zone 'Africa/Lagos')::date);
  v_uid uuid := auth.uid();
  v_entries jsonb := '[]'::jsonb;
  v_my_entry jsonb := null;
  v_total integer := 0;
begin
  select count(*)::integer
    into v_total
    from public.daily_completions
   where daily_date = v_date;

  with ranked as (
    select row_number() over (order by elapsed_seconds asc, moves asc, completed_at asc)::integer as rank,
           user_id,
           nickname,
           elapsed_seconds,
           moves,
           stars,
           completed_at
      from public.daily_completions
     where daily_date = v_date
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'rank', rank,
        'nickname', nickname,
        'elapsedSeconds', elapsed_seconds,
        'moves', moves,
        'stars', stars,
        'isMe', (v_uid is not null and user_id = v_uid),
        'completedAt', completed_at
      )
      order by rank asc
    ),
    '[]'::jsonb
  )
    into v_entries
    from ranked
   where rank <= 20;

  if v_uid is not null then
    with ranked as (
      select row_number() over (order by elapsed_seconds asc, moves asc, completed_at asc)::integer as rank,
             user_id,
             nickname,
             elapsed_seconds,
             moves,
             stars,
             completed_at
        from public.daily_completions
       where daily_date = v_date
    )
    select jsonb_build_object(
             'rank', rank,
             'nickname', nickname,
             'elapsedSeconds', elapsed_seconds,
             'moves', moves,
             'stars', stars,
             'isMe', true,
             'completedAt', completed_at
           )
      into v_my_entry
      from ranked
     where user_id = v_uid;
  end if;

  return jsonb_build_object(
    'date', to_char(v_date, 'YYYY-MM-DD'),
    'totalPlayers', v_total,
    'entries', v_entries,
    'myEntry', v_my_entry
  );
end;
$$;

grant execute on function public.get_daily_leaderboard(date) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. ADMIN RPCs: 14-DAY SCHEDULE VIEW & UPSERT/CLEAR (Owner & Moderator)
-- -----------------------------------------------------------------------------
create or replace function public.admin_get_daily_schedule(p_days integer default 14)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_days integer := greatest(1, least(30, coalesce(p_days, 14)));
  v_result jsonb := '[]'::jsonb;
  v_day date;
  v_resolved jsonb;
  v_solves integer;
begin
  perform public._assert_admin();

  for i in 0..(v_days - 1) loop
    v_day := v_today + i;
    v_resolved := public._resolve_daily_puzzle_for_date(v_day);
    select count(*)::integer
      into v_solves
      from public.daily_completions
     where daily_date = v_day;

    v_result := v_result || jsonb_build_array(
      v_resolved || jsonb_build_object(
        'isToday', (i = 0),
        'completionsCount', v_solves
      )
    );
  end loop;

  return jsonb_build_object(
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'timezone', 'Africa/Lagos',
    'days', v_result
  );
end;
$$;

grant execute on function public.admin_get_daily_schedule(integer) to authenticated, service_role;
revoke execute on function public.admin_get_daily_schedule(integer) from public, anon;

create or replace function public.admin_set_daily_puzzle(
  p_date date,
  p_puzzle_id uuid default null,
  p_grid_size integer default 3
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid := auth.uid();
  v_valid boolean := false;
begin
  perform public._assert_admin();

  if p_puzzle_id is null then
    delete from public.daily_puzzles where date = p_date;
    perform public._write_audit_log(
      'daily.clear_schedule',
      'daily_puzzle',
      to_char(p_date, 'YYYY-MM-DD'),
      jsonb_build_object('date', to_char(p_date, 'YYYY-MM-DD'))
    );
    return public._resolve_daily_puzzle_for_date(p_date);
  end if;

  if p_grid_size not in (3, 4, 5) then
    raise exception 'Grid size must be 3, 4, or 5';
  end if;

  select exists (
    select 1
      from public.puzzles
     where id = p_puzzle_id
       and deleted_at is null
       and coalesce(status, moderation_status, 'approved') = 'approved'
  )
    into v_valid;

  if not v_valid then
    raise exception 'Selected picture must be an approved, active puzzle';
  end if;

  insert into public.daily_puzzles (date, puzzle_id, grid_size, created_by, updated_at)
  values (p_date, p_puzzle_id, p_grid_size, v_admin_id, now())
  on conflict (date) do update set
    puzzle_id = excluded.puzzle_id,
    grid_size = excluded.grid_size,
    created_by = excluded.created_by,
    updated_at = now();

  perform public._write_audit_log(
    'daily.schedule_puzzle',
    'daily_puzzle',
    to_char(p_date, 'YYYY-MM-DD'),
    jsonb_build_object(
      'date', to_char(p_date, 'YYYY-MM-DD'),
      'puzzleId', p_puzzle_id,
      'gridSize', p_grid_size
    )
  );

  return public._resolve_daily_puzzle_for_date(p_date);
end;
$$;

grant execute on function public.admin_set_daily_puzzle(date, uuid, integer) to authenticated, service_role;
revoke execute on function public.admin_set_daily_puzzle(date, uuid, integer) from public, anon;

notify pgrst, 'reload schema';
