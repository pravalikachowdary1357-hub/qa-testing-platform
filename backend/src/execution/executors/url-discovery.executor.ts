import type { OutboundPolicy } from '../../common/safe-fetch.util';
import {
  installRequestGuard,
  PLAYWRIGHT_MISSING_MESSAGE,
  type PlaywrightLike,
} from './browser-check.executor';

// Page discovery: starting from one page, list the pages of the SAME site that its links lead to.
// Runs ONLY inside the worker, in the same guarded browser as a browser check.
//
// Deliberately limited:
//   * same host only (links to other sites are counted, never opened)
//   * a page limit (default 15, at most 40) and a depth limit of 2
//   * no logins: no stored credential is ever used, so only public pages are found
//   * links that look like logout / delete / unsubscribe are never opened, so crawling cannot change anything
//   * files (pdf, images, zip ...) are not opened

export interface DiscoverySpec {
  url: string;
  maxPages?: number;
  maxDepth?: number;
  timeoutMs?: number;
}

export interface DiscoveredPage {
  url: string;
  status: number | null;
  title: string | null;
  depth: number;
  error?: string;
}

export interface DiscoveryResult {
  status: 'PASSED' | 'FAILED' | 'ERROR';
  mode: 'DISCOVER';
  startUrl: string;
  pages: DiscoveredPage[];
  /** Links not opened: other sites, files, or addresses that look destructive. */
  skippedLinks: number;
  /** True when more pages were found than the page limit allowed. */
  truncated: boolean;
  blockedRequests: string[];
  durationMs: number;
  errorMessage: string | null;
}

export interface DiscoveryOutput {
  result: DiscoveryResult;
}

export interface DiscoveryOptions {
  signal?: AbortSignal;
  outbound: OutboundPolicy;
  policyCheck: (url: URL) => Promise<void>;
  loadPlaywright?: () => PlaywrightLike;
}

export const DEFAULT_MAX_PAGES = 15;
export const HARD_MAX_PAGES = 40;
const MAX_DEPTH = 2;
const MAX_LINKS_PER_PAGE = 300;
const FILE_EXTENSION = /\.(pdf|zip|gz|tar|png|jpe?g|gif|svg|webp|ico|bmp|css|js|mjs|json|xml|txt|csv|mp4|mp3|wav|woff2?|ttf|eot|exe|dmg|msi|docx?|xlsx?|pptx?)$/i;
const DESTRUCTIVE_PATH = /(log-?out|sign-?out|logoff|delete|remove|unsubscribe|destroy|reset-?password)/i;

export function clampMaxPages(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_MAX_PAGES;
  return Math.min(Math.floor(n), HARD_MAX_PAGES);
}

/** The page address to open for a link, or null when the link must not be followed. */
export function followableLink(href: string, base: string, startHost: string): { url: string | null; skipped: boolean } {
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return { url: null, skipped: false };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { url: null, skipped: false }; // mailto:, tel:, javascript: are not pages
  u.hash = '';
  if (u.host !== startHost) return { url: null, skipped: true };
  if (FILE_EXTENSION.test(u.pathname) || DESTRUCTIVE_PATH.test(u.pathname)) return { url: null, skipped: true };
  return { url: u.toString(), skipped: false };
}

function defaultLoad(): PlaywrightLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('playwright') as PlaywrightLike;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function executeUrlDiscovery(spec: DiscoverySpec, options: DiscoveryOptions): Promise<DiscoveryOutput> {
  const started = Date.now();
  const maxPages = clampMaxPages(spec.maxPages);
  const maxDepth = Math.min(spec.maxDepth ?? MAX_DEPTH, MAX_DEPTH);
  const result: DiscoveryResult = {
    status: 'ERROR', mode: 'DISCOVER', startUrl: spec.url, pages: [], skippedLinks: 0, truncated: false,
    blockedRequests: [], durationMs: 0, errorMessage: null,
  };
  const finish = (): DiscoveryOutput => {
    result.durationMs = Date.now() - started;
    return { result };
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
  startUrl.hash = '';

  let browser: any = null;
  let aborted = false;
  const onAbort = () => {
    aborted = true;
    if (browser) browser.close().catch(() => undefined);
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    browser = await pw.chromium.launch({ headless: true });
    if (aborted) throw new Error('aborted');
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: false, serviceWorkers: 'block' });
    const page = await context.newPage();
    // No credentials: the guard gets an empty header set, so nothing private is ever attached.
    await installRequestGuard(page, { startUrl, headers: {}, outbound: options.outbound, policyCheck: options.policyCheck, blocked: result.blockedRequests });

    const queue: Array<{ url: string; depth: number }> = [{ url: startUrl.toString(), depth: 0 }];
    const seen = new Set<string>([startUrl.toString()]);
    const deadline = started + (spec.timeoutMs ?? 120_000);

    while (queue.length > 0 && !aborted) {
      if (result.pages.length >= maxPages) {
        result.truncated = true;
        break;
      }
      if (Date.now() > deadline) {
        result.truncated = true;
        break;
      }
      const next = queue.shift() as { url: string; depth: number };
      const entry: DiscoveredPage = { url: next.url, status: null, title: null, depth: next.depth };
      try {
        const response = await page.goto(next.url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
        entry.status = response ? response.status() : null;
        entry.title = String(await page.title()).slice(0, 200);
        if (next.depth < maxDepth && (entry.status === null || entry.status < 400)) {
          const hrefs: string[] = await page.$$eval('a[href]', (els: any[]) => els.slice(0, 300).map((a: any) => String(a.href)));
          for (const href of hrefs.slice(0, MAX_LINKS_PER_PAGE)) {
            const link = followableLink(href, page.url(), startUrl.host);
            if (link.skipped) result.skippedLinks += 1;
            if (!link.url || seen.has(link.url)) continue;
            seen.add(link.url);
            queue.push({ url: link.url, depth: next.depth + 1 });
          }
        }
      } catch (error) {
        if (aborted) break;
        if (next.depth === 0) throw error;
        entry.error = (error instanceof Error ? error.message : 'Could not open the page').split('\n')[0].slice(0, 200);
      }
      result.pages.push(entry);
    }

    if (aborted) {
      result.errorMessage = 'The run was stopped';
      return finish();
    }
    const first = result.pages[0];
    result.status = first && first.status !== null && first.status < 400 ? 'PASSED' : 'FAILED';
    if (result.status === 'FAILED') result.errorMessage = `The first page answered with status ${first?.status ?? 'none'}.`;
    return finish();
  } catch (error) {
    if (aborted) {
      result.errorMessage = 'The run was stopped';
    } else {
      const raw = error instanceof Error ? error.message : 'Page discovery failed';
      const blocked = result.blockedRequests[0];
      result.errorMessage = (blocked && /BLOCKED_BY_CLIENT|blockedbyclient/i.test(raw) ? `The page was blocked: ${blocked}` : raw.split('\n')[0]).slice(0, 400);
    }
    return finish();
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    if (browser) await browser.close().catch(() => undefined);
  }
}
