import { randomBytes } from 'node:crypto';
import {
  base32Decode,
  base32Encode,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  looksLikeBackupCode,
  normalizeBackupCode,
  otpauthUrl,
  timeStep,
  totpCodeForStep,
  verifyTotp,
} from './totp.util';
import { MFA_TOKEN_TTL_MS, readMfaToken, signMfaToken } from './mfa-token.util';

// RFC 6238 test secret "12345678901234567890" in base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('totp.util', () => {
  it('base32 round-trips', () => {
    const bytes = randomBytes(20);
    expect(base32Decode(base32Encode(bytes)).equals(bytes)).toBe(true);
  });

  it('matches the RFC 6238 test vectors (last 6 digits)', () => {
    expect(totpCodeForStep(RFC_SECRET, timeStep(59_000))).toBe('287082');
    expect(totpCodeForStep(RFC_SECRET, timeStep(1_111_111_109_000))).toBe('081804');
    expect(totpCodeForStep(RFC_SECRET, timeStep(1_234_567_890_000))).toBe('005924');
  });

  it('accepts the current code and one step of clock drift, not more', () => {
    const t = 1_700_000_000_000;
    const step = timeStep(t);
    expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step), t)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step - 1), t)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step + 1), t)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step - 3), t)).toBeNull();
  });

  it('refuses a code from a step that was already used', () => {
    const t = 1_700_000_000_000;
    const step = timeStep(t);
    const code = totpCodeForStep(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, t, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, t, step - 1)).toBe(step);
  });

  it('rejects malformed codes', () => {
    expect(verifyTotp(RFC_SECRET, '12345')).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef')).toBeNull();
    expect(verifyTotp(RFC_SECRET, '')).toBeNull();
  });

  it('builds an otpauth link without exposing anything else', () => {
    const secret = generateTotpSecret();
    const url = otpauthUrl(secret, 'a@b.com');
    expect(url).toContain('otpauth://totp/TestSphere%3Aa%40b.com');
    expect(url).toContain(`secret=${secret}`);
  });

  it('makes distinct, well-formed backup codes that hash the same however typed', () => {
    const codes = generateBackupCodes(8);
    expect(new Set(codes).size).toBe(8);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
      expect(looksLikeBackupCode(code)).toBe(true);
      expect(hashBackupCode(code)).toBe(hashBackupCode(code.toLowerCase().replace('-', ' ')));
    }
    expect(normalizeBackupCode('ab cd-ef')).toBe('ABCDEF');
    expect(looksLikeBackupCode('123456')).toBe(false);
  });
});

describe('mfa-token.util', () => {
  const keys = [
    { id: 'k2', key: randomBytes(32) },
    { id: 'k1', key: randomBytes(32) },
  ];

  it('returns the user id for a fresh token', () => {
    const now = 1_700_000_000_000;
    expect(readMfaToken(signMfaToken('user-1', keys, now), keys, now + 1000)).toBe('user-1');
  });

  it('refuses an expired token', () => {
    const now = 1_700_000_000_000;
    expect(readMfaToken(signMfaToken('user-1', keys, now), keys, now + MFA_TOKEN_TTL_MS + 1)).toBeNull();
  });

  it('refuses a tampered token or one signed with another key', () => {
    const now = 1_700_000_000_000;
    const token = signMfaToken('user-1', keys, now);
    const [payload, signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'admin', e: now + 60_000 })).toString('base64url');
    expect(readMfaToken(`${forged}.${signature}`, keys, now)).toBeNull();
    expect(readMfaToken(`${payload}.x${signature}`, keys, now)).toBeNull();
    expect(readMfaToken(token, [{ id: 'z', key: randomBytes(32) }], now)).toBeNull();
    expect(readMfaToken('garbage', keys, now)).toBeNull();
  });

  it('still reads tokens after the vault key is rotated (old key kept)', () => {
    const now = 1_700_000_000_000;
    const token = signMfaToken('user-1', [keys[1]], now);
    expect(readMfaToken(token, keys, now)).toBe('user-1');
  });
});
