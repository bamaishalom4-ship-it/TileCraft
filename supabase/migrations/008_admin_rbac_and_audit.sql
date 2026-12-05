-- =============================================================================
-- TileCraft Migration 008: Admin RBAC (`admins`) & Immutable Audit Log
-- =============================================================================
-- IMPORTANT:
--   * Back up your Supabase database before applying migrations.
--   * Safe and idempotent to re-run in the Supabase SQL Editor.
--   * Do NOT hardcode real owner emails into client code. Seed the first owner
--     manually in SQL Editor (see bottom of this file and ADMIN_SETUP_README.md).
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. ADMINS TABLE (Role-based access control: owner | moderator)
-- -----------------------------------------------------------------------------
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'moderator')),
  email text null,
  invited_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_admins_role
  on public.admins (role, created_at asc);

alter table public.admins enable row level security;

-- -----------------------------------------------------------------------------
-- 2. SECURITY DEFINER ROLE HELPERS (Safe for RLS without recursive policies)
-- -----------------------------------------------------------------------------
create or replace function public.is_admin(p_uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.admins
     where user_id = coalesce(p_uid, auth.uid())
       and role in ('owner', 'moderator')
  );
$$;

create or replace function public.is_owner(p_uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.admins
     where user_id = coalesce(p_uid, auth.uid())
       and role = 'owner'
  );
$$;

-- Safe caller-scoped check used by /admin after Supabase Auth sign-in.
-- Non-admins receive { isAdmin: false, role: null } with zero extra metadata.
create or replace function public.get_my_admin_role()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.admins;
begin
  if v_uid is null then
    return jsonb_build_object('isAdmin', false, 'role', null);
  end if;

  select * into v_row
    from public.admins
   where user_id = v_uid;

  if not found then
    return jsonb_build_object('isAdmin', false, 'role', null);
  end if;

  return jsonb_build_object(
    'isAdmin', true,
    'role', v_row.role,
    'userId', v_row.user_id,
    'createdAt', v_row.created_at
  );
end;
$$;

-- RLS policies for public.admins:
--   * Signed-in admins can read the admins roster (read-only for moderators).
--   * ONLY owners can insert/update/delete moderator rows (never via client for non-owners).
--   * Non-admins and signed-out visitors get zero rows and zero write access.
drop policy if exists "Admins can view admins roster" on public.admins;
create policy "Admins can view admins roster"
  on public.admins for select
  to authenticated
  using (public.is_admin(auth.uid()));

drop policy if exists "Owners can insert admins" on public.admins;
create policy "Owners can insert admins"
  on public.admins for insert
  to authenticated
  with check (public.is_owner(auth.uid()));

drop policy if exists "Owners can update admins" on public.admins;
create policy "Owners can update admins"
  on public.admins for update
  to authenticated
  using (public.is_owner(auth.uid()))
  with check (public.is_owner(auth.uid()));

drop policy if exists "Owners can delete non-self moderators" on public.admins;
create policy "Owners can delete non-self moderators"
  on public.admins for delete
  to authenticated
  using (
    public.is_owner(auth.uid())
    and user_id <> auth.uid()
    and role = 'moderator'
  );

-- -----------------------------------------------------------------------------
-- 3. IMMUTABLE AUDIT LOG TABLE
--    Every admin write action inserts a row here.
--    Neither moderators nor direct clients can UPDATE or DELETE audit rows.
-- -----------------------------------------------------------------------------
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references auth.users(id) on delete restrict,
  admin_email text null,
  action text not null check (char_length(action) between 2 and 80),
  target_type text not null check (char_length(target_type) between 2 and 60),
  target_id text null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_log_created
  on public.audit_log (created_at desc);

create index if not exists idx_audit_log_admin_action
  on public.audit_log (admin_id, action, created_at desc);

create index if not exists idx_audit_log_target
  on public.audit_log (target_type, target_id, created_at desc);

alter table public.audit_log enable row level security;

-- Read-only for admins; NO insert/update/delete policies for authenticated clients.
-- Writes occur strictly through SECURITY DEFINER admin RPCs or service_role Edge Functions.
drop policy if exists "Admins can read audit_log" on public.audit_log;
create policy "Admins can read audit_log"
  on public.audit_log for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- Defense-in-depth trigger preventing UPDATE or DELETE on audit_log even if someone
-- accidentally grants table permissions later.
create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_log is append-only and cannot be modified or deleted';
end;
$$;

drop trigger if exists trg_audit_log_no_update on public.audit_log;
create trigger trg_audit_log_no_update
  before update or delete on public.audit_log
  for each row execute function public.prevent_audit_log_mutation();

-- Internal helper called only by SECURITY DEFINER admin RPCs
create or replace function public._write_audit_log(
  p_action text,
  p_target_type text,
  p_target_id text default null,
  p_details jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_id uuid;
begin
  if v_uid is null or not public.is_admin(v_uid) then
    raise exception 'Admin privileges required' using errcode = '42501';
  end if;

  select email into v_email
    from auth.users
   where id = v_uid;

  insert into public.audit_log (admin_id, admin_email, action, target_type, target_id, details)
  values (v_uid, v_email, p_action, p_target_type, p_target_id, coalesce(p_details, '{}'::jsonb))
  returning id into v_id;

  return v_id;
end;
$$;

-- Revoke direct client execution on internal audit writer
revoke all on function public._write_audit_log(text, text, text, jsonb) from public, anon, authenticated;

-- Explicit table & function grants
revoke all on public.admins from anon;
revoke all on public.audit_log from anon;
grant select on public.admins to authenticated;
grant select on public.audit_log to authenticated;
grant all on public.admins to service_role;
grant all on public.audit_log to service_role;

grant execute on function public.is_admin(uuid) to authenticated, service_role;
grant execute on function public.is_owner(uuid) to authenticated, service_role;
grant execute on function public.get_my_admin_role() to authenticated, service_role;
revoke execute on function public.is_admin(uuid) from anon;
revoke execute on function public.is_owner(uuid) from anon;
revoke execute on function public.get_my_admin_role() from anon;

-- -----------------------------------------------------------------------------
-- 4. FIRST OWNER SEED TEMPLATE (MANUAL STEP — DO NOT HARDCODE REAL EMAIL IN REPO)
--    After creating your Supabase Auth user (Email + Password), run this once
--    in the Supabase SQL Editor with your real email address:
--
--    insert into public.admins (user_id, role, email)
--    select id, 'owner', email
--      from auth.users
--     where lower(email) = lower('YOUR_OWNER_EMAIL@example.com')
--    on conflict (user_id) do update
--      set role = 'owner',
--          email = excluded.email;
-- -----------------------------------------------------------------------------

notify pgrst, 'reload schema';
