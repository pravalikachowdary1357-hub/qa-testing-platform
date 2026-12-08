import {
  ROW_CAP,
  STATEMENT_TIMEOUT_MS,
  connectionEnvName,
  evaluateAssertion,
  validateReadOnlyQuery,
} from '../../database-testing/database-query.util';
import type { DatabaseAssertionType } from '../../../generated/prisma/enums.js';

// Runs ONE read-only database test inside the worker. The connection string is
// read from the WORKER's own environment (DB_TEST_<KEY>_URL); the API only sends
// the connection NAME, the query and the assertion. The query is checked again
// here and runs inside a READ ONLY transaction, so the worker never trusts the
// API (or the database row) to have validated it.

export interface DatabaseRunSpec {
  connectionKey: string;
  query: string;
  assertionType: DatabaseAssertionType;
  expectedValue: string | null;
}

export interface DatabaseRunResult {
  status: 'PASSED' | 'FAILED' | 'ERROR';
  rowCount: number | null;
  message: string;
  durationMs: number;
}

interface PgClientLike {
  connect(): Promise<void>;
  query(q: unknown): Promise<{ rows: unknown[][] }>;
  end(): Promise<void>;
}

export interface DatabaseExecutorOptions {
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  /** Test seam: replaces the real pg client. */
  createClient?: (connectionString: string) => PgClientLike;
}

function defaultClient(connectionString: string): PgClientLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Client } = require('pg');
  return new Client({
    connectionString,
    connectionTimeoutMillis: 8000,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    query_timeout: STATEMENT_TIMEOUT_MS + 2000,
  }) as PgClientLike;
}

/** Never echo connection details back (logs, evidence and job results are visible in the browser). */
export function scrubDatabaseError(raw: string): string {
  return raw.replace(/postgres(ql)?:\/\/\S+/gi, '[connection]').slice(0, 300);
}

export async function executeDatabaseTest(spec: DatabaseRunSpec, options: DatabaseExecutorOptions = {}): Promise<DatabaseRunResult> {
  const started = Date.now();
  const done = (status: DatabaseRunResult['status'], rowCount: number | null, message: string): DatabaseRunResult => ({
    status, rowCount, message, durationMs: Date.now() - started,
  });
  const env = options.env ?? process.env;

  const envName = connectionEnvName(spec.connectionKey);
  const url = env[envName];
  if (!url) {
    return done('ERROR', null, `Connection "${spec.connectionKey}" is not configured on the worker. An administrator must set ${envName} in the worker's environment.`);
  }

  let sql: string;
  try {
    sql = `SELECT * FROM (${validateReadOnlyQuery(spec.query)}) AS t LIMIT ${ROW_CAP + 1}`;
  } catch (error) {
    return done('ERROR', null, `Query was refused: ${error instanceof Error ? error.message : 'invalid query'}`);
  }

  const client = (options.createClient ?? defaultClient)(url);
  let aborted = false;
  const onAbort = () => {
    aborted = true;
    // Closing the connection makes the server cancel the running statement.
    client.end().catch(() => undefined);
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    const result = await client.query({ text: sql, rowMode: 'array' });
    await client.query('ROLLBACK');
    const rowCount = Math.min(result.rows.length, ROW_CAP);
    const first = result.rows[0]?.[0];
    const firstValue = first === undefined || first === null ? null : String(first);
    const verdict = evaluateAssertion(spec.assertionType, spec.expectedValue, rowCount, firstValue);
    return done(verdict.passed ? 'PASSED' : 'FAILED', rowCount, verdict.message + (result.rows.length > ROW_CAP ? ` (count capped at ${ROW_CAP})` : ''));
  } catch (error) {
    if (aborted) return done('ERROR', null, 'The run was stopped');
    return done('ERROR', null, `Query could not run: ${scrubDatabaseError(error instanceof Error ? error.message : 'Query failed')}`);
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    try { await client.end(); } catch { /* ignore */ }
  }
}
