import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { DefectPriority, DefectSeverity } from '../../generated/prisma/enums.js';
import { DefectsService } from './defects.service';
import { ALL_DEFECT_STATUSES, DEFECT_STATUS_GROUP } from './defect-status';
import { CreateDefectDto } from './dto/create-defect.dto';
import type {
  CreateDefectsFromFailedTestsDto,
  FailedTestSource,
} from './dto/failed-tests.dto';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { assertSameOrganization } from '../common/organization-scope.util';
import type { AssertionResult } from '../api-testing/api-assertions.util';

const MAX_CANDIDATES = 200;

interface Candidate {
  key: string;
  source: FailedTestSource;
  sourceId: string;
  title: string;
  detail: string;
  severity: DefectSeverity;
  occurredAt: Date;
  alreadyOpen: boolean;
  draft: CreateDefectDto;
}

const short = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max)}…` : text);

// Finds failed tests of every kind for a product and files defects for them.
// Secrets (passwords, tokens, headers, request bodies, evidence) are never
// copied into a defect.
@Injectable()
export class FailedTestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly defects: DefectsService,
  ) {}

  async list(productId: string, actor: AuthenticatedUser) {
    const candidates = await this.collect(productId, actor);
    return candidates.map((c) => ({
      key: c.key,
      source: c.source,
      sourceId: c.sourceId,
      title: c.title,
      detail: c.detail,
      severity: c.severity,
      occurredAt: c.occurredAt,
      alreadyOpen: c.alreadyOpen,
    }));
  }

  async createFromSelection(dto: CreateDefectsFromFailedTestsDto, actor: AuthenticatedUser) {
    // Recomputed on the server, so nothing the browser sends is trusted.
    const candidates = await this.collect(dto.productId, actor);
    const byKey = new Map(candidates.map((c) => [c.key, c]));
    const openTitles = new Set(candidates.filter((c) => c.alreadyOpen).map((c) => c.title));

    const created: { key: string; defectId: string; title: string }[] = [];
    const skipped: { key: string; title: string | null; reason: string }[] = [];
    const seen = new Set<string>();

    for (const item of dto.items) {
      const key = `${item.source}:${item.sourceId}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const candidate = byKey.get(key);
      if (!candidate) {
        skipped.push({ key, title: null, reason: 'No longer failing, or you cannot see it' });
        continue;
      }
      if (openTitles.has(candidate.title)) {
        skipped.push({
          key,
          title: candidate.title,
          reason: 'An open defect already exists',
        });
        continue;
      }
      try {
        const defect = await this.defects.create(candidate.draft, actor);
        openTitles.add(candidate.title);
        created.push({ key, defectId: defect.id, title: candidate.title });
      } catch (error) {
        skipped.push({
          key,
          title: candidate.title,
          reason: error instanceof Error ? error.message : 'Could not create the defect',
        });
      }
    }

    return {
      createdCount: created.length,
      skippedCount: skipped.length,
      created,
      skipped,
    };
  }

  private async collect(productId: string, actor: AuthenticatedUser): Promise<Candidate[]> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { organizationId: true },
    });
    if (!product) throw new BadRequestException(`Product ${productId} not found`);
    assertSameOrganization(actor.organizationId, product.organizationId, `Product ${productId} not found`);

    const can = (module: string) => actor.permissions.includes(`${module}:read`);
    const all: Candidate[] = [];
    if (can('test_executions')) all.push(...(await this.fromTestExecutions(productId)));
    if (can('automation')) all.push(...(await this.fromAutomation(productId)));
    if (can('performance_testing')) all.push(...(await this.fromPerformance(productId)));
    if (can('security_testing')) all.push(...(await this.fromSecurity(productId)));
    if (can('api_testing')) all.push(...(await this.fromApi(productId)));
    if (can('database_testing')) all.push(...(await this.fromDatabase(productId)));

    const openStatuses = ALL_DEFECT_STATUSES.filter(
      (status) => DEFECT_STATUS_GROUP[status] !== 'closed',
    );
    const openDefects = await this.prisma.defect.findMany({
      where: { productId, status: { in: openStatuses } },
      select: { title: true },
    });
    const openTitles = new Set(openDefects.map((d) => d.title));
    all.forEach((c) => {
      c.alreadyOpen = openTitles.has(c.title);
    });

    return all
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
      .slice(0, MAX_CANDIDATES);
  }

  // Manual tests: the latest result of each test case in each environment,
  // kept only when that latest result is a failure.
  private async fromTestExecutions(productId: string): Promise<Candidate[]> {
    const rows = await this.prisma.testExecution.findMany({
      where: { testCase: { testScenario: { productId } } },
      include: {
        testCase: { select: { id: true, title: true, expectedResult: true } },
        environment: { select: { id: true, name: true } },
      },
      orderBy: { executedAt: 'desc' },
      take: 600,
    });
    const seen = new Set<string>();
    const out: Candidate[] = [];
    for (const row of rows) {
      const latestKey = `${row.testCaseId}:${row.environmentId}`;
      if (seen.has(latestKey)) continue;
      seen.add(latestKey);
      if (row.status !== 'FAIL') continue;

      const title = `Test failed: ${row.testCase.title}`;
      const actual = row.actualResult || row.notes || 'The test was recorded as failed.';
      out.push({
        key: `TEST_EXECUTION:${row.id}`,
        source: 'TEST_EXECUTION',
        sourceId: row.id,
        title,
        detail: short(actual),
        severity: DefectSeverity.MAJOR,
        occurredAt: row.executedAt,
        alreadyOpen: false,
        draft: {
          productId,
          environmentId: row.environmentId,
          testCaseId: row.testCaseId,
          testExecutionId: row.id,
          releaseId: row.releaseId ?? undefined,
          title,
          description: [
            'Created automatically from a failed test execution in TestSphere.',
            `Test case: ${row.testCase.title}`,
            `Environment: ${row.environment.name}`,
            `Executed: ${row.executedAt.toISOString()}`,
          ].join('\n'),
          stepsToReproduce: [
            `1. Run the test case "${row.testCase.title}" in the ${row.environment.name} environment.`,
            '2. Compare the result with the expected result.',
            'Open the test case for the full steps.',
          ].join('\n'),
          expectedResult: row.testCase.expectedResult,
          actualResult: actual,
          severity: DefectSeverity.MAJOR,
          priority: DefectPriority.MEDIUM,
        },
      });
    }
    return out;
  }

  private async fromAutomation(productId: string): Promise<Candidate[]> {
    const rows = await this.prisma.automation.findMany({
      where: { lastRunStatus: 'FAIL', testCase: { testScenario: { productId } } },
      include: {
        testCase: { select: { id: true, title: true, expectedResult: true } },
        environment: { select: { id: true, name: true } },
        runs: { take: 1, orderBy: { startedAt: 'desc' }, select: { notes: true, startedAt: true } },
      },
      take: MAX_CANDIDATES,
    });
    return rows.map((row) => {
      const title = `Automation failed: ${row.name}`;
      const notes = row.lastRunNotes || row.runs[0]?.notes || 'The last automated run failed.';
      const when = row.lastRunAt ?? row.runs[0]?.startedAt ?? row.updatedAt;
      return {
        key: `AUTOMATION:${row.id}`,
        source: 'AUTOMATION' as const,
        sourceId: row.id,
        title,
        detail: short(notes),
        severity: DefectSeverity.MAJOR,
        occurredAt: when,
        alreadyOpen: false,
        draft: {
          productId,
          environmentId: row.environmentId ?? undefined,
          testCaseId: row.testCaseId,
          releaseId: row.releaseId ?? undefined,
          title,
          description: [
            'Created automatically from a failed automated run in TestSphere.',
            `Automation: ${row.name} (${row.type}, ${row.framework})`,
            `Test case: ${row.testCase.title}`,
            `Environment: ${row.environment?.name ?? 'None'}`,
            `Run time: ${when.toISOString()}`,
          ].join('\n'),
          stepsToReproduce: [
            `1. Run the automation "${row.name}"${row.environment ? ` against ${row.environment.name}` : ''}.`,
            '2. Compare the result with the expected result of the linked test case.',
          ].join('\n'),
          expectedResult: row.testCase.expectedResult,
          actualResult: notes,
          severity: DefectSeverity.MAJOR,
          priority: DefectPriority.MEDIUM,
        },
      };
    });
  }

  private async fromPerformance(productId: string): Promise<Candidate[]> {
    const rows = await this.prisma.performanceTest.findMany({
      where: { productId, lastRunStatus: 'FAILED' },
      include: {
        environment: { select: { id: true, name: true } },
        runs: { take: 1, orderBy: { startedAt: 'desc' } },
      },
      take: MAX_CANDIDATES,
    });
    return rows.map((row) => {
      const run = row.runs[0];
      const title = `Performance test failed: ${row.name}`;
      const actualLines: string[] = [];
      if (run) {
        if (run.avgResponseTimeMs != null) actualLines.push(`Average response time ${run.avgResponseTimeMs.toFixed(0)} ms`);
        if (run.p95ResponseTimeMs != null) actualLines.push(`95th percentile ${run.p95ResponseTimeMs.toFixed(0)} ms`);
        if (run.errorRatePercent != null) actualLines.push(`Error rate ${run.errorRatePercent.toFixed(1)}%`);
        if (run.throughputRps != null) actualLines.push(`Throughput ${run.throughputRps.toFixed(1)} requests/s`);
        if (run.errorMessage) actualLines.push(`Error: ${run.errorMessage}`);
      }
      if (actualLines.length === 0) actualLines.push('The last performance run failed.');

      const expectedLines: string[] = [];
      if (row.thresholdResponseTimeMs != null) expectedLines.push(`Response time at most ${row.thresholdResponseTimeMs} ms`);
      if (row.thresholdErrorRatePercent != null) expectedLines.push(`Error rate at most ${row.thresholdErrorRatePercent}%`);
      if (row.thresholdThroughputRps != null) expectedLines.push(`Throughput at least ${row.thresholdThroughputRps} requests/s`);
      if (expectedLines.length === 0) expectedLines.push('The run finishes without failing.');

      const when = row.lastRunAt ?? run?.startedAt ?? row.updatedAt;
      return {
        key: `PERFORMANCE:${row.id}`,
        source: 'PERFORMANCE' as const,
        sourceId: row.id,
        title,
        detail: short(actualLines.join(', ')),
        severity: DefectSeverity.MAJOR,
        occurredAt: when,
        alreadyOpen: false,
        draft: {
          productId,
          environmentId: row.environmentId ?? undefined,
          releaseId: row.releaseId ?? undefined,
          title,
          description: [
            'Created automatically from a failed performance run in TestSphere.',
            `Test: ${row.name}`,
            `Target: ${row.method} ${row.targetUrl}`,
            `Load: ${row.virtualUsers} virtual users, ${row.durationSeconds} s`,
            `Run time: ${when.toISOString()}`,
          ].join('\n'),
          stepsToReproduce: [
            `1. Run the performance test "${row.name}" under Performance Testing.`,
            `2. Use ${row.virtualUsers} virtual users for ${row.durationSeconds} seconds.`,
            '3. Compare the results with the thresholds.',
          ].join('\n'),
          expectedResult: expectedLines.join('\n'),
          actualResult: actualLines.join('\n'),
          severity: DefectSeverity.MAJOR,
          priority: DefectPriority.MEDIUM,
        },
      };
    });
  }

  // Database tests: one defect per test whose last run FAILED or ERRORED.
  private async fromDatabase(productId: string): Promise<Candidate[]> {
    const rows = await this.prisma.databaseTest.findMany({
      where: { productId, lastRunStatus: { in: ['FAILED', 'ERROR'] } },
      take: MAX_CANDIDATES,
    });
    return rows.map((row) => {
      const title = `Database test failed: ${row.name}`;
      const when = row.lastRunAt ?? row.updatedAt;
      const actual = row.lastRunMessage ?? 'The last database check failed.';
      return {
        key: `DATABASE:${row.id}`,
        source: 'DATABASE' as const,
        sourceId: row.id,
        title,
        detail: short(actual),
        severity: DefectSeverity.MAJOR,
        occurredAt: when,
        alreadyOpen: false,
        // The SQL text and connection are deliberately not copied into the defect.
        draft: {
          productId,
          environmentId: row.environmentId ?? undefined,
          releaseId: row.releaseId ?? undefined,
          title,
          description: [
            'Created automatically from a failed database test in TestSphere.',
            `Test: ${row.name}`,
            `Run time: ${when.toISOString()}`,
          ].join('\n'),
          stepsToReproduce: [
            `1. Open Database Testing and run "${row.name}".`,
            '2. Compare the result with the expected value.',
          ].join('\n'),
          expectedResult: `Assertion ${row.assertionType.replace(/_/g, ' ').toLowerCase()}${row.expectedValue ? `: ${row.expectedValue}` : ''}`,
          actualResult: actual,
          severity: DefectSeverity.MAJOR,
          priority: DefectPriority.MEDIUM,
        },
      };
    });
  }

  // Security: one defect per open finding (informational ones are skipped).
  private async fromSecurity(productId: string): Promise<Candidate[]> {
    const rows = await this.prisma.securityFinding.findMany({
      where: {
        status: { in: ['OPEN', 'REOPENED'] },
        severity: { not: 'INFO' },
        securityTest: { productId },
      },
      include: {
        securityTest: {
          select: { name: true, target: true, environmentId: true, testCaseId: true, releaseId: true },
        },
      },
      orderBy: { discoveredAt: 'desc' },
      take: MAX_CANDIDATES,
    });
    const severityMap: Record<string, [DefectSeverity, DefectPriority]> = {
      CRITICAL: [DefectSeverity.CRITICAL, DefectPriority.CRITICAL],
      HIGH: [DefectSeverity.MAJOR, DefectPriority.HIGH],
      MEDIUM: [DefectSeverity.MINOR, DefectPriority.MEDIUM],
      LOW: [DefectSeverity.TRIVIAL, DefectPriority.LOW],
    };
    return rows.map((row) => {
      const [severity, priority] = severityMap[row.severity] ?? [DefectSeverity.MINOR, DefectPriority.MEDIUM];
      const title = `Security finding: ${row.title}`;
      return {
        key: `SECURITY:${row.id}`,
        source: 'SECURITY' as const,
        sourceId: row.id,
        title,
        detail: short(`${row.severity}: ${row.description}`),
        severity,
        occurredAt: row.discoveredAt,
        alreadyOpen: false,
        draft: {
          productId,
          environmentId: row.securityTest.environmentId ?? undefined,
          testCaseId: row.securityTest.testCaseId ?? undefined,
          releaseId: row.securityTest.releaseId ?? undefined,
          title,
          description: [
            'Created automatically from a security finding in TestSphere.',
            `Security test: ${row.securityTest.name}`,
            `Target: ${row.securityTest.target}`,
            `Severity: ${row.severity}`,
            `Found: ${row.discoveredAt.toISOString()}`,
            'The evidence stays under Security Testing.',
          ].join('\n'),
          stepsToReproduce: [
            `1. Open the security test "${row.securityTest.name}" under Security Testing.`,
            '2. Review the finding and its evidence.',
          ].join('\n'),
          expectedResult: row.recommendation,
          actualResult: row.description,
          severity,
          priority,
        },
      };
    });
  }

  // API tests: the latest run of each request, kept only when it failed.
  private async fromApi(productId: string): Promise<Candidate[]> {
    const rows = await this.prisma.apiTestRequest.findMany({
      where: { productId },
      include: {
        environment: { select: { name: true } },
        executions: { take: 1, orderBy: { executedAt: 'desc' } },
      },
      take: 500,
    });
    const out: Candidate[] = [];
    for (const row of rows) {
      const run = row.executions[0];
      if (!run || run.passed !== false) continue;

      const checks = Array.isArray(run.assertionResults)
        ? (run.assertionResults as unknown as AssertionResult[])
        : [];
      const failed = checks.filter((check) => check.passed === false);
      const expectedLines =
        checks.length > 0
          ? checks.map((check) => check.check)
          : [row.expectedStatus != null ? `Status is ${row.expectedStatus}` : 'A successful response'];
      const actualLines =
        failed.length > 0
          ? failed.map((check) => `${check.check}: ${check.detail}`)
          : [`Status ${run.statusCode ?? 'none'}`];
      const serverError = (run.statusCode ?? 0) >= 500;
      const title = `API test failed: ${row.name}`;
      out.push({
        key: `API:${run.id}`,
        source: 'API',
        sourceId: run.id,
        title,
        detail: short(actualLines.join(', ')),
        severity: serverError ? DefectSeverity.CRITICAL : DefectSeverity.MAJOR,
        occurredAt: run.executedAt,
        alreadyOpen: false,
        draft: {
          productId,
          environmentId: row.environmentId ?? undefined,
          releaseId: row.releaseId ?? undefined,
          title,
          description: [
            'Created automatically from a failed API test run in TestSphere.',
            `Request: ${row.method} ${row.url}`,
            `Environment: ${row.environment?.name ?? 'None'}`,
            `Run time: ${run.executedAt.toISOString()}`,
            `Run ID: ${run.id}`,
          ].join('\n'),
          stepsToReproduce: [
            `1. Send a ${row.method} request to ${row.url}.`,
            '2. Compare the response with the expected result.',
            'Open the request under API Testing to see the full response and every check.',
          ].join('\n'),
          expectedResult: expectedLines.join('\n'),
          actualResult: actualLines.join('\n'),
          severity: serverError ? DefectSeverity.CRITICAL : DefectSeverity.MAJOR,
          priority: serverError ? DefectPriority.HIGH : DefectPriority.MEDIUM,
        },
      });
    }
    return out;
  }
}
