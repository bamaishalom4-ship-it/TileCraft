-- =============================================================================
-- TileCraft Migration 024: Live Races Widget & Host Web Push Alerts
-- =============================================================================
-- NOTE: Numbered 024 because 023_board_room_hardening.sql is already applied
--       in production.
-- IMPORTANT:
--   * LOCAL ONLY until explicitly approved by owner. Do NOT run on production
--     without approval.
--   * Zero personal data: push_subscriptions stores only anonymous device_id,
--     Web Push endpoint/keys, opaque salted block tokens, and timestamps.
--     RLS deny-all to clients; only service_role reads/writes via online-duel.
--   * Owner-only kill switch `race_alerts_enabled` reuses `_assert_owner()`
--     (RBAC + aal2) and writes to immutable `audit_log`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. OWNER-ONLY KILL SWITCH SETTING: `race_alerts_enabled`
-- -----------------------------------------------------------------------------
insert into public.app_settings (key, value_bool)
values ('race_alerts_enabled', true)
on conflict (key) do nothing;

drop policy if exists "Public can read board_room_enabled flag" on public.app_settings;
drop policy if exists "Public can read feature flags" on public.app_settings;
create policy "Public can read feature flags"
  on public.app_settings for select
  to anon, authenticated
  using (key in ('board_room_enabled', 'race_alerts_enabled'));

create or replace function public.admin_set_race_alerts_enabled(
  p_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_owner();
  v_next boolean := coalesce(p_enabled, false);
begin
  insert into public.app_settings (key, value_bool, updated_by, updated_at)
  values ('race_alerts_enabled', v_next, v_uid, now())
  on conflict (key) do update
    set value_bool = excluded.value_bool,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;

  perform public._write_audit_log(
    'settings.race_alerts_toggle',
    'setting',
    'race_alerts_enabled',
    jsonb_build_object('enabled', v_next)
  );

  return jsonb_build_object('ok', true, 'enabled', v_next);
end;
$$;

grant execute on function public.admin_set_race_alerts_enabled(boolean) to authenticated, service_role;
revoke execute on function public.admin_set_race_alerts_enabled(boolean) from public, anon;

-- -----------------------------------------------------------------------------
-- 2. PUSH SUBSCRIPTIONS TABLE (1 active subscription per anonymous device)
-- -----------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  device_id text primary key check (device_id ~ '^[A-Za-z0-9_.:-]{8,128}$'),
  endpoint text not null check (char_length(endpoint) between 16 and 2048 and endpoint ~ '^https?://'),
  p256dh text not null check (char_length(p256dh) between 16 and 256),
  auth text not null check (char_length(auth) between 8 and 128),
  blocked_tokens text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_last_used
  on public.push_subscriptions (last_used_at asc);

alter table public.push_subscriptions enable row level security;

drop policy if exists "Deny direct client access to push_subscriptions" on public.push_subscriptions;
create policy "Deny direct client access to push_subscriptions"
  on public.push_subscriptions
  for all
  using (false)
  with check (false);

revoke all on table public.push_subscriptions from public, anon, authenticated;
grant all on table public.push_subscriptions to service_role;

-- -----------------------------------------------------------------------------
-- 3. PUSH DELIVERY LOG (Enforces <=1 push per request & <=10 pushes/host/hour)
-- -----------------------------------------------------------------------------
create table if not exists public.push_delivery_log (
  id bigserial primary key,
  host_device_id text not null check (host_device_id ~ '^[A-Za-z0-9_.:-]{8,128}$'),
  request_id uuid not null unique,
  session_id uuid not null references public.online_duel_sessions(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists idx_push_delivery_log_host_time
  on public.push_delivery_log (host_device_id, created_at desc);

alter table public.push_delivery_log enable row level security;

drop policy if exists "Deny direct client access to push_delivery_log" on public.push_delivery_log;
create policy "Deny direct client access to push_delivery_log"
  on public.push_delivery_log
  for all
  using (false)
  with check (false);

revoke all on table public.push_delivery_log from public, anon, authenticated;
grant all on table public.push_delivery_log to service_role;
grant usage, select on sequence public.push_delivery_log_id_seq to service_role;

-- -----------------------------------------------------------------------------
-- 4. EXTEND `cleanup_expired_board_room()` WITH 60-DAY UNUSED PUSH PRUNING
-- -----------------------------------------------------------------------------
create or replace function public.cleanup_expired_board_room()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired_requests integer := 0;
  v_expired_listings integer := 0;
  v_purged_requests integer := 0;
  v_purged_events integer := 0;
  v_scrubbed_reports integer := 0;
  v_pruned_push_subs integer := 0;
  v_purged_push_logs integer := 0;
begin
  update public.board_join_requests
     set status = 'expired',
         responded_at = now()
   where status = 'pending'
     and expires_at <= now();
  get diagnostics v_expired_requests = row_count;

  update public.online_duel_sessions
     set is_public_board = false,
         updated_at = now()
   where is_public_board = true
     and (
       (board_expires_at is not null and board_expires_at <= now())
       or status <> 'waiting'
       or guest_device_id is not null
     );
  get diagnostics v_expired_listings = row_count;

  delete from public.board_join_requests
   where status <> 'pending'
     and created_at < now() - interval '30 days';
  get diagnostics v_purged_requests = row_count;

  delete from public.board_listing_events
   where created_at < now() - interval '30 days';
  get diagnostics v_purged_events = row_count;

  update public.online_duel_reports
     set reporter_net_hash = null
   where reporter_net_hash is not null
     and created_at < now() - interval '30 days';
  get diagnostics v_scrubbed_reports = row_count;

  -- Delete push subscriptions unused for > 60 days
  delete from public.push_subscriptions
   where last_used_at < now() - interval '60 days';
  get diagnostics v_pruned_push_subs = row_count;

  delete from public.push_delivery_log
   where created_at < now() - interval '30 days';
  get diagnostics v_purged_push_logs = row_count;

  return jsonb_build_object(
    'expiredRequests', v_expired_requests,
    'expiredListings', v_expired_listings,
    'purgedRequests', v_purged_requests,
    'purgedEvents', v_purged_events,
    'scrubbedReports', v_scrubbed_reports,
    'prunedPushSubs', v_pruned_push_subs,
    'purgedPushLogs', v_purged_push_logs
  );
end;
$$;

revoke all on function public.cleanup_expired_board_room() from public, anon, authenticated;
grant execute on function public.cleanup_expired_board_room() to service_role;

-- -----------------------------------------------------------------------------
-- 5. EXTEND `admin_list_board_room()` TO ALSO RETURN `raceAlertsEnabled`
-- -----------------------------------------------------------------------------
create or replace function public.admin_list_board_room()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb := '[]'::jsonb;
  v_enabled boolean := true;
  v_alerts_enabled boolean := true;
begin
  perform public._assert_admin();
  perform public.cleanup_expired_board_room();

  select coalesce(value_bool, true)
    into v_enabled
    from public.app_settings
   where key = 'board_room_enabled';

  select coalesce(value_bool, true)
    into v_alerts_enabled
    from public.app_settings
   where key = 'race_alerts_enabled';

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'sessionId', s.id,
               'code', trim(s.code),
               'hostName', s.host_name,
               'gridSize', s.grid_size,
               'status', s.status,
               'isPublicBoard', s.is_public_board,
               'boardPostedAt', s.board_posted_at,
               'boardExpiresAt', s.board_expires_at,
               'boardHiddenAt', s.board_hidden_at,
               'boardHiddenReason', s.board_hidden_reason,
               'reportCount', coalesce(s.board_report_count, 0),
               'pendingRequests', (
                 select count(*)::integer
                   from public.board_join_requests r
                  where r.session_id = s.id
                    and r.status = 'pending'
                    and r.expires_at > now()
               ),
               'communitySponsorId', p.sponsor_id,
               'hostBanned', exists (
                 select 1 from public.board_banned_devices b
                  where b.device_id = s.host_device_id
               )
             )
             order by coalesce(s.board_posted_at, s.created_at) desc
           ),
           '[]'::jsonb
         )
    into v_rows
    from public.online_duel_sessions s
    left join public.puzzles p on p.id = s.community_puzzle_id
   where s.board_posted_at is not null
     and s.created_at >= now() - interval '7 days';

  return jsonb_build_object(
    'enabled', coalesce(v_enabled, true),
    'raceAlertsEnabled', coalesce(v_alerts_enabled, true),
    'listings', v_rows
  );
end;
$$;

grant execute on function public.admin_list_board_room() to authenticated, service_role;
revoke execute on function public.admin_list_board_room() from public, anon;

-- -----------------------------------------------------------------------------
-- 6. ALLOWLIST 3 NEW ZERO-PII ANALYTICS EVENTS
--    `push_prompt_shown`, `push_permission_result`, `board_widget_tap`
-- -----------------------------------------------------------------------------
alter table public.analytics_events drop constraint if exists analytics_events_name_check;
alter table public.analytics_events
  add constraint analytics_events_name_check
  check (
    name in (
      'app_open',
      'puzzle_start',
      'puzzle_complete',
      'puzzle_abandon',
      'photo_publish_started',
      'photo_published',
      'photo_reported',
      'duel_created',
      'duel_joined',
      'duel_finished',
      'duel_abandoned',
      'coins_earned',
      'coins_spent',
      'share_clicked',
      'install_prompt_shown',
      'install_completed',
      'sponsor_impression',
      'sponsor_click',
      'board_listing_created',
      'board_join_requested',
      'board_join_accepted',
      'board_join_rejected',
      'board_listing_expired',
      'push_prompt_shown',
      'push_permission_result',
      'board_widget_tap'
    )
  );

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
  v_type text;
  v_str text;
  v_num numeric;
  v_recent_count integer;
  v_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  new.created_at := now();

  if new.device_id is null or char_length(trim(new.device_id)) < 4 or char_length(new.device_id) > 64 then
    raise exception 'Invalid analytics device_id' using errcode = '22023';
  end if;
  if new.session_id is null or char_length(trim(new.session_id)) < 4 or char_length(new.session_id) > 64 then
    raise exception 'Invalid analytics session_id' using errcode = '22023';
  end if;

  if new.props is null then
    new.props := '{}'::jsonb;
  end if;
  if jsonb_typeof(new.props) <> 'object' then
    raise exception 'Analytics props must be a JSON object' using errcode = '22023';
  end if;

  case new.name
    when 'app_open' then
      v_allowed_keys := array['first_open', 'install_mode'];
    when 'puzzle_start' then
      v_allowed_keys := array['size', 'source', 'sponsor_id'];
    when 'puzzle_complete' then
      v_allowed_keys := array['size', 'source', 'seconds', 'moves', 'coins_awarded', 'sponsor_id'];
    when 'puzzle_abandon' then
      v_allowed_keys := array['size', 'source', 'seconds_spent'];
    when 'photo_publish_started' then
      v_allowed_keys := array['category'];
    when 'photo_published' then
      v_allowed_keys := array['category', 'status'];
    when 'photo_reported' then
      v_allowed_keys := array['reason'];
    when 'duel_created', 'duel_joined', 'duel_abandoned' then
      v_allowed_keys := array['sponsor_id'];
    when 'duel_finished' then
      v_allowed_keys := array['winner', 'sponsor_id'];
    when 'coins_earned', 'coins_spent' then
      v_allowed_keys := array['amount', 'reason'];
    when 'share_clicked' then
      v_allowed_keys := array['type', 'sponsor_id'];
    when 'install_prompt_shown', 'install_completed', 'push_prompt_shown' then
      v_allowed_keys := array[]::text[];
    when 'sponsor_impression', 'sponsor_click' then
      v_allowed_keys := array['sponsor_id', 'placement'];
    when 'board_listing_created' then
      v_allowed_keys := array['grid_size', 'photo_source', 'sponsor_id'];
    when 'board_join_requested', 'board_join_accepted', 'board_listing_expired' then
      v_allowed_keys := array['grid_size', 'sponsor_id'];
    when 'board_join_rejected' then
      v_allowed_keys := array['grid_size', 'reason', 'sponsor_id'];
    when 'push_permission_result' then
      v_allowed_keys := array['result'];
    when 'board_widget_tap' then
      v_allowed_keys := array['screen'];
    else
      raise exception 'Unknown analytics event name: %', new.name using errcode = '23514';
  end case;

  -- Silently drop malformed optional sponsor_id on duel/share/board events
  if new.name in (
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
  ) and new.props ? 'sponsor_id' then
    if jsonb_typeof(new.props -> 'sponsor_id') <> 'string'
       or not (lower(trim(new.props ->> 'sponsor_id')) ~ v_uuid_re) then
      new.props := new.props - 'sponsor_id';
    else
      new.props := jsonb_set(new.props, '{sponsor_id}', to_jsonb(lower(trim(new.props ->> 'sponsor_id'))));
    end if;
  end if;

  for v_key, v_val in select * from jsonb_each(new.props) loop
    if not (v_key = any(v_allowed_keys)) then
      raise exception 'Disallowed analytics prop key "%" for event "%"', v_key, new.name using errcode = '23514';
    end if;

    v_type := jsonb_typeof(v_val);
    if v_type not in ('string', 'number', 'boolean') then
      raise exception 'Analytics prop "%" must be a scalar value', v_key using errcode = '23514';
    end if;

    if v_type = 'string' then
      v_str := v_val #>> '{}';
      if char_length(v_str) > 64 then
        raise exception 'Analytics string prop "%" exceeds 64 chars', v_key using errcode = '23514';
      end if;

      if v_key = 'sponsor_id' and new.name in ('puzzle_start', 'puzzle_complete') then
        if not (lower(trim(v_str)) ~ v_uuid_re) then
          raise exception 'Invalid analytics sponsor_id UUID format' using errcode = '23514';
        end if;
        new.props := jsonb_set(new.props, '{sponsor_id}', to_jsonb(lower(trim(v_str))));
      elsif v_key = 'photo_source' and new.name = 'board_listing_created' then
        if v_str not in ('my_photo', 'community') then
          raise exception 'Invalid board_listing_created photo_source' using errcode = '23514';
        end if;
      elsif v_key = 'reason' and new.name = 'board_join_rejected' then
        if v_str not in ('host_rejected', 'rejected', 'expired', 'cancelled') then
          raise exception 'Invalid board_join_rejected reason' using errcode = '23514';
        end if;
      elsif v_key = 'result' and new.name = 'push_permission_result' then
        if v_str not in ('granted', 'denied', 'dismissed') then
          raise exception 'Invalid push_permission_result value' using errcode = '23514';
        end if;
      elsif v_key = 'screen' and new.name = 'board_widget_tap' then
        if v_str not in ('home', 'boards') then
          raise exception 'Invalid board_widget_tap screen value' using errcode = '23514';
        end if;
      end if;
    elsif v_type = 'number' then
      v_num := (v_val #>> '{}')::numeric;
      if v_num < 0 or v_num > 1000000 then
        raise exception 'Analytics numeric prop "%" out of bounds', v_key using errcode = '23514';
      end if;
      if v_key = 'grid_size' and v_num not in (3, 4, 5) then
        raise exception 'Invalid analytics grid_size value' using errcode = '23514';
      end if;
    end if;
  end loop;

  select count(*)::integer
    into v_recent_count
    from public.analytics_events
   where device_id = new.device_id
     and created_at >= now() - interval '1 minute';

  if v_recent_count >= 120 then
    raise exception 'Analytics rate limit exceeded' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. EXTEND `admin_get_analytics_stats` WITH `raceAlertsFunnel`
-- -----------------------------------------------------------------------------
create or replace function public.admin_get_analytics_stats(
  p_range text default '7d'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer;
  v_since timestamptz;
  v_today_start timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
  v_dau integer := 0;
  v_wau integer := 0;
  v_mau integer := 0;
  v_new_today integer := 0;
  v_returning_today integer := 0;
  v_d1_eligible integer := 0;
  v_d1_retained integer := 0;
  v_d7_eligible integer := 0;
  v_d7_retained integer := 0;
  v_puzzles_started integer := 0;
  v_puzzles_completed integer := 0;
  v_puzzles_abandoned integer := 0;
  v_duels_created integer := 0;
  v_duels_finished integer := 0;
  v_duels_abandoned integer := 0;
  v_coins_earned bigint := 0;
  v_coins_spent bigint := 0;
  v_install_shown integer := 0;
  v_install_done integer := 0;
  v_shares_total integer := 0;
  v_board_listings integer := 0;
  v_board_requests integer := 0;
  v_board_accepted integer := 0;
  v_board_rejected integer := 0;
  v_board_expired integer := 0;
  v_push_prompts integer := 0;
  v_push_granted integer := 0;
  v_push_denied integer := 0;
  v_push_dismissed integer := 0;
  v_widget_taps integer := 0;
  v_daily_series jsonb := '[]'::jsonb;
  v_size_breakdown jsonb := '[]'::jsonb;
  v_source_breakdown jsonb := '[]'::jsonb;
  v_share_breakdown jsonb := '[]'::jsonb;
  v_sponsor_report jsonb := '[]'::jsonb;
begin
  perform public._assert_admin();

  v_days := case p_range
    when 'today' then 1
    when '7d' then 7
    when '30d' then 30
    else null
  end;

  v_since := case
    when v_days is null then '-infinity'::timestamptz
    when v_days = 1 then v_today_start
    else v_today_start - ((v_days - 1) || ' days')::interval
  end;

  select count(distinct device_id)::integer into v_dau
    from public.analytics_events where created_at >= v_today_start;

  select count(distinct device_id)::integer into v_wau
    from public.analytics_events where created_at >= v_today_start - interval '6 days';

  select count(distinct device_id)::integer into v_mau
    from public.analytics_events where created_at >= v_today_start - interval '29 days';

  with first_seen as (
    select device_id, min(created_at) as first_at
      from public.analytics_events
     group by device_id
  ),
  today_devices as (
    select distinct device_id
      from public.analytics_events
     where created_at >= v_today_start
  )
  select
    count(*) filter (where f.first_at >= v_today_start)::integer,
    count(*) filter (where f.first_at < v_today_start)::integer
    into v_new_today, v_returning_today
    from today_devices t
    join first_seen f on f.device_id = t.device_id;

  with first_seen_day as (
    select device_id, date_trunc('day', min(created_at) at time zone 'utc')::date as cohort_day
      from public.analytics_events
     group by device_id
  ),
  active_days as (
    select distinct device_id, date_trunc('day', created_at at time zone 'utc')::date as active_day
      from public.analytics_events
  )
  select
    count(*) filter (where f.cohort_day <= (current_date - 1))::integer,
    count(*) filter (
      where f.cohort_day <= (current_date - 1)
        and exists (
          select 1 from active_days a
           where a.device_id = f.device_id
             and a.active_day = f.cohort_day + 1
        )
    )::integer,
    count(*) filter (where f.cohort_day <= (current_date - 7))::integer,
    count(*) filter (
      where f.cohort_day <= (current_date - 7)
        and exists (
          select 1 from active_days a
           where a.device_id = f.device_id
             and a.active_day = f.cohort_day + 7
        )
    )::integer
    into v_d1_eligible, v_d1_retained, v_d7_eligible, v_d7_retained
    from first_seen_day f;

  select
    count(*) filter (where name = 'puzzle_start')::integer,
    count(*) filter (where name = 'puzzle_complete')::integer,
    count(*) filter (where name = 'puzzle_abandon')::integer,
    count(*) filter (where name = 'duel_created')::integer,
    count(*) filter (where name = 'duel_finished')::integer,
    count(*) filter (where name = 'duel_abandoned')::integer,
    coalesce(sum(case when name = 'coins_earned' then nullif(props->>'amount', '')::bigint else 0 end), 0),
    coalesce(sum(case when name = 'coins_spent' then nullif(props->>'amount', '')::bigint else 0 end), 0),
    count(*) filter (where name = 'install_prompt_shown')::integer,
    count(*) filter (where name = 'install_completed')::integer,
    count(*) filter (where name = 'share_clicked')::integer,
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
    into
      v_puzzles_started, v_puzzles_completed, v_puzzles_abandoned,
      v_duels_created, v_duels_finished, v_duels_abandoned,
      v_coins_earned, v_coins_spent,
      v_install_shown, v_install_done, v_shares_total,
      v_board_listings, v_board_requests, v_board_accepted, v_board_rejected, v_board_expired,
      v_push_prompts, v_push_granted, v_push_denied, v_push_dismissed, v_widget_taps
    from public.analytics_events
   where created_at >= v_since;

  with first_seen_day as (
    select device_id, date_trunc('day', min(created_at) at time zone 'utc')::date as cohort_day
      from public.analytics_events
     group by device_id
  ),
  per_day as (
    select
      date_trunc('day', e.created_at at time zone 'utc')::date as day,
      count(distinct e.device_id)::integer as active_devices,
      count(distinct e.device_id) filter (
        where f.cohort_day = date_trunc('day', e.created_at at time zone 'utc')::date
      )::integer as new_devices,
      count(*) filter (where e.name = 'puzzle_start')::integer as puzzles_started,
      count(*) filter (where e.name = 'puzzle_complete')::integer as puzzles_completed,
      count(*) filter (where e.name = 'duel_created')::integer as duels_created,
      count(*) filter (where e.name = 'duel_finished')::integer as duels_finished
      from public.analytics_events e
      left join first_seen_day f on f.device_id = e.device_id
     where e.created_at >= v_since
     group by 1
     order by 1 asc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'day', to_char(day, 'YYYY-MM-DD'),
    'activeDevices', active_devices,
    'newDevices', new_devices,
    'returningDevices', greatest(0, active_devices - new_devices),
    'puzzlesStarted', puzzles_started,
    'puzzlesCompleted', puzzles_completed,
    'duelsCreated', duels_created,
    'duelsFinished', duels_finished
  )), '[]'::jsonb)
    into v_daily_series
    from per_day;

  with by_size as (
    select
      coalesce(nullif(props->>'size', '')::integer, 0) as grid_size,
      count(*) filter (where name = 'puzzle_start')::integer as started,
      count(*) filter (where name = 'puzzle_complete')::integer as completed
      from public.analytics_events
     where created_at >= v_since
       and name in ('puzzle_start', 'puzzle_complete')
       and coalesce(nullif(props->>'size', '')::integer, 0) in (3, 4, 5)
     group by 1
     order by 1 asc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'size', grid_size,
    'started', started,
    'completed', completed
  )), '[]'::jsonb)
    into v_size_breakdown
    from by_size;

  with by_source as (
    select
      coalesce(nullif(props->>'source', ''), 'unknown') as source,
      count(*)::integer as count
      from public.analytics_events
     where created_at >= v_since
       and name = 'puzzle_start'
     group by 1
     order by 2 desc
  )
  select coalesce(jsonb_agg(jsonb_build_object('source', source, 'count', count)), '[]'::jsonb)
    into v_source_breakdown
    from by_source;

  with by_share as (
    select
      coalesce(nullif(props->>'type', ''), 'unknown') as type,
      count(*)::integer as count
      from public.analytics_events
     where created_at >= v_since
       and name = 'share_clicked'
     group by 1
     order by 2 desc
  )
  select coalesce(jsonb_agg(jsonb_build_object('type', type, 'count', count)), '[]'::jsonb)
    into v_share_breakdown
    from by_share;

  with sponsor_agg as (
    select
      coalesce(nullif(props->>'sponsor_id', ''), 'unknown') as sponsor_id,
      coalesce(nullif(props->>'placement', ''), 'unknown') as placement,
      count(distinct session_id) filter (where name = 'sponsor_impression')::integer as impressions,
      count(distinct session_id) filter (where name = 'sponsor_click')::integer as clicks
      from public.analytics_events
     where created_at >= v_since
       and name in ('sponsor_impression', 'sponsor_click')
     group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'sponsorId', a.sponsor_id,
    'sponsorName', coalesce(s.name, a.sponsor_id),
    'placement', a.placement,
    'impressions', a.impressions,
    'clicks', a.clicks,
    'ctr', case when a.impressions > 0 and a.clicks <= a.impressions
                then round((a.clicks::numeric / a.impressions::numeric) * 100, 2)
                else null end
  ) order by a.impressions desc, a.clicks desc), '[]'::jsonb)
    into v_sponsor_report
    from sponsor_agg a
    left join public.sponsors s on s.id::text = a.sponsor_id;

  return jsonb_build_object(
    'range', p_range,
    'activeDevices', jsonb_build_object(
      'dau', v_dau,
      'wau', v_wau,
      'mau', v_mau,
      'newToday', v_new_today,
      'returningToday', v_returning_today
    ),
    'retention', jsonb_build_object(
      'd1Eligible', v_d1_eligible,
      'd1Retained', v_d1_retained,
      'd1Rate', case when v_d1_eligible > 0 then round((v_d1_retained::numeric / v_d1_eligible::numeric) * 100, 1) else null end,
      'd7Eligible', v_d7_eligible,
      'd7Retained', v_d7_retained,
      'd7Rate', case when v_d7_eligible > 0 then round((v_d7_retained::numeric / v_d7_eligible::numeric) * 100, 1) else null end
    ),
    'puzzles', jsonb_build_object(
      'started', v_puzzles_started,
      'completed', v_puzzles_completed,
      'abandoned', v_puzzles_abandoned,
      'completionRate', case when v_puzzles_started > 0 then round((v_puzzles_completed::numeric / v_puzzles_started::numeric) * 100, 1) else null end,
      'bySize', v_size_breakdown,
      'bySource', v_source_breakdown
    ),
    'duels', jsonb_build_object(
      'created', v_duels_created,
      'finished', v_duels_finished,
      'abandoned', v_duels_abandoned
    ),
    'boardRoomFunnel', jsonb_build_object(
      'listings', v_board_listings,
      'requests', v_board_requests,
      'accepted', v_board_accepted,
      'rejected', v_board_rejected,
      'expired', v_board_expired,
      'acceptanceRate', case when v_board_requests > 0 then round((v_board_accepted::numeric / v_board_requests::numeric) * 100, 1) else null end
    ),
    'raceAlertsFunnel', jsonb_build_object(
      'promptsShown', v_push_prompts,
      'granted', v_push_granted,
      'denied', v_push_denied,
      'dismissed', v_push_dismissed,
      'grantedRate', case when v_push_prompts > 0 then round((v_push_granted::numeric / v_push_prompts::numeric) * 100, 1) else null end,
      'widgetTaps', v_widget_taps
    ),
    'coins', jsonb_build_object(
      'earned', v_coins_earned,
      'spent', v_coins_spent
    ),
    'installs', jsonb_build_object(
      'promptsShown', v_install_shown,
      'completed', v_install_done,
      'conversionRate', case when v_install_shown > 0 then round((v_install_done::numeric / v_install_shown::numeric) * 100, 1) else null end
    ),
    'shares', jsonb_build_object(
      'total', v_shares_total,
      'byType', v_share_breakdown
    ),
    'sponsorReport', v_sponsor_report,
    'dailySeries', v_daily_series
  );
end;
$$;

grant execute on function public.admin_get_analytics_stats(text) to authenticated, service_role;
revoke execute on function public.admin_get_analytics_stats(text) from public, anon;

notify pgrst, 'reload schema';
