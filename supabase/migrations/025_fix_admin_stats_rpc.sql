-- =============================================================================
-- Migration 025: Fix admin_get_analytics_stats Return Shape & Analytics Trigger
-- =============================================================================
-- Restores the exact `summary` + `boardRoomFunnel` + `dailySeries` +
-- `sponsorReport` contract expected by `/admin -> Stats` (`AnalyticsStatsData`)
-- while adding `raceAlertsFunnel` cleanly, and aligns
-- `enforce_analytics_event_integrity()` with Migration 022 + the 3 Migration 024
-- zero-PII events (`push_prompt_shown`, `push_permission_result`,
-- `board_widget_tap`).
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
  v_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_raw_sponsor text;
begin
  -- Always force server timestamp so clients cannot backdate/forge analytics history
  new.created_at := now();

  if new.device_id is null or char_length(trim(new.device_id)) not between 8 and 128 then
    raise exception 'Invalid device_id' using errcode = '22023';
  end if;
  if new.session_id is null or char_length(trim(new.session_id)) not between 8 and 128 then
    raise exception 'Invalid session_id' using errcode = '22023';
  end if;

  if new.props is null then
    new.props := '{}'::jsonb;
  elsif jsonb_typeof(new.props) <> 'object' then
    raise exception 'Analytics props must be a JSON object' using errcode = '22023';
  end if;

  v_allowed_keys := case new.name
    when 'app_open' then array['first_open', 'install_mode']
    when 'puzzle_start' then array['size', 'source', 'sponsor_id']
    when 'puzzle_complete' then array['size', 'source', 'seconds', 'moves', 'coins_awarded', 'sponsor_id']
    when 'puzzle_abandon' then array['size', 'source', 'seconds']
    when 'photo_publish_started' then array[]::text[]
    when 'photo_published' then array['grid_size', 'coin_price']
    when 'photo_reported' then array['reason']
    when 'duel_created' then array['sponsor_id']
    when 'duel_joined' then array['sponsor_id']
    when 'duel_finished' then array['winner', 'sponsor_id']
    when 'duel_abandoned' then array['sponsor_id']
    when 'coins_earned' then array['amount', 'reason']
    when 'coins_spent' then array['amount', 'reason']
    when 'sponsor_impression' then array['sponsor_id', 'placement']
    when 'sponsor_click' then array['sponsor_id', 'placement']
    when 'share_clicked' then array['type', 'sponsor_id']
    when 'install_prompt_shown' then array[]::text[]
    when 'install_completed' then array[]::text[]
    when 'board_listing_created' then array['grid_size', 'photo_source', 'sponsor_id']
    when 'board_join_requested' then array['grid_size', 'sponsor_id']
    when 'board_join_accepted' then array['grid_size', 'sponsor_id']
    when 'board_join_rejected' then array['grid_size', 'reason', 'sponsor_id']
    when 'board_listing_expired' then array['grid_size', 'sponsor_id']
    when 'push_prompt_shown' then array[]::text[]
    when 'push_permission_result' then array['result']
    when 'board_widget_tap' then array['screen']
    else null
  end;

  if v_allowed_keys is null then
    raise exception 'Unsupported analytics event name: %', new.name using errcode = '22023';
  end if;

  -- Strip optional malformed sponsor_id silently without rejecting valid events
  if new.name in (
    'puzzle_start',
    'puzzle_complete',
    'duel_created',
    'duel_joined',
    'duel_finished',
    'duel_abandoned',
    'share_clicked',
    'board_listing_created',
    'board_join_requested',
    'board_join_accepted',
    'board_join_rejected',
    'board_listing_expired'
  ) and (new.props ? 'sponsor_id') then
    v_raw_sponsor := lower(trim(coalesce(new.props->>'sponsor_id', '')));
    if v_raw_sponsor ~ v_uuid_re then
      new.props := jsonb_set(new.props, '{sponsor_id}', to_jsonb(v_raw_sponsor), true);
    else
      new.props := new.props - 'sponsor_id';
    end if;
  end if;

  -- Validate every property key & primitive value
  for v_key, v_val in select * from jsonb_each(new.props) loop
    if not (v_key = any(v_allowed_keys)) then
      raise exception 'Disallowed analytics property "%" for event "%"', v_key, new.name using errcode = '22023';
    end if;

    if jsonb_typeof(v_val) not in ('string', 'number', 'boolean') then
      raise exception 'Analytics property "%" must be a primitive value', v_key using errcode = '22023';
    end if;

    if jsonb_typeof(v_val) = 'string' and char_length(v_val #>> '{}') > 64 then
      raise exception 'Analytics property "%" exceeds 64 characters', v_key using errcode = '22023';
    end if;
  end loop;

  -- Enum & range validation for Board Room event properties
  if new.name in (
    'board_listing_created',
    'board_join_requested',
    'board_join_accepted',
    'board_join_rejected',
    'board_listing_expired'
  ) then
    if new.props ? 'grid_size' then
      if (new.props->>'grid_size') !~ '^[345]$' then
        raise exception 'Invalid board grid_size property' using errcode = '22023';
      end if;
    end if;
    if new.name = 'board_listing_created' and (new.props ? 'photo_source') then
      if coalesce(new.props->>'photo_source', '') not in ('my_photo', 'community') then
        raise exception 'Invalid board photo_source property' using errcode = '22023';
      end if;
    end if;
    if new.name = 'board_join_rejected' and (new.props ? 'reason') then
      if coalesce(new.props->>'reason', '') not in ('host_rejected', 'rejected', 'expired', 'cancelled') then
        raise exception 'Invalid board_join_rejected reason property' using errcode = '22023';
      end if;
    end if;
  end if;

  if new.name = 'push_permission_result' then
    if coalesce(new.props->>'result', '') not in ('granted', 'denied', 'dismissed') then
      raise exception 'Invalid push_permission_result value' using errcode = '22023';
    end if;
  end if;

  if new.name = 'board_widget_tap' and (new.props ? 'screen') then
    if coalesce(new.props->>'screen', '') not in ('home', 'boards') then
      raise exception 'Invalid board_widget_tap screen value' using errcode = '22023';
    end if;
  end if;

  if new.name = 'share_clicked' and (new.props ? 'type') then
    if coalesce(new.props->>'type', '') not in ('result_card', 'daily', 'duel_invite') then
      raise exception 'Invalid share_clicked type' using errcode = '22023';
    end if;
  end if;

  -- Per-device rate limit: max 120 analytics events per minute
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

-- -----------------------------------------------------------------------------
-- Restore exact `admin_get_analytics_stats(p_range)` contract with `summary`
-- + `boardRoomFunnel` + `raceAlertsFunnel` + `dailySeries` + `sponsorReport`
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
         count(*) filter (where name = 'board_widget_tap')::integer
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
         v_widget_taps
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
    'dailySeries', v_daily_series,
    'sponsorReport', v_sponsor_report
  );
end;
$$;

grant execute on function public.admin_get_analytics_stats(text) to authenticated, service_role;
revoke execute on function public.admin_get_analytics_stats(text) from public, anon;

notify pgrst, 'reload schema';
