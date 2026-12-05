-- =============================================================================
-- TileCraft Migration 009: Admin Content, Player Moderation, Duels, Sponsors,
--                          Announcements & Storage Policies
-- =============================================================================
-- Safe & additive migration:
--   * All new columns on existing tables have safe defaults so current approved
--     puzzles and existing player accounts keep working without disruption.
--   * Apply AFTER 008_admin_rbac_and_audit.sql (back up database first!).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. EXTEND `public.puzzles` (Pictures, Credits, Pinning, Ordering & Soft Delete)
-- -----------------------------------------------------------------------------
alter table public.puzzles
  add column if not exists status text not null default 'approved'
    check (status in ('pending', 'approved', 'rejected', 'hidden', 'flagged')),
  add column if not exists credit_name text null
    check (credit_name is null or char_length(credit_name) <= 80),
  add column if not exists credit_link text null
    check (
      credit_link is null
      or credit_link = ''
      or credit_link ~* '^https?://'
    ),
  add column if not exists source text not null default 'community'
    check (source in ('admin', 'community')),
  add column if not exists rights_confirmed boolean not null default true,
  add column if not exists tags text[] not null default '{}',
  add column if not exists is_featured boolean not null default false,
  add column if not exists community_pick_order integer null,
  add column if not exists deleted_at timestamptz null,
  add column if not exists deleted_by uuid null references auth.users(id) on delete set null;

-- Backfill `status` from existing `moderation_status` so current data stays accurate
update public.puzzles
   set status = case
     when moderation_status in ('pending', 'approved', 'rejected', 'flagged') then moderation_status
     else 'approved'
   end
 where status = 'approved'
   and moderation_status <> 'approved';

-- Backfill `rights_confirmed` from `copyright_confirmed` for pending rows, while keeping
-- already-approved historical rows marked confirmed (true).
update public.puzzles
   set rights_confirmed = coalesce(copyright_confirmed, false)
 where moderation_status = 'pending'
   and copyright_confirmed = false;

-- Allow `moderation_status` to also carry `'hidden'` so legacy queries never leak hidden photos
alter table public.puzzles
  drop constraint if exists puzzles_moderation_status_check;

alter table public.puzzles
  add constraint puzzles_moderation_status_check
  check (moderation_status in ('pending', 'approved', 'flagged', 'rejected', 'hidden'));

-- Keep `status` and `moderation_status` synchronized on insert/update
create or replace function public.sync_puzzle_status_columns()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if new.status is null then
      new.status := coalesce(new.moderation_status, 'pending');
    end if;
    if new.moderation_status is null then
      new.moderation_status := new.status;
    end if;
    -- Legacy player inserts set moderation_status='pending' without specifying status
    if new.moderation_status = 'pending' and new.status = 'approved' and new.source = 'community' then
      new.status := 'pending';
    end if;
  else
    if new.status is distinct from old.status and new.moderation_status is not distinct from old.moderation_status then
      new.moderation_status := new.status;
    elsif new.moderation_status is distinct from old.moderation_status and new.status is not distinct from old.status then
      new.status := new.moderation_status;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sync_puzzle_status on public.puzzles;
create trigger trg_sync_puzzle_status
  before insert or update on public.puzzles
  for each row execute function public.sync_puzzle_status_columns();

create index if not exists idx_puzzles_admin_feed
  on public.puzzles (deleted_at, status, is_featured desc, community_pick_order asc nulls last, download_count desc, created_at desc);

-- Update `public.puzzles` RLS policies so hidden/soft-deleted rows disappear from public
-- feeds, banned/muted users cannot upload, and verified admins can view all rows.
drop policy if exists "Approved puzzles are public; authors see their own" on public.puzzles;
create policy "Approved puzzles are public; authors see their own; admins see all"
  on public.puzzles for select
  using (
    public.is_admin(auth.uid())
    or (
      deleted_at is null
      and (
        (moderation_status = 'approved' and status = 'approved')
        or author_id = auth.uid()
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 2. EXTEND `public.profiles` (Player Moderation: Ban, Upload Mute, Warnings)
-- -----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists email text null,
  add column if not exists banned boolean not null default false,
  add column if not exists banned_at timestamptz null,
  add column if not exists ban_reason text null,
  add column if not exists uploads_muted boolean not null default false,
  add column if not exists uploads_muted_until timestamptz null,
  add column if not exists warnings_count integer not null default 0 check (warnings_count >= 0),
  add column if not exists last_warned_at timestamptz null,
  add column if not exists deleted_at timestamptz null;

create index if not exists idx_profiles_moderation
  on public.profiles (banned, uploads_muted, created_at desc);

-- Defense-in-depth trigger: prevent non-admin clients from ever self-unbanning or
-- altering moderation/economy columns on their own profile via direct REST updates.
create or replace function public.protect_profile_moderation_fields()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin(auth.uid()) then
    if new.banned is distinct from old.banned
      or new.banned_at is distinct from old.banned_at
      or new.ban_reason is distinct from old.ban_reason
      or new.uploads_muted is distinct from old.uploads_muted
      or new.uploads_muted_until is distinct from old.uploads_muted_until
      or new.warnings_count is distinct from old.warnings_count
      or new.last_warned_at is distinct from old.last_warned_at
      or new.deleted_at is distinct from old.deleted_at
      or new.coins is distinct from old.coins
      or new.unlocked_grid_sizes is distinct from old.unlocked_grid_sizes
      or new.unlocked_all_frames is distinct from old.unlocked_all_frames
      or new.daily_streak is distinct from old.daily_streak then
      raise exception 'Forbidden: protected profile columns cannot be modified directly' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_moderation_fields on public.profiles;
create trigger trg_protect_profile_moderation_fields
  before update on public.profiles
  for each row execute function public.protect_profile_moderation_fields();

-- Block banned or upload-muted users from publishing new community puzzles via RLS
drop policy if exists "Authenticated users can submit puzzles as pending" on public.puzzles;
create policy "Authenticated users can submit puzzles as pending"
  on public.puzzles for insert
  with check (
    public.is_admin(auth.uid())
    or (
      auth.uid() = author_id
      and moderation_status = 'pending'
      and deleted_at is null
      and exists (
        select 1
          from public.profiles p
         where p.id = auth.uid()
           and coalesce(p.banned, false) = false
           and (
             coalesce(p.uploads_muted, false) = false
             or (p.uploads_muted_until is not null and p.uploads_muted_until <= now())
           )
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 3. EXTEND `public.puzzle_flags` (Report Status Workflow & Admin Notes)
-- -----------------------------------------------------------------------------
alter table public.puzzle_flags
  add column if not exists status text not null default 'open'
    check (status in ('open', 'resolved', 'dismissed')),
  add column if not exists resolution_note text null,
  add column if not exists resolved_by uuid null references auth.users(id) on delete set null,
  add column if not exists resolved_at timestamptz null;

create index if not exists idx_puzzle_flags_status_created
  on public.puzzle_flags (status, created_at desc);

drop policy if exists "Admins can view all puzzle flags" on public.puzzle_flags;
create policy "Admins can view all puzzle flags"
  on public.puzzle_flags for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- Admins can also read moderation_review_queue & puzzle_downloads for player/picture views
drop policy if exists "Admins can view moderation_review_queue" on public.moderation_review_queue;
create policy "Admins can view moderation_review_queue"
  on public.moderation_review_queue for select
  to authenticated
  using (public.is_admin(auth.uid()));

drop policy if exists "Admins can view all puzzle downloads" on public.puzzle_downloads;
create policy "Admins can view all puzzle downloads"
  on public.puzzle_downloads for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- 4. PLAYER WARNINGS LOG (Per-player warning history)
-- -----------------------------------------------------------------------------
create table if not exists public.player_warnings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  admin_id uuid not null references auth.users(id) on delete restrict,
  reason text not null check (char_length(reason) between 2 and 400),
  report_id uuid null references public.puzzle_flags(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_player_warnings_user
  on public.player_warnings (user_id, created_at desc);

alter table public.player_warnings enable row level security;

drop policy if exists "Admins can view player_warnings" on public.player_warnings;
create policy "Admins can view player_warnings"
  on public.player_warnings for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- 5. EXTEND `public.coin_transactions` (Admin Coin Adjustments with Reason)
-- -----------------------------------------------------------------------------
alter table public.coin_transactions
  drop constraint if exists coin_transactions_tx_type_check;

alter table public.coin_transactions
  add constraint coin_transactions_tx_type_check
  check (
    tx_type in (
      'daily_reward',
      'rewarded_ad',
      'puzzle_win',
      'hint',
      'upgrade_unlock',
      'iap_pack',
      'marketplace_buy',
      'creator_royalty',
      'admin_adjustment'
    )
  );

alter table public.coin_transactions
  add column if not exists note text null,
  add column if not exists admin_id uuid null references auth.users(id) on delete set null;

drop policy if exists "Admins can view all coin transactions" on public.coin_transactions;
create policy "Admins can view all coin transactions"
  on public.coin_transactions for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- 6. EXTEND DUEL TABLES (Admin Monitoring, Suspicious Flagging, Stuck Rooms)
-- -----------------------------------------------------------------------------
alter table public.online_duel_sessions
  add column if not exists flagged_suspicious boolean not null default false,
  add column if not exists suspicious_reason text null,
  add column if not exists ended_by_admin uuid null references auth.users(id) on delete set null,
  add column if not exists admin_note text null;

alter table public.online_duel_races
  add column if not exists flagged_suspicious boolean not null default false,
  add column if not exists suspicious_reason text null;

-- Keep direct player access denied; allow verified admins SELECT-only read access
drop policy if exists "Admins can view online_duel_sessions" on public.online_duel_sessions;
create policy "Admins can view online_duel_sessions"
  on public.online_duel_sessions for select
  to authenticated
  using (public.is_admin(auth.uid()));

drop policy if exists "Admins can view online_duel_races" on public.online_duel_races;
create policy "Admins can view online_duel_races"
  on public.online_duel_races for select
  to authenticated
  using (public.is_admin(auth.uid()));

drop policy if exists "Admins can view online_duel_reports" on public.online_duel_reports;
create policy "Admins can view online_duel_reports"
  on public.online_duel_reports for select
  to authenticated
  using (public.is_admin(auth.uid()));

drop policy if exists "Admins can view online_duel_history" on public.online_duel_history;
create policy "Admins can view online_duel_history"
  on public.online_duel_history for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- 7. SPONSORS TABLE (CRUD stored cleanly; player app rendering wired later)
-- -----------------------------------------------------------------------------
create table if not exists public.sponsors (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  logo_url text null check (logo_url is null or logo_url = '' or logo_url ~* '^https?://'),
  credit_link text null check (credit_link is null or credit_link = '' or credit_link ~* '^https?://'),
  placement text not null
    check (placement in ('sponsored_pack', 'featured_community_pick', 'branded_race_room')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz null,
  is_active boolean not null default true,
  notes text null,
  deleted_at timestamptz null,
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sponsors_active_dates
  on public.sponsors (deleted_at, is_active, starts_at desc);

alter table public.sponsors enable row level security;

drop policy if exists "Admins can view all sponsors" on public.sponsors;
create policy "Admins can view all sponsors"
  on public.sponsors for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- 8. ANNOUNCEMENTS TABLE (Short in-game message; store only, display wired later)
-- -----------------------------------------------------------------------------
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 80),
  message text not null check (char_length(message) between 3 and 280),
  starts_at timestamptz not null default now(),
  ends_at timestamptz null,
  is_enabled boolean not null default true,
  deleted_at timestamptz null,
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_announcements_active_dates
  on public.announcements (deleted_at, is_enabled, starts_at desc);

alter table public.announcements enable row level security;

drop policy if exists "Admins can view all announcements" on public.announcements;
create policy "Admins can view all announcements"
  on public.announcements for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- 9. STORAGE POLICIES (Admin uploads to `puzzle-images` & `sponsor-assets`)
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'sponsor-assets',
  'sponsor-assets',
  true,
  2097152, -- 2 MB max
  array['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']
)
on conflict (id) do nothing;

drop policy if exists "Admins can upload any puzzle image" on storage.objects;
create policy "Admins can upload any puzzle image"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'puzzle-images'
    and public.is_admin(auth.uid())
  );

drop policy if exists "Admins can update any puzzle image" on storage.objects;
create policy "Admins can update any puzzle image"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'puzzle-images'
    and public.is_admin(auth.uid())
  )
  with check (
    bucket_id = 'puzzle-images'
    and public.is_admin(auth.uid())
  );

drop policy if exists "Admins can delete any puzzle image" on storage.objects;
create policy "Admins can delete any puzzle image"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'puzzle-images'
    and public.is_admin(auth.uid())
  );

drop policy if exists "Public read access for sponsor assets" on storage.objects;
create policy "Public read access for sponsor assets"
  on storage.objects for select
  using (bucket_id = 'sponsor-assets');

drop policy if exists "Admins can manage sponsor assets" on storage.objects;
create policy "Admins can manage sponsor assets"
  on storage.objects for all
  to authenticated
  using (
    bucket_id = 'sponsor-assets'
    and public.is_admin(auth.uid())
  )
  with check (
    bucket_id = 'sponsor-assets'
    and public.is_admin(auth.uid())
  );

-- Grants for new tables (mutations remain gated behind SECURITY DEFINER RPCs)
grant all on public.player_warnings to service_role;
grant all on public.sponsors to service_role;
grant all on public.announcements to service_role;
grant select on public.player_warnings to authenticated;
grant select on public.sponsors to authenticated;
grant select on public.announcements to authenticated;
grant select on public.moderation_review_queue to authenticated;
grant select on public.online_duel_sessions to authenticated;
grant select on public.online_duel_races to authenticated;
grant select on public.online_duel_reports to authenticated;

notify pgrst, 'reload schema';
