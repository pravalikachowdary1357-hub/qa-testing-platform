import { apiFetch } from './client';

export type DatabaseAssertionType =
  | 'ROW_COUNT_EQUALS'
  | 'ROW_COUNT_AT_LEAST'
  | 'ROW_COUNT_AT_MOST'
  | 'FIRST_VALUE_EQUALS';

export type DatabaseRunStatus = 'PASSED' | 'FAILED' | 'ERROR';

export const ASSERTION_LABELS: Record<DatabaseAssertionType, string> = {
  ROW_COUNT_EQUALS: 'Row count equals',
  ROW_COUNT_AT_LEAST: 'Row count at least',
  ROW_COUNT_AT_MOST: 'Row count at most',
  FIRST_VALUE_EQUALS: 'First value equals',
};

export interface DatabaseTestRun {
  id: string;
  status: DatabaseRunStatus;
  startedAt: string;
  durationMs: number | null;
  rowCount: number | null;
  message: string | null;
}

export interface DatabaseTest {
  id: string;
  productId: string;
  environmentId: string | null;
  name: string;
  description: string | null;
  connectionKey: string;
  query: string;
  assertionType: DatabaseAssertionType;
  expectedValue: string | null;
  lastRunStatus: DatabaseRunStatus | null;
  lastRunAt: string | null;
  lastRunMessage: string | null;
  createdAt: string;
  product: { id: string; name: string };
  environment: { id: string; name: string } | null;
  runs: DatabaseTestRun[];
}

export interface DatabaseTestPayload {
  productId: string;
  environmentId?: string;
  name: string;
  description?: string;
  connectionKey: string;
  query: string;
  assertionType: DatabaseAssertionType;
  expectedValue?: string;
}

export function fetchDatabaseTests(productId?: string): Promise<DatabaseTest[]> {
  return apiFetch<DatabaseTest[]>(`/database-tests${productId ? `?productId=${productId}` : ''}`);
}

export function createDatabaseTest(data: DatabaseTestPayload): Promise<DatabaseTest> {
  return apiFetch<DatabaseTest>('/database-tests', { method: 'POST', body: JSON.stringify(data) });
}

export function updateDatabaseTest(id: string, data: Partial<DatabaseTestPayload>): Promise<DatabaseTest> {
  return apiFetch<DatabaseTest>(`/database-tests/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
}

export function deleteDatabaseTest(id: string): Promise<void> {
  return apiFetch<void>(`/database-tests/${id}`, { method: 'DELETE' });
}

export function runDatabaseTest(id: string): Promise<DatabaseTestRun> {
  return apiFetch<DatabaseTestRun>(`/database-tests/${id}/run`, { method: 'POST' });
}
