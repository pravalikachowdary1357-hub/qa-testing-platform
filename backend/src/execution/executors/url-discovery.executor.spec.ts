import { clampMaxPages, executeUrlDiscovery, followableLink, type DiscoverySpec } from './url-discovery.executor';
import { PLAYWRIGHT_MISSING_MESSAGE, type PlaywrightLike } from './browser-check.executor';

const outbound = { allowPrivate: true, allowedPorts: null, deniedPorts: new Set<number>() };
const spec = (over: Partial<DiscoverySpec> = {}): DiscoverySpec => ({ url: 'http://site.test/', maxPages: 10, ...over });

interface Site { [url: string]: { status?: number; title?: string; links?: string[]; fail?: boolean } }

// A tiny stand-in for Playwright: pages come from a map; links are returned as absolute addresses.
function fakePlaywright(site: Site, opts: { hang?: boolean } = {}) {
  const opened: string[] = [];
  let closes = 0;
  let current = '';
  const page = {
    route: async () => undefined,
    goto: async (url: string) => {
      if (opts.hang) return new Promise((_, reject) => { const t = setInterval(() => { if (closes > 0) { clearInterval(t); reject(new Error('Target closed')); } }, 5); });
      opened.push(url);
      const entry = site[url];
      if (!entry || entry.fail) throw new Error('net::ERR_FAILED');
      current = url;
      return { status: () => entry.status ?? 200 };
    },
    url: () => current,
    title: async () => site[current]?.title ?? 'T',
    $$eval: async () => (site[current]?.links ?? []).slice(),
  };
  const browser = { newContext: async () => ({ newPage: async () => page }), close: async () => { closes += 1; } };
  const pw: PlaywrightLike = { chromium: { launch: async () => browser } };
  return { pw, opened, closed: () => closes };
}

const run = (s: DiscoverySpec, f: { pw: PlaywrightLike }, extra: Record<string, unknown> = {}) =>
  executeUrlDiscovery(s, { outbound, policyCheck: async () => undefined, loadPlaywright: () => f.pw, ...extra });

describe('followableLink', () => {
  const base = 'http://site.test/a/';
  it('follows same-site pages, resolves relative links and drops the #fragment', () => {
    expect(followableLink('/about#team', base, 'site.test').url).toBe('http://site.test/about');
    expect(followableLink('b', base, 'site.test').url).toBe('http://site.test/a/b');
  });
  it('counts other sites and files as skipped, and never follows them', () => {
    expect(followableLink('http://other.test/x', base, 'site.test')).toEqual({ url: null, skipped: true });
    expect(followableLink('/report.pdf', base, 'site.test')).toEqual({ url: null, skipped: true });
  });
  it('never follows links that look like logout or delete', () => {
    expect(followableLink('/logout', base, 'site.test').url).toBeNull();
    expect(followableLink('/account/delete', base, 'site.test').url).toBeNull();
    expect(followableLink('/unsubscribe?id=1', base, 'site.test').url).toBeNull();
  });
  it('ignores mailto, tel and javascript links without counting them', () => {
    expect(followableLink('mailto:a@b.c', base, 'site.test')).toEqual({ url: null, skipped: false });
    expect(followableLink('javascript:void(0)', base, 'site.test')).toEqual({ url: null, skipped: false });
  });
});

describe('clampMaxPages', () => {
  it('defaults, and never allows more than 40', () => {
    expect(clampMaxPages(undefined)).toBe(15);
    expect(clampMaxPages(0)).toBe(15);
    expect(clampMaxPages(5)).toBe(5);
    expect(clampMaxPages(500)).toBe(40);
  });
});

describe('executeUrlDiscovery', () => {
  const site: Site = {
    'http://site.test/': { title: 'Home', links: ['http://site.test/about', 'http://site.test/shop', 'http://other.test/x', 'http://site.test/logout', 'http://site.test/a.pdf'] },
    'http://site.test/about': { title: 'About', links: ['http://site.test/', 'http://site.test/team'] },
    'http://site.test/shop': { title: 'Shop', status: 200, links: [] },
    'http://site.test/team': { title: 'Team', links: ['http://site.test/deep'] },
    'http://site.test/deep': { title: 'Too deep' },
  };

  it('lists same-site pages once each, skips other sites / files / logout, and respects the depth limit', async () => {
    const f = fakePlaywright(site);
    const { result } = await run(spec(), f);
    expect(result.status).toBe('PASSED');
    expect(result.pages.map((p) => p.url)).toEqual(['http://site.test/', 'http://site.test/about', 'http://site.test/shop', 'http://site.test/team']);
    expect(f.opened).not.toContain('http://site.test/logout');
    expect(f.opened).not.toContain('http://other.test/x');
    expect(f.opened).not.toContain('http://site.test/deep'); // depth 3
    expect(result.skippedLinks).toBe(3);
    expect(result.pages[0].title).toBe('Home');
    expect(f.closed()).toBeGreaterThan(0);
  });

  it('stops at the page limit and says it was cut short', async () => {
    const { result } = await run(spec({ maxPages: 2 }), fakePlaywright(site));
    expect(result.pages).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it('keeps going when a later page fails, and records the reason', async () => {
    const broken: Site = { ...site, 'http://site.test/shop': { fail: true } };
    const { result } = await run(spec(), fakePlaywright(broken));
    expect(result.status).toBe('PASSED');
    expect(result.pages.find((p) => p.url.endsWith('/shop'))?.error).toMatch(/ERR_FAILED/);
  });

  it('fails when the first page answers with an error status', async () => {
    const { result } = await run(spec(), fakePlaywright({ 'http://site.test/': { status: 503 } }));
    expect(result.status).toBe('FAILED');
    expect(result.errorMessage).toMatch(/503/);
  });

  it('reports an error when the first page cannot be opened at all', async () => {
    const { result } = await run(spec(), fakePlaywright({}));
    expect(result.status).toBe('ERROR');
    expect(result.errorMessage).toMatch(/ERR_FAILED/);
  });

  it('explains clearly when Playwright is not installed', async () => {
    const { result } = await executeUrlDiscovery(spec(), { outbound, policyCheck: async () => undefined, loadPlaywright: () => { throw new Error('nope'); } });
    expect(result.errorMessage).toBe(PLAYWRIGHT_MISSING_MESSAGE);
  });

  it('rejects a non-http address without launching anything', async () => {
    const launch = jest.fn();
    const { result } = await executeUrlDiscovery(spec({ url: 'file:///etc/passwd' }), { outbound, policyCheck: async () => undefined, loadPlaywright: () => ({ chromium: { launch } }) });
    expect(result.status).toBe('ERROR');
    expect(launch).not.toHaveBeenCalled();
  });

  it('stops when aborted', async () => {
    const f = fakePlaywright(site, { hang: true });
    const ctrl = new AbortController();
    const p = run(spec(), f, { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 30);
    const { result } = await p;
    expect(result.errorMessage).toBe('The run was stopped');
  });
});
