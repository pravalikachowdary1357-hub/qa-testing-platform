import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { comparePassword } from '../auth/password.util';
import { MfaService } from '../auth/mfa/mfa.service';
import type { SignatureInputDto } from './dto/signature.dto';
import {
  ESIGN_MEANINGS,
  ESIGN_MEANING_LABELS,
  contentHash,
  signatureHash,
} from './e-signature.util';

// Electronic signatures.
//
// Nothing changes unless the backend switch ESIGN_ENABLED=true is set. With
// the switch off, approvals work exactly as before and no signature is asked
// for, so the feature can be removed in one step.
//
// Wrong passwords and codes return 403 (not 401): the frontend signs the user
// out on any 401, and a typo while signing must not end the session.

export const ESIGN_MAX_FAILURES = 5;
export const ESIGN_FAILURE_WINDOW_MS = 5 * 60 * 1000;

export interface VerifiedSigner {
  signerUserId: string;
  signerName: string;
  signerEmail: string;
  signerRole: string;
  method: 'PASSWORD' | 'PASSWORD_AND_CODE';
}

export interface SignatureTarget {
  organizationId: string | null;
  entityType: string;
  entityId: string;
  action: string;
  /** Only the fields the signer is approving. */
  content: Record<string, unknown>;
}

@Injectable()
export class ESignaturesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mfa: MfaService,
  ) {}

  featureEnabled(): boolean {
    return process.env.ESIGN_ENABLED === 'true';
  }

  async status(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, mfaSecret: true, mfaEnabledAt: true },
    });
    return {
      enabled: this.featureEnabled(),
      codeRequired: user ? this.mfa.isRequiredFor(user) : false,
      meanings: ESIGN_MEANINGS.map((value) => ({
        value,
        label: ESIGN_MEANING_LABELS[value],
      })),
    };
  }

  /**
   * Checks that the person signing is the signed-in user: password, plus a
   * two-step code when that user has MFA on and MFA_ENABLED=true.
   * Too many wrong tries in a few minutes blocks signing for a while.
   */
  async verifySigner(userId: string, input: SignatureInputDto | undefined): Promise<VerifiedSigner> {
    if (!input) {
      throw new BadRequestException('This action needs your electronic signature. Enter your password to sign.');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: { select: { name: true } } },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new ForbiddenException('This account cannot sign.');
    }

    const recentFailures = await this.prisma.auditLog.count({
      where: {
        actorUserId: userId,
        action: 'esign-failed',
        createdAt: { gte: new Date(Date.now() - ESIGN_FAILURE_WINDOW_MS) },
      },
    });
    if (recentFailures >= ESIGN_MAX_FAILURES) {
      throw new ForbiddenException('Too many wrong signing attempts. Try again in a few minutes.');
    }

    if (!(await comparePassword(input.password, user.passwordHash))) {
      await this.recordFailure(userId, 'wrong password');
      throw new ForbiddenException('Password is incorrect. The record was not signed.');
    }

    let method: VerifiedSigner['method'] = 'PASSWORD';
    if (this.mfa.isRequiredFor(user)) {
      if (!input.code?.trim()) {
        throw new BadRequestException('Enter the 6-digit code from your authenticator app (or a backup code).');
      }
      try {
        await this.mfa.checkCode(userId, input.code);
      } catch (error) {
        await this.recordFailure(userId, 'wrong two-step code');
        if (error instanceof UnauthorizedException) {
          throw new ForbiddenException('That code is not correct. The record was not signed.');
        }
        throw error;
      }
      method = 'PASSWORD_AND_CODE';
    }

    return {
      signerUserId: user.id,
      signerName: user.name,
      signerEmail: user.email,
      signerRole: user.role.name,
      method,
    };
  }

  /**
   * Prisma create call for the signature row. Returned (not awaited) so the
   * caller can put it in the same transaction as the record change.
   */
  buildCreate(target: SignatureTarget, signer: VerifiedSigner, input: SignatureInputDto) {
    const signedAt = new Date();
    const reason = input.reason?.trim() || null;
    const cHash = contentHash(target.content);
    const sHash = signatureHash({
      entityType: target.entityType,
      entityId: target.entityId,
      action: target.action,
      meaning: input.meaning,
      reason,
      ...signer,
      contentHash: cHash,
      signedAt,
    });
    return this.prisma.electronicSignature.create({
      data: {
        organizationId: target.organizationId,
        entityType: target.entityType,
        entityId: target.entityId,
        action: target.action,
        meaning: input.meaning,
        reason,
        signerUserId: signer.signerUserId,
        signerName: signer.signerName,
        signerEmail: signer.signerEmail,
        signerRole: signer.signerRole,
        method: signer.method,
        contentHash: cHash,
        signatureHash: sHash,
        signedAt,
      },
    });
  }

  /** Audit Log entry for a signature, for the same transaction. Never holds the password or code. */
  buildAudit(target: SignatureTarget, signer: VerifiedSigner, input: SignatureInputDto, label: string) {
    return this.prisma.auditLog.create({
      data: {
        actorUserId: signer.signerUserId,
        organizationId: target.organizationId,
        action: 'e-sign',
        entityType: target.entityType,
        entityId: target.entityId,
        summary: `Electronically signed ${label} (${input.meaning})`,
        metadata: JSON.stringify({
          action: target.action,
          meaning: input.meaning,
          method: signer.method,
        }),
      },
    });
  }

  /**
   * Signatures on one record, newest first, each with two checks:
   * recordUnchanged = the record's content still matches what was signed;
   * entryIntact = the saved signature row itself has not been altered.
   */
  async listFor(entityType: string, entityId: string, currentContent: Record<string, unknown>) {
    const rows = await this.prisma.electronicSignature.findMany({
      where: { entityType, entityId },
      orderBy: { signedAt: 'desc' },
    });
    const current = contentHash(currentContent);
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      meaning: row.meaning,
      meaningLabel: ESIGN_MEANING_LABELS[row.meaning as keyof typeof ESIGN_MEANING_LABELS] ?? row.meaning,
      reason: row.reason,
      signerName: row.signerName,
      signerEmail: row.signerEmail,
      signerRole: row.signerRole,
      method: row.method,
      signedAt: row.signedAt,
      recordUnchanged: row.contentHash === current,
      entryIntact:
        row.signatureHash ===
        signatureHash({
          entityType: row.entityType,
          entityId: row.entityId,
          action: row.action,
          meaning: row.meaning,
          reason: row.reason,
          signerUserId: row.signerUserId,
          signerName: row.signerName,
          signerEmail: row.signerEmail,
          signerRole: row.signerRole,
          method: row.method,
          contentHash: row.contentHash,
          signedAt: row.signedAt,
        }),
    }));
  }

  private async recordFailure(userId: string, why: string) {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorUserId: userId,
          action: 'esign-failed',
          entityType: 'ElectronicSignature',
          entityId: userId,
          summary: `Failed electronic signature (${why})`,
        },
      });
    } catch {
      // Best effort only.
    }
  }
}
