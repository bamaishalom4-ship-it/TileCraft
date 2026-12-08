/**
 * Recovery Code formatting, normalization, and validation helpers.
 *
 * Alphabet: 31 unambiguous uppercase ASCII characters (A-Z excluding I, L, O;
 * digits 2-9 excluding 0, 1).
 * Format: 12 characters grouped as XXXX-XXXX-XXXX (~59.5 bits of entropy).
 */

export const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_LENGTH = 12;

const ALLOWED_SET = new Set(RECOVERY_CODE_ALPHABET.split(''));

/**
 * Strips whitespace/hyphens and uppercases raw user input.
 * Does NOT silently substitute ambiguous characters so mistyped codes fail honestly.
 */
export function normalizeRecoveryCode(raw: string): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

/**
 * Formats a raw or partial code input into `XXXX-XXXX-XXXX` (max 12 chars).
 * Keeps only valid unambiguous alphabet characters while typing.
 */
export function formatRecoveryCodeInput(raw: string): string {
  const cleaned = normalizeRecoveryCode(raw)
    .split('')
    .filter((ch) => ALLOWED_SET.has(ch))
    .slice(0, RECOVERY_CODE_LENGTH)
    .join('');

  const groups: string[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    groups.push(cleaned.slice(i, i + 4));
  }
  return groups.join('-');
}

/**
 * Formats an already-valid 12-char normalized code as `XXXX-XXXX-XXXX`.
 */
export function formatRecoveryCode(normalized: string): string {
  const clean = normalizeRecoveryCode(normalized).slice(0, RECOVERY_CODE_LENGTH);
  if (clean.length <= 4) return clean;
  if (clean.length <= 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
}

/**
 * Validates that a raw code contains exactly 12 characters from the
 * unambiguous 32-character alphabet (no 0/O/1/I/L).
 */
export function isValidRecoveryCodeFormat(raw: string): boolean {
  const clean = normalizeRecoveryCode(raw);
  if (clean.length !== RECOVERY_CODE_LENGTH) return false;
  for (let i = 0; i < clean.length; i++) {
    if (!ALLOWED_SET.has(clean[i])) return false;
  }
  return true;
}

/**
 * Generates a 12-character CSPRNG recovery code using unbiased rejection sampling
 * over the 31-character alphabet (`limit = Math.floor(256 / 31) * 31 = 248`).
 */
export function generateRecoveryCodeFromBytes(randomBytes: Uint8Array): string {
  const len = RECOVERY_CODE_ALPHABET.length; // 31
  const maxUnbiased = Math.floor(256 / len) * len; // 248
  let out = '';
  for (let i = 0; i < randomBytes.length && out.length < RECOVERY_CODE_LENGTH; i++) {
    const b = randomBytes[i];
    if (b < maxUnbiased) {
      out += RECOVERY_CODE_ALPHABET[b % len];
    }
  }
  if (out.length < RECOVERY_CODE_LENGTH) {
    throw new Error('Insufficient unbiased random bytes for recovery code');
  }
  return formatRecoveryCode(out);
}
