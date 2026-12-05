-- =============================================================================
-- TileCraft Migration 012: Public Active Sponsors & Puzzle-to-Sponsor Linking
-- =============================================================================
-- Safe & additive migration:
--   * Allows players (anon & authenticated) to read ONLY currently active,
--     non-deleted sponsors within their start/end date window.
--   * Adds optional `sponsor_id` column on `public.puzzles` so admin can attach
--     specific puzzles to a Sponsored Pack or Featured Community Pick.
--   * Adds `admin_link_picture_sponsor` RPC (server-enforced admin check + audit log).
--   * Zero write permissions granted to players.
-- =============================================================================

-- 1. Optional puzzle-to-sponsor link (nullable; all existing puzzles unaffected)
alter table public.puzzles
  add column if not exists sponsor_id uuid null references public.sponsors(id) on delete set null;

create index if not exists idx_puzzles_sponsor_id
  on public.puzzles (sponsor_id)
  where sponsor_id is not null;

-- 2. Public read-only access for active sponsors within their scheduled window
grant select on public.sponsors to anon, authenticated;

drop policy if exists "Public can view active sponsors" on public.sponsors;
create policy "Public can view active sponsors"
  on public.sponsors for select
  to anon, authenticated
  using (
    deleted_at is null
    and is_active = true
    and starts_at <= now()
    and (ends_at is null or ends_at >= now())
  );

-- 3. Server-enforced Admin RPC to attach/detach a sponsor on a puzzle
create or replace function public.admin_link_picture_sponsor(
  p_puzzle_id uuid,
  p_sponsor_id uuid default null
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

  if p_sponsor_id is not null then
    if not exists (
      select 1 from public.sponsors
       where id = p_sponsor_id and deleted_at is null
    ) then
      raise exception 'Sponsor not found';
    end if;
  end if;

  update public.puzzles
     set sponsor_id = p_sponsor_id,
         coin_price = case when p_sponsor_id is not null then 0 else coin_price end
   where id = p_puzzle_id
  returning * into v_row;

  if not found then
    raise exception 'Picture not found';
  end if;

  perform public._write_audit_log(
    'picture.link_sponsor',
    'puzzle',
    p_puzzle_id::text,
    jsonb_build_object('title', v_row.title, 'sponsorId', p_sponsor_id)
  );

  return v_row;
end;
$$;

grant execute on function public.admin_link_picture_sponsor(uuid, uuid) to authenticated, service_role;
revoke execute on function public.admin_link_picture_sponsor(uuid, uuid) from anon;

notify pgrst, 'reload schema';
