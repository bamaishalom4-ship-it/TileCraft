-- =============================================================================
-- TileCraft Migration 010: Server-Side Admin RPCs (RBAC + Audit Log Enforced)
-- =============================================================================
-- Every RPC verifies `public.is_admin(auth.uid())` (or `public.is_owner(auth.uid())`
-- for role changes) on the server before reading or mutating any data, and every
-- write appends an immutable row to `public.audit_log`.
-- Apply AFTER 008 and 009 (back up database first!).
-- =============================================================================

-- Helper to assert admin privileges
create or replace function public._assert_admin()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_admin(v_uid) then
    raise exception 'Forbidden: admin access required' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

create or replace function public._assert_owner()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_owner(v_uid) then
    raise exception 'Forbidden: owner access required' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

revoke all on function public._assert_admin() from public, anon, authenticated;
revoke all on function public._assert_owner() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1. OVERVIEW METRICS & "NEEDS ATTENTION" QUEUE
-- -----------------------------------------------------------------------------
create or replace function public.admin_get_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today timestamptz := date_trunc('day', now() at time zone 'utc');
  v_players integer;
  v_new_players_today integer;
  v_puzzles_played integer;
  v_duels_today integer;
  v_open_reports integer;
  v_pending_photos integer;
  v_suspicious_duels integer;
  v_attention jsonb;
begin
  perform public._assert_admin();

  select count(*) into v_players from public.profiles where deleted_at is null;
  select count(*) into v_new_players_today from public.profiles where deleted_at is null and created_at >= v_today;

  select (
    (select count(*) from public.coin_transactions where tx_type = 'puzzle_win')
    + (select count(*) from public.puzzle_downloads)
    + (select count(*) from public.online_duel_races where finished_at is not null)
  ) into v_puzzles_played;

  select count(*) into v_duels_today from public.online_duel_sessions where created_at >= v_today;
  select count(*) into v_open_reports from public.puzzle_flags where status = 'open';
  select count(*) into v_pending_photos
    from public.puzzles
   where deleted_at is null
     and status in ('pending', 'flagged');
  select count(*) into v_suspicious_duels
    from public.online_duel_races
   where flagged_suspicious = true
      or (winning_time_ms is not null and winning_time_ms < case grid_size when 3 then 4000 when 4 then 12000 else 30000 end);

  select coalesce(jsonb_agg(item order by item->>'createdAt' desc), '[]'::jsonb)
    into v_attention
    from (
      (
        select jsonb_build_object(
          'id', p.id,
          'kind', 'pending_photo',
          'title', p.title,
          'subtitle', 'Pending community photo by ' || p.author_name,
          'severity', case when p.status = 'flagged' then 'high' else 'medium' end,
          'createdAt', p.created_at
        ) as item
        from public.puzzles p
        where p.deleted_at is null and p.status in ('pending', 'flagged')
        order by p.created_at asc
        limit 6
      )
      union all
      (
        select jsonb_build_object(
          'id', f.id,
          'kind', 'open_report',
          'title', coalesce(p.title, 'Reported Puzzle'),
          'subtitle', 'Open ' || f.reason || ' report',
          'severity', case when f.reason = 'copyright' then 'high' else 'medium' end,
          'createdAt', f.created_at
        ) as item
        from public.puzzle_flags f
        left join public.puzzles p on p.id = f.puzzle_id
        where f.status = 'open'
        order by f.created_at desc
        limit 6
      )
      union all
      (
        select jsonb_build_object(
          'id', s.id,
          'kind', 'stuck_duel',
          'title', 'Duel Room #' || s.code,
          'subtitle', 'Status: ' || s.status || ' (' || s.host_name || ' vs ' || s.guest_name || ')',
          'severity', 'medium',
          'createdAt', s.updated_at
        ) as item
        from public.online_duel_sessions s
        where s.status in ('waiting', 'countdown', 'playing')
          and s.updated_at < now() - interval '20 minutes'
        order by s.updated_at asc
        limit 4
      )
    ) sub;

  return jsonb_build_object(
    'counts', jsonb_build_object(
      'players', v_players,
      'newPlayersToday', v_new_players_today,
      'puzzlesPlayed', v_puzzles_played,
      'duelsToday', v_duels_today,
      'openReports', v_open_reports,
      'pendingPhotos', v_pending_photos,
      'suspiciousDuels', v_suspicious_duels
    ),
    'needsAttention', v_attention
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. PICTURES: CREATE (ADMIN UPLOAD), REVIEW, EDIT, REORDER, SOFT DELETE, RESTORE
-- -----------------------------------------------------------------------------
create or replace function public.admin_create_picture(
  p_title text,
  p_image_url text,
  p_storage_path text,
  p_thumbnail_url text default null,
  p_credit_name text default null,
  p_credit_link text default null,
  p_source text default 'admin',
  p_rights_confirmed boolean default false,
  p_category text default 'Art',
  p_tags text[] default '{}',
  p_recommended_grid_size integer default 4,
  p_coin_price integer default 0,
  p_is_featured boolean default false
)
returns public.puzzles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_author_name text;
  v_row public.puzzles;
  v_clean_source text := case when p_source = 'community' then 'community' else 'admin' end;
  v_clean_status text := case when v_clean_source = 'admin' then 'approved' else 'pending' end;
begin
  if not coalesce(p_rights_confirmed, false) then
    raise exception 'Rights confirmation is required before uploading a picture';
  end if;

  if char_length(trim(coalesce(p_title, ''))) < 2 or char_length(trim(p_title)) > 40 then
    raise exception 'Title must be between 2 and 40 characters';
  end if;

  perform public.ensure_user_profile('TileCraft Admin');

  select coalesce(nullif(trim(p_credit_name), ''), username, 'TileCraft')
    into v_author_name
    from public.profiles
   where id = v_uid;

  insert into public.puzzles (
    author_id,
    author_name,
    title,
    category,
    storage_path,
    image_url,
    thumbnail_url,
    recommended_grid_size,
    coin_price,
    moderation_status,
    status,
    credit_name,
    credit_link,
    source,
    rights_confirmed,
    copyright_confirmed,
    tags,
    is_featured,
    reviewed_at,
    reviewed_by
  )
  values (
    v_uid,
    v_author_name,
    trim(p_title),
    coalesce(nullif(trim(p_category), ''), 'Art'),
    p_storage_path,
    p_image_url,
    nullif(trim(coalesce(p_thumbnail_url, '')), ''),
    case when p_recommended_grid_size in (3, 4, 5) then p_recommended_grid_size else 4 end,
    greatest(0, least(250, coalesce(p_coin_price, 0))),
    v_clean_status,
    v_clean_status,
    nullif(trim(coalesce(p_credit_name, '')), ''),
    nullif(trim(coalesce(p_credit_link, '')), ''),
    v_clean_source,
    true,
    true,
    coalesce(p_tags, '{}'),
    coalesce(p_is_featured, false),
    case when v_clean_status = 'approved' then now() else null end,
    case when v_clean_status = 'approved' then v_uid::text else null end
  )
  returning * into v_row;

  perform public._write_audit_log(
    'picture.upload',
    'puzzle',
    v_row.id::text,
    jsonb_build_object(
      'title', v_row.title,
      'source', v_row.source,
      'category', v_row.category,
      'creditName', v_row.credit_name,
      'rightsConfirmed', v_row.rights_confirmed
    )
  );

  return v_row;
end;
$$;

create or replace function public.admin_review_picture(
  p_puzzle_id uuid,
  p_decision text,
  p_reason text default null
)
returns public.puzzles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_row public.puzzles;
  v_clean text := lower(trim(coalesce(p_decision, '')));
begin
  if v_clean not in ('approved', 'rejected', 'hidden') then
    raise exception 'Decision must be approved, rejected, or hidden';
  end if;

  if v_clean = 'rejected' and char_length(trim(coalesce(p_reason, ''))) < 2 then
    raise exception 'A rejection reason is required';
  end if;

  update public.puzzles
     set status = v_clean,
         moderation_status = v_clean,
         moderation_reason = case
           when v_clean = 'approved' then null
           else coalesce(nullif(trim(p_reason), ''), moderation_reason)
         end,
         review_note = nullif(trim(coalesce(p_reason, '')), ''),
         reviewed_at = now(),
         reviewed_by = v_uid::text
   where id = p_puzzle_id
  returning * into v_row;

  if not found then
    raise exception 'Picture not found';
  end if;

  update public.moderation_review_queue
     set status = case when v_clean = 'approved' then 'approved' else 'rejected' end,
         reviewer_note = nullif(trim(coalesce(p_reason, '')), ''),
         reviewed_by = v_uid::text,
         reviewed_at = now(),
         updated_at = now()
   where puzzle_id = p_puzzle_id
     and status = 'pending';

  if v_clean in ('approved', 'rejected') then
    insert into public.creator_notifications (user_id, puzzle_id, puzzle_title, kind, message)
    values (
      v_row.author_id,
      v_row.id,
      v_row.title,
      case when v_clean = 'approved' then 'moderation_approved' else 'moderation_rejected' end,
      case
        when v_clean = 'approved' then 'Your puzzle "' || v_row.title || '" was approved and is now live.'
        else 'Your puzzle "' || v_row.title || '" was not approved: ' || coalesce(nullif(trim(p_reason), ''), 'Does not meet guidelines.')
      end
    );
  end if;

  perform public._write_audit_log(
    'picture.' || v_clean,
    'puzzle',
    p_puzzle_id::text,
    jsonb_build_object('title', v_row.title, 'reason', p_reason)
  );

  return v_row;
end;
$$;

create or replace function public.admin_update_picture(
  p_puzzle_id uuid,
  p_title text default null,
  p_credit_name text default null,
  p_credit_link text default null,
  p_category text default null,
  p_tags text[] default null,
  p_is_featured boolean default null,
  p_community_pick_order integer default null
)
returns public.puzzles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.puzzles;
begin
  perform public._assert_admin();

  update public.puzzles
     set title = coalesce(nullif(trim(p_title), ''), title),
         credit_name = case when p_credit_name is null then credit_name else nullif(trim(p_credit_name), '') end,
         credit_link = case when p_credit_link is null then credit_link else nullif(trim(p_credit_link), '') end,
         category = coalesce(nullif(trim(p_category), ''), category),
         tags = coalesce(p_tags, tags),
         is_featured = coalesce(p_is_featured, is_featured),
         community_pick_order = coalesce(p_community_pick_order, community_pick_order)
   where id = p_puzzle_id
  returning * into v_row;

  if not found then
    raise exception 'Picture not found';
  end if;

  perform public._write_audit_log(
    'picture.update',
    'puzzle',
    p_puzzle_id::text,
    jsonb_build_object(
      'title', v_row.title,
      'creditName', v_row.credit_name,
      'creditLink', v_row.credit_link,
      'category', v_row.category,
      'tags', v_row.tags,
      'isFeatured', v_row.is_featured,
      'communityPickOrder', v_row.community_pick_order
    )
  );

  return v_row;
end;
$$;

create or replace function public.admin_reorder_community_picks(p_ordered_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_idx integer;
  v_id uuid;
begin
  perform public._assert_admin();

  if p_ordered_ids is null or array_length(p_ordered_ids, 1) is null then
    return jsonb_build_object('ok', true, 'updated', 0);
  end if;

  for v_idx in 1..array_length(p_ordered_ids, 1) loop
    v_id := p_ordered_ids[v_idx];
    update public.puzzles
       set community_pick_order = v_idx
     where id = v_id;
  end loop;

  perform public._write_audit_log(
    'picture.reorder_picks',
    'puzzle',
    null,
    jsonb_build_object('orderedIds', p_ordered_ids)
  );

  return jsonb_build_object('ok', true, 'updated', array_length(p_ordered_ids, 1));
end;
$$;

create or replace function public.admin_soft_delete_picture(
  p_puzzle_id uuid,
  p_reason text default null
)
returns public.puzzles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_row public.puzzles;
begin
  update public.puzzles
     set deleted_at = now(),
         deleted_by = v_uid,
         status = 'hidden',
         moderation_status = 'hidden',
         moderation_reason = coalesce(nullif(trim(p_reason), ''), moderation_reason, 'Soft-deleted by admin')
   where id = p_puzzle_id
  returning * into v_row;

  if not found then
    raise exception 'Picture not found';
  end if;

  perform public._write_audit_log(
    'picture.soft_delete',
    'puzzle',
    p_puzzle_id::text,
    jsonb_build_object('title', v_row.title, 'reason', p_reason)
  );

  return v_row;
end;
$$;

create or replace function public.admin_restore_picture(p_puzzle_id uuid)
returns public.puzzles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.puzzles;
begin
  perform public._assert_admin();

  select * into v_row from public.puzzles where id = p_puzzle_id;
  if not found then
    raise exception 'Picture not found';
  end if;

  if v_row.deleted_at is null then
    return v_row;
  end if;

  if v_row.deleted_at < now() - interval '30 days' then
    raise exception 'Restore window (30 days) has expired for this picture';
  end if;

  update public.puzzles
     set deleted_at = null,
         deleted_by = null,
         status = 'approved',
         moderation_status = 'approved',
         moderation_reason = null
   where id = p_puzzle_id
  returning * into v_row;

  perform public._write_audit_log(
    'picture.restore',
    'puzzle',
    p_puzzle_id::text,
    jsonb_build_object('title', v_row.title)
  );

  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. REPORTS: RESOLVE / DISMISS / HIDE / DELETE / WARN / BAN / NOTE
-- -----------------------------------------------------------------------------
create or replace function public.admin_resolve_report(
  p_report_id uuid,
  p_action text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_flag public.puzzle_flags;
  v_puzzle public.puzzles;
  v_act text := lower(trim(coalesce(p_action, '')));
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if v_act not in ('hide_picture', 'delete_picture', 'dismiss', 'warn_uploader', 'ban_uploader', 'add_note') then
    raise exception 'Unsupported report action: %', p_action;
  end if;

  select * into v_flag from public.puzzle_flags where id = p_report_id;
  if not found then
    raise exception 'Report not found';
  end if;

  select * into v_puzzle from public.puzzles where id = v_flag.puzzle_id;

  if v_act = 'hide_picture' and v_puzzle.id is not null then
    perform public.admin_review_picture(v_puzzle.id, 'hidden', coalesce(v_clean_note, 'Hidden from report review'));
    update public.puzzle_flags
       set status = 'resolved', resolution_note = v_clean_note, resolved_by = v_uid, resolved_at = now()
     where id = p_report_id;
  elsif v_act = 'delete_picture' and v_puzzle.id is not null then
    perform public.admin_soft_delete_picture(v_puzzle.id, coalesce(v_clean_note, 'Deleted from report review'));
    update public.puzzle_flags
       set status = 'resolved', resolution_note = v_clean_note, resolved_by = v_uid, resolved_at = now()
     where id = p_report_id;
  elsif v_act = 'dismiss' then
    update public.puzzle_flags
       set status = 'dismissed', resolution_note = v_clean_note, resolved_by = v_uid, resolved_at = now()
     where id = p_report_id;
  elsif v_act = 'warn_uploader' and v_puzzle.author_id is not null then
    insert into public.player_warnings (user_id, admin_id, reason, report_id)
    values (v_puzzle.author_id, v_uid, coalesce(v_clean_note, 'Warning from community report (' || v_flag.reason || ')'), p_report_id);
    update public.profiles
       set warnings_count = warnings_count + 1, last_warned_at = now(), updated_at = now()
     where id = v_puzzle.author_id;
    update public.puzzle_flags
       set status = 'resolved', resolution_note = v_clean_note, resolved_by = v_uid, resolved_at = now()
     where id = p_report_id;
  elsif v_act = 'ban_uploader' and v_puzzle.author_id is not null then
    update public.profiles
       set banned = true, banned_at = now(), ban_reason = coalesce(v_clean_note, 'Banned following report (' || v_flag.reason || ')'), updated_at = now()
     where id = v_puzzle.author_id;
    update public.puzzle_flags
       set status = 'resolved', resolution_note = v_clean_note, resolved_by = v_uid, resolved_at = now()
     where id = p_report_id;
  elsif v_act = 'add_note' then
    update public.puzzle_flags
       set resolution_note = v_clean_note
     where id = p_report_id;
  end if;

  perform public._write_audit_log(
    'report.' || v_act,
    'report',
    p_report_id::text,
    jsonb_build_object(
      'puzzleId', v_flag.puzzle_id,
      'reason', v_flag.reason,
      'note', v_clean_note
    )
  );

  return jsonb_build_object('ok', true, 'reportId', p_report_id, 'action', v_act);
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. PLAYERS: WARN, MUTE UPLOADS, BAN/UNBAN, ADJUST COINS (REASON REQUIRED)
-- -----------------------------------------------------------------------------
create or replace function public.admin_warn_player(
  p_user_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_clean text := trim(coalesce(p_reason, ''));
  v_count integer;
begin
  if char_length(v_clean) < 2 then
    raise exception 'Warning reason is required';
  end if;

  insert into public.player_warnings (user_id, admin_id, reason)
  values (p_user_id, v_uid, v_clean);

  update public.profiles
     set warnings_count = warnings_count + 1,
         last_warned_at = now(),
         updated_at = now()
   where id = p_user_id
  returning warnings_count into v_count;

  if not found then
    raise exception 'Player not found';
  end if;

  perform public._write_audit_log(
    'player.warn',
    'player',
    p_user_id::text,
    jsonb_build_object('reason', v_clean, 'warningsCount', v_count)
  );

  return jsonb_build_object('ok', true, 'warningsCount', v_count);
end;
$$;

create or replace function public.admin_set_upload_mute(
  p_user_id uuid,
  p_muted boolean,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._assert_admin();

  update public.profiles
     set uploads_muted = coalesce(p_muted, false),
         uploads_muted_until = null,
         updated_at = now()
   where id = p_user_id;

  if not found then
    raise exception 'Player not found';
  end if;

  perform public._write_audit_log(
    case when p_muted then 'player.mute_uploads' else 'player.unmute_uploads' end,
    'player',
    p_user_id::text,
    jsonb_build_object('muted', p_muted, 'reason', p_reason)
  );

  return jsonb_build_object('ok', true, 'uploadsMuted', p_muted);
end;
$$;

create or replace function public.admin_set_player_ban(
  p_user_id uuid,
  p_banned boolean,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
begin
  if p_user_id = v_uid then
    raise exception 'Cannot ban your own admin account';
  end if;

  if public.is_owner(p_user_id) then
    raise exception 'Cannot ban an owner account';
  end if;

  update public.profiles
     set banned = coalesce(p_banned, false),
         banned_at = case when p_banned then now() else null end,
         ban_reason = case when p_banned then nullif(trim(coalesce(p_reason, '')), '') else null end,
         updated_at = now()
   where id = p_user_id;

  if not found then
    raise exception 'Player not found';
  end if;

  perform public._write_audit_log(
    case when p_banned then 'player.ban' else 'player.unban' end,
    'player',
    p_user_id::text,
    jsonb_build_object('banned', p_banned, 'reason', p_reason)
  );

  return jsonb_build_object('ok', true, 'banned', p_banned);
end;
$$;

create or replace function public.admin_adjust_player_coins(
  p_user_id uuid,
  p_delta integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_clean text := trim(coalesce(p_reason, ''));
  v_current integer;
  v_next integer;
begin
  if p_delta is null or p_delta = 0 then
    raise exception 'Coin delta must be non-zero';
  end if;

  if char_length(v_clean) < 3 then
    raise exception 'A reason (at least 3 characters) is required for coin adjustments';
  end if;

  select coins into v_current
    from public.profiles
   where id = p_user_id
   for update;

  if not found then
    raise exception 'Player not found';
  end if;

  v_next := greatest(0, v_current + p_delta);

  update public.profiles
     set coins = v_next,
         updated_at = now()
   where id = p_user_id;

  insert into public.coin_transactions (user_id, delta, balance_after, tx_type, reference_id, note, admin_id)
  values (
    p_user_id,
    v_next - v_current,
    v_next,
    'admin_adjustment',
    'admin:' || gen_random_uuid()::text,
    v_clean,
    v_uid
  );

  perform public._write_audit_log(
    'player.adjust_coins',
    'player',
    p_user_id::text,
    jsonb_build_object(
      'previousBalance', v_current,
      'requestedDelta', p_delta,
      'appliedDelta', v_next - v_current,
      'newBalance', v_next,
      'reason', v_clean
    )
  );

  return jsonb_build_object('ok', true, 'newBalance', v_next, 'appliedDelta', v_next - v_current);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. DUELS: FLAG SUSPICIOUS & END STUCK ROOM
-- -----------------------------------------------------------------------------
create or replace function public.admin_flag_duel_suspicious(
  p_session_id uuid,
  p_flagged boolean,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._assert_admin();

  update public.online_duel_sessions
     set flagged_suspicious = coalesce(p_flagged, true),
         suspicious_reason = case when p_flagged then nullif(trim(coalesce(p_reason, '')), '') else null end,
         updated_at = now()
   where id = p_session_id;

  if not found then
    raise exception 'Duel room not found';
  end if;

  update public.online_duel_races
     set flagged_suspicious = coalesce(p_flagged, true),
         suspicious_reason = case when p_flagged then nullif(trim(coalesce(p_reason, '')), '') else null end
   where session_id = p_session_id;

  perform public._write_audit_log(
    case when p_flagged then 'duel.flag_suspicious' else 'duel.clear_suspicious' end,
    'duel',
    p_session_id::text,
    jsonb_build_object('flagged', p_flagged, 'reason', p_reason)
  );

  return jsonb_build_object('ok', true, 'flagged', p_flagged);
end;
$$;

create or replace function public.admin_end_stuck_duel(
  p_session_id uuid,
  p_reason text default 'Ended stuck room by admin'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_code text;
begin
  update public.online_duel_sessions
     set status = 'ended',
         ended_by_admin = v_uid,
         admin_note = nullif(trim(coalesce(p_reason, '')), ''),
         updated_at = now()
   where id = p_session_id
  returning code into v_code;

  if not found then
    raise exception 'Duel room not found';
  end if;

  perform public._write_audit_log(
    'duel.end_room',
    'duel',
    p_session_id::text,
    jsonb_build_object('code', v_code, 'reason', p_reason)
  );

  return jsonb_build_object('ok', true, 'code', v_code, 'status', 'ended');
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. SPONSORS CRUD (WITH SOFT DELETE & RESTORE)
-- -----------------------------------------------------------------------------
create or replace function public.admin_upsert_sponsor(
  p_id uuid default null,
  p_name text default null,
  p_logo_url text default null,
  p_credit_link text default null,
  p_placement text default 'sponsored_pack',
  p_starts_at timestamptz default now(),
  p_ends_at timestamptz default null,
  p_is_active boolean default true,
  p_notes text default null
)
returns public.sponsors
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_row public.sponsors;
begin
  if p_id is null then
    insert into public.sponsors (name, logo_url, credit_link, placement, starts_at, ends_at, is_active, notes, created_by)
    values (
      trim(p_name),
      nullif(trim(coalesce(p_logo_url, '')), ''),
      nullif(trim(coalesce(p_credit_link, '')), ''),
      p_placement,
      coalesce(p_starts_at, now()),
      p_ends_at,
      coalesce(p_is_active, true),
      nullif(trim(coalesce(p_notes, '')), ''),
      v_uid
    )
    returning * into v_row;

    perform public._write_audit_log('sponsor.create', 'sponsor', v_row.id::text, jsonb_build_object('name', v_row.name, 'placement', v_row.placement));
  else
    update public.sponsors
       set name = coalesce(nullif(trim(p_name), ''), name),
           logo_url = case when p_logo_url is null then logo_url else nullif(trim(p_logo_url), '') end,
           credit_link = case when p_credit_link is null then credit_link else nullif(trim(p_credit_link), '') end,
           placement = coalesce(p_placement, placement),
           starts_at = coalesce(p_starts_at, starts_at),
           ends_at = p_ends_at,
           is_active = coalesce(p_is_active, is_active),
           notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end,
           updated_at = now()
     where id = p_id
    returning * into v_row;

    if not found then
      raise exception 'Sponsor not found';
    end if;

    perform public._write_audit_log('sponsor.update', 'sponsor', v_row.id::text, jsonb_build_object('name', v_row.name, 'placement', v_row.placement, 'isActive', v_row.is_active));
  end if;

  return v_row;
end;
$$;

create or replace function public.admin_soft_delete_sponsor(p_id uuid, p_restore boolean default false)
returns public.sponsors
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.sponsors;
begin
  perform public._assert_admin();

  update public.sponsors
     set deleted_at = case when p_restore then null else now() end,
         is_active = case when p_restore then is_active else false end,
         updated_at = now()
   where id = p_id
  returning * into v_row;

  if not found then
    raise exception 'Sponsor not found';
  end if;

  perform public._write_audit_log(
    case when p_restore then 'sponsor.restore' else 'sponsor.soft_delete' end,
    'sponsor',
    p_id::text,
    jsonb_build_object('name', v_row.name)
  );

  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. ANNOUNCEMENTS CRUD (STORE ONLY; DISPLAY WIRED LATER)
-- -----------------------------------------------------------------------------
create or replace function public.admin_upsert_announcement(
  p_id uuid default null,
  p_title text default null,
  p_message text default null,
  p_starts_at timestamptz default now(),
  p_ends_at timestamptz default null,
  p_is_enabled boolean default true
)
returns public.announcements
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_admin();
  v_row public.announcements;
begin
  if p_id is null then
    insert into public.announcements (title, message, starts_at, ends_at, is_enabled, created_by)
    values (
      trim(p_title),
      trim(p_message),
      coalesce(p_starts_at, now()),
      p_ends_at,
      coalesce(p_is_enabled, true),
      v_uid
    )
    returning * into v_row;

    perform public._write_audit_log('announcement.create', 'announcement', v_row.id::text, jsonb_build_object('title', v_row.title));
  else
    update public.announcements
       set title = coalesce(nullif(trim(p_title), ''), title),
           message = coalesce(nullif(trim(p_message), ''), message),
           starts_at = coalesce(p_starts_at, starts_at),
           ends_at = p_ends_at,
           is_enabled = coalesce(p_is_enabled, is_enabled),
           updated_at = now()
     where id = p_id
    returning * into v_row;

    if not found then
      raise exception 'Announcement not found';
    end if;

    perform public._write_audit_log('announcement.update', 'announcement', v_row.id::text, jsonb_build_object('title', v_row.title, 'isEnabled', v_row.is_enabled));
  end if;

  return v_row;
end;
$$;

create or replace function public.admin_soft_delete_announcement(p_id uuid, p_restore boolean default false)
returns public.announcements
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.announcements;
begin
  perform public._assert_admin();

  update public.announcements
     set deleted_at = case when p_restore then null else now() end,
         is_enabled = case when p_restore then is_enabled else false end,
         updated_at = now()
   where id = p_id
  returning * into v_row;

  if not found then
    raise exception 'Announcement not found';
  end if;

  perform public._write_audit_log(
    case when p_restore then 'announcement.restore' else 'announcement.soft_delete' end,
    'announcement',
    p_id::text,
    jsonb_build_object('title', v_row.title)
  );

  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. OWNER-ONLY ROLE MANAGEMENT (Moderators strictly denied)
-- -----------------------------------------------------------------------------
create or replace function public.admin_remove_moderator(p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public._assert_owner();
  v_target public.admins;
begin
  if p_target_user_id = v_uid then
    raise exception 'Owner cannot remove their own account';
  end if;

  select * into v_target from public.admins where user_id = p_target_user_id;
  if not found then
    raise exception 'Admin user not found';
  end if;

  if v_target.role = 'owner' then
    raise exception 'Cannot remove an owner via moderator removal';
  end if;

  delete from public.admins where user_id = p_target_user_id and role = 'moderator';

  perform public._write_audit_log(
    'admin.remove_moderator',
    'admin',
    p_target_user_id::text,
    jsonb_build_object('email', v_target.email, 'previousRole', v_target.role)
  );

  return jsonb_build_object('ok', true, 'removedUserId', p_target_user_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- 9. EXECUTE GRANTS (Authenticated only — anon completely revoked; every RPC
--    verifies `is_admin` or `is_owner` inside the function body)
-- -----------------------------------------------------------------------------
grant execute on function public.admin_get_overview() to authenticated, service_role;
grant execute on function public.admin_create_picture(text, text, text, text, text, text, text, boolean, text, text[], integer, integer, boolean) to authenticated, service_role;
grant execute on function public.admin_review_picture(uuid, text, text) to authenticated, service_role;
grant execute on function public.admin_update_picture(uuid, text, text, text, text, text[], boolean, integer) to authenticated, service_role;
grant execute on function public.admin_reorder_community_picks(uuid[]) to authenticated, service_role;
grant execute on function public.admin_soft_delete_picture(uuid, text) to authenticated, service_role;
grant execute on function public.admin_restore_picture(uuid) to authenticated, service_role;
grant execute on function public.admin_resolve_report(uuid, text, text) to authenticated, service_role;
grant execute on function public.admin_warn_player(uuid, text) to authenticated, service_role;
grant execute on function public.admin_set_upload_mute(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.admin_set_player_ban(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.admin_adjust_player_coins(uuid, integer, text) to authenticated, service_role;
grant execute on function public.admin_flag_duel_suspicious(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.admin_end_stuck_duel(uuid, text) to authenticated, service_role;
grant execute on function public.admin_upsert_sponsor(uuid, text, text, text, text, timestamptz, timestamptz, boolean, text) to authenticated, service_role;
grant execute on function public.admin_soft_delete_sponsor(uuid, boolean) to authenticated, service_role;
grant execute on function public.admin_upsert_announcement(uuid, text, text, timestamptz, timestamptz, boolean) to authenticated, service_role;
grant execute on function public.admin_soft_delete_announcement(uuid, boolean) to authenticated, service_role;
grant execute on function public.admin_remove_moderator(uuid) to authenticated, service_role;

revoke execute on function public.admin_get_overview() from anon;
revoke execute on function public.admin_create_picture(text, text, text, text, text, text, text, boolean, text, text[], integer, integer, boolean) from anon;
revoke execute on function public.admin_review_picture(uuid, text, text) from anon;
revoke execute on function public.admin_update_picture(uuid, text, text, text, text, text[], boolean, integer) from anon;
revoke execute on function public.admin_reorder_community_picks(uuid[]) from anon;
revoke execute on function public.admin_soft_delete_picture(uuid, text) from anon;
revoke execute on function public.admin_restore_picture(uuid) from anon;
revoke execute on function public.admin_resolve_report(uuid, text, text) from anon;
revoke execute on function public.admin_warn_player(uuid, text) from anon;
revoke execute on function public.admin_set_upload_mute(uuid, boolean, text) from anon;
revoke execute on function public.admin_set_player_ban(uuid, boolean, text) from anon;
revoke execute on function public.admin_adjust_player_coins(uuid, integer, text) from anon;
revoke execute on function public.admin_flag_duel_suspicious(uuid, boolean, text) from anon;
revoke execute on function public.admin_end_stuck_duel(uuid, text) from anon;
revoke execute on function public.admin_upsert_sponsor(uuid, text, text, text, text, timestamptz, timestamptz, boolean, text) from anon;
revoke execute on function public.admin_soft_delete_sponsor(uuid, boolean) from anon;
revoke execute on function public.admin_upsert_announcement(uuid, text, text, timestamptz, timestamptz, boolean) from anon;
revoke execute on function public.admin_soft_delete_announcement(uuid, boolean) from anon;
revoke execute on function public.admin_remove_moderator(uuid) from anon;

notify pgrst, 'reload schema';
