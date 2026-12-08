import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// Credential vault encryption (TS-SEC-13).
//
// Secrets are encrypted with AES-256-GCM before they reach the database. The
// key never lives in the database or the frontend: it comes from the
// TESTSPHERE_VAULT_KEYS environment variable, a comma-separated list of
// "id:base64key" pairs where the FIRST entry encrypts new values and every
// entry can decrypt (so a key can be rotated without losing old secrets).
//
//   TESTSPHERE_VAULT_KEYS="k2:<base64 32 bytes>,k1:<base64 32 bytes>"
//
// Stored format (one string, safe to keep in a text column):
//   v1.<keyId>.<iv b64url>.<tag b64url>.<ciphertext b64url>
// The key id and a caller supplied context ("aad", for example the owning
// organisation and secret id) are bound into the authentication tag, so a
// ciphertext copied to another row or organisation fails to decrypt.

const VERSION = 'v1';
const IV_BYTES = 12;
const KEY_BYTES = 32;

export class VaultConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultConfigError';
  }
}

export class VaultDecryptError extends Error {
  constructor(message = 'The secret could not be decrypted.') {
    super(message);
    this.name = 'VaultDecryptError';
  }
}

export interface VaultKey {
  id: string;
  key: Buffer;
}

export function parseVaultKeys(raw: string | undefined): VaultKey[] {
  if (!raw || !raw.trim()) {
    throw new VaultConfigError(
      'Credential vault is not configured. Set TESTSPHERE_VAULT_KEYS to "id:base64key" (32-byte key).',
    );
  }
  const keys = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separator = entry.indexOf(':');
      const id = separator > 0 ? entry.slice(0, separator) : '';
      const key = Buffer.from(separator > 0 ? entry.slice(separator + 1) : '', 'base64');
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) {
        throw new VaultConfigError('Vault key ids must be 1 to 32 letters, digits, "_" or "-".');
      }
      if (key.length !== KEY_BYTES) {
        throw new VaultConfigError(`Vault key "${id}" must be exactly 32 bytes (base64 encoded).`);
      }
      return { id, key };
    });
  if (keys.length === 0) throw new VaultConfigError('Credential vault has no usable keys.');
  if (new Set(keys.map((k) => k.id)).size !== keys.length) {
    throw new VaultConfigError('Vault key ids must be unique.');
  }
  return keys;
}

export function generateVaultKey(): string {
  return randomBytes(KEY_BYTES).toString('base64');
}

function b64url(buffer: Buffer): string {
  return buffer.toString('base64url');
}

function aadBuffer(keyId: string, aad: string): Buffer {
  return Buffer.from(`${VERSION}|${keyId}|${aad}`, 'utf8');
}

export function encryptSecret(plaintext: string, keys: VaultKey[], aad = ''): string {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new VaultConfigError('A secret value is required.');
  }
  const active = keys[0];
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', active.key, iv);
  cipher.setAAD(aadBuffer(active.id, aad));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, active.id, b64url(iv), b64url(tag), b64url(ciphertext)].join('.');
}

export function decryptSecret(stored: string, keys: VaultKey[], aad = ''): string {
  const parts = stored.split('.');
  if (parts.length !== 5 || parts[0] !== VERSION) throw new VaultDecryptError('Unrecognised secret format.');
  const [, keyId, ivText, tagText, dataText] = parts;
  const key = keys.find((candidate) => candidate.id === keyId);
  if (!key) throw new VaultDecryptError(`Vault key "${keyId}" is not available.`);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key.key, Buffer.from(ivText, 'base64url'));
    decipher.setAAD(aadBuffer(keyId, aad));
    decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(dataText, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    throw new VaultDecryptError();
  }
}

/** Key id a stored value was encrypted with, or null when the format is wrong. */
export function secretKeyId(stored: string): string | null {
  const parts = stored.split('.');
  return parts.length === 5 && parts[0] === VERSION ? parts[1] : null;
}

/** Re-encrypts with the current first key (used by key rotation). */
export function rotateSecret(stored: string, keys: VaultKey[], aad = ''): string {
  return encryptSecret(decryptSecret(stored, keys, aad), keys, aad);
}

/** Short, non-reversible label for the UI and audit trail ("sha256:ab12cd34"). */
export function secretFingerprint(plaintext: string): string {
  return `sha256:${createHash('sha256').update(plaintext).digest('hex').slice(0, 8)}`;
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Masks secret-looking values in text before it is logged, stored as evidence
 * or returned to the browser: bearer tokens, basic auth, key=value secrets,
 * and any exact secret values the caller knows about.
 */
export function redactSecrets(text: string, knownSecrets: string[] = []): string {
  let out = text;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join('[REDACTED]');
  }
  out = out.replace(/(authorization["']?\s*[:=]\s*["']?)(bearer|basic|token)\s+[A-Za-z0-9._~+/=-]+/gi, '$1$2 [REDACTED]');
  out = out.replace(/\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]');
  out = out.replace(
    /((?:password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|token)["']?\s*[:=]\s*["']?)([^\s"',;&]+)/gi,
    '$1[REDACTED]',
  );
  out = out.replace(/(:\/\/[^/\s:@]+:)([^@\s/]+)(@)/g, '$1[REDACTED]$3');
  return out;
}
