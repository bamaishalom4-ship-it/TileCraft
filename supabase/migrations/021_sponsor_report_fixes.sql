-- =============================================================================
-- TileCraft Migration 021: Sponsor Report Fixes (CTR Basis & Race Counting)
-- =============================================================================
-- IMPORTANT:
--   * LOCAL ONLY until explicitly approved by owner. Do NOT run on production
--     without approval. Back up database first.
--   * Scoped strictly to `public.admin_get_sponsor_report(uuid[], text)`.
--   * Does NOT change gameplay, coins, Daily Puzzle, analytics event names,
--     the analytics allowlist/sanitizer, or admin auth/RBAC/MFA (`aal2`).
--
-- What this migration fixes:
--   1. Impressions & clicks counting basis + CTR <= 100% guard:
--      - `sponsor_impression` is deduplicated client-side to 1 per
--        (session_id, sponsor_id, placement), while `sponsor_click` fires on
--        every tap. Counting raw rows could produce clicks > impressions
--        (e.g. 5 impressions, 6 clicks -> 120%).
--      - Both impressions and clicks are now counted on the EXACT SAME
--        session-deduplicated basis: distinct (session_id, sponsor_id, placement)
--        in Placement Breakdown, Totals, and Daily Trend.
--      - If clicks still exceed impressions in the data (e.g. cross-midnight or
--        dropped impression beacon), the real counts are returned and `ctr` is
--        returned as NULL so the UI/PDF shows "Not enough data" (never > 100%).
--   2. Races on sponsor photos counted ONCE per race (never once per player):
--      - Previously counted `duel_created` (host only) vs `duel_finished`
--        (emitted by BOTH host and guest, plus rematches without a new
--        `duel_created`), producing e.g. 1 created, 2 finished.
--      - Now counts directly from `public.online_duel_races` joined to
--        `public.online_duel_sessions` and `public.puzzles` (1 row per race,
--        including Play Again rematches).
--      - Returns `started` and `finished` (with legacy aliases `created` and
--        `races`), where `finished` is strictly a subset of `started` so
--        finished can never exceed started.
-- =============================================================================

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
  v_duel_event_start date;
  v_duel_table_start date;
  v_duel_tracking_start date;
  v_duel_status text := 'not_tracked';
  v_duel_start_ts timestamptz;
  v_races_started integer := null;
  v_races_finished integer := null;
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
  --    Counted on the exact same session-deduplicated basis: distinct (session_id, sponsor_id, placement)
  select count(distinct (e.session_id, lower(e.props->>'sponsor_id'), coalesce(e.props->>'placement', 'unknown')))
           filter (where e.name = 'sponsor_impression')::integer,
         count(distinct (e.session_id, lower(e.props->>'sponsor_id'), coalesce(e.props->>'placement', 'unknown')))
           filter (where e.name = 'sponsor_click')::integer
    into v_total_impressions,
         v_total_clicks
    from public.analytics_events e
   where e.name in ('sponsor_impression', 'sponsor_click')
     and e.created_at >= v_start_ts
     and e.created_at < v_end_excl_ts
     and lower(coalesce(e.props->>'sponsor_id', '')) = any(v_id_texts);

  v_total_ctr := case
    when v_total_impressions > 0 and v_total_clicks <= v_total_impressions
      then round((v_total_clicks::numeric * 100.0) / v_total_impressions::numeric, 2)
    else null
  end;

  -- 2. Placement breakdown (pack, featured, race_room + explicit daily_share Not tracked)
  with raw_placements as (
    select coalesce(e.props->>'placement', 'unknown') as placement,
           count(distinct (e.session_id, lower(e.props->>'sponsor_id'), coalesce(e.props->>'placement', 'unknown')))
             filter (where e.name = 'sponsor_impression')::integer as impressions,
           count(distinct (e.session_id, lower(e.props->>'sponsor_id'), coalesce(e.props->>'placement', 'unknown')))
             filter (where e.name = 'sponsor_click')::integer as clicks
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
                 when coalesce(rp.impressions, 0) > 0 and coalesce(rp.clicks, 0) <= coalesce(rp.impressions, 0)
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

  -- 3. Daily trend (impressions & clicks per Africa/Lagos day, same session-deduplicated basis)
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
           count(distinct (e.session_id, lower(e.props->>'sponsor_id'), coalesce(e.props->>'placement', 'unknown')))
             filter (where e.name = 'sponsor_impression')::integer as impressions,
           count(distinct (e.session_id, lower(e.props->>'sponsor_id'), coalesce(e.props->>'placement', 'unknown')))
             filter (where e.name = 'sponsor_click')::integer as clicks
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

  -- 5. Races played on this sponsor's photos (Migration 021 — counted ONCE per race from
  --    `online_duel_races`, never once per player; `finished` is strictly a subset of `started`)
  select min((e.created_at at time zone 'Africa/Lagos')::date)
    into v_duel_event_start
    from public.analytics_events e
   where e.name in ('duel_created', 'duel_joined', 'duel_finished', 'duel_abandoned')
     and e.props ? 'sponsor_id';

  select min((coalesce(r.play_starts_at, r.created_at) at time zone 'Africa/Lagos')::date)
    into v_duel_table_start
    from public.online_duel_races r
    join public.online_duel_sessions s on s.id = r.session_id
    join public.puzzles p on p.id = s.community_puzzle_id
   where s.community_puzzle_id is not null
     and p.sponsor_id is not null;

  v_duel_tracking_start := case
    when v_duel_event_start is not null and v_duel_table_start is not null
      then least(v_duel_event_start, v_duel_table_start)
    else coalesce(v_duel_table_start, v_duel_event_start)
  end;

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

    -- Each row in `online_duel_races` represents exactly ONE 2-player race (including rematches).
    -- Bucket both `started` and `finished` by the race's start timestamp so finished <= started always.
    select count(*)::integer,
           count(*) filter (where r.finished_at is not null or r.winner_role is not null)::integer
      into v_races_started,
           v_races_finished
      from public.online_duel_races r
      join public.online_duel_sessions s on s.id = r.session_id
      join public.puzzles p on p.id = s.community_puzzle_id
     where s.community_puzzle_id is not null
       and p.sponsor_id = any(v_ids)
       and (r.play_starts_at is not null or r.finished_at is not null or r.winner_role is not null)
       and coalesce(r.play_starts_at, r.created_at) >= v_duel_start_ts
       and coalesce(r.play_starts_at, r.created_at) < v_end_excl_ts;

    v_races_started := coalesce(v_races_started, 0);
    v_races_finished := least(coalesce(v_races_finished, 0), v_races_started);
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
      'started', v_races_started,
      'finished', v_races_finished,
      'created', v_races_started,
      'races', v_races_finished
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
