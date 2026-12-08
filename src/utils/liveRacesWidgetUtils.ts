import type { BoardRoomListing } from '../types/onlineDuel';

export const PUSH_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const HOME_LIVE_RACES_THROTTLE_MS = 30 * 1000; // 30 seconds minimum throttle on Home focus

/**
 * Counts currently open, non-expired Board Room listings visible to the player.
 * Note: `list_board` on the server already excludes own, hidden, banned, full,
 * and device-blocked listings; this also filters out listings whose 5-min timer
 * elapsed since the last fetch.
 */
export function countActiveLiveRaces(
  listings: BoardRoomListing[],
  boardRoomEnabled: boolean,
  nowMs: number = Date.now(),
  extraExcludedSessionIds?: ReadonlySet<string>
): number {
  if (!boardRoomEnabled || !Array.isArray(listings) || listings.length === 0) {
    return 0;
  }
  let count = 0;
  for (const item of listings) {
    if (!item || !item.sessionId) continue;
    if (extraExcludedSessionIds && extraExcludedSessionIds.has(item.sessionId)) continue;
    const expMs = new Date(item.expiresAt).getTime();
    if (!Number.isFinite(expMs) || expMs <= nowMs) continue;
    count += 1;
  }
  return count;
}

export function formatLiveRacesLabel(count: number): string {
  const safe = Math.max(0, Math.floor(count));
  return safe === 1 ? '1 open race' : `${safe} open races`;
}

export function shouldShowLiveRacesWidget(params: {
  openCount: number;
  boardRoomEnabled: boolean;
  dismissedForSession: boolean;
}): boolean {
  return params.boardRoomEnabled && !params.dismissedForSession && params.openCount > 0;
}

export function shouldShowBoardsTabDot(params: {
  openCount: number;
  boardRoomEnabled: boolean;
}): boolean {
  return params.boardRoomEnabled && params.openCount > 0;
}

export function shouldThrottleHomeRefresh(
  lastFetchAtMs: number | null,
  nowMs: number = Date.now(),
  minIntervalMs: number = HOME_LIVE_RACES_THROTTLE_MS
): boolean {
  if (lastFetchAtMs === null || lastFetchAtMs <= 0) return false;
  return nowMs - lastFetchAtMs < minIntervalMs;
}

export type BrowserPushPermission = 'default' | 'granted' | 'denied' | 'unsupported';

export interface PushPrePromptDecision {
  show: boolean;
  mode: 'prompt' | 'ios_install_hint' | 'none';
}

/**
 * Determines whether the host pre-prompt ("Get an alert if someone wants to race you?")
 * or the iOS Home Screen install hint should appear when hosting a Board Room race.
 *
 * Rules:
 * - Never shown at first launch (only invoked when hosting with Board Room toggle ON).
 * - Hidden when `raceAlertsEnabled` kill switch is OFF.
 * - Never shown if user already has an active subscription or browser permission is 'denied'.
 * - On iPhone/iPad when PWA is NOT installed (`isIosNotInstalled`), shows the Home Screen hint
 *   (still respecting the 7-day dismiss cooldown).
 * - If user clicked "Not now", suppresses re-prompt for 7 full days.
 */
export function evaluateHostPushPrePrompt(params: {
  raceAlertsEnabled: boolean;
  postedToBoard: boolean;
  browserPermission: BrowserPushPermission;
  hasActiveSubscription: boolean;
  isIosNotInstalled: boolean;
  pushSupported: boolean;
  dismissedAtMs: number | null;
  nowMs?: number;
}): PushPrePromptDecision {
  const nowMs = params.nowMs ?? Date.now();
  if (!params.raceAlertsEnabled || !params.postedToBoard) {
    return { show: false, mode: 'none' };
  }
  if (params.hasActiveSubscription) {
    return { show: false, mode: 'none' };
  }
  if (params.browserPermission === 'denied') {
    return { show: false, mode: 'none' };
  }
  if (
    params.dismissedAtMs !== null &&
    Number.isFinite(params.dismissedAtMs) &&
    nowMs - params.dismissedAtMs < PUSH_DISMISS_COOLDOWN_MS
  ) {
    return { show: false, mode: 'none' };
  }
  if (params.isIosNotInstalled) {
    return { show: true, mode: 'ios_install_hint' };
  }
  if (!params.pushSupported || params.browserPermission === 'unsupported') {
    return { show: false, mode: 'none' };
  }
  return { show: true, mode: 'prompt' };
}

export function formatPushGrantedRate(
  granted: number,
  promptsShown: number
): string {
  if (!Number.isFinite(promptsShown) || promptsShown <= 0) return '—';
  const clamped = Math.min(Math.max(0, granted), promptsShown);
  return `${((clamped / promptsShown) * 100).toFixed(1)}%`;
}
