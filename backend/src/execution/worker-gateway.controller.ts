import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ExecutionService, LEASE_MS } from './execution.service';
import { EvidenceService } from './evidence.service';
import { ExecutionDefectsService } from './execution-defects.service';
import { WorkerTokenGuard } from './worker-token.guard';
import { WorkerClaimDto, WorkerCompleteDto, WorkerEvidenceDto, WorkerLeaseDto, WorkerLogDto } from './dto/worker.dto';
import type { ExecutionJobType } from './queue/job-queue';

// The only door workers use. Every call is bound to the worker that holds the
// job's lease (claimed_by), so a stale or foreign worker cannot touch a job.
@Controller('worker')
@UseGuards(WorkerTokenGuard)
export class WorkerGatewayController {
  constructor(
    private readonly executions: ExecutionService,
    private readonly evidence: EvidenceService,
    private readonly executionDefects: ExecutionDefectsService,
  ) {}

  @Post('claim')
  @HttpCode(200)
  async claim(@Body() dto: WorkerClaimDto) {
    await this.executions.sweepIfDue();
    const job = await this.executions.queue.claim(dto.workerId, dto.types as ExecutionJobType[], LEASE_MS);
    if (!job) return { job: null };
    await this.executions.queue.appendSystemLog(job.id, 'INFO', `Claimed by ${dto.workerId} (attempt ${job.attempts}/${job.maxAttempts})`);
    if (job.type !== 'API_TEST' && job.type !== 'LOAD_TEST' && job.type !== 'DATABASE_TEST' && job.type !== 'BROWSER_TEST') {
      await this.executions.queue.complete(job.id, dto.workerId, {
        status: 'FAILED', errorMessage: `Job type ${job.type} is not supported yet`, retryable: false,
      });
      return { job: null };
    }
    const prepared = job.type === 'LOAD_TEST'
      ? await this.executions.buildLoadTestSpec(job)
      : job.type === 'DATABASE_TEST'
        ? await this.executions.buildDatabaseTestSpec(job)
        : job.type === 'BROWSER_TEST'
          ? await this.executions.buildBrowserCheckSpec(job)
          : await this.executions.buildApiTestSpec(job);
    if ('error' in prepared) {
      await this.executions.queue.complete(job.id, dto.workerId, { status: 'FAILED', errorMessage: prepared.error, retryable: false });
      return { job: null };
    }
    return {
      job: { id: job.id, type: job.type, timeoutMs: job.timeoutMs, attempts: job.attempts, leaseMs: LEASE_MS },
      spec: prepared.spec,
      policy: prepared.policy,
    };
  }

  @Post('jobs/:id/heartbeat')
  @HttpCode(200)
  heartbeat(@Param('id') id: string, @Body() dto: WorkerLeaseDto) {
    return this.executions.queue.heartbeat(id, dto.workerId, dto.leaseMs ?? LEASE_MS);
  }

  @Post('jobs/:id/logs')
  @HttpCode(200)
  async log(@Param('id') id: string, @Body() dto: WorkerLogDto) {
    return { accepted: await this.executions.queue.appendLog(id, dto.workerId, dto.level, dto.message) };
  }

  @Post('jobs/:id/evidence')
  @HttpCode(200)
  async addEvidence(@Param('id') id: string, @Body() dto: WorkerEvidenceDto) {
    const job = await this.executions.queue.getJob(id);
    if (!job || job.claimedBy !== dto.workerId || job.status !== 'RUNNING') return { accepted: false };
    const saved = await this.evidence.add(job, {
      kind: dto.kind, fileName: dto.fileName, contentType: dto.contentType,
      content: Buffer.from(dto.contentBase64, 'base64'),
    });
    return { accepted: true, evidenceId: saved.id };
  }

  @Post('jobs/:id/complete')
  @HttpCode(200)
  async complete(@Param('id') id: string, @Body() dto: WorkerCompleteDto) {
    const before = await this.executions.queue.getJob(id);
    const job = await this.executions.queue.complete(id, dto.workerId, {
      status: dto.status, result: dto.result ?? null, errorMessage: dto.errorMessage ?? null, retryable: dto.retryable,
    });
    if (!job) return { accepted: false };
    // Only a final outcome becomes a row in the normal API run history, so
    // retries do not create duplicates. Existing reports read that history.
    if (job.type === 'API_TEST' && ['SUCCEEDED', 'FAILED'].includes(job.status) && dto.result && before) {
      const executionId = await this.executions.recordApiTestResult(job, dto.result);
      await this.executions.queue.appendSystemLog(job.id, 'INFO', `Result saved to API test history (${executionId})`);
    }
    // A load test also records a run (final outcome, or the partial metrics of a cancelled run).
    if (job.type === 'LOAD_TEST' && ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(job.status) && dto.result && before) {
      const runId = await this.executions.recordLoadTestResult(job, dto.result);
      if (runId) await this.executions.queue.appendSystemLog(job.id, 'INFO', `Result saved to performance test history (${runId})`);
    }
    // A database test records its outcome in the database test run history.
    if (job.type === 'DATABASE_TEST' && ['SUCCEEDED', 'FAILED'].includes(job.status) && dto.result && before) {
      const runId = await this.executions.recordDatabaseTestResult(job, dto.result);
      if (runId) await this.executions.queue.appendSystemLog(job.id, 'INFO', `Result saved to database test history (${runId})`);
    }
    await this.executions.queue.appendSystemLog(job.id, job.status === 'SUCCEEDED' ? 'INFO' : 'WARN', `Job ${job.status.toLowerCase()}`);
    // Optional (off by default): a run that ended FAILED or TIMED_OUT files a Defect Report by itself.
    if (['FAILED', 'TIMED_OUT'].includes(job.status)) {
      const auto = await this.executionDefects.createAutomatically(job);
      if (auto?.created) await this.executions.queue.appendSystemLog(job.id, 'INFO', `Defect report created automatically (${auto.defectId})`);
    }
    return { accepted: true, status: job.status };
  }
}
