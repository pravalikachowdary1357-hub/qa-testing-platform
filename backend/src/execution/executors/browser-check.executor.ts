import { assertPublicHttpUrl, type OutboundPolicy } from '../../common/safe-fetch.util';
import { analyzeSecurityHeaders, type SecurityHeaderReport } from './security-headers';

// One "browser check": open a page in headless Chromium, verify a few simple
// things, keep a screenshot. Runs ONLY inside the worker. Playwright is loaded
// on demand so the API and a worker without it keep working.
//
// Safety: every request the page makes (the page itself, redirects, images,
// scripts, XHR) passes the same checks as an API test before it leaves the
// browser: http(s) only, no private or internal addresses, no infrastructure
// ports, and the target policy. Saved credential headers are added ONLY to
// requests going to the page's own host, never to third parties.

export interface BrowserRunSpec {
  url: string;
  expectedTitleContains: string | null;
  expectedText: string | null;
  expectedStatus: number | null;
  /** Credential headers from the vault. Sent only to the page's own host. */
  headers: Record<string, string>;
  timeoutMs?: number;
  /** CHECK (default) opens one page and checks it. DISCOVER lists the pages of the same site instead. */
  mode?: 'CHECK' | 'DISCOVER';
  /** DISCOVER only: how many pages to open at most. */
  maxPages?: number;
}

export interface BrowserCheck {
  check: string;
  passed: boolean;
  detail: string;
}

export interface BrowserRunResult {
  status: 'PASSED' | 'FAILED' | 'ERROR';
  finalUrl: string | null;
  httpStatus: number | null;
  title: string | null;
  checks: BrowserCheck[];
  consoleMessages: string[];
  blockedRequests: string[];
  failedRequestCount: number;
  /** Time the page took to load (navigation only), in milliseconds. Informational, never fails the check. */
  loadMs?: number | null;
  /** Passive look at the security headers the page sent. Informational, never fails the check. */
  security?: SecurityHeaderReport | null;
  durationMs: number;
  errorMessage: string | null;
}

export interface BrowserRunOutput {
  result: BrowserRunResult;
  screenshot: Buffer | null;
}

// The small slice of Playwright this file uses (kept loose so no Playwright types are needed to build).
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface PlaywrightLike {
  chromium: { launch(options?: Record<string, unknown>): Promise<any> };
}

export interface BrowserExecutorOptions {
  signal?: AbortSignal;
  outbound: OutboundPolicy;
  /** Target policy check; throws to block (enforce mode), may log and return (report mode). */
  policyCheck: (url: URL) => Promise<void>;
  /** Test seam. */
  loadPlaywright?: () => PlaywrightLike;
}

export const PLAYWRIGHT_MISSING_MESSAGE =
  'Playwright is not installed on this worker. On the worker computer run: npm install --no-save playwright   and then: npx playwright install chromium';

const MAX_CONSOLE_LINES = 50;
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;

function defaultLoad(): PlaywrightLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('playwright') as PlaywrightLike;
}

/**
 * Every request a page makes (the page itself, redirects, images, scripts, XHR) goes through this before it leaves
 * the browser: http(s) only, public addresses only, no infrastructure ports, and the target policy. Credential
 * headers are added only to requests for the page's own host. Shared by browser checks and page discovery.
 */
export async function installRequestGuard(
  page: any,
  o: { startUrl: URL; headers: Record<string, string>; outbound: OutboundPolicy; policyCheck: (url: URL) => Promise<void>; blocked: string[] },
): Promise<void> {
  await page.route('**/*', async (route: any) => {
    const request = route.request();
    let target: URL;
    try {
      target = new URL(request.url());
    } catch {
      return route.abort('blockedbyclient');
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return route.abort('blockedbyclient');
    try {
      await assertPublicHttpUrl(target.toString(), { policy: o.outbound });
      await o.policyCheck(target);
    } catch (error) {
      if (o.blocked.length < 20) o.blocked.push(`${target.host}: ${error instanceof Error ? error.message : 'blocked'}`);
      return route.abort('blockedbyclient');
    }
    const sameHost = target.host === o.startUrl.host;
    if (sameHost && Object.keys(o.headers).length > 0) {
      return route.continue({ headers: { ...request.headers(), ...o.headers } });
    }
    return route.continue();
  });
}

export async function executeBrowserCheck(spec: BrowserRunSpec, options: BrowserExecutorOptions): Promise<BrowserRunOutput> {
  const started = Date.now();
  const result: BrowserRunResult = {
    status: 'ERROR', finalUrl: null, httpStatus: null, title: null, checks: [], consoleMessages: [],
    blockedRequests: [], failedRequestCount: 0, loadMs: null, security: null, durationMs: 0, errorMessage: null,
  };
  const finish = (screenshot: Buffer | null = null): BrowserRunOutput => {
    result.durationMs = Date.now() - started;
    return { result, screenshot };
  };

  let pw: PlaywrightLike;
  try {
    pw = (options.loadPlaywright ?? defaultLoad)();
  } catch {
    result.errorMessage = PLAYWRIGHT_MISSING_MESSAGE;
    return finish();
  }

  let startUrl: URL;
  try {
    startUrl = new URL(spec.url);
    if (startUrl.protocol !== 'http:' && startUrl.protocol !== 'https:') throw new Error('not http(s)');
  } catch {
    result.errorMessage = 'The page address must be a valid http or https URL.';
    return finish();
  }

  let browser: any = null;
  let aborted = false;
  const onAbort = () => {
    aborted = true;
    if (browser) browser.close().catch(() => undefined);
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  let screenshot: Buffer | null = null;

  try {
    browser = await pw.chromium.launch({ headless: true });
    if (aborted) throw new Error('aborted');
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: false,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();

    await installRequestGuard(page, { startUrl, headers: spec.headers, outbound: options.outbound, policyCheck: options.policyCheck, blocked: result.blockedRequests });
    page.on('console', (message: any) => {
      const type = String(message.type());
      if ((type === 'error' || type === 'warning') && result.consoleMessages.length < MAX_CONSOLE_LINES) {
        result.consoleMessages.push(`[${type}] ${String(message.text()).slice(0, 300)}`);
      }
    });
    page.on('requestfailed', () => {
      result.failedRequestCount += 1;
    });

    const navStarted = Date.now();
    const response = await page.goto(startUrl.toString(), { waitUntil: 'load', timeout: spec.timeoutMs ?? 30000 });
    result.loadMs = Date.now() - navStarted;
    result.httpStatus = response ? response.status() : null;
    result.finalUrl = page.url();
    result.title = await page.title();
    try {
      const rawHeaders = response && typeof response.headers === 'function' ? (response.headers() as Record<string, string>) : null;
      result.security = analyzeSecurityHeaders(rawHeaders, result.finalUrl);
    } catch {
      /* the security look is a bonus; it must never fail the check */
    }

    // Checks. Status is always checked: a specific one if given, otherwise "not an error page".
    if (spec.expectedStatus != null) {
      result.checks.push({
        check: `HTTP status is ${spec.expectedStatus}`,
        passed: result.httpStatus === spec.expectedStatus,
        detail: `Status was ${result.httpStatus ?? 'none'}.`,
      });
    } else {
      const ok = result.httpStatus !== null && result.httpStatus < 400;
      result.checks.push({ check: 'Page loads without an error status', passed: ok, detail: `Status was ${result.httpStatus ?? 'none'}.` });
    }
    if (spec.expectedTitleContains) {
      const title = result.title ?? '';
      result.checks.push({
        check: `Title contains "${spec.expectedTitleContains}"`,
        passed: title.includes(spec.expectedTitleContains),
        detail: `Title was "${title.slice(0, 200)}".`,
      });
    }
    if (spec.expectedText) {
      const bodyText: string = await page.locator('body').innerText({ timeout: 5000 });
      result.checks.push({
        check: `Page shows the text "${spec.expectedText}"`,
        passed: bodyText.includes(spec.expectedText),
        detail: bodyText.includes(spec.expectedText) ? 'The text was found.' : 'The text was not found on the page.',
      });
    }

    try {
      let shot: Buffer = await page.screenshot({ type: 'png', fullPage: true });
      if (shot.length > MAX_SCREENSHOT_BYTES) shot = await page.screenshot({ type: 'png', fullPage: false });
      if (shot.length <= MAX_SCREENSHOT_BYTES) screenshot = shot;
    } catch {
      /* a missing screenshot must not fail the check */
    }

    result.status = result.checks.every((c) => c.passed) ? 'PASSED' : 'FAILED';
    return finish(screenshot);
  } catch (error) {
    if (aborted) {
      result.errorMessage = 'The run was stopped';
    } else {
      const raw = error instanceof Error ? error.message : 'The browser check failed';
      const blocked = result.blockedRequests[0];
      result.errorMessage = (blocked && /BLOCKED_BY_CLIENT|blockedbyclient/i.test(raw) ? `The page was blocked: ${blocked}` : raw.split('\n')[0]).slice(0, 400);
    }
    return finish(screenshot);
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    if (browser) await browser.close().catch(() => undefined);
  }
}
