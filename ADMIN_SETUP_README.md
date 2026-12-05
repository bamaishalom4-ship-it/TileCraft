# TileCraft Admin Dashboard — Setup & Safe Migration Guide

This guide covers setting up the first admin (`owner`), safely applying the new SQL migrations, deploying the `admin-api` Edge Function, and running the local preview build.

> **Important:** Nothing in this guide has been run against production. Back up your Supabase database **before** applying any migration.

---

## 1. Environment Variables & Secrets

### Client `.env` (public / browser-safe ONLY)
Keep only public values in `.env`:
- `EXPO_PUBLIC_SUPABASE_URL` — your Supabase project URL (`https://<ref>.supabase.co`)
- `EXPO_PUBLIC_SUPABASE_ANON_KEY` — your Supabase public `anon` key
- `EXPO_PUBLIC_ADMIN_API_MODE=supabase` — default for real Supabase (set `local` **only** when running the local preview build with `scripts/local-admin-server.mjs`)

### Server Secrets (Supabase Dashboard → Edge Functions → Secrets)
**NEVER place `SUPABASE_SERVICE_ROLE_KEY` in `.env`, client code, or git.**
Supabase automatically injects `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` into Edge Functions. Verify in **Supabase Dashboard → Project Settings → Edge Functions → Secrets** that no client-side `EXPO_PUBLIC_*` variable contains a service-role key.

---

## 2. Back Up Production First

Before touching SQL Editor:
1. Open **Supabase Dashboard → Database → Backups** and confirm you have a recent snapshot (or trigger a manual backup).
2. Optional local SQL dump via CLI:
   ```bash
   npx supabase db dump --linked -f backup-before-admin-migrations.sql
   ```
3. Prefer testing migrations on a **Supabase Staging/Preview project** first before applying to production.

---

## 3. Apply SQL Migrations in Exact Order

Run each migration file in **Supabase Dashboard → SQL Editor** (all three are idempotent and additive; existing approved puzzles and player accounts continue working immediately):

1. **`supabase/migrations/008_admin_rbac_and_audit.sql`**
   - Creates `public.admins` (`user_id`, `role: owner | moderator`, `email`, `invited_by`, `created_at`)
   - Creates `public.is_admin()`, `public.is_owner()`, and `public.get_my_admin_role()` `SECURITY DEFINER` helpers
   - Creates immutable `public.audit_log` with RLS + `BEFORE UPDATE OR DELETE` protection trigger
2. **`supabase/migrations/009_admin_content_moderation_columns.sql`**
   - Adds safe-default columns to `public.puzzles` (`status`, `credit_name`, `credit_link`, `source`, `rights_confirmed`, `tags`, `is_featured`, `community_pick_order`, `deleted_at`, `deleted_by`)
   - Adds moderation columns to `public.profiles` (`email`, `banned`, `banned_at`, `ban_reason`, `uploads_muted`, `uploads_muted_until`, `warnings_count`, `last_warned_at`, `deleted_at`)
   - Adds report status columns to `public.puzzle_flags` (`status`, `resolution_note`, `resolved_by`, `resolved_at`)
   - Extends `public.coin_transactions` (`tx_type` includes `'admin_adjustment'`, plus `note`, `admin_id`)
   - Extends `public.online_duel_sessions` & `public.online_duel_races` (`flagged_suspicious`, `suspicious_reason`, `ended_by_admin`, `admin_note`)
   - Creates `public.player_warnings`, `public.sponsors`, `public.announcements`, `sponsor-assets` bucket, and admin storage policies
3. **`supabase/migrations/010_admin_rpcs.sql`**
   - Creates all server-side `SECURITY DEFINER` `admin_*` RPCs, each asserting `is_admin()` (or `is_owner()` for role changes) and appending an `audit_log` row on every write

---

## 4. Seed the First Owner Admin

1. In **Supabase Dashboard → Authentication → Providers**, ensure **Email** sign-in is enabled.
2. In **Authentication → Users → Add user**, create your owner account with a strong password (or use your existing Supabase Auth email user).
3. In **SQL Editor**, run the seed statement once, replacing the placeholder with your real email:
   ```sql
   insert into public.admins (user_id, role, email)
   select id, 'owner', email
     from auth.users
    where lower(email) = lower('YOUR_OWNER_EMAIL@example.com')
   on conflict (user_id) do update
     set role = 'owner',
         email = excluded.email;
   ```
4. Verify your row exists:
   ```sql
   select user_id, role, email, created_at from public.admins;
   ```

---

## 5. Deploy the Privileged Edge Function (When Ready)

Deploy `supabase/functions/admin-api/index.ts` (required for owner-only moderator email invites and `auth.users` email lookups):

```bash
npx supabase functions deploy admin-api
```

Verify JWT verification remains enabled (do **not** pass `--no-verify-jwt`).

---

## 6. Run Locally & Verify RBAC Without Touching Production

1. Build the local preview web bundle pointing at the local admin preview server:
   ```bash
   # PowerShell:
   $env:EXPO_PUBLIC_ADMIN_API_MODE='local'
   npm.cmd run build:pwa
   ```
2. Start the local preview server (serves `dist/` + `/api/admin/*` with strict RBAC & disk photo storage):
   ```bash
   node scripts/local-admin-server.mjs
   ```
3. Open `http://127.0.0.1:4173/admin` in your browser.
4. Run the automated direct-API RBAC + SQL migration security test suite:
   ```bash
   node scripts/test-admin-rbac.mjs
   ```

> Remember to unset `EXPO_PUBLIC_ADMIN_API_MODE` (or set it back to `supabase`) before building any real staging/production bundle.
