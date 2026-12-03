import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { DatabaseAssertionType, DatabaseRunStatus } from '../../generated/prisma/enums.js';
import { CreateDatabaseTestDto } from './dto/create-database-test.dto';
import { UpdateDatabaseTestDto } from './dto/update-database-test.dto';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { assertSameOrganization, productOrganizationScopeWhere } from '../common/organization-scope.util';

const PRODUCT_REF = { select: { id: true, name: true, organizationId: true } };
const ENVIRONMENT_REF = { select: { id: true, name: true } };

const LIST_INCLUDE = {
  product: PRODUCT_REF,
  environment: ENVIRONMENT_REF,
  runs: { take: 1, orderBy: { startedAt: 'desc' as const } },
};
const DETAIL_INCLUDE = {
  product: PRODUCT_REF,
  environment: ENVIRONMENT_REF,
  runs: { orderBy: { startedAt: 'desc' as const }, take: 50 },
};

const ROW_CAP = 10000;
const STATEMENT_TIMEOUT_MS = 10000;

// Only a single read-only statement is accepted. As a second line of defence
// the statement is also executed inside a READ ONLY transaction, so even a
// statement that slips past the check cannot change data.
export function validateReadOnlyQuery(raw: string): string {
  let q = raw.trim();
  if (q.endsWith(';')) q = q.slice(0, -1).trim();
  if (!q) throw new BadRequestException('Query is empty.');
  if (q.includes(';')) throw new BadRequestException('Only a single statement is allowed.');
  if (!/^(select|with)\b/i.test(q)) {
    throw new BadRequestException('Only SELECT queries (or WITH ... SELECT) are allowed.');
  }
  if (/--|\/\*/.test(q)) throw new BadRequestException('SQL comments are not allowed.');
  return q;
}

export function connectionEnvName(key: string): string {
  return `DB_TEST_${key.toUpperCase()}_URL`;
}

export function evaluateAssertion(
  type: DatabaseAssertionType,
  expected: string | null | undefined,
  rowCount: number,
  firstValue: string | null,
): { passed: boolean; message: string } {
  const exp = (expected ?? '').trim();
  const num = Number(exp);
  switch (type) {
    case 'ROW_COUNT_EQUALS':
      return { passed: rowCount === num, message: `Returned ${rowCount} row(s); expected exactly ${exp}.` };
    case 'ROW_COUNT_AT_LEAST':
      return { passed: rowCount >= num, message: `Returned ${rowCount} row(s); expected at least ${exp}.` };
    case 'ROW_COUNT_AT_MOST':
      return { passed: rowCount <= num, message: `Returned ${rowCount} row(s); expected at most ${exp}.` };
    case 'FIRST_VALUE_EQUALS': {
      const actual = firstValue ?? '(no value)';
      const shown = actual.length > 200 ? `${actual.slice(0, 200)}…` : actual;
      return { passed: firstValue !== null && firstValue === exp, message: `First value was "${shown}"; expected "${exp}".` };
    }
    default:
      return { passed: false, message: 'Unknown assertion type.' };
  }
}

@Injectable()
export class DatabaseTestingService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(productId: string | undefined, actorOrganizationId: string | null) {
    return this.prisma.databaseTest.findMany({
      where: { ...(productId ? { productId } : {}), ...productOrganizationScopeWhere(actorOrganizationId) },
      include: LIST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, actorOrganizationId: string | null) {
    const test = await this.prisma.databaseTest.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!test) throw new NotFoundException(`Database test ${id} not found`);
    assertSameOrganization(actorOrganizationId, test.product.organizationId, `Database test ${id} not found`);
    return test;
  }

  async create(dto: CreateDatabaseTestDto, actor: AuthenticatedUser) {
    await this.assertProductInScope(dto.productId, actor.organizationId);
    this.assertValid(dto.query, dto.assertionType, dto.expectedValue);
    return this.prisma.databaseTest.create({
      data: {
        productId: dto.productId,
        environmentId: dto.environmentId,
        releaseId: dto.releaseId,
        testCaseId: dto.testCaseId,
        name: dto.name,
        description: dto.description,
        connectionKey: dto.connectionKey.toUpperCase(),
        query: validateReadOnlyQuery(dto.query),
        assertionType: dto.assertionType,
        expectedValue: dto.expectedValue,
      },
      include: LIST_INCLUDE,
    });
  }

  async update(id: string, dto: UpdateDatabaseTestDto, actor: AuthenticatedUser) {
    const existing = await this.findOne(id, actor.organizationId);
    const query = dto.query ?? existing.query;
    const type = dto.assertionType ?? existing.assertionType;
    const expected = dto.expectedValue !== undefined ? dto.expectedValue : existing.expectedValue;
    this.assertValid(query, type, expected);
    return this.prisma.databaseTest.update({
      where: { id },
      data: {
        productId: dto.productId,
        environmentId: dto.environmentId,
        releaseId: dto.releaseId,
        testCaseId: dto.testCaseId,
        name: dto.name,
        description: dto.description,
        connectionKey: dto.connectionKey?.toUpperCase(),
        query: dto.query !== undefined ? validateReadOnlyQuery(dto.query) : undefined,
        assertionType: dto.assertionType,
        expectedValue: dto.expectedValue,
      },
      include: LIST_INCLUDE,
    });
  }

  async remove(id: string, actor: AuthenticatedUser) {
    await this.findOne(id, actor.organizationId);
    await this.prisma.databaseTest.delete({ where: { id } });
  }

  async run(id: string, actor: AuthenticatedUser) {
    const test = await this.findOne(id, actor.organizationId);
    const startedAt = new Date();
    let status: DatabaseRunStatus = DatabaseRunStatus.ERROR;
    let message = '';
    let rowCount: number | null = null;

    const envName = connectionEnvName(test.connectionKey);
    const url = process.env[envName];
    if (!url) {
      message = `Connection "${test.connectionKey}" is not configured on the server. An administrator must set ${envName}.`;
    } else {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Client } = require('pg');
      const client = new Client({
        connectionString: url,
        connectionTimeoutMillis: 8000,
        statement_timeout: STATEMENT_TIMEOUT_MS,
        query_timeout: STATEMENT_TIMEOUT_MS + 2000,
      });
      try {
        await client.connect();
        await client.query('BEGIN READ ONLY');
        const sql = `SELECT * FROM (${validateReadOnlyQuery(test.query)}) AS t LIMIT ${ROW_CAP + 1}`;
        const result = await client.query({ text: sql, rowMode: 'array' });
        await client.query('ROLLBACK');
        rowCount = Math.min(result.rows.length, ROW_CAP);
        const first = result.rows[0]?.[0];
        const firstValue = first === undefined || first === null ? null : String(first);
        const verdict = evaluateAssertion(test.assertionType, test.expectedValue, rowCount, firstValue);
        status = verdict.passed ? DatabaseRunStatus.PASSED : DatabaseRunStatus.FAILED;
        message = verdict.message + (result.rows.length > ROW_CAP ? ` (count capped at ${ROW_CAP})` : '');
      } catch (error) {
        const raw = error instanceof Error ? error.message : 'Query failed';
        // Never echo connection details back to the browser.
        message = `Query could not run: ${raw.replace(/postgres(ql)?:\/\/\S+/gi, '[connection]').slice(0, 300)}`;
      } finally {
        try {
          await client.end();
        } catch {
          /* ignore */
        }
      }
    }

    const finishedAt = new Date();
    const run = await this.prisma.databaseTestRun.create({
      data: {
        databaseTestId: id,
        status,
        startedAt,
        finishedAt,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        rowCount,
        message,
      },
    });
    await this.prisma.databaseTest.update({
      where: { id },
      data: { lastRunStatus: status, lastRunAt: finishedAt, lastRunMessage: message },
    });
    return run;
  }

  private assertValid(query: string, type: DatabaseAssertionType, expected: string | null | undefined) {
    validateReadOnlyQuery(query);
    const needsNumber = type !== 'FIRST_VALUE_EQUALS';
    if (expected === undefined || expected === null || expected.trim() === '') {
      throw new BadRequestException('An expected value is required for this assertion.');
    }
    if (needsNumber && !Number.isInteger(Number(expected))) {
      throw new BadRequestException('The expected value must be a whole number for row-count assertions.');
    }
  }

  private async assertProductInScope(productId: string, actorOrganizationId: string | null) {
    const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { organizationId: true } });
    if (!product) throw new BadRequestException(`Product ${productId} not found`);
    assertSameOrganization(actorOrganizationId, product.organizationId, `Product ${productId} not found`);
  }
}
