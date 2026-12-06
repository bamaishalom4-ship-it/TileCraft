-- =============================================================================
-- TileCraft Migration 016: Include puzzle sponsor_id in Daily Puzzle resolver
-- Ensures "Presented by [Sponsor]" on Daily share cards only shows when today's
-- specific Daily photo is linked to an active sponsor (puzzles.sponsor_id).
-- Safe & idempotent (CREATE OR REPLACE FUNCTION).
-- =============================================================================

create or replace function public._resolve_daily_puzzle_for_date(p_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sched record;
  v_fallback record;
  v_total integer := 0;
  v_pick_offset integer := 0;
  v_rotated_size integer := 3;
  v_day_idx integer := 0;
begin
  -- 1. Prefer explicitly scheduled puzzle if it is still approved and not deleted
  select dp.date,
         dp.puzzle_id,
         dp.grid_size,
         dp.created_by,
         p.title,
         p.image_url,
         p.thumbnail_url,
         p.author_name,
         p.category,
         p.credit_name,
         p.credit_link,
         p.recommended_grid_size,
         p.content_label,
         p.sponsor_id
    into v_sched
    from public.daily_puzzles dp
    join public.puzzles p on p.id = dp.puzzle_id
   where dp.date = p_date
     and p.deleted_at is null
     and coalesce(p.status, p.moderation_status, 'approved') = 'approved'
   limit 1;

  if found then
    return jsonb_build_object(
      'date', to_char(p_date, 'YYYY-MM-DD'),
      'puzzleId', v_sched.puzzle_id,
      'gridSize', v_sched.grid_size,
      'title', v_sched.title,
      'imageUrl', v_sched.image_url,
      'thumbnailUrl', v_sched.thumbnail_url,
      'authorName', coalesce(v_sched.credit_name, v_sched.author_name, 'Community'),
      'category', coalesce(v_sched.category, 'Art'),
      'creditName', v_sched.credit_name,
      'creditLink', v_sched.credit_link,
      'contentLabel', v_sched.content_label,
      'sponsorId', v_sched.sponsor_id,
      'isScheduled', true,
      'isAutoFallback', false
    );
  end if;

  -- 2. Empty-schedule automatic fallback: deterministic approved picture + rotated size (3, 4, 5)
  v_day_idx := greatest(0, (p_date - date '2026-12-01'));
  v_rotated_size := (array[3, 4, 5])[((v_day_idx % 3) + 1)];

  select count(*)::integer
    into v_total
    from public.puzzles p
   where p.deleted_at is null
     and coalesce(p.status, p.moderation_status, 'approved') = 'approved';

  if v_total > 0 then
    v_pick_offset := abs(hashtext('tilecraft-daily:' || to_char(p_date, 'YYYY-MM-DD'))) % v_total;
    select p.id,
           p.title,
           p.image_url,
           p.thumbnail_url,
           p.author_name,
           p.category,
           p.credit_name,
           p.credit_link,
           p.content_label,
           p.sponsor_id
      into v_fallback
      from public.puzzles p
     where p.deleted_at is null
       and coalesce(p.status, p.moderation_status, 'approved') = 'approved'
     order by p.created_at asc, p.id asc
     offset v_pick_offset
     limit 1;

    if found then
      return jsonb_build_object(
        'date', to_char(p_date, 'YYYY-MM-DD'),
        'puzzleId', v_fallback.id,
        'gridSize', v_rotated_size,
        'title', v_fallback.title,
        'imageUrl', v_fallback.image_url,
        'thumbnailUrl', v_fallback.thumbnail_url,
        'authorName', coalesce(v_fallback.credit_name, v_fallback.author_name, 'Community'),
        'category', coalesce(v_fallback.category, 'Art'),
        'creditName', v_fallback.credit_name,
        'creditLink', v_fallback.credit_link,
        'contentLabel', v_fallback.content_label,
        'sponsorId', v_fallback.sponsor_id,
        'isScheduled', false,
        'isAutoFallback', true
      );
    end if;
  end if;

  -- 3. Graceful empty catalog fallback
  return jsonb_build_object(
    'date', to_char(p_date, 'YYYY-MM-DD'),
    'puzzleId', null,
    'gridSize', v_rotated_size,
    'title', null,
    'imageUrl', null,
    'thumbnailUrl', null,
    'authorName', 'TileCraft',
    'category', 'Arcade',
    'sponsorId', null,
    'isScheduled', false,
    'isAutoFallback', true
  );
end;
$$;

revoke all on function public._resolve_daily_puzzle_for_date(date) from public, anon, authenticated;

notify pgrst, 'reload schema';
