-- =============================================================================
-- TileCraft Online Friend Duel (2-Player Head-to-Head Single-Size Photo Race)
-- Supabase Postgres Schema, Row Level Security & Private Storage Bucket
-- Safe & idempotent to run/re-run in the Supabase SQL Editor.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. ONLINE DUEL SESSIONS (Exactly 2 players, chosen size 3/4/5, running score)
-- -----------------------------------------------------------------------------
create table if not exists public.online_duel_sessions (
  id uuid primary key default gen_random_uuid(),
  code char(6) not null check (code ~ '^[0-9]{6}$'),
  grid_size integer not null default 3 check (grid_size in (3, 4, 5)),
  status text not null default 'created'
    check (status in ('created', 'waiting', 'countdown', 'playing', 'race_finished', 'ended', 'cancelled', 'expired')),

  host_device_id text not null check (char_length(host_device_id) between 8 and 128),
  host_user_id uuid,
  host_name text not null default 'Player 1' check (char_length(host_name) between 1 and 24),
  host_joined_at timestamptz not null default now(),
  host_last_seen timestamptz not null default now(),
  host_left_at timestamptz,
  host_wants_rematch boolean not null default false,

  guest_device_id text check (guest_device_id is null or char_length(guest_device_id) between 8 and 128),
  guest_user_id uuid,
  guest_name text not null default 'Player 2' check (char_length(guest_name) between 1 and 24),
  guest_joined_at timestamptz,
  guest_last_seen timestamptz,
  guest_left_at timestamptz,
  guest_wants_rematch boolean not null default false,

  photo_storage_path text,
  photo_mime_type text,
  photo_size_bytes integer check (photo_size_bytes is null or (photo_size_bytes > 0 and photo_size_bytes <= 8388608)),
  photo_deleted_at timestamptz,

  -- Running score across Play Again races in the same session
  current_race_number integer not null default 1,
  host_wins integer not null default 0,
  guest_wins integer not null default 0,

  -- 15 minutes before join; extended to 24 hours max once a guest joins
  expires_at timestamptz not null,
  opponent_left boolean not null default false,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Upgrade existing table columns safely if upgrading from an earlier schema draft
alter table public.online_duel_sessions add column if not exists grid_size integer not null default 3;
alter table public.online_duel_sessions add column if not exists host_wants_rematch boolean not null default false;
alter table public.online_duel_sessions add column if not exists guest_wants_rematch boolean not null default false;
alter table public.online_duel_sessions add column if not exists current_race_number integer not null default 1;
alter table public.online_duel_sessions add column if not exists host_wins integer not null default 0;
alter table public.online_duel_sessions add column if not exists guest_wins integer not null default 0;

-- Ensure status check constraint supports the single-size race states
alter table public.online_duel_sessions drop constraint if exists online_duel_sessions_status_check;
alter table public.online_duel_sessions add constraint online_duel_sessions_status_check
  check (status in ('created', 'waiting', 'countdown', 'playing', 'race_finished', 'ended', 'cancelled', 'expired', 'finished'));

drop index if exists idx_online_duel_active_code;
create unique index if not exists idx_online_duel_active_code
  on public.online_duel_sessions (code)
  where status in ('created', 'waiting', 'countdown', 'playing', 'race_finished');

create index if not exists idx_online_duel_code_lookup
  on public.online_duel_sessions (code, created_at desc);

create index if not exists idx_online_duel_expiry
  on public.online_duel_sessions (expires_at)
  where photo_deleted_at is null;

alter table public.online_duel_sessions enable row level security;

drop policy if exists "Deny direct client access to online_duel_sessions" on public.online_duel_sessions;
create policy "Deny direct client access to online_duel_sessions"
  on public.online_duel_sessions
  for all
  using (false)
  with check (false);

-- -----------------------------------------------------------------------------
-- 2. ONLINE DUEL RACES (One row per race / Play Again rematch inside a session)
-- -----------------------------------------------------------------------------
create table if not exists public.online_duel_races (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.online_duel_sessions(id) on delete cascade,
  race_number integer not null check (race_number >= 1),
  grid_size integer not null check (grid_size in (3, 4, 5)),
  seed bigint not null,

  countdown_starts_at timestamptz,
  play_starts_at timestamptz,
  finished_at timestamptz,
  winner_role text check (winner_role in ('host', 'guest')),
  win_reason text check (win_reason in ('solved', 'opponent_disconnected')),
  winning_time_ms integer check (winning_time_ms is null or winning_time_ms >= 0),

  host_tiles_correct integer not null default 0,
  host_moves integer not null default 0,
  host_hints_used integer not null default 0,
  host_finished_at timestamptz,
  host_elapsed_ms integer,

  guest_tiles_correct integer not null default 0,
  guest_moves integer not null default 0,
  guest_hints_used integer not null default 0,
  guest_finished_at timestamptz,
  guest_elapsed_ms integer,

  created_at timestamptz not null default now(),
  unique (session_id, race_number)
);

create index if not exists idx_online_duel_races_session
  on public.online_duel_races (session_id, race_number desc);

alter table public.online_duel_races enable row level security;

drop policy if exists "Deny direct client access to online_duel_races" on public.online_duel_races;
create policy "Deny direct client access to online_duel_races"
  on public.online_duel_races
  for all
  using (false)
  with check (false);

-- -----------------------------------------------------------------------------
-- 3. CODE ATTEMPT RATE LIMITING (Max 5 wrong guesses per minute per device)
-- -----------------------------------------------------------------------------
create table if not exists public.online_code_attempts (
  id bigserial primary key,
  device_id text not null,
  attempted_code text not null,
  succeeded boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_online_code_attempts_window
  on public.online_code_attempts (device_id, created_at desc);

alter table public.online_code_attempts enable row level security;

drop policy if exists "Deny direct client access to online_code_attempts" on public.online_code_attempts;
create policy "Deny direct client access to online_code_attempts"
  on public.online_code_attempts
  for all
  using (false)
  with check (false);

-- -----------------------------------------------------------------------------
-- 4. DUEL ABUSE REPORTS (Lobby & Results safety reporting)
-- -----------------------------------------------------------------------------
create table if not exists public.online_duel_reports (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.online_duel_sessions(id) on delete cascade,
  reporter_device_id text not null,
  reason text not null check (reason in ('nsfw', 'harassment', 'copyright', 'spam', 'other')),
  details text,
  created_at timestamptz not null default now()
);

alter table public.online_duel_reports enable row level security;

drop policy if exists "Deny direct client access to online_duel_reports" on public.online_duel_reports;
create policy "Deny direct client access to online_duel_reports"
  on public.online_duel_reports
  for all
  using (false)
  with check (false);

-- -----------------------------------------------------------------------------
-- 5. OPTIONAL SYNCED DUEL HISTORY (For authenticated users, latest 50 races)
-- -----------------------------------------------------------------------------
create table if not exists public.online_duel_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  race_key text not null,
  session_id uuid not null,
  race_number integer not null default 1,
  code char(6),
  grid_size integer not null default 3,
  my_name text,
  opponent_name text not null,
  winner_name text,
  outcome text not null check (outcome in ('win', 'loss')),
  winning_time_ms integer,
  my_tiles_correct integer not null default 0,
  opponent_tiles_correct integer not null default 0,
  my_hints_used integer not null default 0,
  opponent_hints_used integer not null default 0,
  my_session_score integer not null default 0,
  opponent_session_score integer not null default 0,
  played_at timestamptz not null default now(),
  unique (user_id, race_key)
);

alter table public.online_duel_history add column if not exists race_key text;
alter table public.online_duel_history add column if not exists race_number integer not null default 1;
alter table public.online_duel_history add column if not exists grid_size integer not null default 3;
alter table public.online_duel_history add column if not exists winner_name text;
alter table public.online_duel_history add column if not exists winning_time_ms integer;
alter table public.online_duel_history add column if not exists my_tiles_correct integer not null default 0;
alter table public.online_duel_history add column if not exists opponent_tiles_correct integer not null default 0;
alter table public.online_duel_history add column if not exists my_hints_used integer not null default 0;
alter table public.online_duel_history add column if not exists opponent_hints_used integer not null default 0;
alter table public.online_duel_history add column if not exists my_session_score integer not null default 0;
alter table public.online_duel_history add column if not exists opponent_session_score integer not null default 0;

create index if not exists idx_online_duel_history_user
  on public.online_duel_history (user_id, played_at desc);

alter table public.online_duel_history enable row level security;

drop policy if exists "Users can view their own online duel history" on public.online_duel_history;
create policy "Users can view their own online duel history"
  on public.online_duel_history for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own online duel history" on public.online_duel_history;
create policy "Users can insert their own online duel history"
  on public.online_duel_history for insert
  with check (auth.uid() = user_id);

-- Ensure service_role has full privileges on all duel tables
grant all on table public.online_duel_sessions to service_role;
grant all on table public.online_duel_races to service_role;
grant all on table public.online_code_attempts to service_role;
grant all on table public.online_duel_reports to service_role;
grant all on table public.online_duel_history to service_role;
grant usage, select on sequence public.online_code_attempts_id_seq to service_role;

-- -----------------------------------------------------------------------------
-- 6. PRIVATE STORAGE BUCKET FOR TEMPORARY DUEL PHOTOS (8 MB max, images only)
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'duel-photos',
  'duel-photos',
  false,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 8388608,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

notify pgrst, 'reload schema';
