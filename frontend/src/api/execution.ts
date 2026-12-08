import { apiDownload, apiFetch } from './client';
import type {
  ApiTestTarget,
  CreateTargetPayload,
  ExecutionEvidence,
  ExecutionJobLog,
  ExecutionJobSummary,
} from '../types/execution';

// ---- Test targets ----
export const fetchTargets = () => apiFetch<ApiTestTarget[]>('/targets');
export const fetchTargetPolicy = () => apiFetch<{ mode: 'off' | 'report' | 'enforce' }>('/targets/policy');
export const createTarget = (data: CreateTargetPayload) =>
  apiFetch<ApiTestTarget>('/targets', { method: 'POST', body: JSON.stringify(data) });
export const verifyTarget = (id: string, attestationNote?: string) =>
  apiFetch<ApiTestTarget>(`/targets/${id}/verify`, { method: 'POST', body: JSON.stringify({ attestationNote }) });
export const suspendTarget = (id: string) => apiFetch<ApiTestTarget>(`/targets/${id}/suspend`, { method: 'POST' });
export const reinstateTarget = (id: string) => apiFetch<ApiTestTarget>(`/targets/${id}/reinstate`, { method: 'POST' });
export const deleteTarget = (id: string) => apiFetch<void>(`/targets/${id}`, { method: 'DELETE' });

// ---- Execution jobs ----
export function fetchExecutions(filter: { status?: string; productId?: string } = {}) {
  const params = new URLSearchParams();
  if (filter.status) params.set('status', filter.status);
  if (filter.productId) params.set('productId', filter.productId);
  const qs = params.toString();
  return apiFetch<ExecutionJobSummary[]>(`/executions${qs ? `?${qs}` : ''}`);
}
export const fetchExecution = (id: string) => apiFetch<ExecutionJobSummary>(`/executions/${id}`);
export const fetchExecutionLogs = (id: string) => apiFetch<ExecutionJobLog[]>(`/executions/${id}/logs`);
export const fetchExecutionEvidence = (id: string) => apiFetch<ExecutionEvidence[]>(`/executions/${id}/evidence`);
export const queueApiTest = (apiRequestId: string) =>
  apiFetch<ExecutionJobSummary>('/executions/api-tests', { method: 'POST', body: JSON.stringify({ apiRequestId }) });
export const queueLoadTest = (performanceTestId: string) =>
  apiFetch<ExecutionJobSummary>('/executions/load-tests', { method: 'POST', body: JSON.stringify({ performanceTestId }) });
export const queueDatabaseTest = (databaseTestId: string) =>
  apiFetch<ExecutionJobSummary>('/executions/database-tests', { method: 'POST', body: JSON.stringify({ databaseTestId }) });
export const createDefectFromExecution = (id: string) =>
  apiFetch<{ created: boolean; defectId: string; title: string }>(`/executions/${id}/defect`, { method: 'POST' });
export interface BrowserCheckPayload {
  productId: string;
  url: string;
  expectedTitleContains?: string;
  expectedText?: string;
  expectedStatus?: number;
  /** True: list the pages of the same site (no logins) instead of checking one page. */
  discover?: boolean;
  maxPages?: number;
}
export const queueBrowserCheck = (payload: BrowserCheckPayload) =>
  apiFetch<ExecutionJobSummary>('/executions/browser-checks', { method: 'POST', body: JSON.stringify(payload) });
export const cancelExecution = (id: string) => apiFetch<ExecutionJobSummary>(`/executions/${id}/cancel`, { method: 'POST' });
export const retryExecution = (id: string) => apiFetch<ExecutionJobSummary>(`/executions/${id}/retry`, { method: 'POST' });

export async function downloadEvidence(evidence: ExecutionEvidence): Promise<void> {
  const blob = await apiDownload(`/executions/evidence/${evidence.id}/download`);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = evidence.fileName;
  link.click();
  URL.revokeObjectURL(url);
}
