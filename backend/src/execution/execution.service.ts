import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { DatabaseRunStatus, PerformanceRunStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { TargetPolicyService } from '../targets/target-policy.service';
import { CredentialsService } from '../credentials/credentials.service';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { assertSameOrganization } from '../common/organization-scope.util';
import { BlockedTargetError } from '../common/safe-fetch.util';
import { applyAuth, buildEffectiveUrl } from '../api-testing/api-request.util';
import { PrismaSqlExecutor } from './prisma-sql.executor';
import {
  JobQueue,
  QueueLimitError,
  TERMINAL_STATUSES,
  type EnqueueLimits,
  type ExecutionJobRow,
  type ExecutionJobStatus,
  type ExecutionJobType,
} from './queue/job-queue';
import type { QueueApiTestDto } from './dto/queue-api-test.dto';
import type { QueueLoadTestDto } from './dto/queue-load-test.dto';
import type { QueueDatabaseTestDto } from './dto/queue-database-test.dto';
import type { QueueBrowserCheckDto } from './dto/queue-browser-check.dto';
import { clampMaxPages } from './executors/url-discovery.executor';
import { purgeExpiredEvidence, retentionDays, RETENTION_INTERVAL_MS } from './evidence-retention';

export const LEASE_MS = 30_000;
const SWEEP_INTERVAL_MS = 15_000;
const STATUSES: ExecutionJobStatus[] = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT'];

export function readExecutionLimits(env: NodeJS.ProcessEnv = process.env): EnqueueLimits {
  const num = (v: string | undefined, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  return {
    maxActivePerOrganization: num(env.EXECUTION_MAX_ACTIVE_PER_ORG, 50),
    maxActivePerType: num(env.EXECUTION_MAX_ACTIVE_PER_TYPE, 25),
  };
}

/** What a job looks like to the browser: the payload may hold ids only, never secrets. */
function present(job: ExecutionJobRow) {
  const { payload, ...rest } = job;
  return { ...rest, payload: { apiRequestId: payload.apiRequestId ?? null, performanceTestId: payload.performanceTestId ?? null, databaseTestId: payload.databaseTestId ?? null, credentialId: payload.credentialId ?? null } };
}

@Injectable()
export class ExecutionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExecutionService.name);
  readonly queue: JobQueue;
  private timer: NodeJS.Timeout | null = null;
  private retentionTimer: NodeJS.Timeout | null = null;
  private lastSweepAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    sql: PrismaSqlExecutor,
    private readonly policy: TargetPolicyService,
    private readonly credentials: CredentialsService,
    private readonly audit: AuditLogService,
  ) {
    this.queue = new JobQueue(sql);
  }

  /**
   * Recovery check driven by worker polling, for hosts (e.g. serverless) where a background timer
   * or frequent cron is not available. Runs at most once per minIntervalMs per process; never throws.
   */
  async sweepIfDue(minIntervalMs = SWEEP_INTERVAL_MS): Promise<void> {
    const now = Date.now();
    if (now - this.lastSweepAt < minIntervalMs) return;
    this.lastSweepAt = now;
    try {
      const r = await this.queue.sweep();
      if (r.requeued + r.failed + r.timedOut + r.cancelled > 0) this.logger.log(`Sweep: ${JSON.stringify(r)}`);
    } catch (e) {
      this.logger.error(`Sweep failed: ${String(e)}`);
    }
  }

  onModuleInit() {
    // The API process owns recovery of dead workers; the sweep is idempotent so
    // several API instances can run it at once. Disabled with EXECUTION_SWEEPER=off.
    if (process.env.EXECUTION_SWEEPER === 'off' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.queue.sweep().then(
        (r) => {
          if (r.requeued + r.failed + r.timedOut + r.cancelled > 0) this.logger.log(`Sweep: ${JSON.stringify(r)}`);
        },
        (e: unknown) => this.logger.error(`Sweep failed: ${String(e)}`),
      );
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();

    // Evidence retention: only when EVIDENCE_RETENTION_DAYS is set (default off), so nothing is ever deleted unasked.
    if (retentionDays() !== null) {
      const purge = () =>
        purgeExpiredEvidence(this.prisma).then(
          (n) => { if (n > 0) this.logger.log(`Evidence retention removed ${n} file(s)`); },
          (e: unknown) => this.logger.error(`Evidence retention failed: ${String(e)}`),
        );
      this.retentionTimer = setInterval(() => void purge(), RETENTION_INTERVAL_MS);
      this.retentionTimer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.retentionTimer) clearInterval(this.retentionTimer);
  }

  limits() {
    return readExecutionLimits();
  }

  /** Queue one saved API request. Reuses the existing API-test data and permissions. */
  async queueApiTest(dto: QueueApiTestDto, actor: AuthenticatedUser) {
    const request = await this.prisma.apiTestRequest.findUnique({
      where: { id: dto.apiRequestId },
      include: { environment: { select: { id: true, baseUrl: true, testTargetId: true } }, product: { select: { organizationId: true } } },
    });
    if (!request) throw new NotFoundException(`API test request ${dto.apiRequestId} not found`);
    assertSameOrganization(actor.organizationId, request.product.organizationId, `API test request ${dto.apiRequestId} not found`);

    // Validate the destination now so the tester gets the error immediately.
    const url = buildEffectiveUrl(
      request.url,
      request.environment?.baseUrl ?? null,
      (request.queryParams as Record<string, string> | null) ?? {},
    );
    try {
      await this.policy.assertAllowed(actor, new URL(url));
    } catch (error) {
      if (error instanceof BlockedTargetError) throw new BadRequestException(error.message);
      throw error;
    }
    if (dto.credentialId) {
      const header = await this.credentials.resolveHeader(dto.credentialId, request.product.organizationId);
      if (!header) throw new BadRequestException('The selected credential was not found for this organisation.');
    }

    try {
      const { job, created } = await this.queue.enqueue(
        {
          type: 'API_TEST',
          organizationId: request.product.organizationId,
          productId: request.productId,
          environmentId: request.environmentId,
          testTargetId: request.environment?.testTargetId ?? null,
          payload: { apiRequestId: request.id, credentialId: dto.credentialId ?? null },
          sourceEntityType: 'ApiTestRequest',
          sourceEntityId: request.id,
          idempotencyKey: dto.idempotencyKey ?? null,
          requestedByUserId: actor.id,
        },
        this.limits(),
      );
      if (created) await this.queue.appendSystemLog(job.id, 'INFO', `Queued by ${actor.email}`);
      return present(job);
    } catch (error) {
      if (error instanceof QueueLimitError) throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      throw error;
    }
  }

  /**
   * Queue one saved load test. Same data and rules as the inline Run button, but
   * the worker does the work. Needs executions:execute (route) AND
   * performance_testing:execute (checked here), so queueing is never a way
   * around the performance-testing permission.
   */
  async queueLoadTest(dto: QueueLoadTestDto, actor: AuthenticatedUser) {
    if (!actor.permissions.includes('performance_testing:execute')) {
      throw new ForbiddenException('Running a load test needs the performance_testing:execute permission');
    }
    const test = await this.prisma.performanceTest.findUnique({
      where: { id: dto.performanceTestId },
      include: { environment: { select: { id: true, baseUrl: true, testTargetId: true } }, product: { select: { organizationId: true } } },
    });
    if (!test) throw new NotFoundException(`Performance test ${dto.performanceTestId} not found`);
    assertSameOrganization(actor.organizationId, test.product.organizationId, `Performance test ${dto.performanceTestId} not found`);

    const url = buildEffectiveUrl(test.targetUrl, test.environment?.baseUrl ?? null, {});
    try {
      await this.policy.assertAllowed(actor, new URL(url));
    } catch (error) {
      if (error instanceof BlockedTargetError) throw new BadRequestException(error.message);
      throw error;
    }
    if (dto.credentialId) {
      const header = await this.credentials.resolveHeader(dto.credentialId, test.product.organizationId);
      if (!header) throw new BadRequestException('The selected credential was not found for this organisation.');
    }
    // One run at a time per test, like the inline runner.
    const active = await this.prisma.executionJob.findFirst({
      where: { sourceEntityType: 'PerformanceTest', sourceEntityId: test.id, status: { in: ['QUEUED', 'RUNNING'] } },
      select: { id: true },
    });
    if (active && !dto.idempotencyKey) throw new ConflictException('A run is already queued or running for this performance test.');

    try {
      const { job, created } = await this.queue.enqueue(
        {
          type: 'LOAD_TEST',
          organizationId: test.product.organizationId,
          productId: test.productId,
          environmentId: test.environmentId,
          testTargetId: test.environment?.testTargetId ?? null,
          payload: { performanceTestId: test.id, credentialId: dto.credentialId ?? null },
          sourceEntityType: 'PerformanceTest',
          sourceEntityId: test.id,
          idempotencyKey: dto.idempotencyKey ?? null,
          requestedByUserId: actor.id,
          // The test's own duration plus room to start, finish and report.
          timeoutMs: (test.durationSeconds + 90) * 1000,
        },
        this.limits(),
      );
      if (created) await this.queue.appendSystemLog(job.id, 'INFO', `Queued by ${actor.email}`);
      return present(job);
    } catch (error) {
      if (error instanceof QueueLimitError) throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      throw error;
    }
  }

  /**
   * Queue one saved database test. The worker runs it read-only against a connection
   * configured in the WORKER's environment; no connection string passes through here.
   * Needs executions:execute (route) AND database_testing:execute (checked here).
   */
  async queueDatabaseTest(dto: QueueDatabaseTestDto, actor: AuthenticatedUser) {
    if (!actor.permissions.includes('database_testing:execute')) {
      throw new ForbiddenException('Running a database test needs the database_testing:execute permission');
    }
    const test = await this.prisma.databaseTest.findUnique({
      where: { id: dto.databaseTestId },
      include: { environment: { select: { id: true, testTargetId: true } }, product: { select: { organizationId: true } } },
    });
    if (!test) throw new NotFoundException(`Database test ${dto.databaseTestId} not found`);
    assertSameOrganization(actor.organizationId, test.product.organizationId, `Database test ${dto.databaseTestId} not found`);
    const active = await this.prisma.executionJob.findFirst({
      where: { sourceEntityType: 'DatabaseTest', sourceEntityId: test.id, status: { in: ['QUEUED', 'RUNNING'] } },
      select: { id: true },
    });
    if (active && !dto.idempotencyKey) throw new ConflictException('A run is already queued or running for this database test.');

    try {
      const { job, created } = await this.queue.enqueue(
        {
          type: 'DATABASE_TEST',
          organizationId: test.product.organizationId,
          productId: test.productId,
          environmentId: test.environmentId,
          testTargetId: test.environment?.testTargetId ?? null,
          payload: { databaseTestId: test.id },
          sourceEntityType: 'DatabaseTest',
          sourceEntityId: test.id,
          idempotencyKey: dto.idempotencyKey ?? null,
          requestedByUserId: actor.id,
          timeoutMs: 60_000,
        },
        this.limits(),
      );
      if (created) await this.queue.appendSystemLog(job.id, 'INFO', `Queued by ${actor.email}`);
      return present(job);
    } catch (error) {
      if (error instanceof QueueLimitError) throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      throw error;
    }
  }

  /**
   * Queue one browser check (Playwright, run by a worker): open a page, check status / title / text, keep a
   * screenshot. Needs executions:execute (route) AND automation:execute (checked here). The page must pass the
   * same target policy as an API test; the worker re-checks every request the browser makes.
   */
  async queueBrowserCheck(dto: QueueBrowserCheckDto, actor: AuthenticatedUser) {
    if (!actor.permissions.includes('automation:execute')) {
      throw new ForbiddenException('Running a browser check needs the automation:execute permission');
    }
    const product = await this.prisma.product.findUnique({ where: { id: dto.productId }, select: { organizationId: true } });
    if (!product) throw new BadRequestException(`Product ${dto.productId} not found`);
    assertSameOrganization(actor.organizationId, product.organizationId, `Product ${dto.productId} not found`);

    if (dto.discover && dto.credentialId) {
      throw new BadRequestException('Page discovery never uses a stored login, so it only finds public pages. Remove the credential.');
    }
    let environmentTargetId: string | null = null;
    if (dto.environmentId) {
      const env = await this.prisma.environment.findUnique({ where: { id: dto.environmentId }, select: { productId: true, testTargetId: true } });
      if (!env || env.productId !== dto.productId) throw new BadRequestException('The environment does not belong to this product.');
      environmentTargetId = env.testTargetId ?? null;
    }
    let pageUrl: URL;
    try {
      pageUrl = new URL(dto.url);
    } catch {
      throw new BadRequestException('Enter a full page address starting with http:// or https://');
    }
    try {
      await this.policy.assertAllowed(actor, pageUrl);
    } catch (error) {
      if (error instanceof BlockedTargetError) throw new BadRequestException(error.message);
      throw error;
    }
    if (dto.credentialId) {
      const header = await this.credentials.resolveHeader(dto.credentialId, product.organizationId);
      if (!header) throw new BadRequestException('The selected credential was not found for this organisation.');
    }
    try {
      const { job, created } = await this.queue.enqueue(
        {
          type: 'BROWSER_TEST',
          organizationId: product.organizationId,
          productId: dto.productId,
          environmentId: dto.environmentId ?? null,
          testTargetId: environmentTargetId,
          payload: dto.discover
            ? { url: dto.url, mode: 'DISCOVER', maxPages: clampMaxPages(dto.maxPages) }
            : {
                url: dto.url,
                expectedTitleContains: dto.expectedTitleContains ?? null,
                expectedText: dto.expectedText ?? null,
                expectedStatus: dto.expectedStatus ?? null,
                credentialId: dto.credentialId ?? null,
              },
          sourceEntityType: null,
          sourceEntityId: null,
          idempotencyKey: dto.idempotencyKey ?? null,
          requestedByUserId: actor.id,
          // Discovery opens up to maxPages pages, so it is given time for each.
          timeoutMs: dto.discover ? (clampMaxPages(dto.maxPages) * 20 + 60) * 1000 : 90_000,
        },
        this.limits(),
      );
      if (created) await this.queue.appendSystemLog(job.id, 'INFO', `Queued by ${actor.email}`);
      return present(job);
    } catch (error) {
      if (error instanceof QueueLimitError) throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      throw error;
    }
  }

  async list(
    actor: AuthenticatedUser,
    filter: { status?: string; type?: string; productId?: string; limit?: number },
  ) {
    const status = STATUSES.find((s) => s === filter.status);
    const jobs = await this.prisma.executionJob.findMany({
      where: {
        ...(actor.organizationId ? { organizationId: actor.organizationId } : {}),
        ...(status ? { status } : {}),
        ...(filter.type ? { type: filter.type as ExecutionJobType } : {}),
        ...(filter.productId ? { productId: filter.productId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(filter.limit ?? 50, 1), 200),
      select: {
        id: true, type: true, status: true, productId: true, environmentId: true, testTargetId: true,
        attempts: true, maxAttempts: true, errorMessage: true, sourceEntityType: true, sourceEntityId: true,
        retryOfJobId: true, requestedByUserId: true, createdAt: true, startedAt: true, finishedAt: true,
        cancelRequestedAt: true,
      },
    });
    return jobs;
  }

  async get(id: string, actor: AuthenticatedUser) {
    const job = await this.queue.getJob(id, actor.organizationId);
    if (!job) throw new NotFoundException(`Execution job ${id} not found`);
    return present(job);
  }

  async logs(id: string, actor: AuthenticatedUser, after?: string) {
    await this.get(id, actor);
    const afterDate = after ? new Date(after) : null;
    if (afterDate && Number.isNaN(afterDate.getTime())) throw new BadRequestException('"after" must be an ISO date');
    return this.queue.listLogs(id, { after: afterDate });
  }

  async cancel(id: string, actor: AuthenticatedUser) {
    const { job, outcome } = await this.queue.requestCancel(id, actor.id, actor.organizationId);
    if (!job) throw new NotFoundException(`Execution job ${id} not found`);
    if (outcome === 'noop') throw new ConflictException(`Job is already ${job.status.toLowerCase()}`);
    await this.queue.appendSystemLog(id, 'WARN', `Cancel requested by ${actor.email}`);
    await this.audit.record({
      actorUserId: actor.id, organizationId: actor.organizationId, action: 'execution-cancel',
      entityType: 'ExecutionJob', entityId: id, summary: `Cancelled execution job (${outcome})`,
    });
    return { ...present(job), outcome };
  }

  async retry(id: string, actor: AuthenticatedUser) {
    try {
      const job = await this.queue.retry(id, actor.id, actor.organizationId, this.limits());
      if (!job) {
        const existing = await this.queue.getJob(id, actor.organizationId);
        if (!existing) throw new NotFoundException(`Execution job ${id} not found`);
        throw new ConflictException('Only failed, timed-out or cancelled jobs can be retried');
      }
      await this.queue.appendSystemLog(job.id, 'INFO', `Retry of ${id} requested by ${actor.email}`);
      return present(job);
    } catch (error) {
      if (error instanceof QueueLimitError) throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      throw error;
    }
  }

  isTerminal(status: ExecutionJobStatus) {
    return TERMINAL_STATUSES.includes(status);
  }

  // ---------- gateway side (used by WorkerGatewayController) ----------

  /**
   * Build what a worker needs to run a claimed job. Secrets (saved auth,
   * vault header) are resolved here at claim time and travel only over the
   * authenticated worker channel; they are never stored in the job row.
   */
  async buildApiTestSpec(job: ExecutionJobRow) {
    const apiRequestId = String(job.payload.apiRequestId ?? '');
    const request = await this.prisma.apiTestRequest.findUnique({
      where: { id: apiRequestId },
      include: { environment: { select: { baseUrl: true } } },
    });
    if (!request) return { error: `API test request ${apiRequestId} no longer exists` };
    const headers: Record<string, string> = { ...((request.headers as Record<string, string> | null) ?? {}) };
    applyAuth(headers, request.authType, request.authConfig as Record<string, string> | null);
    if (typeof job.payload.credentialId === 'string') {
      const header = await this.credentials.resolveHeader(job.payload.credentialId, job.organizationId);
      if (!header) return { error: 'The stored credential for this job is no longer available' };
      headers[header.name] = header.value;
    }
    const url = buildEffectiveUrl(
      request.url, request.environment?.baseUrl ?? null,
      (request.queryParams as Record<string, string> | null) ?? {},
    );
    const includeBody = request.method !== 'GET' && request.method !== 'DELETE';
    const targets = job.organizationId
      ? await this.prisma.testTarget.findMany({
          where: { organizationId: job.organizationId },
          select: { id: true, host: true, status: true, expiresAt: true },
        })
      : [];
    return {
      spec: {
        method: request.method, url, headers, body: includeBody ? request.body : null,
        expectedStatus: request.expectedStatus, assertions: request.assertions,
      },
      policy: { mode: this.policy.mode(), organizationId: job.organizationId, targets },
    };
  }

  /** What a worker needs to run a claimed LOAD_TEST job (secrets resolved here, never stored in the job). */
  async buildLoadTestSpec(job: ExecutionJobRow) {
    const performanceTestId = String(job.payload.performanceTestId ?? '');
    const test = await this.prisma.performanceTest.findUnique({
      where: { id: performanceTestId },
      include: { environment: { select: { baseUrl: true } } },
    });
    if (!test) return { error: `Performance test ${performanceTestId} no longer exists` };
    const headers: Record<string, string> = { ...((test.headers as Record<string, string> | null) ?? {}) };
    if (typeof job.payload.credentialId === 'string') {
      const header = await this.credentials.resolveHeader(job.payload.credentialId, job.organizationId);
      if (!header) return { error: 'The stored credential for this job is no longer available' };
      headers[header.name] = header.value;
    }
    const url = buildEffectiveUrl(test.targetUrl, test.environment?.baseUrl ?? null, {});
    const includeBody = test.method !== 'GET' && test.method !== 'DELETE';
    const targets = job.organizationId
      ? await this.prisma.testTarget.findMany({
          where: { organizationId: job.organizationId },
          select: { id: true, host: true, status: true, expiresAt: true },
        })
      : [];
    return {
      spec: {
        method: test.method, url, headers, body: includeBody ? test.body : null,
        virtualUsers: test.virtualUsers, rampUpSeconds: test.rampUpSeconds, durationSeconds: test.durationSeconds,
        iterations: test.iterations,
        thresholdResponseTimeMs: test.thresholdResponseTimeMs,
        thresholdErrorRatePercent: test.thresholdErrorRatePercent,
        thresholdThroughputRps: test.thresholdThroughputRps,
      },
      policy: { mode: this.policy.mode(), organizationId: job.organizationId, targets },
    };
  }

  /** What a worker needs to run a claimed BROWSER_TEST job (credential header resolved here, never stored in the job). */
  async buildBrowserCheckSpec(job: ExecutionJobRow) {
    const p = job.payload;
    const headers: Record<string, string> = {};
    const discover = p.mode === 'DISCOVER';
    // Discovery never carries a login, whatever the payload says.
    if (!discover && typeof p.credentialId === 'string') {
      const header = await this.credentials.resolveHeader(p.credentialId, job.organizationId);
      if (!header) return { error: 'The stored credential for this job is no longer available' };
      headers[header.name] = header.value;
    }
    const targets = job.organizationId
      ? await this.prisma.testTarget.findMany({
          where: { organizationId: job.organizationId },
          select: { id: true, host: true, status: true, expiresAt: true },
        })
      : [];
    return {
      spec: {
        url: String(p.url ?? ''),
        expectedTitleContains: typeof p.expectedTitleContains === 'string' ? p.expectedTitleContains : null,
        expectedText: typeof p.expectedText === 'string' ? p.expectedText : null,
        expectedStatus: typeof p.expectedStatus === 'number' ? p.expectedStatus : null,
        headers,
        mode: discover ? 'DISCOVER' : 'CHECK',
        maxPages: discover ? clampMaxPages(p.maxPages) : undefined,
      },
      policy: { mode: this.policy.mode(), organizationId: job.organizationId, targets },
    };
  }

  /** What a worker needs to run a claimed DATABASE_TEST job. No connection string: the worker owns those. */
  async buildDatabaseTestSpec(job: ExecutionJobRow) {
    const databaseTestId = String(job.payload.databaseTestId ?? '');
    const test = await this.prisma.databaseTest.findUnique({ where: { id: databaseTestId } });
    if (!test) return { error: `Database test ${databaseTestId} no longer exists` };
    return {
      spec: {
        connectionKey: test.connectionKey, query: test.query,
        assertionType: test.assertionType, expectedValue: test.expectedValue,
      },
      policy: undefined,
    };
  }

  /** Store the result of a finished DATABASE_TEST in the existing database test run history. */
  async recordDatabaseTestResult(job: ExecutionJobRow, result: Record<string, unknown>) {
    const databaseTestId = String(job.payload.databaseTestId ?? '');
    const status =
      result.status === 'PASSED' ? DatabaseRunStatus.PASSED
        : result.status === 'FAILED' ? DatabaseRunStatus.FAILED
          : DatabaseRunStatus.ERROR;
    const message = typeof result.message === 'string' ? result.message.slice(0, 1000) : null;
    const startedAt = job.startedAt ?? new Date();
    const finishedAt = new Date();
    try {
      const run = await this.prisma.databaseTestRun.create({
        data: {
          databaseTestId, status, startedAt, finishedAt, durationMs: finishedAt.getTime() - startedAt.getTime(),
          rowCount: typeof result.rowCount === 'number' ? Math.round(result.rowCount) : null, message,
        },
        select: { id: true },
      });
      await this.prisma.databaseTest.update({ where: { id: databaseTestId }, data: { lastRunStatus: status, lastRunAt: finishedAt, lastRunMessage: message } });
      return run.id;
    } catch (error) {
      // The test may have been deleted while the job ran; the job result is still kept.
      this.logger.warn(`Could not save database test result for ${databaseTestId}: ${String(error)}`);
      return null;
    }
  }

  /** Store the final result of a LOAD_TEST in the existing performance run history. */
  async recordLoadTestResult(job: ExecutionJobRow, result: Record<string, unknown>) {
    const performanceTestId = String(job.payload.performanceTestId ?? '');
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const whole = (v: unknown) => (num(v) === null ? null : Math.round(v as number));
    const status =
      result.status === 'PASSED' ? PerformanceRunStatus.PASSED
        : result.status === 'STOPPED' ? PerformanceRunStatus.STOPPED
          : PerformanceRunStatus.FAILED;
    const startedAt = job.startedAt ?? new Date();
    try {
      const run = await this.prisma.performanceTestRun.create({
        data: {
          performanceTestId, status, startedAt, finishedAt: new Date(),
          totalRequests: whole(result.totalRequests), failedRequests: whole(result.failedRequests),
          avgResponseTimeMs: num(result.avgResponseTimeMs), minResponseTimeMs: num(result.minResponseTimeMs),
          maxResponseTimeMs: num(result.maxResponseTimeMs), p95ResponseTimeMs: num(result.p95ResponseTimeMs),
          throughputRps: num(result.throughputRps), errorRatePercent: num(result.errorRatePercent),
          thresholdsPassed: typeof result.thresholdsPassed === 'boolean' ? result.thresholdsPassed : null,
          errorMessage: typeof result.errorMessage === 'string' ? result.errorMessage : null,
          executionJobId: job.id,
        },
        select: { id: true },
      });
      await this.prisma.performanceTest.update({ where: { id: performanceTestId }, data: { lastRunStatus: status, lastRunAt: startedAt } });
      return run.id;
    } catch (error) {
      // The test may have been deleted while the job ran; the job result is still kept.
      this.logger.warn(`Could not save load test result for ${performanceTestId}: ${String(error)}`);
      return null;
    }
  }

  /** Store the result of a finished API_TEST in the existing run history. */
  async recordApiTestResult(job: ExecutionJobRow, result: Record<string, unknown>) {
    const apiRequestId = String(job.payload.apiRequestId ?? '');
    const execution = await this.prisma.apiTestExecution.create({
      data: {
        apiRequestId,
        statusCode: typeof result.statusCode === 'number' ? result.statusCode : null,
        responseTimeMs: typeof result.responseTimeMs === 'number' ? result.responseTimeMs : null,
        responseHeaders: (result.responseHeaders as Prisma.InputJsonValue | null) ?? Prisma.DbNull,
        responseBody: typeof result.responseBody === 'string' ? result.responseBody : null,
        passed: typeof result.passed === 'boolean' ? result.passed : null,
        assertionResults: (result.assertionResults as Prisma.InputJsonValue | null) ?? Prisma.DbNull,
        errorMessage: typeof result.errorMessage === 'string' ? result.errorMessage : null,
      },
      select: { id: true },
    });
    return execution.id;
  }
}
