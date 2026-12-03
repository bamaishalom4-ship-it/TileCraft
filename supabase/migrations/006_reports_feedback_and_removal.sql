-- =============================================================================
-- TileCraft Migration 006: Device-Scoped Reports (1/item, 10/day), Feedback,
--                          Creator Self-Removal & Thumbnail Metadata
-- Run in Supabase SQL Editor after 005_moderation_review_queue.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. DEVICE-SCOPED REPORTS (1 per item per device, 10 per device per day,
--    3 distinct devices auto-hide & queue, Copyright disables paid pricing)
-- -----------------------------------------------------------------------------
alter table public.puzzle_flags
  add column if not exists reporter_device_id text not null default '';

-- Allow one report per item per device (in addition to existing per-user uniqueness)
create unique index if not exists uq_puzzle_flags_puzzle_device
  on public.puzzle_flags (puzzle_id, reporter_device_id)
  where reporter_device_id <> '';

create index if not exists idx_puzzle_flags_device_created
  on public.puzzle_flags (reporter_device_id, created_at desc)
  where reporter_device_id <> '';

-- Allow anonymous / guest-device reports via RPC (reporter_id nullable for guests if needed)
alter table public.puzzle_flags
  alter column reporter_id drop not null;

create or replace function public.handle_puzzle_flag_insert()
returns trigger
language plpgsql
security definer
as $$
declare
  v_puzzle public.puzzles;
  v_distinct_devices integer;
  v_is_copyright boolean := (new.reason = 'copyright');
  v_source text := 'user_report';
begin
  select count(distinct coalesce(nullif(reporter_device_id, ''), reporter_id::text))
    into v_distinct_devices
    from public.puzzle_flags
   where puzzle_id = new.puzzle_id;

  update public.puzzles
     set flag_count = greatest(flag_count + 1, v_distinct_devices),
         copyright_flagged = case when v_is_copyright then true else copyright_flagged end,
         coin_price = case when v_is_copyright then 0 else coin_price end
   where id = new.puzzle_id
  returning * into v_puzzle;

  if not found then
    return new;
  end if;

  -- Hide puzzle once 3 or more distinct devices report it until reviewed
  if v_distinct_devices >= 3 then
    v_source := 'auto_quarantine';
    update public.puzzles
       set moderation_status = 'flagged',
           moderation_reason = coalesce(moderation_reason, 'Hidden after reaching 3 community reports from different devices')
     where id = new.puzzle_id
       and moderation_status = 'approved';
  end if;

  -- Upsert pending review queue entry using partial-index-safe check
  if exists (
    select 1 from public.moderation_review_queue
     where puzzle_id = v_puzzle.id and status = 'pending'
  ) then
    update public.moderation_review_queue
       set source = case when v_source = 'auto_quarantine' then 'auto_quarantine' else source end,
           report_reasons = case
             when new.reason = any(report_reasons) then report_reasons
             else array_append(report_reasons, new.reason)
           end,
           report_count = v_distinct_devices,
           updated_at = now()
     where puzzle_id = v_puzzle.id
       and status = 'pending';
  else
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
      v_distinct_devices,
      v_puzzle.content_label,
      'pending'
    );
  end if;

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

-- Updated atomic report RPC supporting device_id, optional 200-char note,
-- 1 report/item/device, and 10 reports/device/day.
create or replace function public.submit_puzzle_report(
  p_puzzle_id uuid,
  p_reason text,
  p_details text default null,
  p_device_id text default null
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_uid uuid := auth.uid();
  v_device text := coalesce(nullif(trim(coalesce(p_device_id, '')), ''), coalesce(v_uid::text, 'anonymous'));
  v_clean_reason text := lower(trim(coalesce(p_reason, 'other')));
  v_note text := left(nullif(trim(coalesce(p_details, '')), ''), 200);
  v_daily_count integer;
  v_puzzle public.puzzles;
begin
  if v_clean_reason not in ('copyright', 'inappropriate', 'spam', 'other', 'nsfw', 'violence', 'hate') then
    return jsonb_build_object('ok', false, 'error', 'Invalid report reason');
  end if;

  if v_uid is not null then
    perform public.ensure_user_profile();
  end if;

  -- Enforce 10 reports per device per rolling 24h day
  select count(*) into v_daily_count
    from public.puzzle_flags
   where reporter_device_id = v_device
     and created_at >= now() - interval '24 hours';

  if v_daily_count >= 10 then
    return jsonb_build_object(
      'ok', false,
      'rateLimited', true,
      'error', 'Daily report limit reached (10 per day). Please try again tomorrow.'
    );
  end if;

  -- Enforce 1 report per item per device
  if exists (
    select 1 from public.puzzle_flags
     where puzzle_id = p_puzzle_id
       and (reporter_device_id = v_device or (v_uid is not null and reporter_id = v_uid))
  ) then
    return jsonb_build_object(
      'ok', false,
      'duplicate', true,
      'error', 'You have already reported this item from this device.'
    );
  end if;

  insert into public.puzzle_flags (puzzle_id, reporter_id, reporter_device_id, reason, details)
  values (p_puzzle_id, v_uid, v_device, v_clean_reason, v_note);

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
-- 2. FEEDBACK SUBMISSIONS TABLE (Bug / Idea / Other, max 500 chars)
-- -----------------------------------------------------------------------------
create table if not exists public.feedback_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid null references auth.users(id) on delete set null,
  device_id text not null default '',
  category text not null check (category in ('Bug', 'Idea', 'Other')),
  message text not null check (char_length(message) between 3 and 500),
  email text null check (email is null or char_length(email) <= 160),
  created_at timestamptz not null default now()
);

alter table public.feedback_submissions enable row level security;

drop policy if exists "Anyone can submit feedback" on public.feedback_submissions;
create policy "Anyone can submit feedback"
  on public.feedback_submissions for insert
  to anon, authenticated
  with check (char_length(message) between 3 and 500);

grant all on public.feedback_submissions to service_role;
grant insert on public.feedback_submissions to anon, authenticated;
grant execute on function public.submit_puzzle_report(uuid, text, text, text) to anon, authenticated;
