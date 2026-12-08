import type { PrismaService } from '../prisma.service';

// Evidence retention. OFF unless EVIDENCE_RETENTION_DAYS is set to a whole number of days (1 or more).
// When on, evidence files older than that many days, and any file whose own retention date has passed, are deleted
// once an hour. Job records, logs and results are kept: only the stored files go.

export const RETENTION_INTERVAL_MS = 60 * 60 * 1000;

export function retentionDays(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env.EVIDENCE_RETENTION_DAYS;
  if (raw === undefined || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

export function retentionCutoff(days: number, now: Date = new Date()): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

export async function purgeExpiredEvidence(
  prisma: Pick<PrismaService, 'executionEvidence'>,
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
): Promise<number> {
  const days = retentionDays(env);
  const where = days === null
    ? { retentionUntil: { lt: now } }
    : { OR: [{ retentionUntil: { lt: now } }, { createdAt: { lt: retentionCutoff(days, now) } }] };
  const { count } = await prisma.executionEvidence.deleteMany({ where });
  return count;
}
