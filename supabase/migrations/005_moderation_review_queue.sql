-- =============================================================================
-- TileCraft Migration 005: Three-Tier Moderation, Review Queue, Copyright & Rate Limits
-- Run this SQL in Supabase SQL Editor after 001–004.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. EXTEND PUZZLES METADATA (content label, scores, copyright & review audit)
-- -----------------------------------------------------------------------------
alter table public.puzzles
  add column if not exists content_label text null
    check (content_label in ('Mild cartoon action')),
  add column if not exists is_artwork boolean not null default false,
  add column if not exists moderation_scores jsonb not null default '{}'::jsonb,
  add column if not exists copyright_confirmed boolean not null default false,
  add column if not exists copyright_flagged boolean not null default false,
  add column if not exists reviewed_at timestamptz null,
  add column if not exists reviewed_by text null,
  add column if not exists review_note text null;

-- -----------------------------------------------------------------------------
-- 2. MODERATION REVIEW QUEUE (Pending uploads + user-reported items)
-- -----------------------------------------------------------------------------
create table if not exists public.moderation_review_queue (
  id uuid primary key default gen_random_uuid(),
  puzzle_id uuid not null references public.puzzles(id) on delete cascade,
  source text not null default 'upload_review'
    check (source in ('upload_review', 'user_report', 'auto_quarantine')),
  image_url text not null,
  title text not null,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  creator_name text not null,
  scores jsonb not null default '{}'::jsonb,
  triggered_categories text[] not null default '{}',
  report_reasons text[] not null default '{}',
  report_count integer not null default 0,
  proposed_content_label text null
    check (proposed_content_label in ('Mild cartoon action')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  reviewer_note text null,
  reviewed_by text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz null
);

-- Keep at most one open pending review ticket per puzzle
create unique index if not exists uq_review_queue_pending_puzzle
  on public.moderation_review_queue (puzzle_id)
  where status = 'pending';

create index if not exists idx_review_queue_status_created
  on public.moderation_review_queue (status, created_at asc);

alter table public.moderation_review_queue enable row level security;
-- Only service_role accesses the admin moderation queue directly

-- -----------------------------------------------------------------------------
-- 3. CREATOR NOTIFICATIONS (Notifies creator when reviewed items are approved/rejected)
-- -----------------------------------------------------------------------------
create table if not exists public.creator_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  puzzle_id uuid null references public.puzzles(id) on delete set null,
  puzzle_title text not null,
  kind text not null
    check (kind in ('moderation_approved', 'moderation_rejected', 'copyright_notice')),
  message text not null,
  read_at timestamptz null,
  created_at timestamptz not null default now()
);

create index if not exists idx_creator_notifications_user_unread
  on public.creator_notifications (user_id, read_at, created_at desc);

alter table public.creator_notifications enable row level security;

drop policy if exists "Creators can view their own notifications" on public.creator_notifications;
create policy "Creators can view their own notifications"
  on public.creator_notifications for select
  using (auth.uid() = user_id);

drop policy if exists "Creators can mark their own notifications read" on public.creator_notifications;
create policy "Creators can mark their own notifications read"
  on public.creator_notifications for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 4. UPLOAD RATE LIMITS (5 uploads per hour per account AND per device)
-- -----------------------------------------------------------------------------
create table if not exists public.upload_rate_limits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  device_id text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_upload_rate_user_time
  on public.upload_rate_limits (user_id, created_at desc);

create index if not exists idx_upload_rate_device_time
  on public.upload_rate_limits (device_id, created_at desc);

alter table public.upload_rate_limits enable row level security;

-- Read-only pre-flight check callable by authenticated clients before uploading bytes
create or replace function public.check_upload_rate_limit(p_device_id text)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_uid uuid := auth.uid();
  v_device text := coalesce(nullif(trim(p_device_id), ''), 'unknown');
  v_window timestamptz := now() - interval '1 hour';
  v_user_count integer;
  v_device_count integer;
  v_limit integer := 5;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select count(*) into v_user_count
    from public.upload_rate_limits
   where user_id = v_uid
     and created_at >= v_window;

  select count(*) into v_device_count
    from public.upload_rate_limits
   where device_id = v_device
     and created_at >= v_window;

  if v_user_count >= v_limit or v_device_count >= v_limit then
    return jsonb_build_object(
      'allowed', false,
      'limitPerHour', v_limit,
      'accountCount', v_user_count,
      'deviceCount', v_device_count
    );
  end if;

  return jsonb_build_object(
    'allowed', true,
    'limitPerHour', v_limit,
    'remaining', least(v_limit - v_user_count, v_limit - v_device_count)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. REPORT REASONS (Copyright, Inappropriate, Other) + REVIEW QUEUE ROUTING
--    + COPYRIGHT SALE LOCK + AUTO-HIDE AT 3 REPORTS
-- -----------------------------------------------------------------------------
alter table public.puzzle_flags
  drop constraint if exists puzzle_flags_reason_check;

alter table public.puzzle_flags
  add constraint puzzle_flags_reason_check
  check (reason in ('copyright', 'inappropriate', 'other', 'nsfw', 'violence', 'hate', 'spam'));

create or replace function public.handle_puzzle_flag_insert()
returns trigger
language plpgsql
security definer
as $$
declare
  v_puzzle public.puzzles;
  v_new_flag_count integer;
  v_is_copyright boolean := (new.reason = 'copyright');
  v_source text := 'user_report';
begin
  update public.puzzles
     set flag_count = flag_count + 1,
         copyright_flagged = case when v_is_copyright then true else copyright_flagged end,
         coin_price = case when v_is_copyright then 0 else coin_price end
   where id = new.puzzle_id
  returning * into v_puzzle;

  if not found then
    return new;
  end if;

  v_new_flag_count := v_puzzle.flag_count;

  -- Hide puzzle after 3 unique reports until reviewed
  if v_new_flag_count >= 3 then
    v_source := 'auto_quarantine';
    update public.puzzles
       set moderation_status = 'flagged',
           moderation_reason = coalesce(moderation_reason, 'Hidden after reaching 3 community reports pending review')
     where id = new.puzzle_id
       and moderation_status = 'approved';
  end if;

  -- Add or update pending review queue entry on every report
  insert into public.moderation_review_queue (
    puzzle_id,
    source,
    image_url,
    title,
    creator_id,
    creator_name,
    scores,
    report_reasons,
    report_count,
    proposed_content_label,
    status
  )
  values (
    v_puzzle.id,
    v_source,
    v_puzzle.image_url,
    v_puzzle.title,
    v_puzzle.author_id,
    v_puzzle.author_name,
    coalesce(v_puzzle.moderation_scores, '{}'::jsonb),
    array[new.reason],
    v_new_flag_count,
    v_puzzle.content_label,
    'pending'
  )
  on conflict (puzzle_id) where (status = 'pending')
  do update set
    source = case
      when excluded.source = 'auto_quarantine' then 'auto_quarantine'
      else public.moderation_review_queue.source
    end,
    report_reasons = case
      when new.reason = any(public.moderation_review_queue.report_reasons)
        then public.moderation_review_queue.report_reasons
      else array_append(public.moderation_review_queue.report_reasons, new.reason)
    end,
    report_count = v_new_flag_count,
    updated_at = now();

  -- Notify creator if copyright flag disabled coin sales
  if v_is_copyright and not coalesce(v_puzzle.copyright_flagged, false) then
    insert into public.creator_notifications (user_id, puzzle_id, puzzle_title, kind, message)
    values (
      v_puzzle.author_id,
      v_puzzle.id,
      v_puzzle.title,
      'copyright_notice',
      'Your puzzle "' || v_puzzle.title || '" received a copyright report and was sent for review. Coin sales have been disabled while it is checked.'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_puzzle_flag_insert on public.puzzle_flags;
create trigger trg_puzzle_flag_insert
  after insert on public.puzzle_flags
  for each row execute function public.handle_puzzle_flag_insert();

-- Atomic report RPC so the client gets immediate quarantine & copyright status
create or replace function public.submit_puzzle_report(
  p_puzzle_id uuid,
  p_reason text,
  p_details text default null
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_reason text := lower(trim(coalesce(p_reason, 'other')));
  v_puzzle public.puzzles;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if v_clean_reason not in ('copyright', 'inappropriate', 'other', 'nsfw', 'violence', 'hate', 'spam') then
    return jsonb_build_object('ok', false, 'error', 'Invalid report reason');
  end if;

  perform public.ensure_user_profile();

  begin
    insert into public.puzzle_flags (puzzle_id, reporter_id, reason, details)
    values (p_puzzle_id, v_uid, v_clean_reason, nullif(trim(coalesce(p_details, '')), ''));
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'duplicate', true, 'error', 'You have already reported this puzzle.');
  end;

  select * into v_puzzle from public.puzzles where id = p_puzzle_id;

  return jsonb_build_object(
    'ok', true,
    'flagCount', coalesce(v_puzzle.flag_count, 1),
    'quarantined', (coalesce(v_puzzle.flag_count, 0) >= 3 or v_puzzle.moderation_status = 'flagged'),
    'copyrightFlagged', coalesce(v_puzzle.copyright_flagged, false)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. ENFORCE COPYRIGHT SALE LOCK IN MARKETPLACE PURCHASE RPC
--    Items flagged for copyright cannot be sold for coins.
-- -----------------------------------------------------------------------------
create or replace function public.purchase_marketplace_puzzle(p_puzzle_id uuid)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_uid uuid := auth.uid();
  v_puzzle public.puzzles;
  v_effective_price integer;
  v_buyer_coins integer;
  v_royalty integer;
  v_already_owned boolean;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  perform public.ensure_user_profile();

  select * into v_puzzle
    from public.puzzles
   where id = p_puzzle_id
     and (moderation_status = 'approved' or author_id = v_uid);

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Puzzle is unavailable or under moderation review.');
  end if;

  -- Copyright-flagged items can NEVER be sold for coins
  v_effective_price := case when coalesce(v_puzzle.copyright_flagged, false) then 0 else v_puzzle.coin_price end;

  select exists(
    select 1 from public.puzzle_downloads
     where user_id = v_uid and puzzle_id = p_puzzle_id
  ) into v_already_owned;

  if v_already_owned or v_puzzle.author_id = v_uid then
    select coins into v_buyer_coins from public.profiles where id = v_uid;
    return jsonb_build_object(
      'ok', true,
      'alreadyOwned', true,
      'coinsCharged', 0,
      'newBalance', v_buyer_coins
    );
  end if;

  select coins into v_buyer_coins
    from public.profiles
   where id = v_uid
   for update;

  if v_buyer_coins < v_effective_price then
    return jsonb_build_object(
      'ok', false,
      'error', 'Not enough coins',
      'required', v_effective_price,
      'balance', v_buyer_coins
    );
  end if;

  if v_effective_price > 0 then
    update public.profiles
       set coins = coins - v_effective_price,
           updated_at = now()
     where id = v_uid
    returning coins into v_buyer_coins;

    v_royalty := greatest(5, ceil(v_effective_price * 0.20)::integer);
    update public.profiles
       set coins = coins + v_royalty,
           updated_at = now()
     where id = v_puzzle.author_id;
  end if;

  insert into public.puzzle_downloads (user_id, puzzle_id, coins_paid)
  values (v_uid, p_puzzle_id, v_effective_price);

  update public.puzzles
     set download_count = download_count + 1
   where id = p_puzzle_id;

  return jsonb_build_object(
    'ok', true,
    'alreadyOwned', false,
    'coinsCharged', v_effective_price,
    'newBalance', v_buyer_coins
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. GRANTS
-- -----------------------------------------------------------------------------
grant all on public.moderation_review_queue to service_role;
grant all on public.creator_notifications to service_role;
grant all on public.upload_rate_limits to service_role;

grant select, update (read_at) on public.creator_notifications to authenticated;
grant execute on function public.check_upload_rate_limit(text) to authenticated;
grant execute on function public.submit_puzzle_report(uuid, text, text) to authenticated;
