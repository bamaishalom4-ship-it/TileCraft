// Supabase Edge Function: TileCraft Admin Privileged Operations
//
// Uses SUPABASE_SERVICE_ROLE_KEY strictly on the server (stored as an Edge Function secret,
// never in client code or the repository) for actions requiring auth.admin access:
//   - Looking up auth.users emails for Players search & Admin roster
//   - Owner-only inviting & removing moderators
//
// Every request MUST carry a valid Supabase Auth Bearer JWT belonging to a user in `public.admins`.
// Deploy ONLY when ready: npx supabase functions deploy admin-api --no-verify-jwt=false

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function extractVerifiedJwtAal(jwt: string): string {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3) return '';
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { aal?: unknown };
    return typeof payload.aal === 'string' ? payload.aal : '';
  } catch {
    return '';
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonRes({ ok: false, error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonRes({ ok: false, error: 'Server configuration incomplete' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!jwt) {
    return jsonRes({ ok: false, error: 'Authentication required' }, 401);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1. Verify caller JWT via Supabase Auth
  const { data: userRes, error: authErr } = await adminClient.auth.getUser(jwt);
  if (authErr || !userRes?.user) {
    return jsonRes({ ok: false, error: 'Invalid or expired session' }, 401);
  }
  const caller = userRes.user;

  // 2. Verify caller is in `public.admins`
  const { data: adminRow, error: adminErr } = await adminClient
    .from('admins')
    .select('user_id, role, email')
    .eq('user_id', caller.id)
    .maybeSingle();

  if (adminErr || !adminRow || !['owner', 'moderator'].includes(adminRow.role)) {
    return jsonRes({ ok: false, error: 'Forbidden' }, 403);
  }

  // 3. Audit F10: Require MFA-verified session (`aal2`) for all admin actions
  if (extractVerifiedJwtAal(jwt) !== 'aal2') {
    return jsonRes(
      {
        ok: false,
        code: 'mfa_required',
        error: 'Forbidden: MFA verification (aal2) required for admin actions',
      },
      403
    );
  }

  const isOwner = adminRow.role === 'owner';

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonRes({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const action = String(payload.action ?? '');

  const writeAudit = async (
    auditAction: string,
    targetType: string,
    targetId: string | null,
    details: Record<string, unknown> = {}
  ) => {
    await adminClient.from('audit_log').insert({
      admin_id: caller.id,
      admin_email: caller.email ?? adminRow.email ?? null,
      action: auditAction,
      target_type: targetType,
      target_id: targetId,
      details,
    });
  };

  // Explicit defense-in-depth block against mutating audit_log
  if (action === 'delete_audit_log' || action === 'update_audit_log') {
    return jsonRes({ ok: false, error: 'Audit log is immutable and cannot be modified' }, 403);
  }

  // ---------------------------------------------------------------------------
  // Action: list_admins (any admin can view roster)
  // ---------------------------------------------------------------------------
  if (action === 'list_admins') {
    const { data: rows, error } = await adminClient
      .from('admins')
      .select('user_id, role, email, invited_by, created_at')
      .order('created_at', { ascending: true });
    if (error) {
      return jsonRes({ ok: false, error: error.message }, 500);
    }

    const enriched = await Promise.all(
      (rows ?? []).map(async (row: { user_id: string; role: string; email: string | null; invited_by: string | null; created_at: string }) => {
        if (row.email) return row;
        const { data: u } = await adminClient.auth.admin.getUserById(row.user_id);
        return { ...row, email: u?.user?.email ?? null };
      })
    );

    return jsonRes({ ok: true, admins: enriched });
  }

  // ---------------------------------------------------------------------------
  // Action: lookup_player_emails (any admin — enriches Players table with emails)
  // ---------------------------------------------------------------------------
  if (action === 'lookup_player_emails') {
    const search = String(payload.search ?? '').trim().toLowerCase();
    const { data: listRes, error } = await adminClient.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    if (error) {
      return jsonRes({ ok: false, error: error.message }, 500);
    }

    const emailsById: Record<string, string> = {};
    const matchedIds: string[] = [];
    for (const u of listRes?.users ?? []) {
      if (u.email) {
        emailsById[u.id] = u.email;
        if (search && u.email.toLowerCase().includes(search)) {
          matchedIds.push(u.id);
        }
      }
    }

    return jsonRes({ ok: true, emailsById, matchedIds });
  }

  // ---------------------------------------------------------------------------
  // Action: invite_moderator (OWNER ONLY)
  // ---------------------------------------------------------------------------
  if (action === 'invite_moderator') {
    if (!isOwner) {
      return jsonRes({ ok: false, error: 'Only owners can invite moderators' }, 403);
    }

    const rawEmail = String(payload.email ?? '').trim().toLowerCase();
    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return jsonRes({ ok: false, error: 'Please enter a valid email address' }, 400);
    }

    // Look up existing user by email first; otherwise invite them via Supabase Auth
    const { data: existingList, error: listErr } = await adminClient.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    if (listErr) {
      return jsonRes({ ok: false, error: listErr.message }, 500);
    }

    let targetUser = (existingList?.users ?? []).find(
      (u) => (u.email ?? '').toLowerCase() === rawEmail
    );
    let invitedViaEmail = false;

    if (!targetUser) {
      const { data: inviteData, error: inviteErr } =
        await adminClient.auth.admin.inviteUserByEmail(rawEmail);
      if (inviteErr || !inviteData?.user) {
        return jsonRes(
          { ok: false, error: inviteErr?.message ?? 'Could not invite moderator email' },
          400
        );
      }
      targetUser = inviteData.user;
      invitedViaEmail = true;
    }

    // Prevent downgrading an existing owner
    const { data: existingAdmin } = await adminClient
      .from('admins')
      .select('user_id, role')
      .eq('user_id', targetUser.id)
      .maybeSingle();

    if (existingAdmin?.role === 'owner') {
      return jsonRes({ ok: false, error: 'That account is already an owner' }, 409);
    }

    const { error: upsertErr } = await adminClient.from('admins').upsert(
      {
        user_id: targetUser.id,
        role: 'moderator',
        email: rawEmail,
        invited_by: caller.id,
      },
      { onConflict: 'user_id' }
    );

    if (upsertErr) {
      return jsonRes({ ok: false, error: upsertErr.message }, 500);
    }

    await writeAudit('admin.invite_moderator', 'admin', targetUser.id, {
      email: rawEmail,
      invitedViaEmail,
    });

    return jsonRes({
      ok: true,
      admin: {
        user_id: targetUser.id,
        role: 'moderator',
        email: rawEmail,
        invitedViaEmail,
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Action: remove_moderator (OWNER ONLY)
  // ---------------------------------------------------------------------------
  if (action === 'remove_moderator') {
    if (!isOwner) {
      return jsonRes({ ok: false, error: 'Only owners can remove moderators' }, 403);
    }

    const targetUserId = String(payload.userId ?? '').trim();
    if (!targetUserId) {
      return jsonRes({ ok: false, error: 'userId is required' }, 400);
    }
    if (targetUserId === caller.id) {
      return jsonRes({ ok: false, error: 'Owner cannot remove their own account' }, 400);
    }

    const { data: targetRow } = await adminClient
      .from('admins')
      .select('user_id, role, email')
      .eq('user_id', targetUserId)
      .maybeSingle();

    if (!targetRow) {
      return jsonRes({ ok: false, error: 'Admin entry not found' }, 404);
    }
    if (targetRow.role === 'owner') {
      return jsonRes({ ok: false, error: 'Owner accounts cannot be removed here' }, 403);
    }

    const { error: delErr } = await adminClient
      .from('admins')
      .delete()
      .eq('user_id', targetUserId)
      .eq('role', 'moderator');

    if (delErr) {
      return jsonRes({ ok: false, error: delErr.message }, 500);
    }

    await writeAudit('admin.remove_moderator', 'admin', targetUserId, {
      email: targetRow.email,
      previousRole: targetRow.role,
    });

    return jsonRes({ ok: true, removedUserId: targetUserId });
  }

  return jsonRes({ ok: false, error: `Unknown action: ${action}` }, 400);
});
