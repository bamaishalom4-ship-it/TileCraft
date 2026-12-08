-- =============================================================================
-- Migration 027: Admin Recovery Code Visibility, Owner Revoke & Stats Card
-- =============================================================================
-- LOCAL / STAGING ONLY — Apply manually via Supabase SQL Editor after review.
--
-- Security guarantees:
--   * Admins NEVER see plaintext recovery codes or hashes.
--   * `admin_get_player_recovery_status` (`_assert_admin()`, aal2) returns ONLY
--     metadata: `{ hasCode, createdAt, lastRestoredAt }`.
--   * `admin_revoke_player_recovery_code` (`_assert_owner()`, aal2) deletes a
--     player's active recovery hash row and records an immutable audit_log row.
--   * `admin_get_analytics_stats` preserves the exact Migration 025 `summary`,
--     `boardRoomFunnel`, `raceAlertsFunnel`, `dailySeries`, and `sponsorReport`
--     contract while adding `recoveryCodesFunnel`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ADMIN READ-ONLY RECOVERY STATUS RPC (aal2 admin; metadata only, zero hashes)
-- -----------------------------------------------------------------------------
create or replace function public.admin_get_player_recovery_status(
  p_user_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row record;
begin
  perform public._assert_admin();

  if p_user_id is null then
    raise exception 'Player user_id is required' using errcode = '22023';
  end if;

  select created_at, last_restored_at
    into v_row
    from public.player_recovery_codes
   where user_id = p_user_id;

  if not found then
    return jsonb_build_object(
      'hasCode', false,
      'createdAt', null,
      'lastRestoredAt', null
    );
  end if;

  return jsonb_build_object(
    'hasCode', true,
    'createdAt', v_row.created_at,
    'lastRestoredAt', v_row.last_restored_at
  );
end;
$$;

grant execute on function public.admin_get_player_recovery_status(uuid) to authenticated, service_role;
revoke execute on function public.admin_get_player_recovery_status(uuid) from public, anon;

-- -----------------------------------------------------------------------------
-- 2. OWNER-ONLY REVOKE RECOVERY CODE RPC (aal2 owner + immutable audit log)
-- -----------------------------------------------------------------------------
create or replace function public.admin_revoke_player_recovery_code(
  p_user_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_owner();
  v_clean_reason text := coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Revoked by owner');
  v_deleted integer := 0;
begin
  if p_user_id is null then
    raise exception 'Player user_id is required' using errcode = '22023';
  end if;

  if char_length(v_clean_reason) < 3 then
    raise exception 'A reason (at least 3 characters) is required' using errcode = '22023';
  end if;

  delete from public.player_recovery_codes
   where user_id = p_user_id;
  get diagnostics v_deleted = row_count;

  perform public._write_audit_log(
    'player.revoke_recovery_code',
    'player',
    p_user_id::text,
    jsonb_build_object(
      'reason', v_clean_reason,
      'hadCode', (v_deleted > 0),
      'revokedBy', v_uid
    )
  );

  return jsonb_build_object(
    'ok', true,
    'hadCode', (v_deleted > 0)
  );
end;
$$;

grant execute on function public.admin_revoke_player_recovery_code(uuid, text) to authenticated, service_role;
revoke execute on function public.admin_revoke_player_recovery_code(uuid, text) from public, anon;

-- -----------------------------------------------------------------------------
-- 3. EXTEND `admin_get_analytics_stats` WITH `recoveryCodesFunnel`
--    (Preserves exact Migration 025 `summary`, `boardRoomFunnel`,
--     `raceAlertsFunnel`, `dailySeries`, and `sponsorReport` contract)
-- -----------------------------------------------------------------------------
create or replace function public.admin_get_analytics_stats(
  p_range text default '7d'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_clean_range text := lower(trim(coalesce(p_range, '7d')));
  v_since timestamptz;
  v_today date := (now() at time zone 'utc')::date;
  v_total_events integer := 0;
  v_active_devices integer := 0;
  v_new_devices integer := 0;
  v_puzzles_started integer := 0;
  v_puzzles_completed integer := 0;
  v_puzzles_abandoned integer := 0;
  v_duels_created integer := 0;
  v_duels_finished integer := 0;
  v_duels_abandoned integer := 0;
  v_completion_rate numeric := 0;
  v_avg_puzzles_per_device numeric := 0;
  v_d1_eligible integer := 0;
  v_d1_returned integer := 0;
  v_d7_eligible integer := 0;
  v_d7_returned integer := 0;
  v_d1_rate numeric := 0;
  v_d7_rate numeric := 0;
  v_board_listings integer := 0;
  v_board_requests integer := 0;
  v_board_accepted integer := 0;
  v_board_rejected integer := 0;
  v_board_expired integer := 0;
  v_board_acceptance_rate numeric := null;
  v_push_prompts integer := 0;
  v_push_granted integer := 0;
  v_push_denied integer := 0;
  v_push_dismissed integer := 0;
  v_push_granted_rate numeric := null;
  v_widget_taps integer := 0;
  v_recovery_created integer := 0;
  v_recovery_success integer := 0;
  v_recovery_fail integer := 0;
  v_daily_series jsonb := '[]'::jsonb;
  v_sponsor_report jsonb := '[]'::jsonb;
begin
  perform public._assert_admin();

  if v_clean_range = 'today' then
    v_since := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
  elsif v_clean_range = '30d' then
    v_since := now() - interval '30 days';
  elsif v_clean_range = 'all' then
    v_since := '2020-01-01T00:00:00Z'::timestamptz;
  else
    v_clean_range := '7d';
    v_since := now() - interval '7 days';
  end if;

  select count(*)::integer,
         count(distinct device_id)::integer,
         count(*) filter (where name = 'puzzle_start')::integer,
         count(*) filter (where name = 'puzzle_complete')::integer,
         count(*) filter (where name = 'puzzle_abandon')::integer,
         count(*) filter (where name = 'duel_created')::integer,
         count(*) filter (where name = 'duel_finished')::integer,
         count(*) filter (where name = 'duel_abandoned')::integer,
         count(*) filter (where name = 'board_listing_created')::integer,
         count(*) filter (where name = 'board_join_requested')::integer,
         count(*) filter (where name = 'board_join_accepted')::integer,
         count(*) filter (where name = 'board_join_rejected')::integer,
         count(*) filter (where name = 'board_listing_expired')::integer,
         count(*) filter (where name = 'push_prompt_shown')::integer,
         count(*) filter (where name = 'push_permission_result' and props->>'result' = 'granted')::integer,
         count(*) filter (where name = 'push_permission_result' and props->>'result' = 'denied')::integer,
         count(*) filter (where name = 'push_permission_result' and props->>'result' = 'dismissed')::integer,
         count(*) filter (where name = 'board_widget_tap')::integer,
         count(*) filter (where name = 'recovery_code_created')::integer,
         count(*) filter (where name = 'recovery_restore_success')::integer,
         count(*) filter (where name = 'recovery_restore_fail')::integer
    into v_total_events,
         v_active_devices,
         v_puzzles_started,
         v_puzzles_completed,
         v_puzzles_abandoned,
         v_duels_created,
         v_duels_finished,
         v_duels_abandoned,
         v_board_listings,
         v_board_requests,
         v_board_accepted,
         v_board_rejected,
         v_board_expired,
         v_push_prompts,
         v_push_granted,
         v_push_denied,
         v_push_dismissed,
         v_widget_taps,
         v_recovery_created,
         v_recovery_success,
         v_recovery_fail
    from public.analytics_events
   where created_at >= v_since;

  v_board_acceptance_rate := case
    when v_board_requests > 0
      then round((v_board_accepted::numeric * 100.0) / v_board_requests::numeric, 1)
    else null
  end;

  v_push_granted_rate := case
    when v_push_prompts > 0
      then round((v_push_granted::numeric * 100.0) / v_push_prompts::numeric, 1)
    else null
  end;

  with first_seen as (
    select device_id,
           min(created_at) as first_ts,
           date_trunc('day', min(created_at) at time zone 'utc')::date as first_day
      from public.analytics_events
     group by device_id
  ),
  device_days as (
    select distinct device_id,
           date_trunc('day', created_at at time zone 'utc')::date as active_day
      from public.analytics_events
  ),
  cohort as (
    select f.device_id,
           f.first_day,
           exists (
             select 1 from device_days dd
              where dd.device_id = f.device_id
                and dd.active_day = f.first_day + 1
           ) as returned_d1,
           exists (
             select 1 from device_days dd
              where dd.device_id = f.device_id
                and dd.active_day = f.first_day + 7
           ) as returned_d7
      from first_seen f
     where f.first_ts >= v_since
  )
  select count(*)::integer,
         count(*) filter (where first_day <= v_today - 1)::integer,
         count(*) filter (where first_day <= v_today - 1 and returned_d1)::integer,
         count(*) filter (where first_day <= v_today - 7)::integer,
         count(*) filter (where first_day <= v_today - 7 and returned_d7)::integer
    into v_new_devices,
         v_d1_eligible,
         v_d1_returned,
         v_d7_eligible,
         v_d7_returned
    from cohort;

  v_completion_rate := case
    when v_puzzles_started > 0 then round((v_puzzles_completed::numeric * 100.0) / v_puzzles_started::numeric, 1)
    else 0
  end;

  v_avg_puzzles_per_device := case
    when v_active_devices > 0 then round(v_puzzles_completed::numeric / v_active_devices::numeric, 2)
    else 0
  end;

  v_d1_rate := case
    when v_d1_eligible > 0 then round((v_d1_returned::numeric * 100.0) / v_d1_eligible::numeric, 1)
    else 0
  end;

  v_d7_rate := case
    when v_d7_eligible > 0 then round((v_d7_returned::numeric * 100.0) / v_d7_eligible::numeric, 1)
    else 0
  end;

  with first_seen as (
    select device_id,
           date_trunc('day', min(created_at) at time zone 'utc')::date as first_day
      from public.analytics_events
     group by device_id
  ),
  per_day as (
    select date_trunc('day', e.created_at at time zone 'utc')::date as day,
           count(distinct e.device_id)::integer as active_devices,
           count(distinct case when f.first_day = date_trunc('day', e.created_at at time zone 'utc')::date then e.device_id end)::integer as new_devices,
           count(*) filter (where e.name = 'puzzle_start')::integer as puzzles_started,
           count(*) filter (where e.name = 'puzzle_complete')::integer as puzzles_completed,
           count(*) filter (where e.name = 'duel_created')::integer as duels_created,
           count(*) filter (where e.name = 'duel_finished')::integer as duels_finished
      from public.analytics_events e
      join first_seen f on f.device_id = e.device_id
     where e.created_at >= v_since
     group by 1
     order by 1 asc
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'day', to_char(day, 'YYYY-MM-DD'),
        'activeDevices', active_devices,
        'newDevices', new_devices,
        'puzzlesStarted', puzzles_started,
        'puzzlesCompleted', puzzles_completed,
        'duelsCreated', duels_created,
        'duelsFinished', duels_finished
      )
      order by day asc
    ),
    '[]'::jsonb
  )
    into v_daily_series
    from per_day;

  with sponsor_agg as (
    select coalesce(e.props->>'sponsor_id', 'unknown') as sponsor_id,
           coalesce(s.name, e.props->>'sponsor_id', 'Unknown Sponsor') as sponsor_name,
           coalesce(e.props->>'placement', 'unknown') as placement,
           count(*) filter (where e.name = 'sponsor_impression')::integer as impressions,
           count(*) filter (where e.name = 'sponsor_click')::integer as clicks
      from public.analytics_events e
      left join public.sponsors s on s.id::text = e.props->>'sponsor_id'
     where e.created_at >= v_since
       and e.name in ('sponsor_impression', 'sponsor_click')
     group by 1, 2, 3
     order by impressions desc, clicks desc
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'sponsorId', sponsor_id,
        'sponsorName', sponsor_name,
        'placement', placement,
        'impressions', impressions,
        'clicks', clicks,
        'ctr', case when impressions > 0 then round((clicks::numeric * 100.0) / impressions::numeric, 2) else 0 end
      )
    ),
    '[]'::jsonb
  )
    into v_sponsor_report
    from sponsor_agg;

  return jsonb_build_object(
    'range', v_clean_range,
    'summary', jsonb_build_object(
      'totalEvents', v_total_events,
      'activeDevices', v_active_devices,
      'newDevices', v_new_devices,
      'puzzlesStarted', v_puzzles_started,
      'puzzlesCompleted', v_puzzles_completed,
      'puzzlesAbandoned', v_puzzles_abandoned,
      'completionRate', v_completion_rate,
      'avgPuzzlesPerActiveDevice', v_avg_puzzles_per_device,
      'day1ReturnRate', v_d1_rate,
      'day1Eligible', v_d1_eligible,
      'day7ReturnRate', v_d7_rate,
      'day7Eligible', v_d7_eligible,
      'duelsCreated', v_duels_created,
      'duelsFinished', v_duels_finished,
      'duelsAbandoned', v_duels_abandoned
    ),
    'boardRoomFunnel', jsonb_build_object(
      'listings', v_board_listings,
      'requests', v_board_requests,
      'accepted', v_board_accepted,
      'rejected', v_board_rejected,
      'expired', v_board_expired,
      'acceptanceRate', v_board_acceptance_rate
    ),
    'raceAlertsFunnel', jsonb_build_object(
      'promptsShown', v_push_prompts,
      'granted', v_push_granted,
      'denied', v_push_denied,
      'dismissed', v_push_dismissed,
      'grantedRate', v_push_granted_rate,
      'widgetTaps', v_widget_taps
    ),
    'recoveryCodesFunnel', jsonb_build_object(
      'codesCreated', v_recovery_created,
      'restoresSucceeded', v_recovery_success,
      'restoresFailed', v_recovery_fail
    ),
    'dailySeries', v_daily_series,
    'sponsorReport', v_sponsor_report
  );
end;
$$;

grant execute on function public.admin_get_analytics_stats(text) to authenticated, service_role;
revoke execute on function public.admin_get_analytics_stats(text) from public, anon;

notify pgrst, 'reload schema';

-- =============================================================================
-- ROLLBACK (Run manually ONLY if reverting Migration 027)
-- =============================================================================
-- drop function if exists public.admin_revoke_player_recovery_code(uuid, text);
-- drop function if exists public.admin_get_player_recovery_status(uuid);
-- -- Re-run Migration 025's `admin_get_analytics_stats` to remove `recoveryCodesFunnel`.
-- notify pgrst, 'reload schema';
