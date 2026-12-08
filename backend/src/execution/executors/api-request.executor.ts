import { safeFetch, type OutboundPolicy } from '../../common/safe-fetch.util';
import { evaluateAssertions, sanitizeAssertions, type AssertionResult } from '../../api-testing/api-assertions.util';

// Runs ONE API request and judges the response. Pure of NestJS and Prisma so
// the same code serves the inline runner (inside the API) and the worker.

export const MAX_RESPONSE_BODY_LENGTH = 200000;
export const API_REQUEST_TIMEOUT_MS = 15000;

export interface ApiRunSpec {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  expectedStatus: number | null;
  assertions: unknown;
}

export interface ApiRunResult {
  statusCode: number | null;
  responseTimeMs: number;
  responseHeaders: Record<string, string> | null;
  responseBody: string | null;
  passed: boolean | null;
  assertionResults: AssertionResult[] | null;
  errorMessage: string | null;
}

export interface ApiRunOptions {
  /** Caller cancellation (job cancelled, worker shutting down). */
  signal?: AbortSignal;
  policyCheck?: (url: URL) => Promise<void> | void;
  outbound?: OutboundPolicy;
  timeoutMs?: number;
}

export async function executeApiRequest(spec: ApiRunSpec, options: ApiRunOptions = {}): Promise<ApiRunResult> {
  const timeoutMs = options.timeoutMs ?? API_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCallerAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onCallerAbort, { once: true });
  if (options.signal?.aborted) controller.abort();

  const startedAt = Date.now();
  try {
    const response = await safeFetch(
      spec.url,
      { method: spec.method, headers: spec.headers, body: spec.body ?? undefined, signal: controller.signal },
      { policy: options.outbound, policyCheck: options.policyCheck },
    );
    const responseTimeMs = Date.now() - startedAt;
    const responseHeaders = Object.fromEntries(response.headers.entries());
    const rawBody = await response.text();
    const responseBody =
      rawBody.length > MAX_RESPONSE_BODY_LENGTH ? `${rawBody.slice(0, MAX_RESPONSE_BODY_LENGTH)}...(truncated)` : rawBody;
    // Status check plus any extra checks saved on the request.
    const outcome = evaluateAssertions(sanitizeAssertions(spec.assertions), {
      statusCode: response.status,
      expectedStatus: spec.expectedStatus,
      responseTimeMs,
      responseHeaders,
      responseBody: rawBody,
    });
    return {
      statusCode: response.status,
      responseTimeMs,
      responseHeaders,
      responseBody,
      passed: outcome.passed,
      assertionResults: outcome.results.length > 0 ? outcome.results : null,
      errorMessage: null,
    };
  } catch (error) {
    const responseTimeMs = Date.now() - startedAt;
    let errorMessage: string;
    if (error instanceof Error && error.name === 'AbortError') {
      errorMessage = options.signal?.aborted
        ? 'The run was cancelled'
        : `Request timed out after ${Math.round(timeoutMs / 1000)} seconds`;
    } else if (error instanceof Error) {
      errorMessage = error.message || 'Request failed';
    } else {
      errorMessage = 'Request failed';
    }
    return {
      statusCode: null,
      responseTimeMs,
      responseHeaders: null,
      responseBody: null,
      passed: null,
      assertionResults: null,
      errorMessage,
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCallerAbort);
  }
}
