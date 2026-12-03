/**
 * Central legal & contact configuration for TileCraft.
 * Reads CONTACT_EMAIL from environment variables with `madebykubo@gmail.com` as default.
 * Only displayed inside /privacy, /terms, and the Feedback sheet's mailto fallback.
 */
export const DEFAULT_CONTACT_EMAIL = 'madebykubo@gmail.com';

export const CONTACT_EMAIL: string =
  (typeof process !== 'undefined' &&
    (process.env.EXPO_PUBLIC_CONTACT_EMAIL || process.env.CONTACT_EMAIL)) ||
  DEFAULT_CONTACT_EMAIL;

export const LEGAL_EFFECTIVE_DATE = 'December 3, 2026';

export function buildFeedbackMailtoUrl(category: string, message: string, senderEmail?: string): string {
  const subject = `TileCraft feedback: ${category}`;
  const trimmedEmail = senderEmail?.trim();
  const body = trimmedEmail
    ? `${message.trim()}\n\nReply email: ${trimmedEmail}`
    : message.trim();
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
