-- =============================================================================
-- Migration 026: Recovery Codes (Zero-PII Anonymous Account Restore)
-- =============================================================================
-- LOCAL / STAGING ONLY — Do NOT apply to production without explicit approval.
--
-- Architecture: Option (a) Server-side atomic ownership transfer
--   * Zero changes to existing table schemas, existing RLS policies, or
--     existing economy / daily / moderation RPCs.
--   * Two RLS-deny-all tables (`player_recovery_codes`, `recovery_restore_attempts`)
--     accessible strictly by `service_role` inside the `recovery-code` Edge Function.
--   * Never stores plaintext recovery codes — only a peppered lookup HMAC +
--     per-code random salt + salted verifier HMAC verified in constant time.
--   * Hard-blocks any account present in `public.admins` from creating or
--     restoring a recovery code.
--   * Preserves `coin_transactions` (including today's `puzzle_win` rows),
--     `puzzle_runs`, `daily_attempts`, `daily_completions`, `daily_streaks`,
--     `upload_rate_limits`, and `profiles.created_at` so the 150/day solo coin
--     cap, 5-win scaling, daily attempt lock, and F3 24h Sybil checks cannot be
--     bypassed or duplicated by restoring or rotating codes.
--   * Leaves `analytics_events` untouched so sponsor credit is never duplicated.
--   * Adds 3 zero-PII allowlisted analytics events:
--       `recovery_code_created`, `recovery_restore_success`, `recovery_restore_fail`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. RECOVERY CODE HASH TABLE (RLS deny-all; service_role only)
-- -----------------------------------------------------------------------------
create table if not exists public.player_recovery_codes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  lookup_hash text not null unique check (char_length(lookup_hash) = 64),
  salt text not null check (char_length(salt) between 16 and 64),
  verifier_hash text not null check (char_length(verifier_hash) = 64),
  created_at timestamptz not null default now(),
  last_restored_at timestamptz null
);

alter table public.player_recovery_codes enable row level security;

drop policy if exists "Deny direct client access to player_recovery_codes" on public.player_recovery_codes;
create policy "Deny direct client access to player_recovery_codes"
  on public.player_recovery_codes for all
  to anon, authenticated
  using (false)
  with check (false);

revoke all on table public.player_recovery_codes from public, anon, authenticated;
grant all on table public.player_recovery_codes to service_role;

-- -----------------------------------------------------------------------------
-- 2. RESTORE ATTEMPT RATE-LIMIT LOG (Per hashed IP + per device; RLS deny-all)
-- -----------------------------------------------------------------------------
create table if not exists public.recovery_restore_attempts (
  id bigserial primary key,
  ip_hash text not null check (ip_hash ~ '^net_[a-f0-9]{16}$'),
  device_id text not null check (char_length(trim(device_id)) between 4 and 128),
  succeeded boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_recovery_attempts_ip_recent
  on public.recovery_restore_attempts (ip_hash, created_at desc)
  where succeeded = false;

create index if not exists idx_recovery_attempts_device_recent
  on public.recovery_restore_attempts (device_id, created_at desc)
  where succeeded = false;

alter table public.recovery_restore_attempts enable row level security;

drop policy if exists "Deny direct client access to recovery_restore_attempts" on public.recovery_restore_attempts;
create policy "Deny direct client access to recovery_restore_attempts"
  on public.recovery_restore_attempts for all
  to anon, authenticated
  using (false)
  with check (false);

revoke all on table public.recovery_restore_attempts from public, anon, authenticated;
grant all on table public.recovery_restore_attempts to service_role;
grant usage, select on sequence public.recovery_restore_attempts_id_seq to service_role;

-- -----------------------------------------------------------------------------
-- 3. ATOMIC SERVER-SIDE OWNERSHIP TRANSFER RPC (service_role only)
--    Re-parents all player-owned progress from `p_old_uid` to `p_new_uid`,
--    discards fresh starter coins on `p_new_uid` (never sums coins/streaks),
--    preserves daily/solo anti-cheat history, keeps the recovery code valid
--    under `p_new_uid`, and removes `p_old_uid`'s profile so the old session
--    immediately loses access.
-- -----------------------------------------------------------------------------
create or replace function public._transfer_player_account(
  p_old_uid uuid,
  p_new_uid uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_first_lock uuid;
  v_second_lock uuid;
  v_old public.profiles%rowtype;
  v_new public.profiles%rowtype;
  v_temp_name text;
  v_history_count integer := 0;
  v_published_count integer := 0;
  v_daily_streak integer := 0;
begin
  if p_old_uid is null or p_new_uid is null then
    raise exception 'Both old and new user IDs are required' using errcode = '22023';
  end if;

  -- Hard security guard: admin accounts can NEVER participate in recovery transfers
  if exists (select 1 from public.admins where user_id in (p_old_uid, p_new_uid)) then
    raise exception 'Admin accounts cannot use recovery codes' using errcode = '42501';
  end if;

  -- Idempotent no-op if the caller is already on the same account
  if p_old_uid = p_new_uid then
    select * into v_old from public.profiles where id = p_old_uid;
    if not found then
      raise exception 'Source profile not found' using errcode = 'P0002';
    end if;

    update public.player_recovery_codes
       set last_restored_at = now()
     where user_id = p_old_uid;

    select coalesce(current_streak, 0) into v_daily_streak
      from public.daily_streaks where user_id = p_old_uid;
    select count(*)::integer into v_history_count
      from public.online_duel_history where user_id = p_old_uid;
    select count(*)::integer into v_published_count
      from public.puzzles where author_id = p_old_uid and deleted_at is null;

    return jsonb_build_object(
      'ok', true,
      'sameAccount', true,
      'userId', p_new_uid,
      'username', v_old.username,
      'coins', v_old.coins,
      'unlockedGridSizes', v_old.unlocked_grid_sizes,
      'unlockedAllFrames', v_old.unlocked_all_frames,
      'dailyStreak', coalesce(v_daily_streak, v_old.daily_streak, 0),
      'loginStreak', v_old.daily_streak,
      'historyCount', v_history_count,
      'publishedCount', v_published_count
    );
  end if;

  -- Ensure target auth user has a profile row before locking
  insert into public.profiles (id, username)
  values (p_new_uid, 'Player_' || substr(replace(p_new_uid::text, '-', ''), 1, 8))
  on conflict (id) do nothing;

  -- Lock both profiles in deterministic UUID order to avoid deadlocks
  if p_old_uid < p_new_uid then
    v_first_lock := p_old_uid;
    v_second_lock := p_new_uid;
  else
    v_first_lock := p_new_uid;
    v_second_lock := p_old_uid;
  end if;

  perform 1 from public.profiles where id = v_first_lock for update;
  perform 1 from public.profiles where id = v_second_lock for update;

  select * into v_old from public.profiles where id = p_old_uid;
  if not found then
    raise exception 'Source profile not found' using errcode = 'P0002';
  end if;

  select * into v_new from public.profiles where id = p_new_uid;
  if not found then
    raise exception 'Target profile not found' using errcode = 'P0002';
  end if;

  -- Free up old unique username cleanly before copying onto new profile
  v_temp_name := 'tr_' || substr(replace(p_old_uid::text, '-', ''), 1, 16);
  update public.profiles
     set username = v_temp_name,
         updated_at = now()
   where id = p_old_uid;

  -- Overwrite new profile with authoritative old state (NEVER sum coins or streaks)
  -- Preserve oldest `created_at` so F3 (>=24h account age) cannot be reset or faked.
  update public.profiles
     set username = v_old.username,
         avatar_url = v_old.avatar_url,
         coins = v_old.coins,
         unlocked_grid_sizes = v_old.unlocked_grid_sizes,
         unlocked_all_frames = v_old.unlocked_all_frames,
         last_daily_claim_at = v_old.last_daily_claim_at,
         daily_streak = v_old.daily_streak,
         warnings_count = greatest(coalesce(v_old.warnings_count, 0), coalesce(v_new.warnings_count, 0)),
         uploads_muted = coalesce(v_old.uploads_muted, false) or coalesce(v_new.uploads_muted, false),
         banned = coalesce(v_old.banned, false) or coalesce(v_new.banned, false),
         ban_reason = coalesce(v_old.ban_reason, v_new.ban_reason),
         banned_at = coalesce(v_old.banned_at, v_new.banned_at),
         created_at = least(v_old.created_at, v_new.created_at),
         updated_at = now()
   where id = p_new_uid;

  -- 1. Coin transactions: keep any non-conflicting puzzle_win rows on p_new_uid too
  --    so a fresh session's wins today still count against the 150/day cap & 5-win scaling,
  --    while removing duplicate (tx_type, reference_id) conflicts before transferring.
  delete from public.coin_transactions nt
   where nt.user_id = p_new_uid
     and nt.reference_id is not null
     and exists (
       select 1 from public.coin_transactions ot
        where ot.user_id = p_old_uid
          and ot.tx_type = nt.tx_type
          and ot.reference_id = nt.reference_id
     );

  -- Drop fresh session's unused starter signup bonus row so ledger stays clean
  delete from public.coin_transactions
   where user_id = p_new_uid
     and tx_type = 'signup_bonus';

  update public.coin_transactions
     set user_id = p_new_uid
   where user_id = p_old_uid;

  -- 2. Solo puzzle runs (anti-cheat run history)
  update public.puzzle_runs
     set user_id = p_new_uid
   where user_id = p_old_uid;

  -- 3. Published Marketplace puzzles
  update public.puzzles
     set author_id = p_new_uid
   where author_id = p_old_uid;

  -- 4. Purchased / downloaded puzzles (avoid PK collision on (user_id, puzzle_id))
  delete from public.puzzle_downloads nd
   where nd.user_id = p_new_uid
     and exists (
       select 1 from public.puzzle_downloads od
        where od.user_id = p_old_uid
          and od.puzzle_id = nd.puzzle_id
     );

  update public.puzzle_downloads
     set user_id = p_new_uid
   where user_id = p_old_uid;

  -- 5. Community reports (dedupe per puzzle)
  delete from public.puzzle_flags nf
   where nf.reporter_id = p_new_uid
     and exists (
       select 1 from public.puzzle_flags ofl
        where ofl.reporter_id = p_old_uid
          and ofl.puzzle_id = nf.puzzle_id
     );

  update public.puzzle_flags
     set reporter_id = p_new_uid
   where reporter_id = p_old_uid;

  -- 6. Moderation review queue & creator notifications
  update public.moderation_review_queue
     set creator_id = p_new_uid
   where creator_id = p_old_uid;

  update public.creator_notifications
     set user_id = p_new_uid
   where user_id = p_old_uid;

  -- 7. Upload rate limits & player warnings (anti-abuse follows the account)
  update public.upload_rate_limits
     set user_id = p_new_uid
   where user_id = p_old_uid;

  update public.player_warnings
     set user_id = p_new_uid
   where user_id = p_old_uid;

  -- 8. Daily completions, streaks & attempts (never duplicate today's entry or streak)
  delete from public.daily_completions nc
   where nc.user_id = p_new_uid
     and exists (
       select 1 from public.daily_completions oc
        where oc.user_id = p_old_uid
          and oc.daily_date = nc.daily_date
     );

  update public.daily_completions
     set user_id = p_new_uid
   where user_id = p_old_uid;

  if exists (select 1 from public.daily_streaks where user_id = p_old_uid) then
    delete from public.daily_streaks where user_id = p_new_uid;
    update public.daily_streaks
       set user_id = p_new_uid,
           updated_at = now()
     where user_id = p_old_uid;
  end if;

  delete from public.daily_attempts na
   where na.user_id = p_new_uid
     and exists (
       select 1 from public.daily_attempts oa
        where oa.user_id = p_old_uid
          and oa.daily_date = na.daily_date
     );

  update public.daily_attempts
     set user_id = p_new_uid
   where user_id = p_old_uid;

  -- 9. Cloud-synced online duel history (avoid unique (user_id, race_key) collision)
  delete from public.online_duel_history nh
   where nh.user_id = p_new_uid
     and exists (
       select 1 from public.online_duel_history oh
        where oh.user_id = p_old_uid
          and oh.race_key = nh.race_key
     );

  update public.online_duel_history
     set user_id = p_new_uid
   where user_id = p_old_uid;

  -- 10. Optional user_id links on duel sessions & feedback
  update public.online_duel_sessions
     set host_user_id = p_new_uid
   where host_user_id = p_old_uid;

  update public.online_duel_sessions
     set guest_user_id = p_new_uid
   where guest_user_id = p_old_uid;

  update public.feedback_submissions
     set user_id = p_new_uid
   where user_id = p_old_uid;

  -- 11. Move the recovery code itself onto p_new_uid so the used code remains valid
  --     until the player explicitly generates a new one.
  delete from public.player_recovery_codes where user_id = p_new_uid;
  update public.player_recovery_codes
     set user_id = p_new_uid,
         last_restored_at = now()
   where user_id = p_old_uid;

  -- 12. Delete old profile row so old session immediately loses access to the record.
  --     (All child rows were already re-parented above, so nothing cascades away.)
  delete from public.profiles where id = p_old_uid;

  select coalesce(current_streak, 0) into v_daily_streak
    from public.daily_streaks where user_id = p_new_uid;
  select count(*)::integer into v_history_count
    from public.online_duel_history where user_id = p_new_uid;
  select count(*)::integer into v_published_count
    from public.puzzles where author_id = p_new_uid and deleted_at is null;

  return jsonb_build_object(
    'ok', true,
    'sameAccount', false,
    'userId', p_new_uid,
    'username', v_old.username,
    'coins', v_old.coins,
    'unlockedGridSizes', v_old.unlocked_grid_sizes,
    'unlockedAllFrames', v_old.unlocked_all_frames,
    'dailyStreak', coalesce(v_daily_streak, v_old.daily_streak, 0),
    'loginStreak', v_old.daily_streak,
    'historyCount', v_history_count,
    'publishedCount', v_published_count
  );
end;
$$;

revoke all on function public._transfer_player_account(uuid, uuid) from public, anon, authenticated;
grant execute on function public._transfer_player_account(uuid, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 4. ALLOWLIST 3 ZERO-PII RECOVERY ANALYTICS EVENTS
--    `recovery_code_created`, `recovery_restore_success`, `recovery_restore_fail`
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
      'board_widget_tap',
      'recovery_code_created',
      'recovery_restore_success',
      'recovery_restore_fail'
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
    when 'recovery_code_created' then array[]::text[]
    when 'recovery_restore_success' then array[]::text[]
    when 'recovery_restore_fail' then array[]::text[]
    else null
  end;

  if v_allowed_keys is null then
    raise exception 'Unsupported analytics event name: %', new.name using errcode = '22023';
  end if;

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

notify pgrst, 'reload schema';

-- =============================================================================
-- ROLLBACK (Run manually ONLY if reverting Migration 026)
-- =============================================================================
-- drop function if exists public._transfer_player_account(uuid, uuid);
-- drop table if exists public.recovery_restore_attempts;
-- drop table if exists public.player_recovery_codes;
-- -- Then re-run Migration 025's analytics_events_name_check &
-- -- enforce_analytics_event_integrity() if you also want to drop the 3 event names.
-- notify pgrst, 'reload schema';
