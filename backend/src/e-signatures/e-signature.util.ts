import { createHash } from 'node:crypto';

// What the signer says their signature means. Fixed list, saved with the
// signature and shown wherever the signature is displayed.
export const ESIGN_MEANINGS = ['APPROVED', 'REVIEWED', 'RESPONSIBLE'] as const;
export type ESignMeaning = (typeof ESIGN_MEANINGS)[number];

export const ESIGN_MEANING_LABELS: Record<ESignMeaning, string> = {
  APPROVED: 'I approve this record',
  REVIEWED: 'I have reviewed this record',
  RESPONSIBLE: 'I am responsible for this record',
};

/** JSON with object keys sorted at every level, so the same data always gives the same text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortValue((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Hash of the signed record's content (only the fields the signer approved). */
export function contentHash(content: Record<string, unknown>): string {
  return sha256(canonicalJson(content));
}

export interface SignatureHashInput {
  entityType: string;
  entityId: string;
  action: string;
  meaning: string;
  reason: string | null;
  signerUserId: string;
  signerName: string;
  signerEmail: string;
  signerRole: string;
  method: string;
  contentHash: string;
  signedAt: Date;
}

/** Binds who signed, what it means, when, and the content hash. */
export function signatureHash(input: SignatureHashInput): string {
  return sha256(
    canonicalJson({
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      meaning: input.meaning,
      reason: input.reason ?? null,
      signerUserId: input.signerUserId,
      signerName: input.signerName,
      signerEmail: input.signerEmail,
      signerRole: input.signerRole,
      method: input.method,
      contentHash: input.contentHash,
      signedAt: input.signedAt,
    }),
  );
}
