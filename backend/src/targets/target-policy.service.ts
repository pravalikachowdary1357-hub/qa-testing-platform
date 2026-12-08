import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { BlockedTargetError } from '../common/safe-fetch.util';
import { evaluateTargetPolicy, readPolicyMode, type PolicyDecision } from './target-host.util';

// TS-SEC-11: every outbound test request must go to a host that the caller's
// organisation has registered and verified. Rollout is controlled by
// TARGET_POLICY_MODE:
//   off      -> no check
//   report   -> (default) never blocks; records an audit entry for every
//               request that enforcement WOULD have blocked, so the owner can
//               see which existing runs are affected before switching on
//   enforce  -> unverified hosts are refused
@Injectable()
export class TargetPolicyService {
  private readonly logger = new Logger(TargetPolicyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  mode() {
    return readPolicyMode(process.env.TARGET_POLICY_MODE);
  }

  async decide(actor: AuthenticatedUser, url: URL): Promise<PolicyDecision> {
    const mode = this.mode();
    if (mode === 'off') {
      return { mode, allowed: true, wouldBlock: false, targetId: null, reason: null };
    }
    const targets = actor.organizationId
      ? await this.prisma.testTarget.findMany({
          where: { organizationId: actor.organizationId },
          select: { id: true, host: true, status: true, expiresAt: true },
        })
      : [];
    return evaluateTargetPolicy({
      mode,
      organizationId: actor.organizationId,
      urlHost: url.hostname,
      targets,
    });
  }

  /** Use as safeFetch's policyCheck so every redirect hop is checked too. */
  async assertAllowed(actor: AuthenticatedUser, url: URL): Promise<void> {
    const decision = await this.decide(actor, url);
    if (decision.wouldBlock && decision.mode === 'report') {
      await this.audit
        .record({
          actorUserId: actor.id,
          organizationId: actor.organizationId,
          action: 'target-policy-report',
          entityType: 'TestTarget',
          summary: `Would be blocked by target policy: ${url.hostname}`,
          metadata: { host: url.hostname, reason: decision.reason },
        })
        .catch((error: unknown) => this.logger.error(`Policy report write failed: ${String(error)}`));
    }
    if (!decision.allowed) throw new BlockedTargetError(decision.reason ?? 'This host is not a verified test target.');
  }
}
