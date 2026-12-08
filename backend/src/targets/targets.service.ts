import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { resolveTxt } from 'node:dns/promises';
import { PrismaService } from '../prisma.service';
import { Prisma } from '../../generated/prisma/client.js';
import { TargetVerificationMethod, TestTargetStatus } from '../../generated/prisma/enums.js';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { assertSameOrganization } from '../common/organization-scope.util';
import { safeFetch } from '../common/safe-fetch.util';
import { CreateTestTargetDto } from './dto/create-test-target.dto';
import { UpdateTestTargetDto } from './dto/update-test-target.dto';
import { VerifyTestTargetDto } from './dto/verify-test-target.dto';
import {
  DEFAULT_VERIFICATION_TTL_DAYS,
  dnsRecordName,
  dnsRecordValue,
  generateVerificationToken,
  httpProofUrl,
  normalizeTargetHost,
} from './target-host.util';

const TARGET_INCLUDE = {
  environments: { select: { id: true, name: true } },
};

type TargetRow = {
  id: string;
  host: string;
  verificationMethod: TargetVerificationMethod;
  verificationToken: string;
  status: TestTargetStatus;
  organizationId: string;
  expiresAt: Date | null;
};

@Injectable()
export class TargetsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(actor: AuthenticatedUser) {
    const targets = await this.prisma.testTarget.findMany({
      where: actor.organizationId ? { organizationId: actor.organizationId } : {},
      include: TARGET_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return targets.map((target: TargetRow) => this.present(target));
  }

  async findOne(id: string, actor: AuthenticatedUser) {
    return this.present(await this.load(id, actor));
  }

  async create(dto: CreateTestTargetDto, actor: AuthenticatedUser) {
    if (!actor.organizationId) {
      throw new BadRequestException(
        'Your account is not assigned to an organisation. Ask an administrator to assign one before registering test targets.',
      );
    }
    const host = normalizeTargetHost(dto.host);
    if (!host) {
      throw new BadRequestException('Enter a host name such as app.example.com or *.example.com.');
    }
    try {
      const created = await this.prisma.testTarget.create({
        data: {
          organizationId: actor.organizationId,
          name: dto.name.trim(),
          host,
          verificationMethod: dto.verificationMethod ?? TargetVerificationMethod.DNS_TXT,
          verificationToken: generateVerificationToken(),
          notes: dto.notes,
          createdByUserId: actor.id,
        },
        include: TARGET_INCLUDE,
      });
      return this.present(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`"${host}" is already registered for your organisation.`);
      }
      throw error;
    }
  }

  async update(id: string, dto: UpdateTestTargetDto, actor: AuthenticatedUser) {
    const existing = await this.load(id, actor);
    const methodChanged = dto.verificationMethod && dto.verificationMethod !== existing.verificationMethod;
    const updated = await this.prisma.testTarget.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(methodChanged
          ? {
              verificationMethod: dto.verificationMethod,
              verificationToken: generateVerificationToken(),
              status: TestTargetStatus.PENDING,
              verifiedAt: null,
              verifiedByUserId: null,
              expiresAt: null,
              attestationNote: null,
            }
          : {}),
      },
      include: TARGET_INCLUDE,
    });
    return this.present(updated);
  }

  async remove(id: string, actor: AuthenticatedUser) {
    const existing = await this.load(id, actor);
    if (existing.environments.length > 0) {
      throw new ConflictException(
        `This target is used by ${existing.environments.length} environment(s). Unlink it from them before deleting.`,
      );
    }
    await this.prisma.testTarget.delete({ where: { id } });
  }

  // Checks the proof of ownership for the target's method. DNS and file
  // proofs can be checked by anyone allowed to edit targets; an attestation
  // (a person vouching for ownership) needs targets:manage.
  async verify(id: string, dto: VerifyTestTargetDto, actor: AuthenticatedUser) {
    const target = await this.load(id, actor);
    if (target.status === TestTargetStatus.SUSPENDED) {
      throw new BadRequestException('This target is suspended. Reinstate it before verifying.');
    }

    if (target.verificationMethod === TargetVerificationMethod.ATTESTATION) {
      if (!actor.permissions.includes('targets:manage')) {
        throw new ForbiddenException('Attesting ownership needs the permission: targets:manage.');
      }
      if (!dto.attestationNote) {
        throw new BadRequestException(
          'Describe who confirms ownership of this host and on what basis (at least 10 characters).',
        );
      }
    } else {
      const proof = await this.checkProof(target);
      if (!proof.ok) throw new BadRequestException(proof.message);
    }

    const ttlDays = Number(process.env.TARGET_VERIFICATION_TTL_DAYS) || DEFAULT_VERIFICATION_TTL_DAYS;
    const updated = await this.prisma.testTarget.update({
      where: { id },
      data: {
        status: TestTargetStatus.VERIFIED,
        verifiedAt: new Date(),
        verifiedByUserId: actor.id,
        expiresAt: new Date(Date.now() + ttlDays * 86_400_000),
        attestationNote:
          target.verificationMethod === TargetVerificationMethod.ATTESTATION ? dto.attestationNote : null,
      },
      include: TARGET_INCLUDE,
    });
    return this.present(updated);
  }

  async suspend(id: string, actor: AuthenticatedUser) {
    await this.load(id, actor);
    return this.present(
      await this.prisma.testTarget.update({
        where: { id },
        data: { status: TestTargetStatus.SUSPENDED },
        include: TARGET_INCLUDE,
      }),
    );
  }

  // Back to VERIFIED when the earlier verification is still valid, otherwise
  // back to PENDING so it has to be proved again.
  async reinstate(id: string, actor: AuthenticatedUser) {
    const existing = await this.load(id, actor);
    const stillValid = existing.verifiedAt && (!existing.expiresAt || existing.expiresAt.getTime() > Date.now());
    return this.present(
      await this.prisma.testTarget.update({
        where: { id },
        data: { status: stillValid ? TestTargetStatus.VERIFIED : TestTargetStatus.PENDING },
        include: TARGET_INCLUDE,
      }),
    );
  }

  private async checkProof(target: TargetRow): Promise<{ ok: boolean; message: string }> {
    if (target.verificationMethod === TargetVerificationMethod.DNS_TXT) {
      const name = dnsRecordName(target.host);
      const expected = dnsRecordValue(target.verificationToken);
      let records: string[][] = [];
      try {
        records = await resolveTxt(name);
      } catch {
        return { ok: false, message: `No TXT record was found at ${name}. Add it, wait for DNS to update, then verify again.` };
      }
      const found = records.some((chunks) => chunks.join('').trim() === expected);
      return found
        ? { ok: true, message: '' }
        : { ok: false, message: `A TXT record exists at ${name} but it does not contain ${expected}.` };
    }
    const url = httpProofUrl(target.host);
    try {
      const response = await safeFetch(url, { method: 'GET', signal: AbortSignal.timeout(10_000) }, 3);
      if (!response.ok) {
        return { ok: false, message: `${url} answered with status ${response.status}. Publish the token file and verify again.` };
      }
      const text = (await response.text()).slice(0, 512).trim();
      return text === target.verificationToken
        ? { ok: true, message: '' }
        : { ok: false, message: `${url} does not contain the verification token.` };
    } catch (error) {
      return { ok: false, message: `Could not read ${url}: ${error instanceof Error ? error.message : 'request failed'}` };
    }
  }

  private async load(id: string, actor: AuthenticatedUser) {
    const target = await this.prisma.testTarget.findUnique({ where: { id }, include: TARGET_INCLUDE });
    if (!target) throw new NotFoundException(`Test target ${id} not found`);
    assertSameOrganization(actor.organizationId, target.organizationId, `Test target ${id} not found`);
    return target;
  }

  private present<T extends TargetRow & { verificationMethod: TargetVerificationMethod }>(target: T) {
    const instructions =
      target.verificationMethod === TargetVerificationMethod.DNS_TXT
        ? {
            method: 'DNS_TXT',
            recordType: 'TXT',
            recordName: dnsRecordName(target.host),
            recordValue: dnsRecordValue(target.verificationToken),
          }
        : target.verificationMethod === TargetVerificationMethod.HTTP_FILE
          ? { method: 'HTTP_FILE', url: httpProofUrl(target.host), fileContent: target.verificationToken }
          : { method: 'ATTESTATION' };
    return { ...target, instructions };
  }
}
