import { createHash } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { assertSameOrganization } from '../common/organization-scope.util';

export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
export const MAX_EVIDENCE_PER_JOB = 50;
const KINDS = ['REQUEST_RESPONSE', 'LOG', 'SCREENSHOT', 'HAR', 'REPORT', 'OTHER'] as const;
export type EvidenceKindName = (typeof KINDS)[number];

// TS-EXE-05: evidence files. The default driver stores bytes in PostgreSQL
// (bytea) so evidence needs no extra infrastructure; the driver column and
// storageKey leave room for an S3-compatible driver later without a schema change.
@Injectable()
export class EvidenceService {
  constructor(private readonly prisma: PrismaService) {}

  async add(
    job: { id: string; organizationId: string | null },
    input: { kind?: string; fileName: string; contentType: string; content: Buffer },
  ) {
    if (input.content.length > MAX_EVIDENCE_BYTES) {
      throw new BadRequestException(`Evidence file is larger than ${MAX_EVIDENCE_BYTES / (1024 * 1024)} MB`);
    }
    const existing = await this.prisma.executionEvidence.count({ where: { jobId: job.id } });
    if (existing >= MAX_EVIDENCE_PER_JOB) throw new BadRequestException('Too many evidence files for this job');
    const kind = (KINDS as readonly string[]).includes(input.kind ?? '') ? (input.kind as EvidenceKindName) : 'OTHER';
    const fileName = input.fileName.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'evidence.bin';
    const sha256 = createHash('sha256').update(input.content).digest('hex');
    const retentionDays = Number(process.env.EVIDENCE_RETENTION_DAYS ?? 90);
    const row = await this.prisma.executionEvidence.create({
      data: {
        organizationId: job.organizationId,
        jobId: job.id,
        kind,
        fileName,
        contentType: input.contentType.slice(0, 100) || 'application/octet-stream',
        sizeBytes: input.content.length,
        sha256,
        storageDriver: 'database',
        storageKey: `${job.id}/${sha256.slice(0, 16)}-${fileName}`,
        content: new Uint8Array(input.content),
        retentionUntil:
          Number.isFinite(retentionDays) && retentionDays > 0
            ? new Date(Date.now() + retentionDays * 86_400_000)
            : null,
      },
      select: this.metaSelect,
    });
    return row;
  }

  list(jobId: string) {
    return this.prisma.executionEvidence.findMany({
      where: { jobId },
      orderBy: { createdAt: 'asc' },
      select: this.metaSelect,
    });
  }

  async read(evidenceId: string, actor: AuthenticatedUser) {
    const row = await this.prisma.executionEvidence.findUnique({ where: { id: evidenceId } });
    if (!row) throw new NotFoundException(`Evidence ${evidenceId} not found`);
    assertSameOrganization(actor.organizationId, row.organizationId, `Evidence ${evidenceId} not found`);
    if (!row.content) throw new NotFoundException('Evidence content is no longer available');
    return { meta: row, content: Buffer.from(row.content) };
  }

  /** Retention job: remove evidence past its retention date. Returns the number removed. */
  async purgeExpired(): Promise<number> {
    const result = await this.prisma.executionEvidence.deleteMany({
      where: { retentionUntil: { lt: new Date() } },
    });
    return result.count;
  }

  private readonly metaSelect = {
    id: true,
    jobId: true,
    kind: true,
    fileName: true,
    contentType: true,
    sizeBytes: true,
    sha256: true,
    createdAt: true,
  } as const;
}
