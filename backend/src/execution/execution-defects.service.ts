import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DefectPriority, DefectSeverity } from '../../generated/prisma/enums.js';
import { PrismaService } from '../prisma.service';
import { DefectsService } from '../defects/defects.service';
import { ALL_DEFECT_STATUSES, DEFECT_STATUS_GROUP } from '../defects/defect-status';
import type { CreateDefectDto } from '../defects/dto/create-defect.dto';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { ExecutionService } from './execution.service';
import type { ExecutionJobRow } from './queue/job-queue';

/** Automatic defect reports are OFF unless both Workflow 2 and this switch are on. */
export function autoDefectsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WORKFLOW2_ENABLED === 'true' && env.AUTO_DEFECTS_FROM_EXECUTIONS === 'true';
}

export interface JobDefectResult {
  created: boolean;
  defectId: string;
  title: string;
}

const short = (text: string, max = 500) =>
  (text.length > max ? `${text.slice(0, max)}…` : text).replace(/postgres(ql)?:\/\/\S+/gi, '[connection]');

/** Origin and path only: query strings can carry tokens, so they are never copied into a defect. */
function safeTarget(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return '(see the saved test)';
  }
}

interface Described {
  title: string;
  target: string;
  environmentId?: string;
  releaseId?: string;
  expected: string;
  steps: string[];
  extra: string[];
}

// Turns a failed queued run (API, load or database test) into a Defect Report.
// Same titles as the existing "Create defects from failed tests" screen, so the
// same "an open defect already exists" rule stops duplicates. Secrets, request
// bodies, headers, SQL and connection strings are never copied.
@Injectable()
export class ExecutionDefectsService {
  private readonly logger = new Logger(ExecutionDefectsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly defects: DefectsService,
    private readonly executions: ExecutionService,
  ) {}

  /** A person clicked "Create defect report" on a failed run. */
  async createForUser(jobId: string, actor: AuthenticatedUser): Promise<JobDefectResult> {
    if (!actor.permissions.includes('executions:read')) {
      throw new ForbiddenException('Reading executions needs the executions:read permission');
    }
    const job = await this.executions.queue.getJob(jobId, actor.organizationId);
    if (!job) throw new NotFoundException(`Execution job ${jobId} not found`);
    return this.createFromJob(job, actor);
  }

  /** Automatic mode (off by default). Never throws: a failed defect must not break a job. */
  async createAutomatically(job: ExecutionJobRow): Promise<JobDefectResult | null> {
    if (!autoDefectsEnabled()) return null;
    try {
      const actor: AuthenticatedUser = {
        id: job.requestedByUserId ?? '',
        email: 'execution-center@testsphere.local',
        name: 'Execution Center',
        status: 'ACTIVE',
        roleId: '',
        roleName: 'System',
        permissions: [],
        emailNotificationsEnabled: false,
        organizationId: job.organizationId,
      };
      return await this.createFromJob(job, actor);
    } catch (error) {
      this.logger.warn(`Automatic defect for job ${job.id} was not created: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  async createFromJob(job: ExecutionJobRow, actor: AuthenticatedUser): Promise<JobDefectResult> {
    if (job.status !== 'FAILED' && job.status !== 'TIMED_OUT') {
      throw new BadRequestException('Only a failed or timed-out run can become a defect report.');
    }
    if (!job.productId || !job.sourceEntityId) {
      throw new BadRequestException('This run is not linked to a saved test.');
    }
    const info = await this.describe(job);
    if (!info) throw new NotFoundException('The test behind this run no longer exists.');

    const openStatuses = ALL_DEFECT_STATUSES.filter((s) => DEFECT_STATUS_GROUP[s] !== 'closed');
    const existing = await this.prisma.defect.findFirst({
      where: { productId: job.productId, title: info.title, status: { in: openStatuses } },
      select: { id: true },
    });
    if (existing) return { created: false, defectId: existing.id, title: info.title };

    const actual = short(job.errorMessage ?? 'The run failed.');
    const draft: CreateDefectDto = {
      productId: job.productId,
      environmentId: info.environmentId,
      releaseId: info.releaseId,
      title: info.title,
      description: [
        'Created from a failed queued run in the TestSphere Execution Center.',
        `Target: ${info.target}`,
        ...info.extra,
        `Run ID: ${job.id}`,
        `Attempts: ${job.attempts}/${job.maxAttempts}`,
        `Finished: ${(job.finishedAt ?? new Date()).toISOString()}`,
        'The run log and evidence stay in the Execution Center.',
      ].join('\n'),
      stepsToReproduce: [...info.steps, 'Open the run in the Execution Center to see its log and evidence.'].join('\n'),
      expectedResult: info.expected,
      actualResult: actual,
      severity: DefectSeverity.MAJOR,
      priority: DefectPriority.MEDIUM,
    };
    const defect = await this.defects.create(draft, actor);
    await this.executions.queue.appendSystemLog(job.id, 'INFO', `Defect report created (${defect.id})`);
    return { created: true, defectId: defect.id, title: info.title };
  }

  private async describe(job: ExecutionJobRow): Promise<Described | null> {
    const id = job.sourceEntityId as string;
    if (job.type === 'API_TEST') {
      const row = await this.prisma.apiTestRequest.findUnique({ where: { id }, include: { environment: { select: { name: true } } } });
      if (!row) return null;
      return {
        title: `API test failed: ${row.name}`,
        target: `${row.method} ${safeTarget(row.url)}`,
        environmentId: row.environmentId ?? undefined,
        releaseId: row.releaseId ?? undefined,
        expected: row.expectedStatus != null ? `Status is ${row.expectedStatus}` : 'A successful response that meets the saved checks',
        steps: [`1. Send a ${row.method} request to ${safeTarget(row.url)}.`, '2. Compare the response with the expected result.'],
        extra: [`Environment: ${row.environment?.name ?? 'None'}`],
      };
    }
    if (job.type === 'LOAD_TEST') {
      const row = await this.prisma.performanceTest.findUnique({ where: { id }, include: { environment: { select: { name: true } } } });
      if (!row) return null;
      const expected: string[] = [];
      if (row.thresholdResponseTimeMs != null) expected.push(`Response time at most ${row.thresholdResponseTimeMs} ms`);
      if (row.thresholdErrorRatePercent != null) expected.push(`Error rate at most ${row.thresholdErrorRatePercent}%`);
      if (row.thresholdThroughputRps != null) expected.push(`Throughput at least ${row.thresholdThroughputRps} requests/s`);
      if (expected.length === 0) expected.push('The run finishes without failing.');
      return {
        title: `Performance test failed: ${row.name}`,
        target: `${row.method} ${safeTarget(row.targetUrl)}`,
        environmentId: row.environmentId ?? undefined,
        releaseId: row.releaseId ?? undefined,
        expected: expected.join('\n'),
        steps: [`1. Run the performance test "${row.name}".`, `2. Use ${row.virtualUsers} virtual users for ${row.durationSeconds} seconds.`, '3. Compare the results with the thresholds.'],
        extra: [`Load: ${row.virtualUsers} virtual users, ${row.durationSeconds} s`, `Environment: ${row.environment?.name ?? 'None'}`],
      };
    }
    if (job.type === 'DATABASE_TEST') {
      const row = await this.prisma.databaseTest.findUnique({ where: { id } });
      if (!row) return null;
      return {
        title: `Database test failed: ${row.name}`,
        target: `Database check "${row.name}"`, // the SQL and connection are deliberately not copied
        environmentId: row.environmentId ?? undefined,
        releaseId: row.releaseId ?? undefined,
        expected: `Assertion ${row.assertionType.replace(/_/g, ' ').toLowerCase()}${row.expectedValue ? `: ${row.expectedValue}` : ''}`,
        steps: [`1. Open Database Testing and run "${row.name}".`, '2. Compare the result with the expected value.'],
        extra: [],
      };
    }
    return null;
  }
}
