-- =============================================================================
-- TileCraft Migration 015: Fix PL/pgSQL %rowtype declarations in Daily RPCs
-- Fixes PostgreSQL 55000 ("record v_my_comp is not assigned yet") when an
-- anonymous/unauthenticated visitor calls get_daily_puzzle_today().
-- Safe & idempotent (CREATE OR REPLACE FUNCTION).
-- =============================================================================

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

  v_min_sec := case p_grid_size when 3 then 8 when 4 then 20 else 45 end;
  v_min_moves := case p_grid_size when 3 then 6 when 4 then 15 else 30 end;

  if p_elapsed_seconds < v_min_sec or p_moves < v_min_moves then
    return jsonb_build_object(
      'ok', false,
      'rejectedReason', 'implausible_time',
      'message', 'Solve time or move count is below minimum fair-play threshold.'
    );
  end if;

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

grant execute on function public.get_daily_puzzle_today() to anon, authenticated, service_role;
grant execute on function public.submit_daily_completion(integer, integer, integer, integer, text) to authenticated, service_role;
revoke execute on function public.submit_daily_completion(integer, integer, integer, integer, text) from public, anon;

notify pgrst, 'reload schema';
