-- =============================================================================
-- TileCraft Migration 023: Board Room Sybil & Rate-Limit Hardening (Zero PII)
-- =============================================================================
-- IMPORTANT:
--   * LOCAL ONLY until explicitly approved by owner. Do NOT run on production
--     without approval.
--   * Strictly additive & backward compatible (nullable columns only).
--   * Zero personal data: NEVER stores raw IP addresses. Stores only an
--     irreversible, server-salted 64-bit truncated SHA-256 bucket token
--     (`net_<16hex>`) on RLS deny-all service tables, and scrubs hashes on
--     rows older than 30 days inside `cleanup_expired_board_room()`.
-- =============================================================================

-- 1. Salted network bucket hash on `online_duel_reports` (stops single-source
--    deviceId-rotation Sybil attacks from triggering 3-report Board Room auto-hide)
alter table public.online_duel_reports
  add column if not exists reporter_net_hash text;

alter table public.online_duel_reports
  drop constraint if exists online_duel_reports_net_hash_check;
alter table public.online_duel_reports
  add constraint online_duel_reports_net_hash_check
  check (reporter_net_hash is null or reporter_net_hash ~ '^net_[a-f0-9]{16}$');

create index if not exists idx_online_duel_reports_session_net_hash
  on public.online_duel_reports (session_id, reporter_net_hash)
  where reporter_net_hash is not null;

create index if not exists idx_online_duel_reports_net_hash_time
  on public.online_duel_reports (reporter_net_hash, created_at desc)
  where reporter_net_hash is not null;

-- 2. Salted network bucket hash on `board_listing_events` & `board_join_requests`
--    (adds NAT-friendly burst ceiling on top of strict per-deviceId rate limits)
alter table public.board_listing_events
  add column if not exists net_hash text;

alter table public.board_listing_events
  drop constraint if exists board_listing_events_net_hash_check;
alter table public.board_listing_events
  add constraint board_listing_events_net_hash_check
  check (net_hash is null or net_hash ~ '^net_[a-f0-9]{16}$');

create index if not exists idx_board_listing_events_net_hash_time
  on public.board_listing_events (net_hash, created_at desc)
  where net_hash is not null;

alter table public.board_join_requests
  add column if not exists net_hash text;

alter table public.board_join_requests
  drop constraint if exists board_join_requests_net_hash_check;
alter table public.board_join_requests
  add constraint board_join_requests_net_hash_check
  check (net_hash is null or net_hash ~ '^net_[a-f0-9]{16}$');

create index if not exists idx_board_join_requests_net_hash_time
  on public.board_join_requests (net_hash, created_at desc)
  where net_hash is not null;

-- 3. Extend `cleanup_expired_board_room()` to also scrub `reporter_net_hash`
--    older than 30 days on `online_duel_reports`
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
  v_scrubbed_reports integer := 0;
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

  -- Scrub salted network hashes older than 30 days on duel reports
  update public.online_duel_reports
     set reporter_net_hash = null
   where reporter_net_hash is not null
     and created_at < now() - interval '30 days';
  get diagnostics v_scrubbed_reports = row_count;

  return jsonb_build_object(
    'expiredRequests', v_expired_requests,
    'expiredListings', v_expired_listings,
    'purgedRequests', v_purged_requests,
    'purgedEvents', v_purged_events,
    'scrubbedReports', v_scrubbed_reports
  );
end;
$$;

revoke all on function public.cleanup_expired_board_room() from public, anon, authenticated;
grant execute on function public.cleanup_expired_board_room() to service_role;

notify pgrst, 'reload schema';
