import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import {
  BlockedTargetError,
  assertPublicHttpUrl,
  isBlockedAddress,
  readOutboundPolicy,
  safeFetch,
  type OutboundPolicy,
} from './safe-fetch.util';

const publicPolicy: OutboundPolicy = readOutboundPolicy({} as NodeJS.ProcessEnv);
const privatePolicy: OutboundPolicy = { ...publicPolicy, allowPrivate: true };

type StubLookup = (
  hostname: string,
  options: { all: true },
  callback: (error: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void,
) => void;

function stubLookup(table: Record<string, string[]>): StubLookup {
  return (hostname, _options, callback) => {
    const addresses = table[hostname];
    if (!addresses) {
      callback(Object.assign(new Error('not found'), { code: 'ENOTFOUND' }), []);
      return;
    }
    callback(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );
  };
}

describe('isBlockedAddress', () => {
  const blockedAddresses = [
    '127.0.0.1',
    '127.255.255.254',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fe80::1%eth0',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001:db8::1',
    '[::1]',
    'not-an-ip',
    '',
  ];
  const publicAddresses = [
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '172.15.255.255',
    '172.32.0.1',
    '100.63.255.255',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
  ];

  it.each(blockedAddresses)('blocks %j', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(publicAddresses)('allows %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

describe('assertPublicHttpUrl', () => {
  it.each([
    'http://127.0.0.1/',
    'http://localhost/',
    'http://2130706433/', // decimal form of 127.0.0.1
    'http://0x7f000001/', // hex form
    'http://0177.0.0.1/', // octal form
    'http://127.1/', // short form
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.internal/',
  ])('refuses %s', async (url) => {
    const lookup = stubLookup({ localhost: ['127.0.0.1', '::1'], 'metadata.internal': ['169.254.169.254'] });
    await expect(assertPublicHttpUrl(url, { policy: publicPolicy, lookup })).rejects.toBeInstanceOf(
      BlockedTargetError,
    );
  });

  it('refuses a host when any one of its addresses is private', async () => {
    const lookup = stubLookup({ 'mixed.test': ['93.184.216.34', '10.0.0.5'] });
    await expect(assertPublicHttpUrl('http://mixed.test/', { policy: publicPolicy, lookup })).rejects.toThrow(
      /private or internal/,
    );
  });

  it('accepts a public host', async () => {
    const lookup = stubLookup({ 'example.test': ['93.184.216.34'] });
    await expect(assertPublicHttpUrl('https://example.test/path', { policy: publicPolicy, lookup })).resolves.toBeUndefined();
  });

  it('refuses unresolvable hosts, other schemes and malformed urls', async () => {
    const lookup = stubLookup({});
    await expect(assertPublicHttpUrl('http://nope.test/', { policy: publicPolicy, lookup })).rejects.toThrow(/resolve/);
    await expect(assertPublicHttpUrl('file:///etc/passwd', { policy: publicPolicy, lookup })).rejects.toThrow(/Only http/);
    await expect(assertPublicHttpUrl('gopher://example.test/', { policy: publicPolicy, lookup })).rejects.toThrow(/Only http/);
    await expect(assertPublicHttpUrl('not a url', { policy: publicPolicy, lookup })).rejects.toThrow(/not valid/);
  });

  it('refuses infrastructure ports and honours a strict allow-list', async () => {
    const lookup = stubLookup({ 'example.test': ['93.184.216.34'] });
    for (const port of [22, 25, 3306, 5432, 6379, 27017]) {
      await expect(
        assertPublicHttpUrl(`http://example.test:${port}/`, { policy: publicPolicy, lookup }),
      ).rejects.toThrow(/port/);
    }
    await expect(
      assertPublicHttpUrl('http://example.test:8080/', { policy: publicPolicy, lookup }),
    ).resolves.toBeUndefined();

    const strict = readOutboundPolicy({ OUTBOUND_ALLOWED_PORTS: '80,443' } as unknown as NodeJS.ProcessEnv);
    await expect(assertPublicHttpUrl('http://example.test:8080/', { policy: strict, lookup })).rejects.toThrow(
      /allowed test ports/,
    );
    await expect(assertPublicHttpUrl('https://example.test/', { policy: strict, lookup })).resolves.toBeUndefined();
  });
});

describe('readOutboundPolicy', () => {
  const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

  it('does not allow private targets by default', () => {
    expect(readOutboundPolicy(env({})).allowPrivate).toBe(false);
  });

  it('honours the private-target flag outside production', () => {
    expect(readOutboundPolicy(env({ ALLOW_PRIVATE_TEST_TARGETS: 'true' })).allowPrivate).toBe(true);
  });

  it('ignores the private-target flag in production unless confirmed twice', () => {
    expect(readOutboundPolicy(env({ ALLOW_PRIVATE_TEST_TARGETS: 'true', NODE_ENV: 'production' })).allowPrivate).toBe(false);
    expect(
      readOutboundPolicy(
        env({
          ALLOW_PRIVATE_TEST_TARGETS: 'true',
          NODE_ENV: 'production',
          ALLOW_PRIVATE_TEST_TARGETS_IN_PRODUCTION: 'true',
        }),
      ).allowPrivate,
    ).toBe(true);
  });

  it('adds extra denied ports from configuration', () => {
    expect(readOutboundPolicy(env({ OUTBOUND_DENIED_PORTS: '9999, abc, 70000' })).deniedPorts.has(9999)).toBe(true);
  });
});

describe('safeFetch', () => {
  let server: http.Server;
  let base: string;
  const seen: Array<{ url: string; method: string; headers: http.IncomingHttpHeaders; body: string }> = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        seen.push({ url: req.url ?? '', method: req.method ?? '', headers: req.headers, body: Buffer.concat(chunks).toString() });
        const url = new URL(req.url ?? '/', 'http://x');
        switch (url.pathname) {
          case '/ok':
            res.writeHead(200, { 'content-type': 'text/plain' }).end('hello');
            break;
          case '/gzip':
            res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('zipped body'));
            break;
          case '/empty':
            res.writeHead(204).end();
            break;
          case '/redirect':
            res.writeHead(302, { location: '/ok' }).end();
            break;
          case '/redirect-post':
            res.writeHead(303, { location: '/ok' }).end();
            break;
          case '/loop':
            res.writeHead(302, { location: '/loop' }).end();
            break;
          case '/to-other-origin':
            res.writeHead(302, { location: url.searchParams.get('to') ?? '/ok' }).end();
            break;
          case '/slow':
            setTimeout(() => res.writeHead(200).end('late'), 2000).unref();
            break;
          default:
            res.writeHead(404).end('missing');
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    seen.length = 0;
  });

  it('blocks a loopback target under the default policy', async () => {
    await expect(safeFetch(`${base}/ok`, {}, { policy: publicPolicy })).rejects.toBeInstanceOf(BlockedTargetError);
    expect(seen).toHaveLength(0);
  });

  it('fetches from a private target only when the policy allows it', async () => {
    const response = await safeFetch(`${base}/ok`, {}, { policy: privatePolicy });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('hello');
  });

  it('sends the method, headers and body', async () => {
    const response = await safeFetch(
      `${base}/ok`,
      { method: 'POST', headers: { 'X-Test': 'yes', 'Content-Type': 'application/json' }, body: '{"a":1}' },
      { policy: privatePolicy },
    );
    expect(response.status).toBe(200);
    expect(seen[0]).toMatchObject({ method: 'POST', body: '{"a":1}' });
    expect(seen[0].headers['x-test']).toBe('yes');
    expect(seen[0].headers['content-length']).toBe('7');
  });

  it('decodes compressed bodies', async () => {
    const response = await safeFetch(`${base}/gzip`, {}, { policy: privatePolicy });
    expect(await response.text()).toBe('zipped body');
  });

  it('handles responses without a body', async () => {
    const response = await safeFetch(`${base}/empty`, {}, { policy: privatePolicy });
    expect(response.status).toBe(204);
    expect(response.ok).toBe(true);
  });

  it('returns error statuses instead of throwing', async () => {
    const response = await safeFetch(`${base}/nothing-here`, {}, { policy: privatePolicy });
    expect(response.status).toBe(404);
    expect(response.ok).toBe(false);
  });

  it('follows redirects and turns a 303 after POST into GET', async () => {
    const followed = await safeFetch(`${base}/redirect`, {}, { policy: privatePolicy });
    expect(await followed.text()).toBe('hello');

    seen.length = 0;
    const posted = await safeFetch(
      `${base}/redirect-post`,
      { method: 'POST', body: 'payload', headers: { 'content-type': 'text/plain' } },
      { policy: privatePolicy },
    );
    expect(posted.status).toBe(200);
    expect(seen.map((entry) => entry.method)).toEqual(['POST', 'GET']);
    expect(seen[1].body).toBe('');
  });

  it('stops after too many redirects', async () => {
    await expect(safeFetch(`${base}/loop`, {}, { policy: privatePolicy, maxRedirects: 3 })).rejects.toThrow(/Too many redirects/);
  });

  it('runs the extra policy check on every hop', async () => {
    const checked: string[] = [];
    await expect(
      safeFetch(
        `${base}/redirect`,
        {},
        {
          policy: privatePolicy,
          policyCheck: (url) => {
            checked.push(url.pathname);
            if (url.pathname === '/ok') throw new BlockedTargetError('second hop refused');
          },
        },
      ),
    ).rejects.toThrow(/second hop refused/);
    expect(checked).toEqual(['/redirect', '/ok']);
  });

  it('removes credentials when a redirect leaves the original site', async () => {
    const other = http.createServer((req, res) => {
      seen.push({ url: req.url ?? '', method: req.method ?? '', headers: req.headers, body: 'other-origin' });
      res.writeHead(200).end('other');
    });
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const otherBase = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    try {
      const response = await safeFetch(
        `${base}/to-other-origin?to=${encodeURIComponent(`${otherBase}/landing`)}`,
        { headers: { Authorization: 'Bearer secret', Cookie: 'sid=1', 'X-Keep': 'ok' } },
        { policy: privatePolicy },
      );
      expect(await response.text()).toBe('other');
      const landing = seen.find((entry) => entry.body === 'other-origin');
      expect(landing?.headers.authorization).toBeUndefined();
      expect(landing?.headers.cookie).toBeUndefined();
      expect(landing?.headers['x-keep']).toBe('ok');
    } finally {
      other.closeAllConnections();
      await new Promise((resolve) => other.close(resolve));
    }
  });

  it('keeps credentials on same-origin redirects', async () => {
    await safeFetch(`${base}/redirect`, { headers: { Authorization: 'Bearer secret' } }, { policy: privatePolicy });
    expect(seen[1].headers.authorization).toBe('Bearer secret');
  });

  it('aborts when the caller cancels', async () => {
    const controller = new AbortController();
    const pending = safeFetch(`${base}/slow`, { signal: controller.signal }, { policy: privatePolicy });
    setTimeout(() => controller.abort(), 100);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('closes the DNS-rebinding gap: the address that is checked is the address that is connected to', async () => {
    // A hostile DNS server answers with a public address first and loopback
    // afterwards. Only one answer is ever used, so the second never matters;
    // here the first answer is private and must be refused at connect time.
    let calls = 0;
    const rebinding: StubLookup = (_hostname, _options, callback) => {
      calls += 1;
      const address = calls === 1 ? '127.0.0.1' : '93.184.216.34';
      callback(null, [{ address, family: 4 }]);
    };
    await expect(safeFetch('http://rebind.test/ok', {}, { policy: publicPolicy, lookup: rebinding })).rejects.toBeInstanceOf(
      BlockedTargetError,
    );
    expect(calls).toBe(1); // a single answer is used for both the check and the connection
    expect(seen).toHaveLength(0);
  });

  it('refuses IP-literal targets without any DNS lookup', async () => {
    let lookups = 0;
    const counting: StubLookup = (_h, _o, cb) => {
      lookups += 1;
      cb(null, []);
    };
    await expect(safeFetch('http://169.254.169.254/latest/meta-data/', {}, { policy: publicPolicy, lookup: counting })).rejects.toBeInstanceOf(BlockedTargetError);
    await expect(safeFetch('http://[::ffff:7f00:1]/', {}, { policy: publicPolicy, lookup: counting })).rejects.toBeInstanceOf(BlockedTargetError);
    await expect(safeFetch('http://2130706433/', {}, { policy: publicPolicy, lookup: counting })).rejects.toBeInstanceOf(BlockedTargetError);
    expect(lookups).toBe(0);
  });

  it('reports unresolvable hosts as blocked targets', async () => {
    await expect(safeFetch('http://nope.test/', {}, { policy: publicPolicy, lookup: stubLookup({}) })).rejects.toThrow(/resolve/);
  });

  it('refuses a host that resolves to a private address', async () => {
    const lookup = stubLookup({ 'private.test': ['10.0.0.8'] });
    await expect(
      safeFetch('http://private.test/ok', {}, { policy: publicPolicy, lookup }),
    ).rejects.toBeInstanceOf(BlockedTargetError);
  });
});
