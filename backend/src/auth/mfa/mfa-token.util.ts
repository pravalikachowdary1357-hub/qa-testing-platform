import { createHmac, timingSafeEqual } from 'node:crypto';
import type { VaultKey } from '../../security/secret-crypto.util';

// Short-lived "password was correct, now enter your code" token. It is
// stateless (signed, not stored) and only proves step 1 of the login. It is
// NOT a session: it cannot be used for any other API call.
//
// Format: <payload b64url>.<signature b64url>. The payload holds the user id
// and an expiry. The signing key is derived from the vault keys, so no new
// secret has to be set up.

export const MFA_TOKEN_TTL_MS = 5 * 60 * 1000;

function derive(key: VaultKey): Buffer {
  return createHmac('sha256', key.key).update('testsphere-mfa-challenge-v1').digest();
}

function sign(payload: string, key: VaultKey): string {
  return createHmac('sha256', derive(key)).update(payload).digest('base64url');
}

export function signMfaToken(userId: string, keys: VaultKey[], nowMs: number = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, e: nowMs + MFA_TOKEN_TTL_MS })).toString('base64url');
  return `${payload}.${sign(payload, keys[0])}`;
}

/** The user id when the token is genuine and not expired, otherwise null. */
export function readMfaToken(token: string, keys: VaultKey[], nowMs: number = Date.now()): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  const given = Buffer.from(signature);
  const genuine = keys.some((key) => {
    const expected = Buffer.from(sign(payload, key));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
  if (!genuine) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: unknown; e?: unknown };
    if (typeof data.u !== 'string' || typeof data.e !== 'number' || data.e < nowMs) return null;
    return data.u;
  } catch {
    return null;
  }
}
