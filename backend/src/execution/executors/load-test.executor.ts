import { BlockedTargetError, safeFetch, type OutboundPolicy } from '../../common/safe-fetch.util';

// Runs ONE load test and judges it. Pure of NestJS and Prisma, so it is the
// worker's load runner. The API's inline "Run" button keeps its own copy of this
// logic on purpose: Workflow 1 is not touched by Workflow 2 work.

export const LOAD_REQUEST_TIMEOUT_MS = 15_000;
const MAX_VIRTUAL_USERS = 100;
const MAX_DURATION_SECONDS = 300;
const MAX_SAMPLES = 100_000; // reservoir for the p95, so memory stays flat on long runs
const PROGRESS_MS = 5_000;

export interface LoadRunSpec {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  virtualUsers: number;
  rampUpSeconds: number;
  durationSeconds: number;
  iterations: number | null;
  thresholdResponseTimeMs: number | null;
  thresholdErrorRatePercent: number | null;
  thresholdThroughputRps: number | null;
}

export type LoadRunStatus = 'PASSED' | 'FAILED' | 'STOPPED';

export interface LoadRunResult {
  status: LoadRunStatus;
  totalRequests: number;
  failedRequests: number;
  avgResponseTimeMs: number | null;
  minResponseTimeMs: number | null;
  maxResponseTimeMs: number | null;
  p95ResponseTimeMs: number | null;
  throughputRps: number;
  errorRatePercent: number;
  thresholdsPassed: boolean | null;
  errorMessage: string | null;
  stoppedEarly: boolean;
  elapsedSeconds: number;
}

export interface LoadProgress {
  elapsedSeconds: number;
  totalRequests: number;
  failedRequests: number;
  requestsPerSecond: number;
  avgResponseTimeMs: number | null;
}

export interface LoadRunOptions {
  /** Job cancelled or worker shutting down: stop sending requests. */
  signal?: AbortSignal;
  outbound?: OutboundPolicy;
  /** Called once before any load, so a blocked target fails the job at once. */
  initialPolicyCheck?: (url: URL) => Promise<void> | void;
  onProgress?: (progress: LoadProgress) => void;
  progressMs?: number;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });

export function evaluateLoadOutcome(
  spec: Pick<LoadRunSpec, 'thresholdResponseTimeMs' | 'thresholdErrorRatePercent' | 'thresholdThroughputRps'>,
  r: Pick<LoadRunResult, 'totalRequests' | 'avgResponseTimeMs' | 'errorRatePercent' | 'throughputRps' | 'stoppedEarly'>,
): { status: LoadRunStatus; errorMessage: string | null; thresholdsPassed: boolean | null } {
  if (r.stoppedEarly) return { status: 'STOPPED', errorMessage: null, thresholdsPassed: null };
  if (r.totalRequests === 0) {
    return { status: 'FAILED', errorMessage: 'No requests completed within the configured duration.', thresholdsPassed: false };
  }
  const hasThresholds =
    spec.thresholdResponseTimeMs != null || spec.thresholdErrorRatePercent != null || spec.thresholdThroughputRps != null;
  let met = true;
  if (spec.thresholdResponseTimeMs != null) met = met && (r.avgResponseTimeMs ?? Infinity) <= spec.thresholdResponseTimeMs;
  if (spec.thresholdErrorRatePercent != null) met = met && r.errorRatePercent <= spec.thresholdErrorRatePercent;
  if (spec.thresholdThroughputRps != null) met = met && r.throughputRps >= spec.thresholdThroughputRps;
  // Same rule as the inline runner: if every request failed it is never a PASS.
  const allFailed = r.errorRatePercent >= 100;
  const passed = !allFailed && (!hasThresholds || met);
  return {
    status: passed ? 'PASSED' : 'FAILED',
    errorMessage: allFailed
      ? 'Every request failed -- the target may be unreachable or returning errors.'
      : !passed ? 'Thresholds not met.' : null,
    thresholdsPassed: hasThresholds ? met : null,
  };
}

function emptyResult(spec: LoadRunSpec, message: string): LoadRunResult {
  return {
    status: 'FAILED', totalRequests: 0, failedRequests: 0, avgResponseTimeMs: null, minResponseTimeMs: null,
    maxResponseTimeMs: null, p95ResponseTimeMs: null, throughputRps: 0, errorRatePercent: 0,
    thresholdsPassed: spec.thresholdResponseTimeMs != null || spec.thresholdErrorRatePercent != null || spec.thresholdThroughputRps != null ? false : null,
    errorMessage: message, stoppedEarly: false, elapsedSeconds: 0,
  };
}

export async function executeLoadTest(spec: LoadRunSpec, options: LoadRunOptions = {}): Promise<LoadRunResult> {
  const signal = options.signal;
  let target: URL;
  try {
    target = new URL(spec.url);
    await options.initialPolicyCheck?.(target);
  } catch (error) {
    return emptyResult(spec, error instanceof BlockedTargetError || error instanceof Error ? error.message : 'The target is not allowed');
  }

  const virtualUsers = Math.min(Math.max(1, Math.floor(spec.virtualUsers)), MAX_VIRTUAL_USERS);
  const durationMs = Math.min(Math.max(1, spec.durationSeconds), MAX_DURATION_SECONDS) * 1000;
  const rampUpMs = Math.max(0, spec.rampUpSeconds) * 1000;
  const iterationCap = spec.iterations ?? Infinity;
  const method = spec.method.toUpperCase();
  const includeBody = method !== 'GET' && method !== 'DELETE' && method !== 'HEAD';
  const approvedHost = target.hostname;

  const startTime = Date.now();
  let started = 0; // iterations begun (checked against the cap)
  let total = 0;
  let failed = 0;
  let sum = 0;
  let min = Infinity;
  let max = 0;
  const samples: number[] = [];

  const record = (ms: number) => {
    total += 1;
    sum += ms;
    if (ms < min) min = ms;
    if (ms > max) max = ms;
    if (samples.length < MAX_SAMPLES) samples.push(ms);
    else {
      const slot = Math.floor(Math.random() * total);
      if (slot < MAX_SAMPLES) samples[slot] = ms;
    }
  };

  const vuLoop = async (index: number) => {
    const delay = virtualUsers > 1 ? (index / virtualUsers) * rampUpMs : 0;
    if (delay > 0) await sleep(delay, signal);
    while (Date.now() - startTime < durationMs && started < iterationCap && !signal?.aborted) {
      started += 1;
      const begun = Date.now();
      const requestController = new AbortController();
      const timer = setTimeout(() => requestController.abort(), LOAD_REQUEST_TIMEOUT_MS);
      const onAbort = () => requestController.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const response = await safeFetch(
          spec.url,
          { method, headers: spec.headers, body: includeBody ? (spec.body ?? undefined) : undefined, signal: requestController.signal },
          {
            policy: options.outbound,
            // A redirect may not leave the host that was approved above.
            policyCheck: (next) => {
              if (next.hostname !== approvedHost) throw new BlockedTargetError('A redirect to a different host is not allowed during a load test.');
            },
          },
        );
        await response.arrayBuffer().catch(() => undefined);
        // A request cut short by Stop/cancel is not a failure of the target.
        if (signal?.aborted) { started -= 1; continue; }
        record(Date.now() - begun);
        if (!response.ok) failed += 1;
      } catch {
        if (signal?.aborted) { started -= 1; continue; }
        record(Date.now() - begun);
        failed += 1;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }
  };

  const progressTimer = options.onProgress
    ? setInterval(() => {
        const elapsed = Math.max((Date.now() - startTime) / 1000, 0.001);
        options.onProgress?.({
          elapsedSeconds: Math.round(elapsed), totalRequests: total, failedRequests: failed,
          requestsPerSecond: Math.round((total / elapsed) * 10) / 10, avgResponseTimeMs: total ? Math.round(sum / total) : null,
        });
      }, options.progressMs ?? PROGRESS_MS)
    : null;
  progressTimer?.unref();

  try {
    await Promise.all(Array.from({ length: virtualUsers }, (_, i) => vuLoop(i)));
  } finally {
    if (progressTimer) clearInterval(progressTimer);
  }

  const elapsedSeconds = Math.max((Date.now() - startTime) / 1000, 0.001);
  const sorted = [...samples].sort((a, b) => a - b);
  const partial = {
    totalRequests: total,
    avgResponseTimeMs: total ? sum / total : null,
    errorRatePercent: total ? (failed / total) * 100 : 0,
    throughputRps: total / elapsedSeconds,
    stoppedEarly: Boolean(signal?.aborted),
  };
  const outcome = evaluateLoadOutcome(spec, partial);
  return {
    ...outcome,
    ...partial,
    failedRequests: failed,
    minResponseTimeMs: total ? min : null,
    maxResponseTimeMs: total ? max : null,
    p95ResponseTimeMs: total ? sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)] : null,
    elapsedSeconds,
  };
}
