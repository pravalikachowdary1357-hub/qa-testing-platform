import type { ApiReleaseRef } from './release';

// HTTP methods read fine as-is in the UI, so no separate human-label union
// is needed for them (unlike most other enums in this codebase).
export type ApiHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

// Raw Prisma enum values as returned by the backend.
export type ApiAuthType = 'NONE' | 'BEARER' | 'BASIC' | 'API_KEY';

// Human-readable labels for ApiAuthType, used in form selects.
export type AuthTypeLabel = 'None' | 'Bearer' | 'Basic' | 'API Key';

export interface ApiTestRequestProductRef {
  id: string;
  name: string;
}

export interface ApiTestRequestEnvironmentRef {
  id: string;
  name: string;
  baseUrl: string | null;
}

// Extra pass/fail checks saved on an API test, beyond the expected status.
export interface ApiAssertions {
  maxResponseTimeMs?: number;
  bodyContains?: string;
  // An empty `equals` means "the value must exist".
  jsonChecks?: { path: string; equals: string }[];
  // An empty `contains` means "the header must exist".
  headerChecks?: { name: string; contains: string }[];
}

// One line of a run's check report.
export interface ApiAssertionResult {
  check: string;
  passed: boolean;
  detail: string;
}

export interface ApiTestExecution {
  id: string;
  apiRequestId: string;
  statusCode: number | null;
  responseTimeMs: number | null;
  responseHeaders: Record<string, string> | null;
  responseBody: string | null;
  passed: boolean | null;
  assertionResults?: ApiAssertionResult[] | null;
  errorMessage: string | null;
  executedAt: string;
}

// The small subset of ApiTestExecution shown in the list view's "last
// result" glance column.
export interface ApiTestExecutionSummary {
  id: string;
  statusCode: number | null;
  passed: boolean | null;
  responseTimeMs: number | null;
  executedAt: string;
}

// The list endpoint deliberately omits `authConfig` -- it may hold sensitive
// content (bearer tokens, basic-auth passwords, API key values) and is only
// returned by the single-record detail endpoint. See ApiTestRequest below.
export interface ApiTestRequestListItem {
  id: string;
  productId: string;
  environmentId: string | null;
  releaseId: string | null;
  name: string;
  method: ApiHttpMethod;
  url: string;
  headers: Record<string, string> | null;
  queryParams: Record<string, string> | null;
  body: string | null;
  authType: ApiAuthType;
  expectedStatus: number | null;
  assertions?: ApiAssertions | null;
  createdAt: string;
  updatedAt: string;
  product: ApiTestRequestProductRef;
  environment: ApiTestRequestEnvironmentRef | null;
  release: ApiReleaseRef | null;
  lastExecution: ApiTestExecutionSummary | null;
}

export interface ApiTestRequest extends ApiTestRequestListItem {
  authConfig: Record<string, string> | null;
  executions: ApiTestExecution[];
}

export interface CreateApiTestRequestPayload {
  productId: string;
  environmentId?: string;
  releaseId?: string;
  name: string;
  method?: ApiHttpMethod;
  url: string;
  headers?: Record<string, string>;
  queryParams?: Record<string, string>;
  body?: string;
  authType?: ApiAuthType;
  authConfig?: Record<string, string>;
  expectedStatus?: number;
  // null clears the checks on an existing request.
  assertions?: ApiAssertions | null;
}

export type UpdateApiTestRequestPayload = Partial<CreateApiTestRequestPayload>;

// "Run all": one summary for a whole group of API tests.
export type ApiRunAllOutcome = 'PASSED' | 'FAILED' | 'ERROR' | 'NOT_CHECKED' | 'SKIPPED';

export interface ApiRunAllItem {
  id: string;
  name: string;
  outcome: ApiRunAllOutcome;
  statusCode: number | null;
  responseTimeMs: number | null;
  message: string | null;
  executionId: string | null;
}

// Result of "Create defects for failed".
export interface ApiCreateDefectsResult {
  createdCount: number;
  skippedCount: number;
  created: { executionId: string; defectId: string; title: string }[];
  skipped: { executionId: string; name: string | null; reason: string }[];
}

export interface ApiRunAllSummary {
  total: number;
  passed: number;
  failed: number;
  errored: number;
  notChecked: number;
  skipped: number;
  truncated: boolean;
  maxRequests: number;
  durationMs: number;
  results: ApiRunAllItem[];
}
