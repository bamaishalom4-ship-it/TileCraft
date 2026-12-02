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
import { validatePuzzleTitleSafety } from '../utils/marketplaceUtils';
import {
  ALLOW_USER_MESSAGE,
  formatModerationUserMessage,
  MILD_CARTOON_ACTION_LABEL,
  REVIEW_USER_MESSAGE,
  toFriendlyShortReason,
  UPLOAD_RATE_LIMIT_PER_HOUR,
} from '../utils/moderationPolicy';
import { detectArtworkFromImageUri } from '../utils/artworkSignal';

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
  storage_path: string;
  recommended_grid_size: number;
  coin_price: number;
  download_count: number;
  flag_count: number;
  moderation_status: MarketplacePuzzle['moderationStatus'];
  content_label?: ContentLabel | null;
  copyright_flagged?: boolean | null;
  created_at: string;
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
  return {
    id: row.id,
    authorId: row.author_id,
    authorName: row.author_name,
    title: row.title,
    category: row.category,
    imageUrl: row.image_url,
    storagePath: row.storage_path,
    recommendedGridSize: (row.recommended_grid_size as GridSize) || 4,
    // Items flagged for copyright cannot be sold for coins
    coinPrice: copyrightFlagged ? 0 : row.coin_price,
    downloadCount: row.download_count,
    flagCount: row.flag_count,
    moderationStatus: row.moderation_status,
    contentLabel:
      row.content_label === MILD_CARTOON_ACTION_LABEL
        ? MILD_CARTOON_ACTION_LABEL
        : null,
    copyrightFlagged,
    createdAt: row.created_at,
    isOwned:
      ownedSet.has(row.id) ||
      (currentUserId !== null && row.author_id === currentUserId),
  };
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

    const mapped = (puzzlesRes.data ?? []).map((row) =>
      mapPuzzleRow(row as PuzzleRow, ownedSet, existingUserId)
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

  // 1. Read local cropped JPEG as ArrayBuffer for cross-platform Storage upload
  const fileResponse = await fetch(payload.localImageUri);
  const arrayBuffer = await fileResponse.arrayBuffer();
  const storagePath = `${auth.userId}/${Date.now()}.jpg`;

  const { error: uploadError } = await supabase.storage
    .from('puzzle-images')
    .upload(storagePath, arrayBuffer, {
      contentType: 'image/jpeg',
      upsert: false,
    });

  if (uploadError) {
    return { ok: false, message: `Image upload failed: ${uploadError.message}` };
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from('puzzle-images').getPublicUrl(storagePath);

  // 2. Create metadata row (RLS enforces moderation_status = 'pending')
  const baseRow = {
    author_id: auth.userId,
    author_name: auth.username,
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
      copyright_confirmed: Boolean(payload.copyrightConfirmed ?? true),
      is_artwork: Boolean(artworkSignal?.isIllustration),
    })
    .select('*')
    .single();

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
    await supabase.storage.from('puzzle-images').remove([storagePath]);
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
 * Reports a public puzzle (`copyright`, `inappropriate`, `other`).
 * Every report enters the moderation review queue; copyright reports immediately
 * disable coin sales; puzzles reaching 3 reports are hidden until reviewed.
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

  // Prefer atomic RPC from migration 005 so we receive immediate quarantine & copyright state
  const rpcRes = await supabase.rpc('submit_puzzle_report', {
    p_puzzle_id: puzzleId,
    p_reason: reason,
    p_details: details?.trim() || null,
  });

  if (!rpcRes.error && rpcRes.data) {
    const d = rpcRes.data as {
      ok?: boolean;
      duplicate?: boolean;
      error?: string;
      flagCount?: number;
      quarantined?: boolean;
      copyrightFlagged?: boolean;
    };
    if (!d.ok) {
      return {
        ok: false,
        message: d.error ?? 'Could not submit your report right now.',
      };
    }

    const quarantined = Boolean(d.quarantined);
    const copyrightFlagged = Boolean(d.copyrightFlagged);
    const msg = quarantined
      ? 'Report received. This puzzle has been hidden pending moderator review.'
      : copyrightFlagged
      ? 'Copyright report received and sent for review. Coin sales have been disabled on this item.'
      : 'Report received and sent to our review queue. Items with 3 reports are hidden until reviewed.';

    return {
      ok: true,
      flagCount: Number(d.flagCount ?? 1),
      quarantined,
      copyrightFlagged,
      message: msg,
    };
  }

  // Fallback for pre-005 database deployments
  const legacyReason =
    reason === 'inappropriate' ? 'nsfw' : reason === 'other' ? 'spam' : reason;

  const { error } = await supabase.from('puzzle_flags').insert({
    puzzle_id: puzzleId,
    reporter_id: auth.userId,
    reason: legacyReason,
    details: details?.trim() || null,
  });

  if (error) {
    if (error.code === '23505') {
      return { ok: false, message: 'You have already reported this puzzle.' };
    }
    return { ok: false, message: error.message };
  }

  return {
    ok: true,
    copyrightFlagged: reason === 'copyright',
    message:
      reason === 'copyright'
        ? 'Copyright report received and sent for review. Coin sales have been disabled on this item.'
        : 'Report received and sent to our review queue. Items with 3 reports are hidden until reviewed.',
  };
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
