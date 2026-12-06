# TileCraft Admin MFA (TOTP / `aal2`) & Owner Recovery Guide

Starting with **Migration `018`**, every `/admin` action (both owner and moderator) requires **Supabase TOTP MFA (`aal2`)**.

## How Admin MFA Works
1. An admin signs into `/admin` with email and password (`aal1`).
2. `get_my_admin_role()` verifies whether the signed-in user exists in `public.admins` (non-admins immediately see a plain `"Not found"` screen and are signed out — MFA UI is never shown to non-admins).
3. If the admin has not enrolled a TOTP authenticator yet, `/admin` calls `supabase.auth.mfa.enroll({ factorType: 'totp' })` and displays the QR code + manual secret key.
4. Once the admin enters a valid 6-digit code from their authenticator app, Supabase upgrades the session JWT to **`aal2`**, unlocking all admin RPCs (`_assert_admin()`, `_assert_owner()`), admin RLS policies, `admin-api`, and `moderate-puzzle`.

## Owner Recovery Path (Never Lock Yourself Out)

### 1. Recommended Prevention (During Enrollment)
- When enrolling TOTP on `/admin`, copy the **manual secret key** displayed below the QR code and store it in a password manager (e.g. 1Password, Bitwarden, Apple Passwords, or Google Authenticator cloud backup). With that secret, you can re-add TileCraft Admin to any new authenticator app instantly.

### 2. Recovery if Authenticator Device Is Lost (Owner via Supabase Dashboard)
Because the project owner always retains Supabase Dashboard access:
1. Open **Supabase Dashboard → Authentication → Users**.
2. Click your owner account and delete/unenroll the existing TOTP factor under **Multi-Factor Authentication (MFA)**.
   - **Alternative SQL Editor command** (if the Dashboard UI option is unavailable):
     ```sql
     DELETE FROM auth.mfa_factors
      WHERE user_id = '<YOUR_OWNER_AUTH_UUID>';
     ```
3. Return to `/admin`, sign in with your email and password, and `/admin` will automatically open fresh TOTP enrollment so you can pair a new device.

### 3. Recovery for a Moderator
- Either the owner removes the moderator's factor in **Supabase Dashboard → Authentication → Users**, or removes and re-invites the moderator from `/admin → Settings & Data`.
