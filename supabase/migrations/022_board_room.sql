-- =============================================================================
-- TileCraft Migration 022: Board Room (Open Duels, Join Requests, Moderation,
--                          Kill Switch & Privacy-Safe Funnel Analytics)
-- =============================================================================
-- IMPORTANT:
--   * LOCAL ONLY until explicitly approved by owner. Do NOT run on production
--     without approval. Back up database first.
--   * Fully additive & backward compatible: old clients and code-only duels
--     continue working identically.
--   * Zero personal data: public Board Room queries never expose user IDs,
--     device IDs, emails, or IPs.
--   * All SECURITY DEFINER functions enforce `set search_path = public` and
--     reuse `public._assert_admin()` / `public._assert_owner()` (RBAC + aal2).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. APP SETTINGS TABLE (Owner-only Kill Switch: `board_room_enabled`)
-- -----------------------------------------------------------------------------
create table if not exists public.app_settings (
  key text primary key,
  value_bool boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (key, value_bool)
values ('board_room_enabled', true)
on conflict (key) do nothing;

alter table public.app_settings enable row level security;

drop policy if exists "Public can read board_room_enabled flag" on public.app_settings;
create policy "Public can read board_room_enabled flag"
  on public.app_settings for select
  to anon, authenticated
  using (key = 'board_room_enabled');

revoke all on table public.app_settings from public, anon, authenticated;
grant select on table public.app_settings to anon, authenticated;
grant all on table public.app_settings to service_role;

-- -----------------------------------------------------------------------------
-- 2. BOARD ROOM COLUMNS ON `online_duel_sessions` (Additive, backward compatible)
-- -----------------------------------------------------------------------------
alter table public.online_duel_sessions
  add column if not exists is_public_board boolean not null default false;
alter table public.online_duel_sessions
  add column if not exists board_posted_at timestamptz;
alter table public.online_duel_sessions
  add column if not exists board_expires_at timestamptz;
alter table public.online_duel_sessions
  add column if not exists board_hidden_at timestamptz;
alter table public.online_duel_sessions
  add column if not exists board_hidden_reason text;
alter table public.online_duel_sessions
  add column if not exists board_hidden_by uuid;
alter table public.online_duel_sessions
  add column if not exists board_report_count integer not null default 0;

create index if not exists idx_online_duel_board_open
  on public.online_duel_sessions (board_posted_at desc)
  where is_public_board = true and board_hidden_at is null and status = 'waiting';

create index if not exists idx_online_duel_board_host_open
  on public.online_duel_sessions (host_device_id, board_expires_at desc)
  where is_public_board = true and board_hidden_at is null;

-- -----------------------------------------------------------------------------
-- 3. BOARD JOIN REQUESTS (60-second expiry, queued per session, 1 pending/joiner)
-- -----------------------------------------------------------------------------
create table if not exists public.board_join_requests (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.online_duel_sessions(id) on delete cascade,
  requester_device_id text not null check (char_length(requester_device_id) between 8 and 128),
  requester_name text not null check (char_length(requester_name) between 1 and 24),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'expired', 'cancelled')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz
);

create index if not exists idx_board_join_requests_session
  on public.board_join_requests (session_id, status, created_at asc);

create index if not exists idx_board_join_requests_requester_time
  on public.board_join_requests (requester_device_id, created_at desc);

create index if not exists idx_board_join_requests_requester_session
  on public.board_join_requests (requester_device_id, session_id, status);

alter table public.board_join_requests enable row level security;

drop policy if exists "Deny direct client access to board_join_requests" on public.board_join_requests;
create policy "Deny direct client access to board_join_requests"
  on public.board_join_requests
  for all
  using (false)
  with check (false);

revoke all on table public.board_join_requests from public, anon, authenticated;
grant all on table public.board_join_requests to service_role;

-- -----------------------------------------------------------------------------
-- 4. BOARD LISTING RATE LOG (Tracks up to 5 new listings/relists per hour/device)
-- -----------------------------------------------------------------------------
create table if not exists public.board_listing_events (
  id bigserial primary key,
  device_id text not null check (char_length(device_id) between 8 and 128),
  session_id uuid not null references public.online_duel_sessions(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists idx_board_listing_events_device_time
  on public.board_listing_events (device_id, created_at desc);

alter table public.board_listing_events enable row level security;

drop policy if exists "Deny direct client access to board_listing_events" on public.board_listing_events;
create policy "Deny direct client access to board_listing_events"
  on public.board_listing_events
  for all
  using (false)
  with check (false);

revoke all on table public.board_listing_events from public, anon, authenticated;
grant all on table public.board_listing_events to service_role;
grant usage, select on sequence public.board_listing_events_id_seq to service_role;

-- -----------------------------------------------------------------------------
-- 5. BOARD BANNED DEVICES (Admin Ban from Board Room moderation)
-- -----------------------------------------------------------------------------
create table if not exists public.board_banned_devices (
  device_id text primary key check (char_length(device_id) between 8 and 128),
  banned_by uuid,
  reason text,
  created_at timestamptz not null default now()
);

alter table public.board_banned_devices enable row level security;

drop policy if exists "Deny direct client access to board_banned_devices" on public.board_banned_devices;
create policy "Deny direct client access to board_banned_devices"
  on public.board_banned_devices
  for all
  using (false)
  with check (false);

revoke all on table public.board_banned_devices from public, anon, authenticated;
grant all on table public.board_banned_devices to service_role;

-- -----------------------------------------------------------------------------
-- 6. CLEANUP FUNCTION FOR EXPIRED BOARD LISTINGS & JOIN REQUESTS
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
begin
  -- Expire stale pending join requests (> 60s)
  update public.board_join_requests
     set status = 'expired',
         responded_at = now()
   where status = 'pending'
     and expires_at <= now();
  get diagnostics v_expired_requests = row_count;

  -- Close expired 5-minute Board Room listings (friend code remains valid until expires_at)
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

  -- Purge closed join requests & rate log rows older than 30 days
  delete from public.board_join_requests
   where status <> 'pending'
     and created_at < now() - interval '30 days';
  get diagnostics v_purged_requests = row_count;

  delete from public.board_listing_events
   where created_at < now() - interval '30 days';
  get diagnostics v_purged_events = row_count;

  return jsonb_build_object(
    'expiredRequests', v_expired_requests,
    'expiredListings', v_expired_listings,
    'purgedRequests', v_purged_requests,
    'purgedEvents', v_purged_events
  );
end;
$$;

revoke all on function public.cleanup_expired_board_room() from public, anon, authenticated;
grant execute on function public.cleanup_expired_board_room() to service_role;

-- -----------------------------------------------------------------------------
-- 7. ADMIN RPCs FOR BOARD ROOM MODERATION & OWNER-ONLY KILL SWITCH
--    (All enforce RBAC + aal2 via `_assert_admin()` / `_assert_owner()` + audit log)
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
begin
  perform public._assert_admin();
  perform public.cleanup_expired_board_room();

  select coalesce(value_bool, true)
    into v_enabled
    from public.app_settings
   where key = 'board_room_enabled';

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
    'listings', v_rows
  );
end;
$$;

grant execute on function public.admin_list_board_room() to authenticated, service_role;
revoke execute on function public.admin_list_board_room() from public, anon;

create or replace function public.admin_hide_board_listing(
  p_session_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_clean_reason text := coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Hidden by admin');
  v_code text;
begin
  update public.online_duel_sessions
     set is_public_board = false,
         board_hidden_at = now(),
         board_hidden_reason = v_clean_reason,
         board_hidden_by = v_uid,
         updated_at = now()
   where id = p_session_id
  returning trim(code) into v_code;

  if not found then
    raise exception 'Board listing not found';
  end if;

  update public.board_join_requests
     set status = 'rejected',
         responded_at = now()
   where session_id = p_session_id
     and status = 'pending';

  perform public._write_audit_log(
    'board.hide_listing',
    'duel',
    p_session_id::text,
    jsonb_build_object('code', v_code, 'reason', v_clean_reason)
  );

  return jsonb_build_object('ok', true, 'sessionId', p_session_id, 'code', v_code);
end;
$$;

grant execute on function public.admin_hide_board_listing(uuid, text) to authenticated, service_role;
revoke execute on function public.admin_hide_board_listing(uuid, text) from public, anon;

create or replace function public.admin_ban_board_host(
  p_session_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_clean_reason text := coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Banned from Board Room by admin');
  v_host_device_id text;
  v_host_user_id uuid;
  v_code text;
  v_hidden_count integer := 0;
begin
  select host_device_id, host_user_id, trim(code)
    into v_host_device_id, v_host_user_id, v_code
    from public.online_duel_sessions
   where id = p_session_id;

  if not found or v_host_device_id is null then
    raise exception 'Board listing not found';
  end if;

  if v_host_user_id is not null and public.is_owner(v_host_user_id) then
    raise exception 'Cannot ban an owner account';
  end if;

  insert into public.board_banned_devices (device_id, banned_by, reason)
  values (v_host_device_id, v_uid, v_clean_reason)
  on conflict (device_id) do update
    set banned_by = excluded.banned_by,
        reason = excluded.reason,
        created_at = now();

  update public.online_duel_sessions
     set is_public_board = false,
         board_hidden_at = coalesce(board_hidden_at, now()),
         board_hidden_reason = v_clean_reason,
         board_hidden_by = v_uid,
         updated_at = now()
   where host_device_id = v_host_device_id
     and (is_public_board = true or id = p_session_id);
  get diagnostics v_hidden_count = row_count;

  update public.board_join_requests
     set status = 'rejected',
         responded_at = now()
   where (
           requester_device_id = v_host_device_id
           or session_id in (
             select id from public.online_duel_sessions where host_device_id = v_host_device_id
           )
         )
     and status = 'pending';

  if v_host_user_id is not null then
    update public.profiles
       set banned = true,
           banned_at = now(),
           ban_reason = v_clean_reason,
           updated_at = now()
     where id = v_host_user_id;
  end if;

  perform public._write_audit_log(
    'board.ban_host',
    'duel',
    p_session_id::text,
    jsonb_build_object(
      'code', v_code,
      'reason', v_clean_reason,
      'hiddenListings', v_hidden_count
    )
  );

  return jsonb_build_object(
    'ok', true,
    'sessionId', p_session_id,
    'hiddenListings', v_hidden_count
  );
end;
$$;

grant execute on function public.admin_ban_board_host(uuid, text) to authenticated, service_role;
revoke execute on function public.admin_ban_board_host(uuid, text) from public, anon;

create or replace function public.admin_set_board_room_enabled(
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
  values ('board_room_enabled', v_next, v_uid, now())
  on conflict (key) do update
    set value_bool = excluded.value_bool,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;

  perform public._write_audit_log(
    'settings.board_room_toggle',
    'setting',
    'board_room_enabled',
    jsonb_build_object('enabled', v_next)
  );

  return jsonb_build_object('ok', true, 'enabled', v_next);
end;
$$;

grant execute on function public.admin_set_board_room_enabled(boolean) to authenticated, service_role;
revoke execute on function public.admin_set_board_room_enabled(boolean) from public, anon;

-- -----------------------------------------------------------------------------
-- 8. ALLOWLIST 5 BOARD ROOM ANALYTICS EVENTS (Zero PII, UUID + enum/int only)
-- -----------------------------------------------------------------------------
alter table public.analytics_events drop constraint if exists analytics_events_name_check;
alter table public.analytics_events add constraint analytics_events_name_check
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
      'sponsor_impression',
      'sponsor_click',
      'share_clicked',
      'install_prompt_shown',
      'install_completed',
      'board_listing_created',
      'board_join_requested',
      'board_join_accepted',
      'board_join_rejected',
      'board_listing_expired'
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
      if coalesce(new.props->>'reason', '') not in ('host_rejected', 'expired', 'cancelled') then
        raise exception 'Invalid board_join_rejected reason property' using errcode = '22023';
      end if;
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

drop trigger if exists trg_analytics_events_sanitize on public.analytics_events;
create trigger trg_analytics_events_sanitize
  before insert on public.analytics_events
  for each row execute function public.enforce_analytics_event_integrity();

-- -----------------------------------------------------------------------------
-- 9. EXTEND `admin_get_analytics_stats` WITH BOARD ROOM FUNNEL (Backward compatible)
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
         count(*) filter (where name = 'board_listing_expired')::integer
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
         v_board_expired
    from public.analytics_events
   where created_at >= v_since;

  v_board_acceptance_rate := case
    when v_board_requests > 0
      then round((v_board_accepted::numeric * 100.0) / v_board_requests::numeric, 1)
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
    'dailySeries', v_daily_series,
    'sponsorReport', v_sponsor_report
  );
end;
$$;

grant execute on function public.admin_get_analytics_stats(text) to authenticated, service_role;
revoke execute on function public.admin_get_analytics_stats(text) from public, anon;

notify pgrst, 'reload schema';
