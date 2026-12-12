-- =============================================================================
-- Migration 028: Online Duel Host User Lookup Index (LOCAL ONLY UNTIL APPROVED)
-- Supports fast server-side lookup of a player's open or in-progress race by
-- verified auth.uid() (host_user_id), without weakening any RLS or rate limits.
-- Columns host_user_id and guest_user_id already exist from Migration 004.
-- =============================================================================

create index if not exists idx_online_duel_host_user_open
  on public.online_duel_sessions (host_user_id, created_at desc)
  where host_user_id is not null
    and status in ('waiting', 'countdown', 'playing');

create index if not exists idx_online_duel_host_device_open
  on public.online_duel_sessions (host_device_id, created_at desc)
  where status in ('waiting', 'countdown', 'playing');

-- =============================================================================
-- ROLLBACK (run manually if reverting Migration 028)
-- =============================================================================
-- drop index if exists public.idx_online_duel_host_user_open;
-- drop index if exists public.idx_online_duel_host_device_open;
