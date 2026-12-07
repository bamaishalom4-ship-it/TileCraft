/**
 * Pure Board Room utilities:
 * - Nickname sanitization & offensive/link/handle filtering (mirrored server-side)
 * - Countdown & relative age formatters
 * - Funnel acceptance rate helper (returns '-' instead of NaN / divide-by-zero)
 */

export const BOARD_LISTING_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const BOARD_REQUEST_TTL_MS = 60 * 1000; // 60 seconds
export const BOARD_AUTO_HIDE_REPORT_THRESHOLD = 3;
export const BOARD_MAX_LISTINGS_PER_HOUR = 5;
export const BOARD_MAX_REQUESTS_PER_HOUR = 10;

const BLOCKED_NICKNAME_TERMS: readonly string[] = [
  'fuck',
  'shit',
  'bitch',
  'bastard',
  'asshole',
  'dick',
  'cock',
  'pussy',
  'cunt',
  'whore',
  'slut',
  'faggot',
  'fag',
  'nigger',
  'nigga',
  'retard',
  'rape',
  'rapist',
  'nazi',
  'hitler',
  'porn',
  'sex',
  'nude',
  'nudes',
  'onlyfans',
  'kys',
  'killurself',
  'suicide',
  'pedo',
  'molest',
  'scam',
  'telegram',
  'whatsapp',
];

const URL_RE = /(?:https?:\/\/|www\.)\S+/gi;
const DOMAIN_RE = /\b[a-z0-9-]{2,}\.(?:com|net|org|io|gg|me|app|co|xyz|tv|ly|ng|uk|us|ru|cn|link|shop|site|online)\b(?:\/\S*)?/gi;
const HANDLE_RE = /@[a-z0-9._-]{2,}/gi;

function normalizeForProfanityCheck(raw: string): string {
  const leet = raw
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/[4@]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-z0-9\s]/g, '');
  // Collapse 3+ repeated letters (e.g. "fuuuuck" -> "fuck")
  return leet.replace(/(.)\1{2,}/g, '$1');
}

export interface NicknameValidationResult {
  ok: boolean;
  nickname: string;
  reason?: string;
}

/**
 * Strips links & handles, trims to 18 chars, and rejects offensive nicknames.
 * Used for Board Room listings and join requests (enforced identically server-side).
 */
export function validateAndSanitizeBoardNickname(
  raw: unknown,
  fallback?: string
): NicknameValidationResult {
  const input = typeof raw === 'string' ? raw : '';
  // Strip control chars, URLs, bare domains, and @handles
  let stripped = input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(URL_RE, ' ')
    .replace(DOMAIN_RE, ' ')
    .replace(HANDLE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Check profanity against both original (for disguised words) and stripped text
  const candidates = [
    normalizeForProfanityCheck(input),
    normalizeForProfanityCheck(stripped),
    normalizeForProfanityCheck(stripped).replace(/\s+/g, ''),
  ];

  for (const text of candidates) {
    if (!text) continue;
    const words = text.split(/\s+/).filter(Boolean);
    for (const term of BLOCKED_NICKNAME_TERMS) {
      if (term.length <= 3) {
        if (words.includes(term)) {
          return {
            ok: false,
            nickname: '',
            reason: 'Please choose a friendly nickname without offensive words.',
          };
        }
      } else if (text.includes(term)) {
        return {
          ok: false,
          nickname: '',
          reason: 'Please choose a friendly nickname without offensive words.',
        };
      }
    }
  }

  // If user entered ONLY a link or handle, reject cleanly instead of silently blanking
  if (input.trim().length > 0 && stripped.length === 0) {
    return {
      ok: false,
      nickname: '',
      reason: 'Nicknames cannot be links or social handles.',
    };
  }

  stripped = stripped.slice(0, 18).trim();
  if (stripped.length === 0 && fallback) {
    stripped = fallback.trim().slice(0, 18);
  }
  if (stripped.length < 2) {
    return {
      ok: false,
      nickname: '',
      reason: 'Nickname must be at least 2 characters.',
    };
  }

  return { ok: true, nickname: stripped };
}

/**
 * Formats how long ago a Board Room race was posted (e.g., "Just now", "2m ago").
 */
export function formatBoardAge(postedAtIso: string | null | undefined, nowMs = Date.now()): string {
  if (!postedAtIso) return 'Just now';
  const postedMs = new Date(postedAtIso).getTime();
  if (!Number.isFinite(postedMs)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((nowMs - postedMs) / 1000));
  if (diffSec < 30) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

/**
 * Formats a remaining countdown in M:SS (e.g. "4:52", "0:45", "0:00").
 */
export function formatBoardCountdown(expiresAtIso: string | null | undefined, nowMs = Date.now()): string {
  if (!expiresAtIso) return '0:00';
  const expMs = new Date(expiresAtIso).getTime();
  if (!Number.isFinite(expMs)) return '0:00';
  const remSec = Math.max(0, Math.ceil((expMs - nowMs) / 1000));
  const mins = Math.floor(remSec / 60);
  const secs = remSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Computes Board Room funnel acceptance rate (accepted / requests).
 * Returns `null` on zero denominator and formats as '-' (never NaN or Infinity).
 */
export function computeBoardAcceptanceRate(
  accepted: number,
  requests: number
): number | null {
  if (!Number.isFinite(accepted) || !Number.isFinite(requests) || requests <= 0 || accepted < 0) {
    return null;
  }
  return Math.round(((accepted * 100) / requests) * 10) / 10;
}

export function formatBoardAcceptanceRate(
  rate: number | null | undefined
): string {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    return '-';
  }
  return `${rate.toFixed(1)}%`;
}
