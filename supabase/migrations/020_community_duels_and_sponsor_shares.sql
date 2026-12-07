-- =============================================================================
-- TileCraft Migration 020: Community Photos in Online Duels + Sponsor Tracking
--                          for Duels & Shares (Extends Migration 019)
-- =============================================================================
-- LOCAL ONLY — DO NOT APPLY TO PRODUCTION UNTIL EXPLICITLY APPROVED.
-- Does NOT modify Migration 019. Apply AFTER 019 when approved.
--
-- Scope:
--   1. Add nullable `community_puzzle_id` column on `public.online_duel_sessions`
--      so community-photo duels reference `public.puzzles(id)` directly without
--      copying public images into the private `duel-photos` bucket.
--   2. Update `public.enforce_analytics_event_integrity()` to allow optional
--      strictly validated UUID `sponsor_id` on:
--        - `puzzle_start`, `puzzle_complete` (from 019)
--        - `duel_created`, `duel_joined`, `duel_finished`, `duel_abandoned`
--        - `share_clicked` (preserving `daily` and `result_card`, adding `duel_invite`)
--      Events without `sponsor_id` continue working identically (old clients safe).
--   3. Extend `public.admin_get_sponsor_report(uuid[], text)` (preserving all
--      RBAC + aal2 MFA checks, Africa/Lagos boundaries, and zero PII):
--        - Real counts for "Races played on this sponsor's photos"
--          (`duel_created` & `duel_finished` with `sponsor_id`), with
--          `trackedFromDate` and `not_tracked` for pre-tracking ranges (never 0).
--        - Sponsor-attributed shares by type (`share_clicked` with `sponsor_id`),
--          with `trackedFromDate` and `not_tracked` for pre-tracking ranges.
--        - Daily share card date-joined attribution (`dailyShares`) kept intact.
--
-- Deployment Order (when approved):
--   Step 1: Ensure Migration 019 is applied in Supabase SQL Editor.
--   Step 2: Apply this Migration 020 in Supabase SQL Editor.
--   Step 3: Deploy updated `online-duel` Edge Function (`--no-verify-jwt`).
--   Step 4: Deploy updated TileCraft web app to Vercel.
--
-- Rollback Plan:
--   1. Roll back Vercel deployment to prior commit (`c551416`).
--   2. Redeploy prior `online-duel` Edge Function (v7).
--   3. Re-run `enforce_analytics_event_integrity()` and `admin_get_sponsor_report()`
--      from Migration 019. Keep nullable `community_puzzle_id` column (safe no-op
--      for old code; avoids dropping historical session references).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. COMMUNITY PHOTO REFERENCE ON `online_duel_sessions`
-- -----------------------------------------------------------------------------
alter table public.online_duel_sessions
  add column if not exists community_puzzle_id uuid null references public.puzzles(id) on delete set null;

create index if not exists idx_online_duel_sessions_community_puzzle
  on public.online_duel_sessions (community_puzzle_id)
  where community_puzzle_id is not null;

-- -----------------------------------------------------------------------------
-- 2. EXTEND `enforce_analytics_event_integrity()` FOR DUEL & SHARE `sponsor_id`
-- -----------------------------------------------------------------------------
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
  v_raw_sponsor text;
  v_share_type text;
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
      v_allowed_keys := array['size', 'source', 'sponsor_id'];
    when 'puzzle_complete' then
      v_allowed_keys := array['size', 'source', 'seconds', 'moves', 'coins_awarded', 'sponsor_id'];
    when 'puzzle_abandon' then
      v_allowed_keys := array['size', 'source', 'seconds'];
    when 'duel_created', 'duel_joined', 'duel_abandoned' then
      v_allowed_keys := array['sponsor_id'];
    when 'duel_finished' then
      v_allowed_keys := array['winner', 'sponsor_id'];
    when 'coins_earned', 'coins_spent' then
      v_allowed_keys := array['reason'];
    when 'sponsor_impression', 'sponsor_click' then
      v_allowed_keys := array['sponsor_id', 'placement'];
    when 'share_clicked' then
      v_allowed_keys := array['type', 'sponsor_id'];
    when 'photo_publish_started',
         'photo_published',
         'photo_reported',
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

  -- Validate allowlisted share_clicked.type values
  if new.name = 'share_clicked' and (new.props ? 'type') then
    v_share_type := coalesce(new.props->>'type', '');
    if v_share_type not in ('result_card', 'daily', 'duel_invite') then
      raise exception 'Disallowed share_clicked type: %', v_share_type using errcode = '23514';
    end if;
  end if;

  -- Validate optional UUID `sponsor_id` on puzzle, duel, and share events
  if new.name in (
    'puzzle_start',
    'puzzle_complete',
    'duel_created',
    'duel_joined',
    'duel_finished',
    'duel_abandoned',
    'share_clicked'
  ) and (new.props ? 'sponsor_id') then
    if jsonb_typeof(new.props->'sponsor_id') <> 'string' then
      raise exception 'Invalid analytics sponsor_id: must be a UUID string' using errcode = '23514';
    end if;
    v_raw_sponsor := trim(new.props->>'sponsor_id');
    if v_raw_sponsor !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid analytics sponsor_id UUID format' using errcode = '23514';
    end if;
    new.props := jsonb_set(new.props, '{sponsor_id}', to_jsonb(lower(v_raw_sponsor)), true);
  end if;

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

-- -----------------------------------------------------------------------------
-- 3. EXTEND `admin_get_sponsor_report` WITH DUEL RACES & SHARES PER SPONSOR
-- -----------------------------------------------------------------------------
create or replace function public.admin_get_sponsor_report(
  p_sponsor_ids uuid[],
  p_range text default '30d'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_clean_range text := lower(trim(coalesce(p_range, '30d')));
  v_today_lagos date := (now() at time zone 'Africa/Lagos')::date;
  v_from date;
  v_to date;
  v_start_ts timestamptz;
  v_end_excl_ts timestamptz;
  v_ids uuid[] := coalesce(p_sponsor_ids, array[]::uuid[]);
  v_id_texts text[];
  v_earliest_event_day date;
  v_earliest_sponsor_day date;
  v_photo_tracking_start date;
  v_photo_status text := 'not_tracked';
  v_photo_start_ts timestamptz;
  v_duel_tracking_start date;
  v_duel_status text := 'not_tracked';
  v_duel_start_ts timestamptz;
  v_duels_created integer := null;
  v_duels_finished integer := null;
  v_share_tracking_start date;
  v_share_status text := 'not_tracked';
  v_share_start_ts timestamptz;
  v_sponsor_shares_total integer := null;
  v_sponsor_shares_by_type jsonb := '[]'::jsonb;
  v_total_impressions integer := 0;
  v_total_clicks integer := 0;
  v_total_ctr numeric := null;
  v_photo_starts integer := null;
  v_photo_solves integer := null;
  v_photo_completion_rate numeric := null;
  v_photo_by_placement jsonb := '[]'::jsonb;
  v_daily_shares integer := 0;
  v_linked_daily_days integer := 0;
  v_placements jsonb := '[]'::jsonb;
  v_placement_breakdown jsonb := '[]'::jsonb;
  v_daily_trend jsonb := '[]'::jsonb;
  v_trend_from date;
  v_configured_pack boolean := false;
  v_configured_featured boolean := false;
  v_configured_race boolean := false;
  v_brand_name text := '';
begin
  -- Reuse exact admin RBAC + TOTP MFA (aal2) enforcement
  perform public._assert_admin();

  if v_clean_range not in ('7d', '30d', 'this_month', 'last_month', 'all') then
    v_clean_range := '30d';
  end if;

  select coalesce(array_agg(distinct lower(x::text)), array[]::text[])
    into v_id_texts
    from unnest(v_ids) as x
   where x is not null;

  -- Load configured placement rows for the selected sponsor IDs
  select coalesce(min(s.name), ''),
         coalesce(bool_or(s.placement = 'sponsored_pack' and s.deleted_at is null), false),
         coalesce(bool_or(s.placement = 'featured_community_pick' and s.deleted_at is null), false),
         coalesce(bool_or(s.placement = 'branded_race_room' and s.deleted_at is null), false),
         min((s.starts_at at time zone 'Africa/Lagos')::date),
         coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id', s.id::text,
               'placement', s.placement,
               'isActive', s.is_active and s.deleted_at is null,
               'startsAt', s.starts_at,
               'endsAt', s.ends_at
             )
             order by s.placement asc
           ) filter (where s.deleted_at is null),
           '[]'::jsonb
         )
    into v_brand_name,
         v_configured_pack,
         v_configured_featured,
         v_configured_race,
         v_earliest_sponsor_day,
         v_placements
    from public.sponsors s
   where s.id = any(v_ids);

  -- Compute Africa/Lagos date boundaries
  if v_clean_range = '7d' then
    v_from := v_today_lagos - 6;
    v_to := v_today_lagos;
  elsif v_clean_range = '30d' then
    v_from := v_today_lagos - 29;
    v_to := v_today_lagos;
  elsif v_clean_range = 'this_month' then
    v_from := date_trunc('month', v_today_lagos)::date;
    v_to := v_today_lagos;
  elsif v_clean_range = 'last_month' then
    v_from := (date_trunc('month', v_today_lagos) - interval '1 month')::date;
    v_to := (date_trunc('month', v_today_lagos) - interval '1 day')::date;
  else
    select min((e.created_at at time zone 'Africa/Lagos')::date)
      into v_earliest_event_day
      from public.analytics_events e
     where e.props ? 'sponsor_id'
       and lower(e.props->>'sponsor_id') = any(v_id_texts);

    v_from := least(
      coalesce(v_earliest_event_day, v_today_lagos),
      coalesce(v_earliest_sponsor_day, v_today_lagos),
      v_today_lagos
    );
    if v_earliest_event_day is null and v_earliest_sponsor_day is null then
      v_from := v_today_lagos - 29;
    end if;
    v_to := v_today_lagos;
  end if;

  v_start_ts := (v_from::timestamp at time zone 'Africa/Lagos');
  v_end_excl_ts := ((v_to + 1)::timestamp at time zone 'Africa/Lagos');

  -- 1. Total impressions, clicks & CTR across sponsor placements
  select count(*) filter (where e.name = 'sponsor_impression')::integer,
         count(*) filter (where e.name = 'sponsor_click')::integer
    into v_total_impressions,
         v_total_clicks
    from public.analytics_events e
   where e.name in ('sponsor_impression', 'sponsor_click')
     and e.created_at >= v_start_ts
     and e.created_at < v_end_excl_ts
     and lower(coalesce(e.props->>'sponsor_id', '')) = any(v_id_texts);

  v_total_ctr := case
    when v_total_impressions > 0 then round((v_total_clicks::numeric * 100.0) / v_total_impressions::numeric, 2)
    else null
  end;

  -- 2. Placement breakdown (pack, featured, race_room + explicit daily_share Not tracked)
  with raw_placements as (
    select coalesce(e.props->>'placement', 'unknown') as placement,
           count(*) filter (where e.name = 'sponsor_impression')::integer as impressions,
           count(*) filter (where e.name = 'sponsor_click')::integer as clicks
      from public.analytics_events e
     where e.name in ('sponsor_impression', 'sponsor_click')
       and e.created_at >= v_start_ts
       and e.created_at < v_end_excl_ts
       and lower(coalesce(e.props->>'sponsor_id', '')) = any(v_id_texts)
     group by 1
  ),
  ordered_slots as (
    select 1 as ord, 'pack'::text as placement, 'Sponsored Pack'::text as label, v_configured_pack as configured, false as not_tracked
    union all
    select 2, 'featured', 'Featured Community Pick', v_configured_featured, false
    union all
    select 3, 'race_room', 'Race Room', v_configured_race, false
    union all
    select 4, 'daily_share', 'Daily Share Card', false, true
  )
  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'placement', os.placement,
               'label', os.label,
               'configured', os.configured,
               'notTracked', os.not_tracked,
               'impressions', case when os.not_tracked then null else coalesce(rp.impressions, 0) end,
               'clicks', case when os.not_tracked then null else coalesce(rp.clicks, 0) end,
               'ctr', case
                 when os.not_tracked then null
                 when coalesce(rp.impressions, 0) > 0
                   then round((coalesce(rp.clicks, 0)::numeric * 100.0) / rp.impressions::numeric, 2)
                 else null
               end
             )
             order by os.ord asc
           ),
           '[]'::jsonb
         )
    into v_placement_breakdown
    from ordered_slots os
    left join raw_placements rp on rp.placement = os.placement;

  -- 3. Daily trend (impressions & clicks per Africa/Lagos day)
  v_trend_from := case
    when (v_to - v_from) > 89 then v_to - 89
    else v_from
  end;

  with day_series as (
    select d::date as day
      from generate_series(v_trend_from, v_to, interval '1 day') as d
  ),
  per_day as (
    select (e.created_at at time zone 'Africa/Lagos')::date as day,
           count(*) filter (where e.name = 'sponsor_impression')::integer as impressions,
           count(*) filter (where e.name = 'sponsor_click')::integer as clicks
      from public.analytics_events e
     where e.name in ('sponsor_impression', 'sponsor_click')
       and e.created_at >= (v_trend_from::timestamp at time zone 'Africa/Lagos')
       and e.created_at < v_end_excl_ts
       and lower(coalesce(e.props->>'sponsor_id', '')) = any(v_id_texts)
     group by 1
  )
  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'day', to_char(ds.day, 'YYYY-MM-DD'),
               'impressions', coalesce(pd.impressions, 0),
               'clicks', coalesce(pd.clicks, 0)
             )
             order by ds.day asc
           ),
           '[]'::jsonb
         )
    into v_daily_trend
    from day_series ds
    left join per_day pd on pd.day = ds.day;

  -- 4. Sponsor photo puzzle starts & solves (Option B — tracked from first sponsor_id event date)
  select min((e.created_at at time zone 'Africa/Lagos')::date)
    into v_photo_tracking_start
    from public.analytics_events e
   where e.name in ('puzzle_start', 'puzzle_complete')
     and e.props ? 'sponsor_id';

  if v_photo_tracking_start is null or v_to < v_photo_tracking_start then
    v_photo_status := 'not_tracked';
  elsif v_from < v_photo_tracking_start then
    v_photo_status := 'partial';
  else
    v_photo_status := 'tracked';
  end if;

  if v_photo_status <> 'not_tracked' then
    v_photo_start_ts := greatest(
      v_start_ts,
      (v_photo_tracking_start::timestamp at time zone 'Africa/Lagos')
    );

    select count(*) filter (where e.name = 'puzzle_start')::integer,
           count(*) filter (where e.name = 'puzzle_complete')::integer
      into v_photo_starts,
           v_photo_solves
      from public.analytics_events e
     where e.name in ('puzzle_start', 'puzzle_complete')
       and e.created_at >= v_photo_start_ts
       and e.created_at < v_end_excl_ts
       and lower(coalesce(e.props->>'sponsor_id', '')) = any(v_id_texts);

    v_photo_completion_rate := case
      when coalesce(v_photo_starts, 0) > 0
        then round((coalesce(v_photo_solves, 0)::numeric * 100.0) / v_photo_starts::numeric, 1)
      else null
    end;

    with per_placement as (
      select case
               when e.props->>'source' = 'daily' then 'daily_puzzle'
               when s.placement = 'sponsored_pack' then 'pack'
               when s.placement = 'featured_community_pick' then 'featured'
               when s.placement = 'branded_race_room' then 'race_room'
               else 'other'
             end as placement_key,
             count(*) filter (where e.name = 'puzzle_start')::integer as starts,
             count(*) filter (where e.name = 'puzzle_complete')::integer as solves
        from public.analytics_events e
        left join public.sponsors s on lower(s.id::text) = lower(e.props->>'sponsor_id')
       where e.name in ('puzzle_start', 'puzzle_complete')
         and e.created_at >= v_photo_start_ts
         and e.created_at < v_end_excl_ts
         and lower(coalesce(e.props->>'sponsor_id', '')) = any(v_id_texts)
       group by 1
    )
    select coalesce(
             jsonb_agg(
               jsonb_build_object(
                 'placement', pp.placement_key,
                 'label', case pp.placement_key
                   when 'pack' then 'Sponsored Pack'
                   when 'featured' then 'Featured Community Pick'
                   when 'race_room' then 'Race Room'
                   when 'daily_puzzle' then 'Daily Puzzle'
                   else 'Linked Photo'
                 end,
                 'starts', pp.starts,
                 'solves', pp.solves,
                 'completionRate', case
                   when pp.starts > 0 then round((pp.solves::numeric * 100.0) / pp.starts::numeric, 1)
                   else null
                 end
               )
               order by pp.starts desc, pp.solves desc
             ),
             '[]'::jsonb
           )
      into v_photo_by_placement
      from per_placement pp;
  end if;

  -- 5. Races played on this sponsor's photos (Migration 020 — tracked from first duel sponsor_id date)
  select min((e.created_at at time zone 'Africa/Lagos')::date)
    into v_duel_tracking_start
    from public.analytics_events e
   where e.name in ('duel_created', 'duel_joined', 'duel_finished', 'duel_abandoned')
     and e.props ? 'sponsor_id';

  if v_duel_tracking_start is null or v_to < v_duel_tracking_start then
    v_duel_status := 'not_tracked';
  elsif v_from < v_duel_tracking_start then
    v_duel_status := 'partial';
  else
    v_duel_status := 'tracked';
  end if;

  if v_duel_status <> 'not_tracked' then
    v_duel_start_ts := greatest(
      v_start_ts,
      (v_duel_tracking_start::timestamp at time zone 'Africa/Lagos')
    );

    select count(*) filter (where e.name = 'duel_created')::integer,
           count(*) filter (where e.name = 'duel_finished')::integer
      into v_duels_created,
           v_duels_finished
      from public.analytics_events e
     where e.name in ('duel_created', 'duel_finished')
       and e.created_at >= v_duel_start_ts
       and e.created_at < v_end_excl_ts
       and lower(coalesce(e.props->>'sponsor_id', '')) = any(v_id_texts);
  end if;

  -- 6. Shares per sponsor by type (Migration 020 — tracked from first share_clicked sponsor_id date)
  select min((e.created_at at time zone 'Africa/Lagos')::date)
    into v_share_tracking_start
    from public.analytics_events e
   where e.name = 'share_clicked'
     and e.props ? 'sponsor_id';

  if v_share_tracking_start is null or v_to < v_share_tracking_start then
    v_share_status := 'not_tracked';
  elsif v_from < v_share_tracking_start then
    v_share_status := 'partial';
  else
    v_share_status := 'tracked';
  end if;

  if v_share_status <> 'not_tracked' then
    v_share_start_ts := greatest(
      v_start_ts,
      (v_share_tracking_start::timestamp at time zone 'Africa/Lagos')
    );

    select count(*)::integer
      into v_sponsor_shares_total
      from public.analytics_events e
     where e.name = 'share_clicked'
       and e.created_at >= v_share_start_ts
       and e.created_at < v_end_excl_ts
       and lower(coalesce(e.props->>'sponsor_id', '')) = any(v_id_texts);

    with by_type as (
      select coalesce(e.props->>'type', 'result_card') as share_type,
             count(*)::integer as shares
        from public.analytics_events e
       where e.name = 'share_clicked'
         and e.created_at >= v_share_start_ts
         and e.created_at < v_end_excl_ts
         and lower(coalesce(e.props->>'sponsor_id', '')) = any(v_id_texts)
       group by 1
    )
    select coalesce(
             jsonb_agg(
               jsonb_build_object(
                 'type', bt.share_type,
                 'label', case bt.share_type
                   when 'duel_invite' then 'Duel Invite Shares'
                   when 'result_card' then 'Duel Result Shares'
                   when 'daily' then 'Daily Share Cards'
                   else bt.share_type
                 end,
                 'shares', bt.shares
               )
               order by bt.shares desc, bt.share_type asc
             ),
             '[]'::jsonb
           )
      into v_sponsor_shares_by_type
      from by_type bt;
  end if;

  -- 7. Daily share card shares on Lagos days where Daily photo was linked to this sponsor (unchanged)
  with lagos_days as (
    select d::date as day,
           lower(coalesce(public._resolve_daily_puzzle_for_date(d::date)->>'sponsorId', '')) as resolved_sponsor_id
      from generate_series(v_from, v_to, interval '1 day') as d
  ),
  linked_days as (
    select day
      from lagos_days
     where resolved_sponsor_id <> ''
       and resolved_sponsor_id = any(v_id_texts)
  )
  select (select count(*)::integer from linked_days),
         coalesce((
           select count(*)::integer
             from public.analytics_events e
             join linked_days ld
               on ld.day = (e.created_at at time zone 'Africa/Lagos')::date
            where e.name = 'share_clicked'
              and e.props->>'type' = 'daily'
              and e.created_at >= v_start_ts
              and e.created_at < v_end_excl_ts
         ), 0)
    into v_linked_daily_days,
         v_daily_shares;

  return jsonb_build_object(
    'sponsorName', v_brand_name,
    'sponsorIds', to_jsonb(v_id_texts),
    'range', v_clean_range,
    'timezone', 'Africa/Lagos',
    'dateFrom', to_char(v_from, 'YYYY-MM-DD'),
    'dateTo', to_char(v_to, 'YYYY-MM-DD'),
    'generatedAt', now(),
    'placements', v_placements,
    'totals', jsonb_build_object(
      'impressions', v_total_impressions,
      'clicks', v_total_clicks,
      'ctr', v_total_ctr
    ),
    'placementBreakdown', v_placement_breakdown,
    'photoEngagement', jsonb_build_object(
      'status', v_photo_status,
      'trackedFromDate', case when v_photo_tracking_start is not null then to_char(v_photo_tracking_start, 'YYYY-MM-DD') else null end,
      'starts', v_photo_starts,
      'solves', v_photo_solves,
      'completionRate', v_photo_completion_rate,
      'byPlacement', v_photo_by_placement
    ),
    'duelsOnSponsorPhotos', jsonb_build_object(
      'notTracked', v_duel_status = 'not_tracked',
      'status', v_duel_status,
      'trackedFromDate', case when v_duel_tracking_start is not null then to_char(v_duel_tracking_start, 'YYYY-MM-DD') else null end,
      'created', v_duels_created,
      'finished', v_duels_finished,
      'races', v_duels_finished
    ),
    'sponsorShares', jsonb_build_object(
      'status', v_share_status,
      'trackedFromDate', case when v_share_tracking_start is not null then to_char(v_share_tracking_start, 'YYYY-MM-DD') else null end,
      'total', v_sponsor_shares_total,
      'byType', v_sponsor_shares_by_type
    ),
    'dailyShares', jsonb_build_object(
      'shares', v_daily_shares,
      'linkedDays', v_linked_daily_days
    ),
    'dailyTrend', v_daily_trend
  );
end;
$$;

grant execute on function public.admin_get_sponsor_report(uuid[], text) to authenticated, service_role;
revoke execute on function public.admin_get_sponsor_report(uuid[], text) from public, anon;

notify pgrst, 'reload schema';
