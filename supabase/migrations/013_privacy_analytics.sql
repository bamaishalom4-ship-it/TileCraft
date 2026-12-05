-- =============================================================================
-- TileCraft Migration 013: Privacy-Friendly First-Party Analytics & Admin Stats
-- =============================================================================
-- IMPORTANT:
--   * Back up your Supabase database before applying migrations.
--   * Do NOT run automatically against production; apply manually via SQL Editor.
--   * Zero personal data: stores only random anonymous device_id, session_id,
--     strictly allowlisted event names, and small primitive JSON properties.
--   * RLS: anyone (anon / authenticated) can INSERT only; ONLY verified admins
--     (public.is_admin(auth.uid())) can READ.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. RAW ANALYTICS EVENTS TABLE (Insert-only for players; Read-only for admins)
-- -----------------------------------------------------------------------------
create table if not exists public.analytics_events (
  id bigserial primary key,
  device_id text not null check (char_length(device_id) between 8 and 128),
  session_id text not null check (char_length(session_id) between 8 and 128),
  name text not null check (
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
      'sponsor_impression',
      'sponsor_click',
      'share_clicked',
      'install_prompt_shown',
      'install_completed'
    )
  ),
  props jsonb not null default '{}'::jsonb check (pg_column_size(props) <= 2048),
  created_at timestamptz not null default now()
);

-- Required indexes on name and created_at, plus device cohort index for retention
create index if not exists idx_analytics_events_name
  on public.analytics_events (name, created_at desc);

create index if not exists idx_analytics_events_created_at
  on public.analytics_events (created_at desc);

create index if not exists idx_analytics_events_device_created
  on public.analytics_events (device_id, created_at asc);

alter table public.analytics_events enable row level security;

-- RLS Policies: INSERT only for public/players; SELECT strictly for admins
drop policy if exists "Anyone can insert analytics events" on public.analytics_events;
create policy "Anyone can insert analytics events"
  on public.analytics_events for insert
  to anon, authenticated
  with check (true);

drop policy if exists "Only admins can read analytics events" on public.analytics_events;
create policy "Only admins can read analytics events"
  on public.analytics_events for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- Explicit table & sequence grants (anon CANNOT select/update/delete)
revoke all on public.analytics_events from public, anon, authenticated;
grant insert on public.analytics_events to anon, authenticated;
grant select on public.analytics_events to authenticated; -- filtered by is_admin() RLS
grant all on public.analytics_events to service_role;
grant usage, select on sequence public.analytics_events_id_seq to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. ANALYTICS VIEWS (security_invoker = true so RLS strictly enforces admin-only)
-- -----------------------------------------------------------------------------

-- Daily active devices & new devices per UTC day
create or replace view public.analytics_daily_active_devices
with (security_invoker = true)
as
with first_seen as (
  select device_id, date_trunc('day', min(created_at) at time zone 'utc')::date as first_day
    from public.analytics_events
   group by device_id
),
daily as (
  select date_trunc('day', created_at at time zone 'utc')::date as day,
         device_id
    from public.analytics_events
   group by 1, 2
)
select d.day,
       count(distinct d.device_id)::integer as active_devices,
       count(distinct case when f.first_day = d.day then d.device_id end)::integer as new_devices
  from daily d
  join first_seen f on f.device_id = d.device_id
 group by d.day
 order by d.day desc;

-- Daily puzzles started, completed, abandoned & completion rate
create or replace view public.analytics_daily_puzzles
with (security_invoker = true)
as
select date_trunc('day', created_at at time zone 'utc')::date as day,
       count(*) filter (where name = 'puzzle_start')::integer as started,
       count(*) filter (where name = 'puzzle_complete')::integer as completed,
       count(*) filter (where name = 'puzzle_abandon')::integer as abandoned,
       case
         when count(*) filter (where name = 'puzzle_start') > 0
         then round(
           (count(*) filter (where name = 'puzzle_complete')::numeric * 100.0)
           / count(*) filter (where name = 'puzzle_start')::numeric,
           1
         )
         else 0
       end as completion_rate
  from public.analytics_events
 where name in ('puzzle_start', 'puzzle_complete', 'puzzle_abandon')
 group by 1
 order by 1 desc;

-- Daily duels created, joined, finished, abandoned
create or replace view public.analytics_daily_duels
with (security_invoker = true)
as
select date_trunc('day', created_at at time zone 'utc')::date as day,
       count(*) filter (where name = 'duel_created')::integer as created,
       count(*) filter (where name = 'duel_joined')::integer as joined,
       count(*) filter (where name = 'duel_finished')::integer as finished,
       count(*) filter (where name = 'duel_abandoned')::integer as abandoned
  from public.analytics_events
 where name in ('duel_created', 'duel_joined', 'duel_finished', 'duel_abandoned')
 group by 1
 order by 1 desc;

-- Sponsor impressions, clicks & CTR per sponsor and placement
create or replace view public.analytics_sponsor_summary
with (security_invoker = true)
as
select coalesce(e.props->>'sponsor_id', 'unknown') as sponsor_id,
       coalesce(s.name, e.props->>'sponsor_id', 'Unknown Sponsor') as sponsor_name,
       coalesce(e.props->>'placement', 'unknown') as placement,
       count(*) filter (where e.name = 'sponsor_impression')::integer as impressions,
       count(*) filter (where e.name = 'sponsor_click')::integer as clicks,
       case
         when count(*) filter (where e.name = 'sponsor_impression') > 0
         then round(
           (count(*) filter (where e.name = 'sponsor_click')::numeric * 100.0)
           / count(*) filter (where e.name = 'sponsor_impression')::numeric,
           2
         )
         else 0
       end as ctr
  from public.analytics_events e
  left join public.sponsors s on s.id::text = e.props->>'sponsor_id'
 where e.name in ('sponsor_impression', 'sponsor_click')
 group by 1, 2, 3
 order by impressions desc, clicks desc;

grant select on public.analytics_daily_active_devices to authenticated, service_role;
grant select on public.analytics_daily_puzzles to authenticated, service_role;
grant select on public.analytics_daily_duels to authenticated, service_role;
grant select on public.analytics_sponsor_summary to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. ADMIN STATS RPC (Owner & Moderator read access; strictly denies non-admins)
--    Supports ranges: 'today', '7d', '30d', 'all'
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
  v_today date := (now() at time zone 'utc')::date;
  v_since timestamptz;
  v_active_devices integer := 0;
  v_new_devices integer := 0;
  v_puzzles_started integer := 0;
  v_puzzles_completed integer := 0;
  v_puzzles_abandoned integer := 0;
  v_completion_rate numeric := 0;
  v_avg_puzzles_per_device numeric := 0;
  v_d1_eligible integer := 0;
  v_d1_returned integer := 0;
  v_d1_rate numeric := 0;
  v_d7_eligible integer := 0;
  v_d7_returned integer := 0;
  v_d7_rate numeric := 0;
  v_duels_created integer := 0;
  v_duels_finished integer := 0;
  v_duels_abandoned integer := 0;
  v_total_events integer := 0;
  v_daily_series jsonb := '[]'::jsonb;
  v_sponsor_report jsonb := '[]'::jsonb;
begin
  -- Server-enforced RBAC: both owner and moderator may read Stats
  perform public._assert_admin();

  if v_clean_range not in ('today', '7d', '30d', 'all') then
    v_clean_range := '7d';
  end if;

  v_since := case v_clean_range
    when 'today' then date_trunc('day', now() at time zone 'utc')
    when '7d' then date_trunc('day', now() at time zone 'utc') - interval '6 days'
    when '30d' then date_trunc('day', now() at time zone 'utc') - interval '29 days'
    else '1970-01-01'::timestamptz
  end;

  -- Summary counts within range
  select count(*)::integer,
         count(distinct device_id)::integer,
         count(*) filter (where name = 'puzzle_start')::integer,
         count(*) filter (where name = 'puzzle_complete')::integer,
         count(*) filter (where name = 'puzzle_abandon')::integer,
         count(*) filter (where name = 'duel_created')::integer,
         count(*) filter (where name = 'duel_finished')::integer,
         count(*) filter (where name = 'duel_abandoned')::integer
    into v_total_events,
         v_active_devices,
         v_puzzles_started,
         v_puzzles_completed,
         v_puzzles_abandoned,
         v_duels_created,
         v_duels_finished,
         v_duels_abandoned
    from public.analytics_events
   where created_at >= v_since;

  -- New devices & Day-1 / Day-7 return rates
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

  -- Daily series (active devices, new devices, puzzles, duels)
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

  -- Sponsor impressions, clicks & CTR within range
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
    'dailySeries', v_daily_series,
    'sponsorReport', v_sponsor_report
  );
end;
$$;

grant execute on function public.admin_get_analytics_stats(text) to authenticated, service_role;
revoke execute on function public.admin_get_analytics_stats(text) from public, anon;

-- -----------------------------------------------------------------------------
-- 4. 180-DAY RETENTION RULE (Purges raw events older than 180 days)
-- -----------------------------------------------------------------------------
create or replace function public.purge_old_analytics_events()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer := 0;
begin
  delete from public.analytics_events
   where created_at < now() - interval '180 days';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.purge_old_analytics_events() from public, anon, authenticated;
grant execute on function public.purge_old_analytics_events() to service_role;

-- Optional automatic daily schedule (if pg_cron extension is enabled in Supabase):
--   select cron.schedule(
--     'tilecraft-purge-old-analytics',
--     '15 3 * * *',
--     $$select public.purge_old_analytics_events();$$
--   );
-- Manual alternative (run periodically in Supabase SQL Editor):
--   select public.purge_old_analytics_events();

notify pgrst, 'reload schema';
