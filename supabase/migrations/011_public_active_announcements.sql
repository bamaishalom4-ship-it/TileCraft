-- =============================================================================
-- TileCraft Migration 011: Public Read-Only Access for Active Announcements
-- =============================================================================
-- Safe & additive migration:
--   * Allows players (anon & authenticated) to read ONLY currently active,
--     enabled, non-deleted announcements whose start/end window includes now().
--   * Admins continue to see all announcements (including drafts, disabled,
--     scheduled, expired, and soft-deleted) via the existing admin policy.
--   * Players have ZERO insert/update/delete permissions.
-- =============================================================================

grant select on public.announcements to anon, authenticated;

drop policy if exists "Public can view active announcements" on public.announcements;
create policy "Public can view active announcements"
  on public.announcements for select
  to anon, authenticated
  using (
    deleted_at is null
    and is_enabled = true
    and starts_at <= now()
    and (ends_at is null or ends_at >= now())
  );

notify pgrst, 'reload schema';
