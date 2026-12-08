import {
  getAdminSupabaseClient as getSupabaseClient,
  isSupabaseConfigured,
} from '../services/supabaseClient';
import { createPuzzleThumbnail256 } from '../services/imageService';
import {
  deriveSiblingThumbnailPath,
  THUMB_CACHE_CONTROL_SECONDS,
} from '../utils/thumbnailUrl';
import {
  SOLO_DAILY_COIN_CAP,
  SOLO_MIN_PLAUSIBLE_SECONDS,
} from '../utils/soloRewardCap';
import { normalizeHttpsUrl } from '../utils/sponsorUtils';
import type {
  AdminAnnouncement,
  AdminAuthState,
  AdminBoardRoomListing,
  AdminCoinTransaction,
  AdminDailyScheduleData,
  AdminDailyScheduleDay,
  AdminDuelRoom,
  AdminMember,
  AdminMfaChallenge,
  AdminPicture,
  AdminPlayer,
  AdminPlayerDetail,
  AdminReport,
  AdminRole,
  AdminSponsor,
  AnalyticsRange,
  AnalyticsStatsData,
  AuditLogEntry,
  OverviewData,
  PictureStatus,
  ReportAction,
  ReportStatus,
  SponsorPlacement,
  SponsorReportData,
  SponsorReportRange,
  UploadPictureInput,
} from './types';
import type { GridSize } from '../types/puzzle';
import type { PuzzleCategory } from '../types/marketplace';

/**
 * Local preview mode activates ONLY when explicitly opted in via
 * `EXPO_PUBLIC_ADMIN_API_MODE=local` (used for local preview/testing without
 * touching production Supabase). Production builds always default to `'supabase'`.
 */
const LOCAL_API_MODE =
  (process.env.EXPO_PUBLIC_ADMIN_API_MODE ?? '').trim().toLowerCase() === 'local';

const LOCAL_TOKEN_STORAGE_KEY = 'tilecraft_admin_local_token_v1';

function getLocalApiBase(): string {
  const configured = (process.env.EXPO_PUBLIC_ADMIN_LOCAL_API_URL ?? '').trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/api/admin`;
  }
  return 'http://127.0.0.1:4173/api/admin';
}

function getLocalToken(): string | null {
  try {
    return typeof window !== 'undefined'
      ? window.localStorage.getItem(LOCAL_TOKEN_STORAGE_KEY)
      : null;
  } catch {
    return null;
  }
}

function setLocalToken(token: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (token) window.localStorage.setItem(LOCAL_TOKEN_STORAGE_KEY, token);
    else window.localStorage.removeItem(LOCAL_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage failures
  }
}

export function isLocalPreviewMode(): boolean {
  return LOCAL_API_MODE;
}

async function localFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.auth !== false) {
    const token = getLocalToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  const res = await fetch(`${getLocalApiBase()}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (HTTP ${res.status})`);
  }
  return data;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

async function invokeAdminEdge<T>(body: Record<string, unknown>): Promise<T> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured');
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Authentication required');
  }
  const url = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/admin-api`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & T;
  if (!res.ok || json.ok === false) {
    throw new Error(json.error || `Admin edge function failed (${res.status})`);
  }
  return json;
}

function mapSupabasePicture(row: Record<string, unknown>): AdminPicture {
  const statusRaw = String(row.status ?? row.moderation_status ?? 'approved');
  return {
    id: String(row.id),
    authorId: String(row.author_id ?? ''),
    authorName: String(row.author_name ?? 'Unknown'),
    title: String(row.title ?? 'Untitled'),
    category: (String(row.category ?? 'Art') as PuzzleCategory),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    imageUrl: String(row.image_url ?? ''),
    thumbnailUrl: row.thumbnail_url ? String(row.thumbnail_url) : null,
    storagePath: String(row.storage_path ?? ''),
    recommendedGridSize: (Number(row.recommended_grid_size) as GridSize) || 4,
    coinPrice: Number(row.coin_price ?? 0),
    downloadCount: Number(row.download_count ?? 0),
    flagCount: Number(row.flag_count ?? 0),
    status: statusRaw as PictureStatus,
    moderationReason: row.moderation_reason ? String(row.moderation_reason) : null,
    creditName: row.credit_name ? String(row.credit_name) : null,
    creditLink: row.credit_link ? String(row.credit_link) : null,
    source: row.source === 'admin' ? 'admin' : 'community',
    rightsConfirmed: Boolean(row.rights_confirmed ?? row.copyright_confirmed ?? true),
    isFeatured: Boolean(row.is_featured),
    communityPickOrder:
      typeof row.community_pick_order === 'number' ? row.community_pick_order : null,
    sponsorId: row.sponsor_id ? String(row.sponsor_id) : null,
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

function computeDuelAutoSuspicious(
  gridSize: GridSize,
  winningTimeMs: number | null
): { autoSuspicious: boolean; reason: string | null } {
  if (winningTimeMs === null || winningTimeMs === undefined) {
    return { autoSuspicious: false, reason: null };
  }
  const thresholdMs = (SOLO_MIN_PLAUSIBLE_SECONDS[gridSize] ?? 8) * 500;
  if (winningTimeMs < thresholdMs) {
    return {
      autoSuspicious: true,
      reason: `Win time ${(winningTimeMs / 1000).toFixed(2)}s below ${(thresholdMs / 1000).toFixed(1)}s threshold for ${gridSize}×${gridSize}`,
    };
  }
  return { autoSuspicious: false, reason: null };
}

// =============================================================================
// AUTHENTICATION & ADMIN VERIFICATION
// =============================================================================

async function fetchAdminRoleWithAccessToken(
  accessToken: string
): Promise<{ isAdmin: boolean; role: AdminRole | null }> {
  const url = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/rpc/get_my_admin_role`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
      Authorization: `Bearer ${accessToken}`,
    },
    body: '{}',
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `Admin role check failed (HTTP ${res.status})${errText ? `: ${errText.slice(0, 140)}` : ''}`
    );
  }

  const json = (await res.json()) as { isAdmin?: boolean; role?: string | null } | null;
  const isAdmin = Boolean(json?.isAdmin);
  const role =
    json?.role === 'owner' || json?.role === 'moderator' ? json.role : null;
  return { isAdmin: isAdmin && role !== null, role };
}

async function resolveSupabaseAdminMfaState(
  session: { userId: string; email: string; role: AdminRole }
): Promise<AdminAuthState> {
  const supabase = getSupabaseClient()!;
  const aalRes = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (!aalRes.error && aalRes.data?.currentLevel === 'aal2') {
    return { status: 'authorized', session };
  }

  const factorsRes = await supabase.auth.mfa.listFactors();
  const verifiedTotp = factorsRes.data?.totp?.find((f) => f.status === 'verified');
  if (verifiedTotp) {
    return {
      status: 'mfa_required',
      session,
      mfa: {
        mode: 'verify',
        factorId: verifiedTotp.id,
      },
    };
  }

  // Clean up any stale unverified TOTP factor before starting fresh enrollment
  const unverified = (factorsRes.data?.all ?? []).filter(
    (f) => f.factor_type === 'totp' && f.status !== 'verified'
  );
  for (const stale of unverified) {
    await supabase.auth.mfa.unenroll({ factorId: stale.id }).catch(() => {});
  }

  const enrollRes = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'TileCraft Admin',
  });
  if (enrollRes.error || !enrollRes.data?.id) {
    throw new Error(
      enrollRes.error?.message ||
        'Could not start MFA enrollment. Ensure TOTP MFA is enabled in Supabase Auth.'
    );
  }

  return {
    status: 'mfa_required',
    session,
    mfa: {
      mode: 'enroll',
      factorId: enrollRes.data.id,
      qrCodeUri: enrollRes.data.totp?.qr_code,
      secret: enrollRes.data.totp?.secret,
    },
  };
}

export async function checkAdminAuth(): Promise<AdminAuthState> {
  if (LOCAL_API_MODE) {
    const token = getLocalToken();
    if (!token) return { status: 'signed_out' };
    try {
      const res = await localFetch<{
        signedIn: boolean;
        isAdmin: boolean;
        role: AdminRole | null;
        userId?: string;
        email?: string;
        mfaVerified?: boolean;
        mfa?: AdminMfaChallenge;
      }>('/me');
      if (!res.signedIn) {
        setLocalToken(null);
        return { status: 'signed_out' };
      }
      if (!res.isAdmin || !res.role || !res.userId) {
        return { status: 'forbidden' };
      }
      const session = {
        userId: res.userId,
        email: res.email ?? '',
        role: res.role,
      };
      if (!res.mfaVerified && res.mfa) {
        return { status: 'mfa_required', session, mfa: res.mfa };
      }
      return { status: 'authorized', session };
    } catch {
      setLocalToken(null);
      return { status: 'signed_out' };
    }
  }

  if (!isSupabaseConfigured()) {
    return { status: 'signed_out' };
  }
  const supabase = getSupabaseClient()!;
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (
    !session?.user ||
    !session.access_token ||
    session.user.is_anonymous ||
    !session.user.email
  ) {
    return { status: 'signed_out' };
  }

  try {
    const roleRes = await fetchAdminRoleWithAccessToken(session.access_token);
    if (!roleRes.isAdmin || !roleRes.role) {
      await supabase.auth.signOut().catch(() => {});
      return { status: 'forbidden' };
    }

    return await resolveSupabaseAdminMfaState({
      userId: session.user.id,
      email: session.user.email ?? '',
      role: roleRes.role,
    });
  } catch {
    await supabase.auth.signOut().catch(() => {});
    return { status: 'signed_out' };
  }
}

export async function signInAdmin(
  email: string,
  password: string
): Promise<AdminAuthState> {
  const cleanEmail = email.trim();
  if (!cleanEmail || !password) {
    throw new Error('Email and password are required.');
  }

  if (LOCAL_API_MODE) {
    const res = await localFetch<{
      token: string;
      isAdmin: boolean;
      role: AdminRole | null;
      userId: string;
      email: string;
      mfaVerified?: boolean;
      mfa?: AdminMfaChallenge;
    }>('/auth/sign-in', {
      method: 'POST',
      body: { email: cleanEmail, password },
      auth: false,
    });
    setLocalToken(res.token);
    if (!res.isAdmin || !res.role) {
      return { status: 'forbidden' };
    }
    const session = { userId: res.userId, email: res.email, role: res.role };
    if (!res.mfaVerified && res.mfa) {
      return { status: 'mfa_required', session, mfa: res.mfa };
    }
    return { status: 'authorized', session };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase is not configured. Check EXPO_PUBLIC_SUPABASE_URL.');
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });
  if (error || !data.session?.user || !data.session.access_token) {
    throw new Error(error?.message || 'Invalid email or password.');
  }

  const roleRes = await fetchAdminRoleWithAccessToken(data.session.access_token);
  if (!roleRes.isAdmin || !roleRes.role) {
    await supabase.auth.signOut().catch(() => {});
    return { status: 'forbidden' };
  }

  return await resolveSupabaseAdminMfaState({
    userId: data.session.user.id,
    email: data.session.user.email ?? cleanEmail,
    role: roleRes.role,
  });
}

export async function verifyAdminMfaCode(
  factorId: string,
  rawCode: string,
  session: { userId: string; email: string; role: AdminRole }
): Promise<AdminAuthState> {
  const code = rawCode.replace(/\D/g, '').slice(0, 6);
  if (code.length !== 6) {
    throw new Error('Enter the 6-digit code from your authenticator app.');
  }

  if (LOCAL_API_MODE) {
    const res = await localFetch<{ ok: boolean; aal: string }>('/auth/mfa/verify', {
      method: 'POST',
      body: { factorId, code },
    });
    if (!res.ok || res.aal !== 'aal2') {
      throw new Error('Invalid verification code.');
    }
    return { status: 'authorized', session };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase is not configured.');
  }

  const challengeRes = await supabase.auth.mfa.challenge({ factorId });
  if (challengeRes.error || !challengeRes.data?.id) {
    throw new Error(challengeRes.error?.message || 'Could not start MFA challenge.');
  }

  const verifyRes = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challengeRes.data.id,
    code,
  });
  if (verifyRes.error) {
    throw new Error(verifyRes.error.message || 'Invalid 6-digit authenticator code.');
  }

  await supabase.auth.refreshSession().catch(() => {});
  return { status: 'authorized', session };
}

export async function signOutAdmin(): Promise<void> {
  if (LOCAL_API_MODE) {
    try {
      await localFetch('/auth/sign-out', { method: 'POST' });
    } catch {
      // Ignore logout network error
    }
    setLocalToken(null);
    return;
  }
  const supabase = getSupabaseClient();
  if (supabase) {
    await supabase.auth.signOut();
  }
}

// =============================================================================
// 1. OVERVIEW
// =============================================================================

export async function fetchAdminOverview(): Promise<OverviewData> {
  if (LOCAL_API_MODE) {
    return localFetch<OverviewData>('/overview');
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_get_overview');
  if (error) throw new Error(error.message);
  return data as OverviewData;
}

// =============================================================================
// 1B. ANALYTICS STATS (Owner & Moderator read-only)
// =============================================================================

export async function fetchAdminAnalyticsStats(
  range: AnalyticsRange = '7d'
): Promise<AnalyticsStatsData> {
  if (LOCAL_API_MODE) {
    return localFetch<AnalyticsStatsData>(`/stats?range=${encodeURIComponent(range)}`);
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_get_analytics_stats', {
    p_range: range,
  });
  if (error) throw new Error(error.message);
  return data as AnalyticsStatsData;
}

// =============================================================================
// 1C. DAILY PUZZLE 14-DAY SCHEDULER (Owner & Moderator)
// =============================================================================

export async function fetchAdminDailySchedule(
  days = 14
): Promise<AdminDailyScheduleData> {
  if (LOCAL_API_MODE) {
    return localFetch<AdminDailyScheduleData>(`/daily?days=${encodeURIComponent(String(days))}`);
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_get_daily_schedule', {
    p_days: days,
  });
  if (error) throw new Error(error.message);
  return data as AdminDailyScheduleData;
}

export async function setAdminDailyPuzzle(input: {
  date: string;
  puzzleId: string | null;
  gridSize: GridSize;
}): Promise<AdminDailyScheduleDay> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ day: AdminDailyScheduleDay }>('/daily', {
      method: 'POST',
      body: input,
    });
    return res.day;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_set_daily_puzzle', {
    p_date: input.date,
    p_puzzle_id: input.puzzleId,
    p_grid_size: input.gridSize,
  });
  if (error) throw new Error(error.message);
  return data as AdminDailyScheduleDay;
}

// =============================================================================
// 2. PICTURES
// =============================================================================

export async function fetchAdminPictures(params?: {
  status?: string;
  includeDeleted?: boolean;
}): Promise<AdminPicture[]> {
  if (LOCAL_API_MODE) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.includeDeleted) qs.set('includeDeleted', '1');
    const res = await localFetch<{ pictures: AdminPicture[] }>(
      `/pictures${qs.toString() ? `?${qs.toString()}` : ''}`
    );
    return res.pictures;
  }

  const supabase = getSupabaseClient()!;
  let query = supabase
    .from('puzzles')
    .select('*')
    .order('is_featured', { ascending: false })
    .order('community_pick_order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(200);

  if (!params?.includeDeleted) {
    query = query.is('deleted_at', null);
  }
  if (params?.status && params.status !== 'all') {
    query = query.eq('status', params.status);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => mapSupabasePicture(row as Record<string, unknown>));
}

export async function uploadAdminPicture(
  input: UploadPictureInput
): Promise<AdminPicture> {
  if (!input.rightsConfirmed) {
    throw new Error('Please confirm image rights before uploading.');
  }

  if (LOCAL_API_MODE) {
    const dataUrl = await readFileAsDataUrl(input.file);
    const res = await localFetch<{ picture: AdminPicture }>('/pictures', {
      method: 'POST',
      body: {
        fileName: input.file.name,
        mimeType: input.file.type || 'image/png',
        dataUrl,
        title: input.title,
        creditName: input.creditName,
        creditLink: input.creditLink,
        source: input.source,
        rightsConfirmed: input.rightsConfirmed,
        category: input.category,
        tags: input.tags,
        recommendedGridSize: input.recommendedGridSize,
        coinPrice: input.coinPrice,
        isFeatured: input.isFeatured,
      },
    });
    return res.picture;
  }

  const supabase = getSupabaseClient()!;
  const ext = (input.file.name.split('.').pop() || 'webp').toLowerCase().replace(/[^a-z0-9]/g, '') || 'webp';
  const safeName = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const storagePath = `admin/${safeName}`;

  const { error: uploadErr } = await supabase.storage
    .from('puzzle-images')
    .upload(storagePath, input.file, {
      contentType: input.file.type || 'image/webp',
      cacheControl: '31536000',
      upsert: false,
    });
  if (uploadErr) throw new Error(uploadErr.message);

  const { data: pub } = supabase.storage.from('puzzle-images').getPublicUrl(storagePath);

  // Also generate & store a 256px WebP sibling thumbnail for fast Community Picks loading
  let thumbnailUrl: string | null = null;
  try {
    const objectUrl = URL.createObjectURL(input.file);
    try {
      const thumb = await createPuzzleThumbnail256(objectUrl);
      if (thumb) {
        const thumbPath = deriveSiblingThumbnailPath(storagePath, thumb.ext);
        const { error: thumbErr } = await supabase.storage
          .from('puzzle-images')
          .upload(thumbPath, thumb.arrayBuffer, {
            contentType: thumb.contentType,
            cacheControl: THUMB_CACHE_CONTROL_SECONDS,
            upsert: true,
          });
        if (!thumbErr) {
          thumbnailUrl = supabase.storage
            .from('puzzle-images')
            .getPublicUrl(thumbPath).data.publicUrl;
        }
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // Non-fatal: full image still works if thumbnail generation fails
  }

  const { data, error } = await supabase.rpc('admin_create_picture', {
    p_title: input.title,
    p_image_url: pub.publicUrl,
    p_storage_path: storagePath,
    p_thumbnail_url: thumbnailUrl,
    p_credit_name: input.creditName || null,
    p_credit_link: input.creditLink || null,
    p_source: input.source,
    p_rights_confirmed: input.rightsConfirmed,
    p_category: input.category,
    p_tags: input.tags,
    p_recommended_grid_size: input.recommendedGridSize,
    p_coin_price: input.coinPrice,
    p_is_featured: input.isFeatured,
  });
  if (error) throw new Error(error.message);
  return mapSupabasePicture(data as Record<string, unknown>);
}

export async function reviewAdminPicture(
  puzzleId: string,
  decision: 'approved' | 'rejected' | 'hidden',
  reason?: string
): Promise<AdminPicture> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ picture: AdminPicture }>(
      `/pictures/${encodeURIComponent(puzzleId)}/review`,
      { method: 'POST', body: { decision, reason } }
    );
    return res.picture;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_review_picture', {
    p_puzzle_id: puzzleId,
    p_decision: decision,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
  return mapSupabasePicture(data as Record<string, unknown>);
}

export async function updateAdminPicture(
  puzzleId: string,
  patch: {
    title?: string;
    creditName?: string;
    creditLink?: string;
    category?: PuzzleCategory;
    tags?: string[];
    isFeatured?: boolean;
    communityPickOrder?: number | null;
  }
): Promise<AdminPicture> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ picture: AdminPicture }>(
      `/pictures/${encodeURIComponent(puzzleId)}`,
      { method: 'PATCH', body: patch }
    );
    return res.picture;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_update_picture', {
    p_puzzle_id: puzzleId,
    p_title: patch.title ?? null,
    p_credit_name: patch.creditName ?? null,
    p_credit_link: patch.creditLink ?? null,
    p_category: patch.category ?? null,
    p_tags: patch.tags ?? null,
    p_is_featured: patch.isFeatured ?? null,
    p_community_pick_order: patch.communityPickOrder ?? null,
  });
  if (error) throw new Error(error.message);
  return mapSupabasePicture(data as Record<string, unknown>);
}

export async function reorderCommunityPicks(orderedIds: string[]): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch('/pictures/reorder', {
      method: 'POST',
      body: { orderedIds },
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_reorder_community_picks', {
    p_ordered_ids: orderedIds,
  });
  if (error) throw new Error(error.message);
}

export async function softDeleteAdminPicture(
  puzzleId: string,
  reason?: string
): Promise<AdminPicture> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ picture: AdminPicture }>(
      `/pictures/${encodeURIComponent(puzzleId)}/delete`,
      { method: 'POST', body: { reason } }
    );
    return res.picture;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_soft_delete_picture', {
    p_puzzle_id: puzzleId,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
  return mapSupabasePicture(data as Record<string, unknown>);
}

export async function restoreAdminPicture(puzzleId: string): Promise<AdminPicture> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ picture: AdminPicture }>(
      `/pictures/${encodeURIComponent(puzzleId)}/restore`,
      { method: 'POST' }
    );
    return res.picture;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_restore_picture', {
    p_puzzle_id: puzzleId,
  });
  if (error) throw new Error(error.message);
  return mapSupabasePicture(data as Record<string, unknown>);
}

// =============================================================================
// 3. REPORTS
// =============================================================================

export async function fetchAdminReports(
  statusFilter: ReportStatus | 'all' = 'all'
): Promise<AdminReport[]> {
  if (LOCAL_API_MODE) {
    const qs = statusFilter !== 'all' ? `?status=${encodeURIComponent(statusFilter)}` : '';
    const res = await localFetch<{ reports: AdminReport[] }>(`/reports${qs}`);
    return res.reports;
  }

  const supabase = getSupabaseClient()!;
  let query = supabase
    .from('puzzle_flags')
    .select(
      'id, puzzle_id, reporter_id, reporter_device_id, reason, details, status, resolution_note, resolved_by, resolved_at, created_at, puzzles(title, image_url, status, moderation_status, author_id, author_name, flag_count)'
    )
    .order('created_at', { ascending: false })
    .limit(200);

  if (statusFilter !== 'all') {
    query = query.eq('status', statusFilter);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  return (data ?? []).map((r: Record<string, unknown>) => {
    const puz = (r.puzzles ?? {}) as Record<string, unknown>;
    return {
      id: String(r.id),
      puzzleId: String(r.puzzle_id),
      puzzleTitle: String(puz.title ?? 'Deleted Puzzle'),
      puzzleImageUrl: String(puz.image_url ?? ''),
      puzzleStatus: String(puz.status ?? puz.moderation_status ?? 'approved') as PictureStatus,
      uploaderId: puz.author_id ? String(puz.author_id) : null,
      uploaderName: String(puz.author_name ?? 'Unknown'),
      reporterId: r.reporter_id ? String(r.reporter_id) : null,
      reporterName: r.reporter_id
        ? `User ${String(r.reporter_id).slice(0, 8)}`
        : `Device ${String(r.reporter_device_id ?? 'anon').slice(0, 8)}`,
      reporterDeviceId: String(r.reporter_device_id ?? ''),
      reason: String(r.reason ?? 'other'),
      details: r.details ? String(r.details) : null,
      status: (String(r.status ?? 'open') as ReportStatus),
      reportCountForPicture: Number(puz.flag_count ?? 1),
      resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
      resolvedBy: r.resolved_by ? String(r.resolved_by) : null,
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      createdAt: String(r.created_at),
    };
  });
}

export async function resolveAdminReport(
  reportId: string,
  action: ReportAction,
  note?: string
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/reports/${encodeURIComponent(reportId)}/resolve`, {
      method: 'POST',
      body: { action, note },
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_resolve_report', {
    p_report_id: reportId,
    p_action: action,
    p_note: note ?? null,
  });
  if (error) throw new Error(error.message);
}

// =============================================================================
// 4. PLAYERS
// =============================================================================

export async function fetchAdminPlayers(search = ''): Promise<AdminPlayer[]> {
  if (LOCAL_API_MODE) {
    const qs = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : '';
    const res = await localFetch<{ players: AdminPlayer[] }>(`/players${qs}`);
    return res.players;
  }

  const supabase = getSupabaseClient()!;
  const [profilesRes, emailLookup] = await Promise.all([
    supabase
      .from('profiles')
      .select('*')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(200),
    invokeAdminEdge<{ emailsById: Record<string, string> }>({
      action: 'lookup_player_emails',
      search,
    }).catch(() => ({ emailsById: {} as Record<string, string> })),
  ]);

  if (profilesRes.error) throw new Error(profilesRes.error.message);

  const q = search.trim().toLowerCase();
  const rows = (profilesRes.data ?? []).map((p: Record<string, unknown>): AdminPlayer => {
    const id = String(p.id);
    const email = emailLookup.emailsById[id] ?? (p.email ? String(p.email) : null);
    return {
      id,
      username: String(p.username ?? 'Crafter'),
      email,
      coins: Number(p.coins ?? 0),
      dailyStreak: Number(p.daily_streak ?? 0),
      gamesPlayed: 0,
      duelWins: 0,
      duelLosses: 0,
      uploadsCount: 0,
      reportsAgainstCount: 0,
      warningsCount: Number(p.warnings_count ?? 0),
      uploadsMuted: Boolean(p.uploads_muted),
      banned: Boolean(p.banned),
      banReason: p.ban_reason ? String(p.ban_reason) : null,
      createdAt: String(p.created_at),
    };
  });

  if (!q) return rows;
  return rows.filter(
    (p) =>
      p.username.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      (p.email ?? '').toLowerCase().includes(q)
  );
}

export async function fetchAdminPlayerDetail(userId: string): Promise<AdminPlayerDetail> {
  if (LOCAL_API_MODE) {
    return localFetch<AdminPlayerDetail>(`/players/${encodeURIComponent(userId)}`);
  }

  const supabase = getSupabaseClient()!;
  const [profileRes, uploadsRes, warningsRes, txRes, duelHistRes, emailRes, recoveryRes] =
    await Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).single(),
      supabase
        .from('puzzles')
        .select('*')
        .eq('author_id', userId)
        .order('created_at', { ascending: false })
        .limit(50),
      supabase
        .from('player_warnings')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('coin_transactions')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(40),
      supabase
        .from('online_duel_history')
        .select('outcome')
        .eq('user_id', userId),
      invokeAdminEdge<{ emailsById: Record<string, string> }>({
        action: 'lookup_player_emails',
      }).catch(() => ({ emailsById: {} as Record<string, string> })),
      (async (): Promise<Record<string, unknown> | null> => {
        try {
          const r = await supabase.rpc('admin_get_player_recovery_status', { p_user_id: userId });
          return r.error ? null : (r.data as Record<string, unknown> | null);
        } catch {
          return null;
        }
      })(),
    ]);

  if (profileRes.error) throw new Error(profileRes.error.message);
  const p = profileRes.data as Record<string, unknown>;
  const uploads = ((uploadsRes.data ?? []) as Record<string, unknown>[]).map((u) =>
    mapSupabasePicture(u)
  );
  const uploadIds = uploads.map((u) => u.id);
  const reportsAgainst =
    uploadIds.length > 0
      ? (await fetchAdminReports('all')).filter((r) => uploadIds.includes(r.puzzleId))
      : [];

  const duelRows = (duelHistRes.data ?? []) as { outcome: string }[];
  const duelWins = duelRows.filter((d) => d.outcome === 'win').length;
  const duelLosses = duelRows.filter((d) => d.outcome === 'loss').length;
  const txRows = (txRes.data ?? []) as Record<string, unknown>[];
  const gamesPlayed = txRows.filter((t) => t.tx_type === 'puzzle_win').length + duelRows.length;

  const player: AdminPlayer = {
    id: String(p.id),
    username: String(p.username ?? 'Crafter'),
    email: emailRes.emailsById[userId] ?? (p.email ? String(p.email) : null),
    coins: Number(p.coins ?? 0),
    dailyStreak: Number(p.daily_streak ?? 0),
    gamesPlayed,
    duelWins,
    duelLosses,
    uploadsCount: uploads.length,
    reportsAgainstCount: reportsAgainst.length,
    warningsCount: Number(p.warnings_count ?? 0),
    uploadsMuted: Boolean(p.uploads_muted),
    banned: Boolean(p.banned),
    banReason: p.ban_reason ? String(p.ban_reason) : null,
    createdAt: String(p.created_at),
  };

  return {
    player,
    uploads,
    reportsAgainst,
    warnings: (warningsRes.data ?? []).map((w: Record<string, unknown>) => ({
      id: String(w.id),
      reason: String(w.reason),
      adminId: String(w.admin_id),
      createdAt: String(w.created_at),
    })),
    recentTransactions: txRows.map((t) => ({
      id: String(t.id),
      userId,
      username: player.username,
      delta: Number(t.delta ?? 0),
      balanceAfter: Number(t.balance_after ?? 0),
      txType: String(t.tx_type),
      referenceId: t.reference_id ? String(t.reference_id) : null,
      note: t.note ? String(t.note) : null,
      isOutlier: Math.abs(Number(t.delta ?? 0)) >= SOLO_DAILY_COIN_CAP,
      outlierReason:
        Math.abs(Number(t.delta ?? 0)) >= SOLO_DAILY_COIN_CAP
          ? 'Large single delta'
          : null,
      createdAt: String(t.created_at),
    })),
    recoveryCode: recoveryRes
      ? {
          hasCode: Boolean(recoveryRes.hasCode),
          createdAt: recoveryRes.createdAt ? String(recoveryRes.createdAt) : null,
          lastRestoredAt: recoveryRes.lastRestoredAt
            ? String(recoveryRes.lastRestoredAt)
            : null,
        }
      : { hasCode: false, createdAt: null, lastRestoredAt: null },
  };
}

export async function revokeAdminPlayerRecoveryCode(
  userId: string,
  reason: string
): Promise<{ ok: boolean; hadCode: boolean }> {
  if (LOCAL_API_MODE) {
    return localFetch<{ ok: boolean; hadCode: boolean }>(
      `/players/${encodeURIComponent(userId)}/recovery-revoke`,
      {
        method: 'POST',
        body: { reason },
      }
    );
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_revoke_player_recovery_code', {
    p_user_id: userId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { ok?: boolean; hadCode?: boolean };
  return { ok: Boolean(d.ok ?? true), hadCode: Boolean(d.hadCode) };
}

export async function issueAdminPlayerRecoveryCode(
  userId: string,
  reason: string
): Promise<{ ok: boolean; code: string; replaced: boolean; createdAt: string }> {
  if (LOCAL_API_MODE) {
    return localFetch<{ ok: boolean; code: string; replaced: boolean; createdAt: string }>(
      `/players/${encodeURIComponent(userId)}/recovery-issue`,
      {
        method: 'POST',
        body: { reason },
      }
    );
  }
  const supabase = getSupabaseClient()!;
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const jwt = session?.access_token;
  if (!jwt) throw new Error('Admin session expired. Sign in again.');
  const supabaseUrl = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '');
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const res = await fetch(`${supabaseUrl}/functions/v1/recovery-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
      Authorization: `Bearer ${jwt}`,
    },
    body: JSON.stringify({
      action: 'admin_issue',
      targetUserId: userId,
      reason,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    code?: string;
    replaced?: boolean;
    createdAt?: string;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.code) {
    throw new Error(json.error ?? `Failed to issue recovery code (HTTP ${res.status})`);
  }
  return {
    ok: true,
    code: json.code,
    replaced: Boolean(json.replaced),
    createdAt: json.createdAt ?? new Date().toISOString(),
  };
}

export async function warnAdminPlayer(userId: string, reason: string): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/players/${encodeURIComponent(userId)}/warn`, {
      method: 'POST',
      body: { reason },
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_warn_player', {
    p_user_id: userId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
}

export async function setAdminPlayerMute(
  userId: string,
  muted: boolean,
  reason?: string
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/players/${encodeURIComponent(userId)}/mute`, {
      method: 'POST',
      body: { muted, reason },
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_set_upload_mute', {
    p_user_id: userId,
    p_muted: muted,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function setAdminPlayerBan(
  userId: string,
  banned: boolean,
  reason?: string
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/players/${encodeURIComponent(userId)}/ban`, {
      method: 'POST',
      body: { banned, reason },
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_set_player_ban', {
    p_user_id: userId,
    p_banned: banned,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function adjustAdminPlayerCoins(
  userId: string,
  delta: number,
  reason: string
): Promise<{ newBalance: number }> {
  if (LOCAL_API_MODE) {
    return localFetch<{ newBalance: number }>(
      `/players/${encodeURIComponent(userId)}/coins`,
      { method: 'POST', body: { delta, reason } }
    );
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_adjust_player_coins', {
    p_user_id: userId,
    p_delta: delta,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
  return { newBalance: Number((data as { newBalance?: number })?.newBalance ?? 0) };
}

// =============================================================================
// 5. DUELS
// =============================================================================

export async function fetchAdminDuels(): Promise<AdminDuelRoom[]> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ duels: AdminDuelRoom[] }>('/duels');
    return res.duels;
  }

  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase
    .from('online_duel_sessions')
    .select(
      '*, online_duel_races(race_number, winner_role, winning_time_ms, flagged_suspicious, suspicious_reason)'
    )
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);

  return (data ?? []).map((s: Record<string, unknown>) => {
    const races = Array.isArray(s.online_duel_races)
      ? (s.online_duel_races as Record<string, unknown>[])
      : [];
    const latestRace = races.sort(
      (a, b) => Number(b.race_number ?? 0) - Number(a.race_number ?? 0)
    )[0];
    const gridSize = (Number(s.grid_size) as GridSize) || 3;
    const winningTimeMs =
      latestRace && typeof latestRace.winning_time_ms === 'number'
        ? latestRace.winning_time_ms
        : null;
    const winnerRole = latestRace?.winner_role ? String(latestRace.winner_role) : null;
    const hostName = String(s.host_name ?? 'Player 1');
    const guestName = String(s.guest_name ?? 'Player 2');
    const winnerName =
      winnerRole === 'host' ? hostName : winnerRole === 'guest' ? guestName : null;
    const auto = computeDuelAutoSuspicious(gridSize, winningTimeMs);

    return {
      id: String(s.id),
      code: String(s.code),
      gridSize,
      status: String(s.status),
      hostName,
      hostUserId: s.host_user_id ? String(s.host_user_id) : null,
      guestName,
      guestUserId: s.guest_user_id ? String(s.guest_user_id) : null,
      hostWins: Number(s.host_wins ?? 0),
      guestWins: Number(s.guest_wins ?? 0),
      winnerName,
      winningTimeMs,
      flaggedSuspicious: Boolean(s.flagged_suspicious || latestRace?.flagged_suspicious),
      suspiciousReason: s.suspicious_reason
        ? String(s.suspicious_reason)
        : latestRace?.suspicious_reason
        ? String(latestRace.suspicious_reason)
        : null,
      autoSuspicious: auto.autoSuspicious,
      autoSuspiciousReason: auto.reason,
      createdAt: String(s.created_at),
      updatedAt: String(s.updated_at),
    };
  });
}

export async function flagAdminDuelSuspicious(
  sessionId: string,
  flagged: boolean,
  reason?: string
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/duels/${encodeURIComponent(sessionId)}/flag`, {
      method: 'POST',
      body: { flagged, reason },
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_flag_duel_suspicious', {
    p_session_id: sessionId,
    p_flagged: flagged,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function endAdminStuckDuel(
  sessionId: string,
  reason?: string
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/duels/${encodeURIComponent(sessionId)}/end`, {
      method: 'POST',
      body: { reason },
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_end_stuck_duel', {
    p_session_id: sessionId,
    p_reason: reason ?? 'Ended stuck room by admin',
  });
  if (error) throw new Error(error.message);
}

// =============================================================================
// 5B. BOARD ROOM MODERATION & OWNER-ONLY KILL SWITCH
// =============================================================================

export async function fetchAdminBoardRoom(): Promise<{
  enabled: boolean;
  listings: AdminBoardRoomListing[];
}> {
  if (LOCAL_API_MODE) {
    return localFetch<{ enabled: boolean; listings: AdminBoardRoomListing[] }>('/board-room');
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_list_board_room');
  if (error) throw new Error(error.message);
  const raw = (data ?? {}) as {
    enabled?: boolean;
    listings?: AdminBoardRoomListing[];
  };
  return {
    enabled: raw.enabled !== false,
    listings: Array.isArray(raw.listings) ? raw.listings : [],
  };
}

export async function hideAdminBoardListing(
  sessionId: string,
  reason?: string
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/board-room/${encodeURIComponent(sessionId)}/hide`, {
      method: 'POST',
      body: { reason },
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_hide_board_listing', {
    p_session_id: sessionId,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function banAdminBoardHost(
  sessionId: string,
  reason?: string
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/board-room/${encodeURIComponent(sessionId)}/ban`, {
      method: 'POST',
      body: { reason },
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_ban_board_host', {
    p_session_id: sessionId,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function fetchAdminBoardRoomEnabled(): Promise<boolean> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ enabled: boolean }>('/settings/board-room');
    return res.enabled !== false;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase
    .from('app_settings')
    .select('value_bool')
    .eq('key', 'board_room_enabled')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.value_bool !== false;
}

export async function setAdminBoardRoomEnabled(enabled: boolean): Promise<boolean> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ enabled: boolean }>('/settings/board-room', {
      method: 'POST',
      body: { enabled },
    });
    return res.enabled !== false;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_set_board_room_enabled', {
    p_enabled: enabled,
  });
  if (error) throw new Error(error.message);
  const raw = (data ?? {}) as { enabled?: boolean };
  return raw.enabled !== false;
}

export async function fetchAdminRaceAlertsEnabled(): Promise<boolean> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ enabled: boolean }>('/settings/race-alerts');
    return res.enabled !== false;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase
    .from('app_settings')
    .select('value_bool')
    .eq('key', 'race_alerts_enabled')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.value_bool !== false;
}

export async function setAdminRaceAlertsEnabled(enabled: boolean): Promise<boolean> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ enabled: boolean }>('/settings/race-alerts', {
      method: 'POST',
      body: { enabled },
    });
    return res.enabled !== false;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_set_race_alerts_enabled', {
    p_enabled: enabled,
  });
  if (error) throw new Error(error.message);
  const raw = (data ?? {}) as { enabled?: boolean };
  return raw.enabled !== false;
}

// =============================================================================
// 6. COINS & REWARDS
// =============================================================================

export async function fetchAdminCoinTransactions(): Promise<AdminCoinTransaction[]> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ transactions: AdminCoinTransaction[] }>('/coins');
    return res.transactions;
  }

  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase
    .from('coin_transactions')
    .select('*, profiles(username)')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);

  // Track per-user solo puzzle_win totals per UTC day to flag >150 daily cap outliers
  const dailyWinTotals = new Map<string, number>();
  for (const row of data ?? []) {
    const r = row as Record<string, unknown>;
    if (r.tx_type === 'puzzle_win' && Number(r.delta ?? 0) > 0) {
      const dayKey = `${r.user_id}:${String(r.created_at ?? '').slice(0, 10)}`;
      dailyWinTotals.set(dayKey, (dailyWinTotals.get(dayKey) ?? 0) + Number(r.delta ?? 0));
    }
  }

  return (data ?? []).map((row: Record<string, unknown>) => {
    const prof = (row.profiles ?? {}) as Record<string, unknown>;
    const delta = Number(row.delta ?? 0);
    const txType = String(row.tx_type ?? '');
    const dayKey = `${row.user_id}:${String(row.created_at ?? '').slice(0, 10)}`;
    const daySum = dailyWinTotals.get(dayKey) ?? 0;

    let isOutlier = false;
    let outlierReason: string | null = null;
    if (txType === 'puzzle_win' && daySum > SOLO_DAILY_COIN_CAP) {
      isOutlier = true;
      outlierReason = `Exceeded ${SOLO_DAILY_COIN_CAP}/day solo win cap (${daySum} coins)`;
    } else if (txType === 'puzzle_win' && delta > 80) {
      isOutlier = true;
      outlierReason = `Single win reward (+${delta}) exceeds 5×5 max (+80)`;
    } else if (txType !== 'iap_pack' && Math.abs(delta) >= 250) {
      isOutlier = true;
      outlierReason = `Large non-IAP coin delta (${delta > 0 ? `+${delta}` : delta})`;
    }

    return {
      id: String(row.id),
      userId: String(row.user_id),
      username: String(prof.username ?? String(row.user_id).slice(0, 8)),
      delta,
      balanceAfter: Number(row.balance_after ?? 0),
      txType,
      referenceId: row.reference_id ? String(row.reference_id) : null,
      note: row.note ? String(row.note) : null,
      isOutlier,
      outlierReason,
      createdAt: String(row.created_at),
    };
  });
}

// =============================================================================
// 7. SPONSORS
// =============================================================================

export async function fetchAdminSponsors(): Promise<AdminSponsor[]> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ sponsors: AdminSponsor[] }>('/sponsors');
    return res.sponsors;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase
    .from('sponsors')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((s: Record<string, unknown>) => ({
    id: String(s.id),
    name: String(s.name),
    logoUrl: s.logo_url ? String(s.logo_url) : null,
    creditLink: s.credit_link ? String(s.credit_link) : null,
    placement: String(s.placement) as SponsorPlacement,
    startsAt: String(s.starts_at),
    endsAt: s.ends_at ? String(s.ends_at) : null,
    isActive: Boolean(s.is_active),
    notes: s.notes ? String(s.notes) : null,
    deletedAt: s.deleted_at ? String(s.deleted_at) : null,
    createdAt: String(s.created_at),
  }));
}

const ALLOWED_SPONSOR_LOGO_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export async function uploadSponsorLogo(file: File): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  // Audit F11: SVG uploads are prohibited in `sponsor-assets`
  if (
    mime === 'image/svg+xml' ||
    ext === 'svg' ||
    (mime && !ALLOWED_SPONSOR_LOGO_MIME.has(mime)) ||
    !['png', 'jpg', 'jpeg', 'webp'].includes(ext || 'png')
  ) {
    throw new Error(
      'Unsupported sponsor logo format. Please upload a PNG, JPEG, or WebP image (SVG uploads are disabled).'
    );
  }

  if (LOCAL_API_MODE) {
    const res = await localFetch<{ publicUrl: string }>('/sponsors/upload-logo', {
      method: 'POST',
      body: {
        filename: file.name,
        contentType: mime || 'image/png',
        dataUrl: await readFileAsDataUrl(file),
      },
    });
    return res.publicUrl;
  }
  const supabase = getSupabaseClient()!;
  const safeExt = ext || 'png';
  const safePath = `logos/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${safeExt}`;
  const { error } = await supabase.storage
    .from('sponsor-assets')
    .upload(safePath, file, {
      contentType: mime || 'image/png',
      cacheControl: '31536000',
      upsert: false,
    });
  if (error) throw new Error(error.message);
  return supabase.storage.from('sponsor-assets').getPublicUrl(safePath).data.publicUrl;
}

export async function linkAdminPictureSponsor(
  puzzleId: string,
  sponsorId: string | null
): Promise<void> {
  if (LOCAL_API_MODE) return;
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_link_picture_sponsor', {
    p_puzzle_id: puzzleId,
    p_sponsor_id: sponsorId,
  });
  if (error) throw new Error(error.message);
}

export async function upsertAdminSponsor(input: {
  id?: string;
  name: string;
  logoUrl?: string;
  creditLink?: string;
  placement: SponsorPlacement;
  startsAt: string;
  endsAt?: string | null;
  isActive: boolean;
  notes?: string;
}): Promise<AdminSponsor> {
  const normalizedLogo = normalizeHttpsUrl(input.logoUrl) || undefined;
  const normalizedLink = normalizeHttpsUrl(input.creditLink) || undefined;

  if (LOCAL_API_MODE) {
    const res = await localFetch<{ sponsor: AdminSponsor }>('/sponsors', {
      method: 'POST',
      body: { ...input, logoUrl: normalizedLogo, creditLink: normalizedLink },
    });
    return res.sponsor;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_upsert_sponsor', {
    p_id: input.id ?? null,
    p_name: input.name,
    p_logo_url: normalizedLogo ?? null,
    p_credit_link: normalizedLink ?? null,
    p_placement: input.placement,
    p_starts_at: input.startsAt,
    p_ends_at: input.endsAt || null,
    p_is_active: input.isActive,
    p_notes: input.notes ?? null,
  });
  if (error) throw new Error(error.message);
  const s = data as Record<string, unknown>;
  return {
    id: String(s.id),
    name: String(s.name),
    logoUrl: s.logo_url ? String(s.logo_url) : null,
    creditLink: s.credit_link ? String(s.credit_link) : null,
    placement: String(s.placement) as SponsorPlacement,
    startsAt: String(s.starts_at),
    endsAt: s.ends_at ? String(s.ends_at) : null,
    isActive: Boolean(s.is_active),
    notes: s.notes ? String(s.notes) : null,
    deletedAt: s.deleted_at ? String(s.deleted_at) : null,
    createdAt: String(s.created_at),
  };
}

export async function deleteOrRestoreAdminSponsor(
  id: string,
  restore = false
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/sponsors/${encodeURIComponent(id)}/${restore ? 'restore' : 'delete'}`, {
      method: 'POST',
    });
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_soft_delete_sponsor', {
    p_id: id,
    p_restore: restore,
  });
  if (error) throw new Error(error.message);
}

// =============================================================================
// 8. ANNOUNCEMENTS
// =============================================================================

export async function fetchAdminAnnouncements(): Promise<AdminAnnouncement[]> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ announcements: AdminAnnouncement[] }>('/announcements');
    return res.announcements;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase
    .from('announcements')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((a: Record<string, unknown>) => ({
    id: String(a.id),
    title: String(a.title),
    message: String(a.message),
    startsAt: String(a.starts_at),
    endsAt: a.ends_at ? String(a.ends_at) : null,
    isEnabled: Boolean(a.is_enabled),
    deletedAt: a.deleted_at ? String(a.deleted_at) : null,
    createdAt: String(a.created_at),
  }));
}

export async function upsertAdminAnnouncement(input: {
  id?: string;
  title: string;
  message: string;
  startsAt: string;
  endsAt?: string | null;
  isEnabled: boolean;
}): Promise<AdminAnnouncement> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ announcement: AdminAnnouncement }>('/announcements', {
      method: 'POST',
      body: input,
    });
    return res.announcement;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase.rpc('admin_upsert_announcement', {
    p_id: input.id ?? null,
    p_title: input.title,
    p_message: input.message,
    p_starts_at: input.startsAt,
    p_ends_at: input.endsAt || null,
    p_is_enabled: input.isEnabled,
  });
  if (error) throw new Error(error.message);
  const a = data as Record<string, unknown>;
  return {
    id: String(a.id),
    title: String(a.title),
    message: String(a.message),
    startsAt: String(a.starts_at),
    endsAt: a.ends_at ? String(a.ends_at) : null,
    isEnabled: Boolean(a.is_enabled),
    deletedAt: a.deleted_at ? String(a.deleted_at) : null,
    createdAt: String(a.created_at),
  };
}

export async function deleteOrRestoreAdminAnnouncement(
  id: string,
  restore = false
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(
      `/announcements/${encodeURIComponent(id)}/${restore ? 'restore' : 'delete'}`,
      { method: 'POST' }
    );
    return;
  }
  const supabase = getSupabaseClient()!;
  const { error } = await supabase.rpc('admin_soft_delete_announcement', {
    p_id: id,
    p_restore: restore,
  });
  if (error) throw new Error(error.message);
}

// =============================================================================
// 9. SETTINGS, ADMINS ROSTER & OWNER ROLE MANAGEMENT
// =============================================================================

export async function fetchAdminRoster(): Promise<AdminMember[]> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ admins: AdminMember[] }>('/admins');
    return res.admins;
  }
  try {
    const res = await invokeAdminEdge<{
      admins: { user_id: string; email: string | null; role: AdminRole; created_at: string }[];
    }>({ action: 'list_admins' });
    return res.admins.map((a) => ({
      userId: a.user_id,
      email: a.email ?? a.user_id,
      role: a.role,
      createdAt: a.created_at,
    }));
  } catch {
    const supabase = getSupabaseClient()!;
    const { data, error } = await supabase
      .from('admins')
      .select('user_id, email, role, created_at')
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map((a: Record<string, unknown>) => ({
      userId: String(a.user_id),
      email: String(a.email ?? a.user_id),
      role: String(a.role) as AdminRole,
      createdAt: String(a.created_at),
    }));
  }
}

export async function inviteModerator(email: string): Promise<AdminMember> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ admin: AdminMember }>('/admins/invite', {
      method: 'POST',
      body: { email },
    });
    return res.admin;
  }
  const res = await invokeAdminEdge<{
    admin: { user_id: string; email: string; role: AdminRole };
  }>({ action: 'invite_moderator', email });
  return {
    userId: res.admin.user_id,
    email: res.admin.email,
    role: res.admin.role,
    createdAt: new Date().toISOString(),
  };
}

export async function removeModerator(userId: string): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch(`/admins/${encodeURIComponent(userId)}`, { method: 'DELETE' });
    return;
  }
  try {
    await invokeAdminEdge({ action: 'remove_moderator', userId });
  } catch {
    const supabase = getSupabaseClient()!;
    const { error } = await supabase.rpc('admin_remove_moderator', {
      p_target_user_id: userId,
    });
    if (error) throw new Error(error.message);
  }
}

// =============================================================================
// 10. AUDIT LOG (READ-ONLY)
// =============================================================================

export async function fetchAuditLog(search = ''): Promise<AuditLogEntry[]> {
  if (LOCAL_API_MODE) {
    const qs = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : '';
    const res = await localFetch<{ entries: AuditLogEntry[] }>(`/audit-log${qs}`);
    return res.entries;
  }
  const supabase = getSupabaseClient()!;
  const { data, error } = await supabase
    .from('audit_log')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(300);
  if (error) throw new Error(error.message);

  const mapped: AuditLogEntry[] = (data ?? []).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    adminId: String(r.admin_id),
    adminEmail: r.admin_email ? String(r.admin_email) : null,
    action: String(r.action),
    targetType: String(r.target_type),
    targetId: r.target_id ? String(r.target_id) : null,
    details: (r.details && typeof r.details === 'object' ? r.details : {}) as Record<
      string,
      unknown
    >,
    createdAt: String(r.created_at),
  }));

  const q = search.trim().toLowerCase();
  if (!q) return mapped;
  return mapped.filter(
    (e) =>
      e.action.toLowerCase().includes(q) ||
      e.targetType.toLowerCase().includes(q) ||
      (e.targetId ?? '').toLowerCase().includes(q) ||
      (e.adminEmail ?? '').toLowerCase().includes(q) ||
      JSON.stringify(e.details).toLowerCase().includes(q)
  );
}

// =============================================================================
// 11. SPONSOR REPORTS (PER-SPONSOR ANALYTICS & AUDIT-LOGGED PDF EXPORT)
// =============================================================================

export async function fetchAdminSponsorReport(
  sponsorIds: string[],
  range: SponsorReportRange
): Promise<SponsorReportData> {
  if (LOCAL_API_MODE) {
    const res = await localFetch<{ report: SponsorReportData }>('/sponsor-report', {
      method: 'POST',
      body: { sponsorIds, range },
    });
    return res.report;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }
  const { data, error } = await supabase.rpc('admin_get_sponsor_report', {
    p_sponsor_ids: sponsorIds,
    p_range: range,
  });
  if (error) {
    throw new Error(error.message || 'Failed to load sponsor report.');
  }
  const raw = (data ?? {}) as Record<string, unknown>;
  const totalsRaw = (raw.totals ?? {}) as Record<string, unknown>;
  const photoRaw = (raw.photoEngagement ?? {}) as Record<string, unknown>;
  const duelsRaw = (raw.duelsOnSponsorPhotos ?? {}) as Record<string, unknown>;
  const sponsorSharesRaw = (raw.sponsorShares ?? {}) as Record<string, unknown>;
  const dailySharesRaw = (raw.dailyShares ?? {}) as Record<string, unknown>;

  const numOrNull = (v: unknown): number | null => {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  return {
    sponsorName: String(raw.sponsorName ?? ''),
    sponsorIds: Array.isArray(raw.sponsorIds) ? raw.sponsorIds.map(String) : sponsorIds,
    range: (raw.range as SponsorReportRange) || range,
    timezone: String(raw.timezone ?? 'Africa/Lagos'),
    dateFrom: String(raw.dateFrom ?? ''),
    dateTo: String(raw.dateTo ?? ''),
    generatedAt: String(raw.generatedAt ?? new Date().toISOString()),
    placements: Array.isArray(raw.placements)
      ? (raw.placements as Record<string, unknown>[]).map((p) => ({
          id: String(p.id),
          placement: p.placement as SponsorPlacement,
          isActive: Boolean(p.isActive),
          startsAt: String(p.startsAt),
          endsAt: p.endsAt ? String(p.endsAt) : null,
        }))
      : [],
    totals: {
      impressions: Number(totalsRaw.impressions ?? 0),
      clicks: Number(totalsRaw.clicks ?? 0),
      ctr: (() => {
        const imp = Number(totalsRaw.impressions ?? 0);
        const clk = Number(totalsRaw.clicks ?? 0);
        const rawCtr = numOrNull(totalsRaw.ctr);
        if (imp <= 0 || clk > imp || (rawCtr !== null && rawCtr > 100)) return null;
        return rawCtr;
      })(),
    },
    placementBreakdown: Array.isArray(raw.placementBreakdown)
      ? (raw.placementBreakdown as Record<string, unknown>[]).map((r) => {
          const imp = numOrNull(r.impressions);
          const clk = numOrNull(r.clicks);
          const rawCtr = numOrNull(r.ctr);
          const safeCtr =
            Boolean(r.notTracked) ||
            imp === null ||
            clk === null ||
            imp <= 0 ||
            clk > imp ||
            (rawCtr !== null && rawCtr > 100)
              ? null
              : rawCtr;
          return {
            placement: r.placement as SponsorReportData['placementBreakdown'][number]['placement'],
            label: String(r.label ?? r.placement ?? ''),
            configured: Boolean(r.configured),
            notTracked: Boolean(r.notTracked),
            impressions: imp,
            clicks: clk,
            ctr: safeCtr,
          };
        })
      : [],
    photoEngagement: {
      status: (photoRaw.status as SponsorReportData['photoEngagement']['status']) || 'not_tracked',
      trackedFromDate: photoRaw.trackedFromDate ? String(photoRaw.trackedFromDate) : null,
      starts: numOrNull(photoRaw.starts),
      solves: numOrNull(photoRaw.solves),
      completionRate: numOrNull(photoRaw.completionRate),
      byPlacement: Array.isArray(photoRaw.byPlacement)
        ? (photoRaw.byPlacement as Record<string, unknown>[]).map((bp) => ({
            placement: String(bp.placement ?? ''),
            label: String(bp.label ?? ''),
            starts: Number(bp.starts ?? 0),
            solves: Number(bp.solves ?? 0),
            completionRate: numOrNull(bp.completionRate),
          }))
        : [],
    },
    duelsOnSponsorPhotos: (() => {
      const startedVal = numOrNull(duelsRaw.started ?? duelsRaw.created);
      const rawFinished = numOrNull(duelsRaw.finished);
      const safeFinished =
        startedVal !== null && rawFinished !== null
          ? Math.min(rawFinished, startedVal)
          : rawFinished;
      return {
        notTracked:
          duelsRaw.status !== undefined
            ? duelsRaw.status === 'not_tracked'
            : Boolean(duelsRaw.notTracked ?? true),
        status:
          (duelsRaw.status as SponsorReportData['duelsOnSponsorPhotos']['status']) ||
          (duelsRaw.notTracked === false ? 'tracked' : 'not_tracked'),
        trackedFromDate: duelsRaw.trackedFromDate ? String(duelsRaw.trackedFromDate) : null,
        started: startedVal,
        created: startedVal,
        finished: safeFinished,
        races: safeFinished,
      };
    })(),
    sponsorShares: {
      status:
        (sponsorSharesRaw.status as SponsorReportData['sponsorShares']['status']) ||
        'not_tracked',
      trackedFromDate: sponsorSharesRaw.trackedFromDate
        ? String(sponsorSharesRaw.trackedFromDate)
        : null,
      total: numOrNull(sponsorSharesRaw.total),
      byType: Array.isArray(sponsorSharesRaw.byType)
        ? (sponsorSharesRaw.byType as Record<string, unknown>[]).map((st) => ({
            type: String(st.type ?? ''),
            label: String(st.label ?? st.type ?? ''),
            shares: Number(st.shares ?? 0),
          }))
        : [],
    },
    dailyShares: {
      shares: Number(dailySharesRaw.shares ?? 0),
      linkedDays: Number(dailySharesRaw.linkedDays ?? 0),
    },
    dailyTrend: Array.isArray(raw.dailyTrend)
      ? (raw.dailyTrend as Record<string, unknown>[]).map((pt) => ({
          day: String(pt.day ?? ''),
          impressions: Number(pt.impressions ?? 0),
          clicks: Number(pt.clicks ?? 0),
        }))
      : [],
  };
}

export async function logAdminSponsorReportExport(
  sponsorId: string,
  range: SponsorReportRange,
  dateFrom: string,
  dateTo: string
): Promise<void> {
  if (LOCAL_API_MODE) {
    await localFetch('/sponsor-report-export', {
      method: 'POST',
      body: { sponsorId, range, dateFrom, dateTo },
    });
    return;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }
  const { error } = await supabase.rpc('admin_log_sponsor_report_export', {
    p_sponsor_id: sponsorId,
    p_range: range,
    p_date_from: dateFrom,
    p_date_to: dateTo,
  });
  if (error) {
    throw new Error(error.message || 'Failed to record sponsor report export audit entry.');
  }
}
