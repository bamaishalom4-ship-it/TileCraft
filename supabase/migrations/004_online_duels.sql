-- =============================================================================
-- TileCraft Online Friend Duel (2-Player Photo Race: 3x3 -> 4x4 -> 5x5)
-- Supabase Postgres Schema, Row Level Security & Private Storage Bucket
-- Apply via Supabase SQL Editor or `supabase db push` (do NOT run automatically
-- in production without explicit approval).
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. ONLINE DUEL SESSIONS (Exactly 2 players: host + guest, private 6-digit code)
-- -----------------------------------------------------------------------------
create table if not exists public.online_duel_sessions (
  id uuid primary key default gen_random_uuid(),
  code char(6) not null check (code ~ '^[0-9]{6}$'),
  status text not null default 'created'
    check (status in ('created', 'waiting', 'countdown', 'playing', 'finished', 'cancelled', 'expired')),

  host_device_id text not null check (char_length(host_device_id) between 8 and 128),
  host_user_id uuid references public.profiles(id) on delete set null,
  host_name text not null default 'Player 1' check (char_length(host_name) between 1 and 24),
  host_joined_at timestamptz not null default now(),
  host_last_seen timestamptz not null default now(),
  host_left_at timestamptz,

  guest_device_id text check (guest_device_id is null or char_length(guest_device_id) between 8 and 128),
  guest_user_id uuid references public.profiles(id) on delete set null,
  guest_name text not null default 'Player 2' check (char_length(guest_name) between 1 and 24),
  guest_joined_at timestamptz,
  guest_last_seen timestamptz,
  guest_left_at timestamptz,

  photo_storage_path text,
  photo_mime_type text,
  photo_size_bytes integer check (photo_size_bytes is null or (photo_size_bytes > 0 and photo_size_bytes <= 8388608)),
  photo_deleted_at timestamptz,

  -- Authoritative server-generated 32-bit shuffle seeds (identical boards for both players)
  seed_3x3 bigint not null,
  seed_4x4 bigint not null,
  seed_5x5 bigint not null,

  countdown_starts_at timestamptz,
  play_starts_at timestamptz,
  -- 15 minutes before join; extended to 24 hours max once a guest joins
  expires_at timestamptz not null,
  finished_at timestamptz,
  winner_role text check (winner_role in ('host', 'guest', 'tie')),
  opponent_left boolean not null default false,
  rematch_code char(6),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Guarantee code uniqueness across all active / non-finished sessions
create unique index if not exists idx_online_duel_active_code
  on public.online_duel_sessions (code)
  where status in ('created', 'waiting', 'countdown', 'playing');

create index if not exists idx_online_duel_code_lookup
  on public.online_duel_sessions (code, created_at desc);

create index if not exists idx_online_duel_expiry
  on public.online_duel_sessions (expires_at)
  where photo_deleted_at is null;

alter table public.online_duel_sessions enable row level security;

-- Lock down direct client table access: all reads/writes go through the
-- authoritative `online-duel` Edge Function using service_role so clients
-- cannot spoof timers, enumerate codes, or read opponent device IDs.
create policy "Deny direct client access to online_duel_sessions"
  on public.online_duel_sessions
  for all
  using (false)
  with check (false);

-- -----------------------------------------------------------------------------
-- 2. ONLINE DUEL ROUNDS (Server-authoritative round start & verified solve times)
-- -----------------------------------------------------------------------------
create table if not exists public.online_duel_rounds (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.online_duel_sessions(id) on delete cascade,
  player_role text not null check (player_role in ('host', 'guest')),
  grid_size integer not null check (grid_size in (3, 4, 5)),
  started_at timestamptz not null,
  completed_at timestamptz,
  elapsed_ms integer check (elapsed_ms is null or elapsed_ms >= 0),
  moves integer check (moves is null or moves >= 1),
  hints_used integer not null default 0 check (hints_used >= 0),
  final_board integer[],
  unique (session_id, player_role, grid_size)
);

create index if not exists idx_online_duel_rounds_session
  on public.online_duel_rounds (session_id, player_role, grid_size);

alter table public.online_duel_rounds enable row level security;

create policy "Deny direct client access to online_duel_rounds"
  on public.online_duel_rounds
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

create policy "Deny direct client access to online_duel_reports"
  on public.online_duel_reports
  for all
  using (false)
  with check (false);

-- -----------------------------------------------------------------------------
-- 5. OPTIONAL SYNCED DUEL HISTORY (For authenticated profiles, latest 50)
-- -----------------------------------------------------------------------------
create table if not exists public.online_duel_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  session_id uuid not null,
  opponent_name text not null,
  outcome text not null check (outcome in ('win', 'loss', 'tie')),
  my_total_ms integer,
  opponent_total_ms integer,
  rounds_json jsonb not null,
  played_at timestamptz not null default now(),
  unique (user_id, session_id)
);

create index if not exists idx_online_duel_history_user
  on public.online_duel_history (user_id, played_at desc);

alter table public.online_duel_history enable row level security;

create policy "Users can view their own online duel history"
  on public.online_duel_history for select
  using (auth.uid() = user_id);

create policy "Users can insert their own online duel history"
  on public.online_duel_history for insert
  with check (auth.uid() = user_id);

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

-- Strict bucket policies: no anonymous public read/list; Edge Function signs short-lived URLs
drop policy if exists "Deny direct client access to duel-photos" on storage.objects;
create policy "Deny direct client access to duel-photos"
  on storage.objects for all
  using (bucket_id <> 'duel-photos')
  with check (bucket_id <> 'duel-photos');
