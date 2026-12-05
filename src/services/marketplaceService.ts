import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  ContentLabel,
  CreatorNotification,
  DownloadPuzzleResult,
  FlagPuzzleResult,
  FlagReason,
  MarketplacePuzzle,
  ModerationOutcome,
  PublishPuzzlePayload,
  PublishPuzzleResult,
} from '../types/marketplace';
import type { GridSize } from '../types/puzzle';
import {
  ensureAuthenticatedUser,
  getExistingSessionUserId,
  getSupabaseClient,
  isAnonymousSignInAvailable,
  isSupabaseConfigured,
} from './supabaseClient';
import { getOrCreateDuelDeviceId } from './personalBestsStorage';
import {
  validateCreatorName,
  validatePuzzleTitleSafety,
} from '../utils/marketplaceUtils';
import { getLocalDateKey } from '../utils/soloRewardCap';
import {
  ALLOW_USER_MESSAGE,
  formatModerationUserMessage,
  MILD_CARTOON_ACTION_LABEL,
  REVIEW_USER_MESSAGE,
  toFriendlyShortReason,
  UPLOAD_RATE_LIMIT_PER_HOUR,
} from '../utils/moderationPolicy';
import { detectArtworkFromImageUri } from '../utils/artworkSignal';
import {
  deriveSiblingThumbnailPath,
  THUMB_CACHE_CONTROL_SECONDS,
} from '../utils/thumbnailUrl';
import { createPuzzleThumbnail256 } from './imageService';

const DEVICE_REPORT_LOG_KEY = 'tilecraft_device_reports_v1';
const MAX_REPORTS_PER_DEVICE_PER_DAY = 10;

interface DeviceReportLog {
  reportedPuzzleIds: string[];
  dailyDate: string;
  dailyCount: number;
}

async function loadDeviceReportLog(): Promise<DeviceReportLog> {
  const today = getLocalDateKey();
  try {
    const raw =
      typeof window !== 'undefined' && window.localStorage
        ? window.localStorage.getItem(DEVICE_REPORT_LOG_KEY)
        : await AsyncStorage.getItem(DEVICE_REPORT_LOG_KEY);
    if (!raw) {
      return { reportedPuzzleIds: [], dailyDate: today, dailyCount: 0 };
    }
    const parsed = JSON.parse(raw) as Partial<DeviceReportLog>;
    const sameDay = parsed.dailyDate === today;
    return {
      reportedPuzzleIds: Array.isArray(parsed.reportedPuzzleIds)
        ? parsed.reportedPuzzleIds
        : [],
      dailyDate: today,
      dailyCount: sameDay ? Math.max(0, Number(parsed.dailyCount ?? 0)) : 0,
    };
  } catch {
    return { reportedPuzzleIds: [], dailyDate: today, dailyCount: 0 };
  }
}

async function saveDeviceReportLog(log: DeviceReportLog): Promise<void> {
  try {
    const serialized = JSON.stringify({
      reportedPuzzleIds: log.reportedPuzzleIds.slice(-200),
      dailyDate: log.dailyDate,
      dailyCount: log.dailyCount,
    });
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(DEVICE_REPORT_LOG_KEY, serialized);
    } else {
      await AsyncStorage.setItem(DEVICE_REPORT_LOG_KEY, serialized);
    }
  } catch {
    // Non-fatal local storage error
  }
}

export type MarketplaceFeedStatus =
  | 'ready'
  | 'empty'
  | 'offline'
  | 'backend-error'
  | 'unconfigured';

export interface MarketplaceFetchResult {
  status: MarketplaceFeedStatus;
  puzzles: MarketplacePuzzle[];
  canPublish: boolean;
  publishDisabledReason?: string;
  errorMessage?: string;
}

interface PuzzleRow {
  id: string;
  author_id: string;
  author_name: string;
  title: string;
  category: MarketplacePuzzle['category'];
  image_url: string;
  thumbnail_url?: string | null;
  storage_path: string;
  recommended_grid_size: number;
  coin_price: number;
  download_count: number;
  flag_count: number;
  moderation_status: MarketplacePuzzle['moderationStatus'];
  status?: MarketplacePuzzle['moderationStatus'] | null;
  deleted_at?: string | null;
  credit_name?: string | null;
  credit_link?: string | null;
  is_featured?: boolean | null;
  community_pick_order?: number | null;
  sponsor_id?: string | null;
  content_label?: ContentLabel | null;
  copyright_flagged?: boolean | null;
  created_at: string;
}

function isRowPubliclyVisible(row: PuzzleRow): boolean {
  if (row.deleted_at) return false;
  if (row.status && row.status !== 'approved') return false;
  return row.moderation_status === 'approved';
}

function sortPublicPuzzles(list: MarketplacePuzzle[]): MarketplacePuzzle[] {
  return [...list].sort((a, b) => {
    const ao = a.communityPickOrder ?? Number.MAX_SAFE_INTEGER;
    const bo = b.communityPickOrder ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    if (Boolean(a.isFeatured) !== Boolean(b.isFeatured)) {
      return a.isFeatured ? -1 : 1;
    }
    return b.downloadCount - a.downloadCount;
  });
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function mapPuzzleRow(
  row: PuzzleRow,
  ownedSet: Set<string>,
  currentUserId: string | null
): MarketplacePuzzle {
  const copyrightFlagged = Boolean(row.copyright_flagged);
  const isAuthor = currentUserId !== null && row.author_id === currentUserId;
  return {
    id: row.id,
    authorId: row.author_id,
    authorName: row.author_name,
    title: row.title,
    category: row.category,
    imageUrl: row.image_url,
    thumbnailUrl: row.thumbnail_url ?? null,
    storagePath: row.storage_path,
    recommendedGridSize: (row.recommended_grid_size as GridSize) || 4,
    // Items flagged for copyright cannot be sold for coins
    coinPrice: copyrightFlagged ? 0 : row.coin_price,
    downloadCount: row.download_count,
    flagCount: row.flag_count,
    moderationStatus: row.moderation_status,
    creditName: row.credit_name ?? null,
    creditLink: row.credit_link ?? null,
    isFeatured: Boolean(row.is_featured),
    communityPickOrder:
      typeof row.community_pick_order === 'number' ? row.community_pick_order : null,
    sponsorId: row.sponsor_id ?? null,
    contentLabel:
      row.content_label === MILD_CARTOON_ACTION_LABEL
        ? MILD_CARTOON_ACTION_LABEL
        : null,
    copyrightFlagged,
    createdAt: row.created_at,
    isOwned: ownedSet.has(row.id) || isAuthor,
    isAuthor,
  };
}

const COMMUNITY_PICKS_BASE_COLUMNS =
  'id, author_id, author_name, title, category, image_url, storage_path, recommended_grid_size, coin_price, download_count, flag_count, moderation_status, content_label, copyright_flagged, created_at';
const COMMUNITY_PICKS_EXTENDED_COLUMNS = `${COMMUNITY_PICKS_BASE_COLUMNS}, thumbnail_url, status, deleted_at, credit_name, credit_link, is_featured, community_pick_order, sponsor_id`;

let serverHasExtendedAdminColumns: boolean | null = null;

/**
 * Lightweight, zero-waterfall fetch specifically for the HOME Community Picks strip.
 * Fetches only the top N approved puzzles without blocking on auth-settings or download-history queries.
 */
export async function fetchCommunityPicksFast(
  limit = 12
): Promise<MarketplaceFetchResult> {
  if (isBrowserOffline()) {
    return {
      status: 'offline',
      puzzles: [],
      canPublish: false,
      errorMessage: 'You are currently offline.',
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      status: 'unconfigured',
      puzzles: [],
      canPublish: false,
      errorMessage: 'Community Marketplace is in preview mode.',
    };
  }

  const supabase = getSupabaseClient()!;
  try {
    const cols =
      serverHasExtendedAdminColumns === false
        ? COMMUNITY_PICKS_BASE_COLUMNS
        : COMMUNITY_PICKS_EXTENDED_COLUMNS;

    const [existingUserId, initialRes] = await Promise.all([
      getExistingSessionUserId(),
      supabase
        .from('puzzles')
        .select(cols)
        .eq('moderation_status', 'approved')
        .order('download_count', { ascending: false })
        .limit(limit),
    ]);

    let dataRows: unknown[] | null = initialRes.data as unknown[] | null;
    let queryError = initialRes.error;
    if (
      queryError &&
      serverHasExtendedAdminColumns !== false &&
      (queryError.code === '42703' ||
        (queryError.message ?? '').toLowerCase().includes('column'))
    ) {
      serverHasExtendedAdminColumns = false;
      const fallbackRes = await supabase
        .from('puzzles')
        .select(COMMUNITY_PICKS_BASE_COLUMNS)
        .eq('moderation_status', 'approved')
        .order('download_count', { ascending: false })
        .limit(limit);
      dataRows = fallbackRes.data as unknown[] | null;
      queryError = fallbackRes.error;
    } else if (!queryError && serverHasExtendedAdminColumns === null) {
      serverHasExtendedAdminColumns = true;
    }

    if (queryError) {
      return {
        status: 'backend-error',
        puzzles: [],
        canPublish: false,
        errorMessage: queryError.message || 'Could not load community picks.',
      };
    }

    const mapped = sortPublicPuzzles(
      (dataRows ?? [])
        .map((row) => row as unknown as PuzzleRow)
        .filter(isRowPubliclyVisible)
        .map((row) => mapPuzzleRow(row, new Set<string>(), existingUserId))
    );

    return {
      status: mapped.length > 0 ? 'ready' : 'empty',
      puzzles: mapped,
      canPublish: true,
    };
  } catch (err) {
    return {
      status: isBrowserOffline() ? 'offline' : 'backend-error',
      puzzles: [],
      canPublish: false,
      errorMessage:
        err instanceof Error ? err.message : 'Unable to load community picks.',
    };
  }
}

/**
 * Fetches approved UGC puzzles from Supabase with distinct offline, unconfigured,
 * backend-error, empty, and ready states. Never invents fake listings or fires
 * blind HTTP 422 anonymous signup calls.
 */
export async function fetchMarketplacePuzzles(): Promise<MarketplaceFetchResult> {
  if (isBrowserOffline()) {
    return {
      status: 'offline',
      puzzles: [],
      canPublish: false,
      publishDisabledReason:
        'You are offline. Reconnect to the internet to browse or publish community puzzles.',
      errorMessage:
        'You are currently offline. Classic mode and your saved photo puzzles still work without an internet connection.',
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      status: 'unconfigured',
      puzzles: [],
      canPublish: false,
      publishDisabledReason:
        'Community publishing is coming soon once the Marketplace backend is connected.',
      errorMessage:
        'Community Marketplace is in preview mode. You can play Classic puzzles and craft private photo puzzles on this device.',
    };
  }

  const supabase = getSupabaseClient()!;

  try {
    const [existingUserId, anonAllowed, puzzlesRes] = await Promise.all([
      getExistingSessionUserId(),
      isAnonymousSignInAvailable(),
      supabase
        .from('puzzles')
        .select('*')
        .eq('moderation_status', 'approved')
        .order('download_count', { ascending: false })
        .limit(60),
    ]);

    if (puzzlesRes.error) {
      const msg = puzzlesRes.error.message ?? '';
      const isPermissionDenied =
        puzzlesRes.error.code === '42501' ||
        msg.toLowerCase().includes('permission denied');

      return {
        status: 'backend-error',
        puzzles: [],
        canPublish: false,
        publishDisabledReason:
          'Marketplace publishing is temporarily unavailable while server access is being configured.',
        errorMessage: isPermissionDenied
          ? 'The community catalog is temporarily unavailable while backend permissions are being finalized. Classic mode and private photo puzzles work normally.'
          : `Could not reach the community catalog (${msg || 'network error'}). Please try again later.`,
      };
    }

    let ownedSet = new Set<string>();
    if (existingUserId) {
      const { data: downloadRows } = await supabase
        .from('puzzle_downloads')
        .select('puzzle_id')
        .eq('user_id', existingUserId);
      ownedSet = new Set(
        (downloadRows ?? []).map((r: { puzzle_id: string }) => r.puzzle_id)
      );
    }

    const mapped = sortPublicPuzzles(
      (puzzlesRes.data ?? [])
        .map((row) => row as PuzzleRow)
        .filter(isRowPubliclyVisible)
        .map((row) => mapPuzzleRow(row, ownedSet, existingUserId))
    );

    const canPublish = Boolean(existingUserId) || anonAllowed;
    const publishDisabledReason = canPublish
      ? undefined
      : 'Public publishing requires player sign-in to be enabled on the backend. Private photo puzzles stay saved on your device.';

    return {
      status: mapped.length > 0 ? 'ready' : 'empty',
      puzzles: mapped,
      canPublish,
      publishDisabledReason,
    };
  } catch (err) {
    return {
      status: isBrowserOffline() ? 'offline' : 'backend-error',
      puzzles: [],
      canPublish: false,
      publishDisabledReason:
        'Could not connect to the Marketplace right now. Please try again later.',
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Unable to load the community catalog right now.',
    };
  }
}

/**
 * Uploads a cropped 1:1 square image to Supabase Storage (`puzzle-images`),
 * inserts a `pending` metadata row into `puzzles`, and triggers the
 * `moderate-puzzle` Edge Function for three-tier ALLOW / REVIEW / BLOCK screening.
 * Private on-device puzzles never pass through this function.
 */
export async function publishPuzzleToMarketplace(
  payload: PublishPuzzlePayload
): Promise<PublishPuzzleResult> {
  if (isBrowserOffline()) {
    return {
      ok: false,
      message:
        'You are offline. Connect to the internet to publish to the Marketplace. You can still play it privately.',
    };
  }

  if (payload.copyrightConfirmed === false) {
    return {
      ok: false,
      message:
        'Please confirm that you own this image or have permission to share it before publishing.',
    };
  }

  const titleCheck = validatePuzzleTitleSafety(payload.title);
  if (!titleCheck.valid) {
    const shortReason = titleCheck.shortReason ?? null;
    return {
      ok: false,
      outcome: 'BLOCK',
      moderationStatus: 'rejected',
      shortReason,
      message: shortReason
        ? formatModerationUserMessage('BLOCK', shortReason)
        : (titleCheck.reason ??
            formatModerationUserMessage('BLOCK', "content that doesn't meet our guidelines")),
    };
  }

  let validatedCreatorName: string | null = null;
  if (typeof payload.creatorName === 'string' && payload.creatorName.trim().length > 0) {
    const creatorCheck = validateCreatorName(payload.creatorName);
    if (!creatorCheck.valid) {
      return {
        ok: false,
        message: creatorCheck.reason ?? 'Please enter a valid creator name.',
      };
    }
    validatedCreatorName = creatorCheck.cleaned;
  }

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      message:
        'Marketplace publishing is not enabled in this build yet. Your photo remains saved privately on this device.',
    };
  }

  const supabase = getSupabaseClient()!;
  const auth = await ensureAuthenticatedUser();
  if (!auth.ok || !auth.userId || !auth.username) {
    return {
      ok: false,
      message:
        auth.message ??
        'A valid cloud session is required to publish puzzles publicly.',
    };
  }

  const deviceId = await getOrCreateDuelDeviceId();

  // 0. Pre-flight server-side upload rate limit (5 per hour per account & device)
  try {
    const { data: rateCheck } = await supabase.rpc('check_upload_rate_limit', {
      p_device_id: deviceId,
    });
    if (rateCheck && rateCheck.allowed === false) {
      return {
        ok: false,
        outcome: 'BLOCK',
        rateLimited: true,
        message: `You've reached the upload limit (${UPLOAD_RATE_LIMIT_PER_HOUR} per hour). Please wait a bit before publishing again. You can still play it privately.`,
      };
    }
  } catch {
    // Edge Function also enforces upload_rate_limits server-side
  }

  // Compute zero-cost local illustration/cartoon artwork signal (never relaxes strict categories)
  const artworkSignal =
    payload.artworkSignal ?? (await detectArtworkFromImageUri(payload.localImageUri));

  // 1. Read local cropped JPEG and generate real 256×256 WebP sibling thumbnail in parallel
  const [fileResponse, generatedThumb] = await Promise.all([
    fetch(payload.localImageUri),
    createPuzzleThumbnail256(payload.localImageUri),
  ]);
  const arrayBuffer = await fileResponse.arrayBuffer();
  const uploadTs = Date.now();
  const storagePath = `${auth.userId}/${uploadTs}.jpg`;

  const { error: uploadError } = await supabase.storage
    .from('puzzle-images')
    .upload(storagePath, arrayBuffer, {
      contentType: 'image/jpeg',
      cacheControl: THUMB_CACHE_CONTROL_SECONDS,
      upsert: false,
    });

  if (uploadError) {
    return { ok: false, message: `Image upload failed: ${uploadError.message}` };
  }

  // Upload real 256×256 WebP thumbnail right beside the original with 1-year immutable cache
  let thumbnailPublicUrl: string | null = null;
  let uploadedThumbPath: string | null = null;
  if (generatedThumb) {
    const thumbPath = deriveSiblingThumbnailPath(storagePath, generatedThumb.ext);
    const { error: thumbErr } = await supabase.storage
      .from('puzzle-images')
      .upload(thumbPath, generatedThumb.arrayBuffer, {
        contentType: generatedThumb.contentType,
        cacheControl: THUMB_CACHE_CONTROL_SECONDS,
        upsert: true,
      });
    if (!thumbErr) {
      uploadedThumbPath = thumbPath;
      const {
        data: { publicUrl: tUrl },
      } = supabase.storage.from('puzzle-images').getPublicUrl(thumbPath);
      thumbnailPublicUrl = tUrl;
    }
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from('puzzle-images').getPublicUrl(storagePath);

  // 2. Create metadata row (RLS enforces moderation_status = 'pending')
  const resolvedAuthorName = validatedCreatorName ?? auth.username;
  if (validatedCreatorName && validatedCreatorName !== auth.username) {
    try {
      await supabase
        .from('profiles')
        .update({ username: validatedCreatorName })
        .eq('id', auth.userId);
    } catch {
      // Best-effort profile name update
    }
  }

  const baseRow = {
    author_id: auth.userId,
    author_name: resolvedAuthorName,
    title: payload.title.trim(),
    category: payload.category,
    storage_path: storagePath,
    image_url: publicUrl,
    recommended_grid_size: payload.recommendedGridSize,
    coin_price: payload.coinPrice,
    moderation_status: 'pending' as const,
  };

  let { data: inserted, error: insertError } = await supabase
    .from('puzzles')
    .insert({
      ...baseRow,
      thumbnail_url: thumbnailPublicUrl,
      copyright_confirmed: Boolean(payload.copyrightConfirmed ?? true),
      is_artwork: Boolean(artworkSignal?.isIllustration),
    })
    .select('*')
    .single();

  // Backwards-compatible fallback if migration 007 (`thumbnail_url`) isn't applied yet
  if (insertError && insertError.message?.toLowerCase().includes('thumbnail_url')) {
    const fallback005 = await supabase
      .from('puzzles')
      .insert({
        ...baseRow,
        copyright_confirmed: Boolean(payload.copyrightConfirmed ?? true),
        is_artwork: Boolean(artworkSignal?.isIllustration),
      })
      .select('*')
      .single();
    inserted = fallback005.data;
    insertError = fallback005.error;
  }

  // Backwards-compatible fallback if migration 005 columns aren't applied yet
  if (insertError && insertError.message?.toLowerCase().includes('column')) {
    const fallbackRes = await supabase
      .from('puzzles')
      .insert(baseRow)
      .select('*')
      .single();
    inserted = fallbackRes.data;
    insertError = fallbackRes.error;
  }

  if (insertError || !inserted) {
    const toRemove = uploadedThumbPath ? [storagePath, uploadedThumbPath] : [storagePath];
    await supabase.storage.from('puzzle-images').remove(toRemove);
    return {
      ok: false,
      message: `Could not save puzzle metadata: ${insertError?.message ?? 'Unknown error'}`,
    };
  }

  // 3. Trigger three-tier moderation Edge Function
  const { data: modResult, error: modError } = await supabase.functions.invoke(
    'moderate-puzzle',
    {
      body: {
        puzzleId: inserted.id,
        deviceId,
        artworkSignal,
      },
    }
  );

  // Handle rate limit response cleanly
  if (modResult?.rateLimited) {
    return {
      ok: false,
      outcome: 'BLOCK',
      rateLimited: true,
      moderationStatus: 'rejected',
      message:
        modResult.message ??
        `You've reached the upload limit (${UPLOAD_RATE_LIMIT_PER_HOUR} per hour). Please wait a bit before publishing again. You can still play it privately.`,
    };
  }

  const finalStatus: MarketplacePuzzle['moderationStatus'] = modError
    ? 'pending'
    : (modResult?.status ?? 'pending');

  const finalOutcome: ModerationOutcome = modError
    ? 'REVIEW'
    : modResult?.outcome === 'ALLOW' ||
      modResult?.outcome === 'REVIEW' ||
      modResult?.outcome === 'BLOCK'
    ? modResult.outcome
    : finalStatus === 'approved'
    ? 'ALLOW'
    : finalStatus === 'rejected'
    ? 'BLOCK'
    : 'REVIEW';

  const finalContentLabel: ContentLabel | null =
    modResult?.contentLabel === MILD_CARTOON_ACTION_LABEL
      ? MILD_CARTOON_ACTION_LABEL
      : null;

  const mapped = mapPuzzleRow(
    {
      ...(inserted as PuzzleRow),
      moderation_status: finalStatus,
      content_label: finalContentLabel,
    },
    new Set([inserted.id]),
    auth.userId
  );

  if (finalOutcome === 'BLOCK' || finalStatus === 'rejected') {
    const friendlyReason = toFriendlyShortReason(
      modResult?.shortReason ?? modResult?.reason
    );
    return {
      ok: false,
      outcome: 'BLOCK',
      moderationStatus: 'rejected',
      shortReason: friendlyReason,
      message: formatModerationUserMessage('BLOCK', friendlyReason),
    };
  }

  if (finalOutcome === 'ALLOW' || finalStatus === 'approved') {
    return {
      ok: true,
      outcome: 'ALLOW',
      puzzle: mapped,
      moderationStatus: 'approved',
      contentLabel: finalContentLabel,
      message: ALLOW_USER_MESSAGE,
    };
  }

  return {
    ok: true,
    outcome: 'REVIEW',
    puzzle: mapped,
    moderationStatus: 'pending',
    contentLabel: null,
    message: REVIEW_USER_MESSAGE,
  };
}

/**
 * Unlocks/downloads a marketplace puzzle using an atomic PostgreSQL RPC.
 */
export async function downloadMarketplacePuzzle(
  puzzle: MarketplacePuzzle,
  currentLocalBalance: number
): Promise<DownloadPuzzleResult> {
  if (isBrowserOffline()) {
    return {
      ok: false,
      error: 'Connect to the internet to download Marketplace puzzles.',
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: 'Marketplace backend is not configured.',
    };
  }

  const supabase = getSupabaseClient()!;
  const auth = await ensureAuthenticatedUser();
  if (!auth.ok) {
    return {
      ok: false,
      error:
        auth.message ??
        'Sign-in is required to download puzzles from the Marketplace.',
    };
  }

  const { data, error } = await supabase.rpc('purchase_marketplace_puzzle', {
    p_puzzle_id: puzzle.id,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  if (!data?.ok) {
    return { ok: false, error: data?.error ?? 'Purchase failed' };
  }

  return {
    ok: true,
    alreadyOwned: Boolean(data.alreadyOwned),
    coinsCharged: Number(data.coinsCharged ?? 0),
    newBalance: Number(data.newBalance ?? currentLocalBalance),
  };
}

/**
 * Reports a public puzzle (`copyright`, `inappropriate`, `spam`, `other`).
 * Enforces 1 report per item per device and 10 reports per device per day.
 * Every report enters the moderation review queue; copyright reports immediately
 * disable coin sales; puzzles reaching 3 reports from different devices are hidden until reviewed.
 */
export async function flagMarketplacePuzzle(
  puzzleId: string,
  reason: FlagReason,
  details?: string
): Promise<FlagPuzzleResult> {
  if (isBrowserOffline()) {
    return {
      ok: false,
      message: 'Connect to the internet to submit a report.',
    };
  }

  const reportLog = await loadDeviceReportLog();
  if (reportLog.reportedPuzzleIds.includes(puzzleId)) {
    return {
      ok: false,
      message: 'You have already reported this puzzle from this device.',
    };
  }
  if (reportLog.dailyCount >= MAX_REPORTS_PER_DEVICE_PER_DAY) {
    return {
      ok: false,
      message: `Daily report limit reached (${MAX_REPORTS_PER_DEVICE_PER_DAY} reports per day). Please try again tomorrow.`,
    };
  }

  if (!isSupabaseConfigured()) {
    return { ok: false, message: 'Marketplace backend is not configured.' };
  }

  const supabase = getSupabaseClient()!;
  const auth = await ensureAuthenticatedUser();
  if (!auth.ok || !auth.userId) {
    return {
      ok: false,
      message: auth.message ?? 'Sign-in is required to report puzzles.',
    };
  }

  const deviceId = await getOrCreateDuelDeviceId();
  const cleanNote = details?.trim().slice(0, 200) || null;

  // Prefer atomic RPC from migration 006 (device-scoped, 1/item/device, 10/day/device, 3 devices hide)
  let rpcRes = await supabase.rpc('submit_puzzle_report', {
    p_puzzle_id: puzzleId,
    p_reason: reason,
    p_details: cleanNote,
    p_device_id: deviceId,
  });

  // Backwards-compatible retry for pre-006 signature (3 args without p_device_id)
  if (
    rpcRes.error &&
    (rpcRes.error.code === 'PGRST202' ||
      rpcRes.error.message?.toLowerCase().includes('submit_puzzle_report'))
  ) {
    const legacyReason = reason === 'spam' ? 'other' : reason;
    rpcRes = await supabase.rpc('submit_puzzle_report', {
      p_puzzle_id: puzzleId,
      p_reason: legacyReason,
      p_details: cleanNote,
    });
  }

  if (!rpcRes.error && rpcRes.data) {
    const d = rpcRes.data as {
      ok?: boolean;
      duplicate?: boolean;
      rateLimited?: boolean;
      error?: string;
      flagCount?: number;
      quarantined?: boolean;
      copyrightFlagged?: boolean;
    };
    if (!d.ok) {
      if (d.duplicate) {
        await saveDeviceReportLog({
          ...reportLog,
          reportedPuzzleIds: Array.from(
            new Set([...reportLog.reportedPuzzleIds, puzzleId])
          ),
        });
      }
      return {
        ok: false,
        message: d.error ?? 'Could not submit your report right now.',
      };
    }

    await saveDeviceReportLog({
      reportedPuzzleIds: Array.from(
        new Set([...reportLog.reportedPuzzleIds, puzzleId])
      ),
      dailyDate: reportLog.dailyDate,
      dailyCount: reportLog.dailyCount + 1,
    });

    const quarantined = Boolean(d.quarantined);
    const copyrightFlagged = Boolean(d.copyrightFlagged);

    return {
      ok: true,
      flagCount: Number(d.flagCount ?? 1),
      quarantined,
      copyrightFlagged,
      message: 'Thanks, we will review it.',
    };
  }

  // Fallback for pre-005 database deployments
  const legacyReason =
    reason === 'inappropriate' ? 'nsfw' : reason === 'other' ? 'spam' : reason;

  const { error } = await supabase.from('puzzle_flags').insert({
    puzzle_id: puzzleId,
    reporter_id: auth.userId,
    reason: legacyReason,
    details: cleanNote,
  });

  if (error) {
    if (error.code === '23505') {
      return {
        ok: false,
        message: 'You have already reported this puzzle from this device.',
      };
    }
    return { ok: false, message: error.message };
  }

  await saveDeviceReportLog({
    reportedPuzzleIds: Array.from(
      new Set([...reportLog.reportedPuzzleIds, puzzleId])
    ),
    dailyDate: reportLog.dailyDate,
    dailyCount: reportLog.dailyCount + 1,
  });

  return {
    ok: true,
    copyrightFlagged: reason === 'copyright',
    message: 'Thanks, we will review it.',
  };
}

/**
 * Allows the creator of a published Marketplace puzzle to remove their own upload
 * from public listings and storage (RLS enforces author_id = auth.uid()).
 */
export async function removeMyPublishedPuzzle(puzzle: {
  id: string;
  storagePath?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (isBrowserOffline()) {
    return { ok: false, error: 'Connect to the internet to remove an upload.' };
  }
  if (!isSupabaseConfigured()) {
    return { ok: false, error: 'Marketplace backend is not configured.' };
  }

  const supabase = getSupabaseClient()!;
  const auth = await ensureAuthenticatedUser();
  if (!auth.ok || !auth.userId) {
    return { ok: false, error: 'Sign-in is required to remove your upload.' };
  }

  const { error } = await supabase
    .from('puzzles')
    .delete()
    .eq('id', puzzle.id)
    .eq('author_id', auth.userId);

  if (error) {
    return { ok: false, error: error.message };
  }

  if (puzzle.storagePath) {
    try {
      const siblingThumb = deriveSiblingThumbnailPath(puzzle.storagePath, 'webp');
      await supabase.storage
        .from('puzzle-images')
        .remove([puzzle.storagePath, siblingThumb]);
    } catch {
      // Best-effort storage cleanup
    }
  }

  return { ok: true };
}

/**
 * Fetches unread creator moderation notifications (e.g. when a pending item is
 * approved or rejected in the review queue).
 */
export async function fetchUnreadCreatorNotifications(): Promise<CreatorNotification[]> {
  if (isBrowserOffline() || !isSupabaseConfigured()) return [];
  const supabase = getSupabaseClient()!;
  const existingUserId = await getExistingSessionUserId();
  if (!existingUserId) return [];

  try {
    const { data, error } = await supabase
      .from('creator_notifications')
      .select('id, puzzle_id, puzzle_title, kind, message, read_at, created_at')
      .eq('user_id', existingUserId)
      .is('read_at', null)
      .order('created_at', { ascending: false })
      .limit(10);

    if (error || !data) return [];

    return data.map(
      (row: {
        id: string;
        puzzle_id: string | null;
        puzzle_title: string;
        kind: CreatorNotification['kind'];
        message: string;
        read_at: string | null;
        created_at: string;
      }) => ({
        id: row.id,
        puzzleId: row.puzzle_id,
        puzzleTitle: row.puzzle_title,
        kind: row.kind,
        message: row.message,
        readAt: row.read_at,
        createdAt: row.created_at,
      })
    );
  } catch {
    return [];
  }
}

export async function markCreatorNotificationsRead(ids: string[]): Promise<void> {
  if (ids.length === 0 || isBrowserOffline() || !isSupabaseConfigured()) return;
  const supabase = getSupabaseClient()!;
  try {
    await supabase
      .from('creator_notifications')
      .update({ read_at: new Date().toISOString() })
      .in('id', ids);
  } catch {
    // Best-effort read acknowledgement
  }
}
