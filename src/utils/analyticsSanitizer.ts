export type AnalyticsEventName =
  | 'app_open'
  | 'puzzle_start'
  | 'puzzle_complete'
  | 'puzzle_abandon'
  | 'photo_publish_started'
  | 'photo_published'
  | 'photo_reported'
  | 'duel_created'
  | 'duel_joined'
  | 'duel_finished'
  | 'duel_abandoned'
  | 'coins_earned'
  | 'coins_spent'
  | 'sponsor_impression'
  | 'sponsor_click'
  | 'share_clicked'
  | 'install_prompt_shown'
  | 'install_completed'
  | 'board_listing_created'
  | 'board_join_requested'
  | 'board_join_accepted'
  | 'board_join_rejected'
  | 'board_listing_expired'
  | 'push_prompt_shown'
  | 'push_permission_result'
  | 'board_widget_tap'
  | 'recovery_code_created'
  | 'recovery_restore_success'
  | 'recovery_restore_fail';

export type PuzzleAnalyticsSource = 'quick' | 'community' | 'custom' | 'daily';
export type SponsorAnalyticsPlacement = 'pack' | 'featured' | 'race_room';
export type ShareAnalyticsType = 'result_card' | 'daily' | 'duel_invite';
export type InstallMode = 'browser' | 'installed';

export type AnalyticsProps = Record<string, string | number | boolean>;

export const ALLOWED_ANALYTICS_EVENT_NAMES: ReadonlySet<string> = new Set<AnalyticsEventName>([
  'app_open',
  'puzzle_start',
  'puzzle_complete',
  'puzzle_abandon',
  'photo_publish_started',
  'photo_published',
  'photo_reported',
  'duel_created',
  'duel_joined',
  'duel_finished',
  'duel_abandoned',
  'coins_earned',
  'coins_spent',
  'sponsor_impression',
  'sponsor_click',
  'share_clicked',
  'install_prompt_shown',
  'install_completed',
  'board_listing_created',
  'board_join_requested',
  'board_join_accepted',
  'board_join_rejected',
  'board_listing_expired',
  'push_prompt_shown',
  'push_permission_result',
  'board_widget_tap',
  'recovery_code_created',
  'recovery_restore_success',
  'recovery_restore_fail',
]);

const ALLOWED_SOURCES = new Set<string>(['quick', 'community', 'custom', 'daily']);
const ALLOWED_PLACEMENTS = new Set<string>(['pack', 'featured', 'race_room']);
const ALLOWED_SHARE_TYPES = new Set<string>(['result_card', 'daily', 'duel_invite']);
const ALLOWED_INSTALL_MODES = new Set<string>(['browser', 'installed']);
const ALLOWED_BOARD_PHOTO_SOURCES = new Set<string>(['my_photo', 'community']);
const ALLOWED_BOARD_REJECT_REASONS = new Set<string>(['host_rejected', 'expired', 'cancelled']);
const ALLOWED_PUSH_PERMISSION_RESULTS = new Set<string>(['granted', 'denied', 'dismissed']);
const ALLOWED_WIDGET_SCREENS = new Set<string>(['home', 'boards']);
const ALLOWED_COIN_REASONS = new Set<string>([
  'puzzle_win',
  'daily_reward',
  'rewarded_ad',
  'iap_pack',
  'hint',
  'upgrade_unlock',
  'marketplace_buy',
  'creator_royalty',
  'other',
]);

function clampInt(value: unknown, min: number, max: number): number | null {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.round(n)));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return clean.length > 0 ? clean : null;
}

export function safeUuid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return UUID_RE.test(trimmed) ? trimmed : null;
}

/**
 * Strictly allowlists event names and properties so NO personal data, nicknames,
 * free text, emails, photos, or IPs can ever enter `analytics_events`.
 */
export function sanitizeAnalyticsEvent(
  name: string,
  rawProps?: Record<string, unknown> | null
): { name: AnalyticsEventName; props: AnalyticsProps } | null {
  if (!ALLOWED_ANALYTICS_EVENT_NAMES.has(name)) {
    return null;
  }
  const eventName = name as AnalyticsEventName;
  const p = rawProps ?? {};
  const out: AnalyticsProps = {};

  switch (eventName) {
    case 'app_open': {
      out.first_open = Boolean(p.first_open);
      const mode = String(p.install_mode ?? 'browser');
      out.install_mode = ALLOWED_INSTALL_MODES.has(mode) ? mode : 'browser';
      break;
    }
    case 'puzzle_start': {
      const size = clampInt(p.size, 3, 5);
      if (size !== null) out.size = size;
      const src = String(p.source ?? 'quick');
      out.source = ALLOWED_SOURCES.has(src) ? src : 'quick';
      const sponsorUuid = safeUuid(p.sponsor_id);
      if (sponsorUuid !== null) out.sponsor_id = sponsorUuid;
      break;
    }
    case 'puzzle_complete': {
      const size = clampInt(p.size, 3, 5);
      if (size !== null) out.size = size;
      const src = String(p.source ?? 'quick');
      out.source = ALLOWED_SOURCES.has(src) ? src : 'quick';
      const sec = clampInt(p.seconds, 0, 86400);
      if (sec !== null) out.seconds = sec;
      const moves = clampInt(p.moves, 0, 100000);
      if (moves !== null) out.moves = moves;
      const coins = clampInt(p.coins_awarded, 0, 10000);
      if (coins !== null) out.coins_awarded = coins;
      const sponsorUuid = safeUuid(p.sponsor_id);
      if (sponsorUuid !== null) out.sponsor_id = sponsorUuid;
      break;
    }
    case 'puzzle_abandon': {
      const size = clampInt(p.size, 3, 5);
      if (size !== null) out.size = size;
      const src = String(p.source ?? 'quick');
      out.source = ALLOWED_SOURCES.has(src) ? src : 'quick';
      const sec = clampInt(p.seconds, 0, 86400);
      if (sec !== null) out.seconds = sec;
      break;
    }
    case 'duel_finished': {
      out.winner = Boolean(p.winner);
      const sponsorUuid = safeUuid(p.sponsor_id);
      if (sponsorUuid !== null) out.sponsor_id = sponsorUuid;
      break;
    }
    case 'duel_created':
    case 'duel_joined':
    case 'duel_abandoned': {
      const sponsorUuid = safeUuid(p.sponsor_id);
      if (sponsorUuid !== null) out.sponsor_id = sponsorUuid;
      break;
    }
    case 'coins_earned':
    case 'coins_spent': {
      const reason = String(p.reason ?? 'other');
      out.reason = ALLOWED_COIN_REASONS.has(reason) ? reason : 'other';
      break;
    }
    case 'sponsor_impression':
    case 'sponsor_click': {
      const sponsorId = safeId(p.sponsor_id);
      const placement = String(p.placement ?? '');
      if (!sponsorId || !ALLOWED_PLACEMENTS.has(placement)) {
        return null;
      }
      out.sponsor_id = sponsorId;
      out.placement = placement;
      break;
    }
    case 'share_clicked': {
      const t = String(p.type ?? 'result_card');
      out.type = ALLOWED_SHARE_TYPES.has(t) ? t : 'result_card';
      const sponsorUuid = safeUuid(p.sponsor_id);
      if (sponsorUuid !== null) out.sponsor_id = sponsorUuid;
      break;
    }
    case 'board_listing_created': {
      const size = clampInt(p.grid_size, 3, 5);
      if (size !== null) out.grid_size = size;
      if (typeof p.photo_source === 'string' && ALLOWED_BOARD_PHOTO_SOURCES.has(p.photo_source)) {
        out.photo_source = p.photo_source;
      }
      const sponsorUuid = safeUuid(p.sponsor_id);
      if (sponsorUuid !== null) out.sponsor_id = sponsorUuid;
      break;
    }
    case 'board_join_requested':
    case 'board_join_accepted':
    case 'board_listing_expired': {
      const size = clampInt(p.grid_size, 3, 5);
      if (size !== null) out.grid_size = size;
      const sponsorUuid = safeUuid(p.sponsor_id);
      if (sponsorUuid !== null) out.sponsor_id = sponsorUuid;
      break;
    }
    case 'board_join_rejected': {
      const size = clampInt(p.grid_size, 3, 5);
      if (size !== null) out.grid_size = size;
      if (typeof p.reason === 'string' && ALLOWED_BOARD_REJECT_REASONS.has(p.reason)) {
        out.reason = p.reason;
      }
      const sponsorUuid = safeUuid(p.sponsor_id);
      if (sponsorUuid !== null) out.sponsor_id = sponsorUuid;
      break;
    }
    case 'push_permission_result': {
      const res = String(p.result ?? '');
      if (!ALLOWED_PUSH_PERMISSION_RESULTS.has(res)) {
        return null;
      }
      out.result = res;
      break;
    }
    case 'board_widget_tap': {
      if (typeof p.screen === 'string' && ALLOWED_WIDGET_SCREENS.has(p.screen)) {
        out.screen = p.screen;
      }
      break;
    }
    case 'photo_publish_started':
    case 'photo_published':
    case 'photo_reported':
    case 'install_prompt_shown':
    case 'install_completed':
    case 'push_prompt_shown':
    case 'recovery_code_created':
    case 'recovery_restore_success':
    case 'recovery_restore_fail':
      // Intentionally accepts zero free-form properties
      break;
  }

  return { name: eventName, props: out };
}

/**
 * Maps internal puzzle mode ('classic' | 'marketplace' | 'photo') to the
 * privacy-safe analytics source enum.
 */
export function mapPuzzleModeToAnalyticsSource(
  mode: string
): PuzzleAnalyticsSource {
  if (mode === 'marketplace') return 'community';
  if (mode === 'photo') return 'custom';
  if (mode === 'daily') return 'daily';
  return 'quick';
}

/**
 * Maps internal SponsorPlacement to the analytics placement enum.
 */
export function mapSponsorPlacementToAnalytics(
  placement: string
): SponsorAnalyticsPlacement {
  if (placement === 'sponsored_pack' || placement === 'pack') return 'pack';
  if (placement === 'featured_community_pick' || placement === 'featured') return 'featured';
  return 'race_room';
}
