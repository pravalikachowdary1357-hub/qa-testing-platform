import { executeBrowserCheck, PLAYWRIGHT_MISSING_MESSAGE, type BrowserRunSpec, type PlaywrightLike } from './browser-check.executor';

const outbound = { allowPrivate: true, allowedPorts: null, deniedPorts: new Set<number>() };
const spec = (over: Partial<BrowserRunSpec> = {}): BrowserRunSpec => ({
  url: 'http://app.test/home', expectedTitleContains: null, expectedText: null, expectedStatus: null, headers: {}, ...over,
});

interface Fake {
  pw: PlaywrightLike;
  continued: Array<{ url: string; headers?: Record<string, string> }>;
  aborted: string[];
  closed: () => number;
}

// A tiny stand-in for Playwright: goto() sends the main page request, plus any
// extra sub-requests, through the route handler the executor installed.
function fakePlaywright(opts: { title?: string; body?: string; status?: number; subrequests?: string[]; hang?: boolean } = {}): Fake {
  const continued: Fake['continued'] = [];
  const aborted: string[] = [];
  let closes = 0;
  let handler: ((route: any) => Promise<void>) | null = null;
  const listeners: Record<string, (arg?: any) => void> = {};
  const makeRoute = (url: string) => ({
    request: () => ({ url: () => url, headers: () => ({ accept: '*/*' }) }),
    continue: async (o?: { headers?: Record<string, string> }) => { continued.push({ url, headers: o?.headers }); },
    abort: async (reason: string) => { aborted.push(`${url} ${reason}`); },
  });
  const page = {
    route: async (_p: string, h: (route: any) => Promise<void>) => { handler = h; },
    on: (event: string, cb: (arg?: any) => void) => { listeners[event] = cb; },
    goto: async (url: string) => {
      if (opts.hang) return new Promise((_, reject) => { const t = setInterval(() => { if (closes > 0) { clearInterval(t); reject(new Error('Target closed')); } }, 5); });
      await handler!(makeRoute(url));
      for (const sub of opts.subrequests ?? []) await handler!(makeRoute(sub));
      listeners.console?.({ type: () => 'error', text: () => 'boom' });
      return { status: () => opts.status ?? 200 };
    },
    url: () => 'http://app.test/home',
    title: async () => opts.title ?? 'Home',
    locator: () => ({ innerText: async () => opts.body ?? 'Welcome' }),
    screenshot: async () => Buffer.from('png-bytes'),
  };
  const browser = {
    newContext: async () => ({ newPage: async () => page }),
    close: async () => { closes += 1; },
  };
  return { pw: { chromium: { launch: async () => browser } }, continued, aborted, closed: () => closes };
}

const run = (s: BrowserRunSpec, f: Fake, extra: Partial<Parameters<typeof executeBrowserCheck>[1]> = {}) =>
  executeBrowserCheck(s, { outbound, policyCheck: async () => undefined, loadPlaywright: () => f.pw, ...extra });

describe('executeBrowserCheck', () => {
  it('passes when the page, title and text match, and keeps a screenshot', async () => {
    const f = fakePlaywright({ title: 'My Shop - Home', body: 'Welcome back' });
    const { result, screenshot } = await run(spec({ expectedTitleContains: 'My Shop', expectedText: 'Welcome' }), f);
    expect(result.status).toBe('PASSED');
    expect(result.checks).toHaveLength(3);
    expect(screenshot?.toString()).toBe('png-bytes');
    expect(result.consoleMessages[0]).toContain('boom');
    expect(f.closed()).toBeGreaterThan(0);
  });

  it('fails with the reason when the title does not match', async () => {
    const f = fakePlaywright({ title: 'Error' });
    const { result } = await run(spec({ expectedTitleContains: 'My Shop' }), f);
    expect(result.status).toBe('FAILED');
    expect(result.checks.find((c) => !c.passed)?.detail).toContain('Error');
  });

  it('fails on an error status and honours a specific expected status', async () => {
    expect((await run(spec(), fakePlaywright({ status: 500 }))).result.status).toBe('FAILED');
    expect((await run(spec({ expectedStatus: 404 }), fakePlaywright({ status: 404 }))).result.status).toBe('PASSED');
  });

  it('blocks sub-requests the policy refuses, and records them', async () => {
    const f = fakePlaywright({ subrequests: ['http://evil.test/x.js'] });
    const { result } = await run(spec(), f, {
      policyCheck: async (u) => { if (u.hostname === 'evil.test') throw new Error('not a registered test target'); },
    });
    expect(f.aborted.some((a) => a.includes('evil.test'))).toBe(true);
    expect(result.blockedRequests[0]).toContain('evil.test');
  });

  it('refuses non-http(s) sub-requests', async () => {
    const f = fakePlaywright({ subrequests: ['file:///etc/passwd', 'ftp://x.test/a'] });
    await run(spec(), f);
    expect(f.aborted).toHaveLength(2);
  });

  it('sends credential headers only to the page\'s own host', async () => {
    const f = fakePlaywright({ subrequests: ['http://cdn.other.test/lib.js'] });
    await run(spec({ headers: { Authorization: 'Bearer abc' } }), f);
    const own = f.continued.find((c) => c.url.startsWith('http://app.test'));
    const other = f.continued.find((c) => c.url.startsWith('http://cdn.other.test'));
    expect(own?.headers?.Authorization).toBe('Bearer abc');
    expect(other?.headers).toBeUndefined();
  });

  it('blocks private addresses when private targets are not allowed', async () => {
    const f = fakePlaywright({ subrequests: ['http://127.0.0.1/admin'] });
    const { result } = await run(spec(), f, { outbound: { allowPrivate: false, allowedPorts: null, deniedPorts: new Set() } });
    expect(f.aborted.some((a) => a.includes('127.0.0.1'))).toBe(true);
    expect(result.blockedRequests.length).toBeGreaterThan(0);
  });

  it('explains clearly when Playwright is not installed', async () => {
    const { result } = await executeBrowserCheck(spec(), { outbound, policyCheck: async () => undefined, loadPlaywright: () => { throw new Error('Cannot find module'); } });
    expect(result.status).toBe('ERROR');
    expect(result.errorMessage).toBe(PLAYWRIGHT_MISSING_MESSAGE);
  });

  it('rejects a non-http address without launching anything', async () => {
    const launch = jest.fn();
    const { result } = await executeBrowserCheck(spec({ url: 'file:///etc/passwd' }), {
      outbound, policyCheck: async () => undefined, loadPlaywright: () => ({ chromium: { launch } }),
    });
    expect(result.status).toBe('ERROR');
    expect(launch).not.toHaveBeenCalled();
  });

  it('stops when aborted', async () => {
    const f = fakePlaywright({ hang: true });
    const ctrl = new AbortController();
    const p = run(spec(), f, { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 30);
    const { result } = await p;
    expect(result.status).toBe('ERROR');
    expect(result.errorMessage).toBe('The run was stopped');
  });
});
