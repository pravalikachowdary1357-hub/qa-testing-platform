import { apiFetch, apiUpload } from './client';
import type { ApiDefect, CreateDefectPayload, UpdateDefectPayload } from '../types/defect';
import type { ImportResultSummary } from '../components/common/ImportResultDialog';

export function fetchDefects(productId?: string): Promise<ApiDefect[]> {
  const qs = productId ? `?productId=${productId}` : '';
  return apiFetch<ApiDefect[]>(`/defects${qs}`);
}

export function fetchDefect(id: string): Promise<ApiDefect> {
  return apiFetch<ApiDefect>(`/defects/${id}`);
}

export function createDefect(data: CreateDefectPayload): Promise<ApiDefect> {
  return apiFetch<ApiDefect>('/defects', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateDefect(id: string, data: UpdateDefectPayload): Promise<ApiDefect> {
  return apiFetch<ApiDefect>(`/defects/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function deleteDefect(id: string): Promise<void> {
  return apiFetch<void>(`/defects/${id}`, { method: 'DELETE' });
}

export function importDefects(productId: string, file: File): Promise<ImportResultSummary> {
  const formData = new FormData();
  formData.append('file', file);
  return apiUpload<ImportResultSummary>(`/defects/import?productId=${productId}`, formData);
}

// ---- Create defects from failed tests (all test types) ----

export type FailedTestSource = 'TEST_EXECUTION' | 'AUTOMATION' | 'PERFORMANCE' | 'SECURITY' | 'API' | 'DATABASE';

export interface FailedTestCandidate {
  key: string;
  source: FailedTestSource;
  sourceId: string;
  title: string;
  detail: string;
  severity: string;
  occurredAt: string;
  alreadyOpen: boolean;
}

export interface FromFailedTestsResult {
  createdCount: number;
  skippedCount: number;
  created: { key: string; defectId: string; title: string }[];
  skipped: { key: string; title: string | null; reason: string }[];
}

export function fetchFailedTests(productId: string): Promise<FailedTestCandidate[]> {
  return apiFetch<FailedTestCandidate[]>(`/defects/failed-tests?productId=${productId}`);
}

export function createDefectsFromFailedTests(
  productId: string,
  items: { source: FailedTestSource; sourceId: string }[],
): Promise<FromFailedTestsResult> {
  return apiFetch<FromFailedTestsResult>('/defects/from-failed-tests', {
    method: 'POST',
    body: JSON.stringify({ productId, items }),
  });
}
