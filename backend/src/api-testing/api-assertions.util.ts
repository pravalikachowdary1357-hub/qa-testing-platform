// Extra pass/fail checks for an API test, beyond the expected status code.
// Pure functions only (no database, no network) so they are easy to test.

export interface ApiAssertions {
  // Fail when the response takes longer than this many milliseconds.
  maxResponseTimeMs?: number;
  // Fail when the response body does not contain this text.
  bodyContains?: string;
  // Each check reads a value from the JSON body, e.g. path "data.items[0].id".
  // An empty `equals` means "the value must exist".
  jsonChecks?: { path: string; equals: string }[];
  // Each check reads a response header. An empty `contains` means "must exist".
  headerChecks?: { name: string; contains: string }[];
}

export interface AssertionResult {
  check: string;
  passed: boolean;
  detail: string;
}

export interface AssertionInput {
  statusCode: number;
  expectedStatus: number | null;
  responseTimeMs: number;
  responseHeaders: Record<string, string>;
  responseBody: string;
}

export interface AssertionOutcome {
  // null = nothing was asserted at all.
  passed: boolean | null;
  results: AssertionResult[];
}

const MAX_CHECKS = 20;
const MAX_TEXT_LENGTH = 1000;

function cleanText(value: unknown, max = MAX_TEXT_LENGTH): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

// Cleans whatever came over the wire into a safe ApiAssertions object.
// Returns null when no check is left, so the column can stay empty.
export function sanitizeAssertions(raw: unknown): ApiAssertions | null {
  if (!raw || typeof raw !== 'object') return null;
  const input = raw as Record<string, unknown>;
  const result: ApiAssertions = {};

  const maxTime = Number(input.maxResponseTimeMs);
  if (input.maxResponseTimeMs != null && Number.isFinite(maxTime) && maxTime > 0) {
    result.maxResponseTimeMs = Math.min(Math.round(maxTime), 600000);
  }

  const bodyContains = cleanText(input.bodyContains).trim();
  if (bodyContains) result.bodyContains = bodyContains;

  if (Array.isArray(input.jsonChecks)) {
    const checks = input.jsonChecks
      .map((item) => {
        const entry = (item ?? {}) as Record<string, unknown>;
        return { path: cleanText(entry.path, 200).trim(), equals: cleanText(entry.equals) };
      })
      .filter((check) => check.path)
      .slice(0, MAX_CHECKS);
    if (checks.length > 0) result.jsonChecks = checks;
  }

  if (Array.isArray(input.headerChecks)) {
    const checks = input.headerChecks
      .map((item) => {
        const entry = (item ?? {}) as Record<string, unknown>;
        return { name: cleanText(entry.name, 200).trim(), contains: cleanText(entry.contains) };
      })
      .filter((check) => check.name)
      .slice(0, MAX_CHECKS);
    if (checks.length > 0) result.headerChecks = checks;
  }

  return Object.keys(result).length > 0 ? result : null;
}

// Reads "a.b[0].c" or "a.b.0.c" from parsed JSON.
function readJsonPath(root: unknown, path: string): { found: boolean; value: unknown } {
  const parts = path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean);

  let current: unknown = root;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return { found: false, value: undefined };
    const container = current as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(container, part)) return { found: false, value: undefined };
    current = container[part];
  }
  return { found: true, value: current };
}

function valueToText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '';
  return JSON.stringify(value);
}

export function evaluateAssertions(
  assertions: ApiAssertions | null | undefined,
  input: AssertionInput,
): AssertionOutcome {
  const results: AssertionResult[] = [];

  if (input.expectedStatus != null) {
    const ok = input.statusCode === input.expectedStatus;
    results.push({
      check: `Status is ${input.expectedStatus}`,
      passed: ok,
      detail: `Got ${input.statusCode}`,
    });
  }

  if (assertions?.maxResponseTimeMs != null) {
    const ok = input.responseTimeMs <= assertions.maxResponseTimeMs;
    results.push({
      check: `Response time at most ${assertions.maxResponseTimeMs} ms`,
      passed: ok,
      detail: `Took ${input.responseTimeMs} ms`,
    });
  }

  if (assertions?.bodyContains) {
    const ok = input.responseBody.includes(assertions.bodyContains);
    results.push({
      check: `Body contains "${assertions.bodyContains}"`,
      passed: ok,
      detail: ok ? 'Text found' : 'Text not found in the response body',
    });
  }

  if (assertions?.jsonChecks?.length) {
    let parsed: unknown;
    let parseFailed = false;
    try {
      parsed = JSON.parse(input.responseBody);
    } catch {
      parseFailed = true;
    }
    for (const check of assertions.jsonChecks) {
      const label = check.equals === '' ? `JSON "${check.path}" exists` : `JSON "${check.path}" equals "${check.equals}"`;
      if (parseFailed) {
        results.push({ check: label, passed: false, detail: 'Response body is not valid JSON' });
        continue;
      }
      const found = readJsonPath(parsed, check.path);
      if (!found.found) {
        results.push({ check: label, passed: false, detail: 'Path not found in the response' });
        continue;
      }
      if (check.equals === '') {
        results.push({ check: label, passed: true, detail: 'Value present' });
        continue;
      }
      const actual = valueToText(found.value);
      results.push({
        check: label,
        passed: actual === check.equals,
        detail: `Got "${actual.slice(0, 200)}"`,
      });
    }
  }

  if (assertions?.headerChecks?.length) {
    const lowered: Record<string, string> = {};
    Object.entries(input.responseHeaders).forEach(([name, value]) => {
      lowered[name.toLowerCase()] = value;
    });
    for (const check of assertions.headerChecks) {
      const actual = lowered[check.name.toLowerCase()];
      const label =
        check.contains === ''
          ? `Header "${check.name}" exists`
          : `Header "${check.name}" contains "${check.contains}"`;
      if (actual === undefined) {
        results.push({ check: label, passed: false, detail: 'Header not found' });
      } else if (check.contains === '') {
        results.push({ check: label, passed: true, detail: 'Header present' });
      } else {
        results.push({
          check: label,
          passed: actual.toLowerCase().includes(check.contains.toLowerCase()),
          detail: `Got "${actual.slice(0, 200)}"`,
        });
      }
    }
  }

  return {
    passed: results.length === 0 ? null : results.every((result) => result.passed),
    results,
  };
}
