import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  formatRecoveryCode,
  formatRecoveryCodeInput,
  generateRecoveryCodeFromBytes,
  isValidRecoveryCodeFormat,
  normalizeRecoveryCode,
} from '../recoveryCodeUtils';
import { sanitizeAnalyticsEvent } from '../analyticsSanitizer';

describe('Recovery Code Helpers & Zero-PII Analytics', () => {
  it('uses a 31-character unambiguous uppercase alphabet with no 0, O, 1, I, or L', () => {
    assert.equal(RECOVERY_CODE_ALPHABET.length, 31);
    assert.equal(new Set(RECOVERY_CODE_ALPHABET.split('')).size, 31);
    for (const forbidden of ['0', 'O', '1', 'I', 'L']) {
      assert.equal(RECOVERY_CODE_ALPHABET.includes(forbidden), false);
    }
  });

  it('formats and validates 12-character XXXX-XXXX-XXXX codes cleanly across 200 samples', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateRecoveryCodeFromBytes(crypto.randomBytes(32));
      assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/);
      assert.equal(isValidRecoveryCodeFormat(code), true);
      assert.equal(isValidRecoveryCodeFormat(code.toLowerCase().replace(/-/g, ' ')), true);
      assert.equal(normalizeRecoveryCode(`  ${code.toLowerCase()}  `).length, RECOVERY_CODE_LENGTH);
      assert.equal(formatRecoveryCode(normalizeRecoveryCode(code)), code);
    }
  });

  it('rejects ambiguous characters, wrong lengths, and strips invalid input while typing', () => {
    assert.equal(isValidRecoveryCodeFormat('ABCD-EFGH-JKM0'), false);
    assert.equal(isValidRecoveryCodeFormat('ABCD-EFGH-JKMO'), false);
    assert.equal(isValidRecoveryCodeFormat('ABCD-EFGH-JKM1'), false);
    assert.equal(isValidRecoveryCodeFormat('ABCD-EFGH-JKMI'), false);
    assert.equal(isValidRecoveryCodeFormat('ABCD-EFGH-JKML'), false);
    assert.equal(isValidRecoveryCodeFormat('ABCD-EFGH-JKM'), false);
    assert.equal(formatRecoveryCodeInput('ab0c-d1ef-ghil-2345'), 'ABCD-EFGH-2345');
  });

  it('allowlists recovery analytics events with strictly zero properties (no code/PII)', () => {
    for (const name of [
      'recovery_code_created',
      'recovery_restore_success',
      'recovery_restore_fail',
    ]) {
      const sanitized = sanitizeAnalyticsEvent(name, {
        code: 'ABCD-EFGH-2345',
        email: 'nope@example.com',
      });
      assert.ok(sanitized);
      assert.equal(sanitized.name, name);
      assert.deepEqual(sanitized.props, {});
    }
  });
});
