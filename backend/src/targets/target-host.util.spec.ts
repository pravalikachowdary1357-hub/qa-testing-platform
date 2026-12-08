import {
  dnsRecordName,
  dnsRecordValue,
  evaluateTargetPolicy,
  generateVerificationToken,
  hostMatchesTarget,
  httpProofUrl,
  normalizeTargetHost,
  readPolicyMode,
  type PolicyTarget,
} from './target-host.util';

describe('normalizeTargetHost', () => {
  it.each([
    ['Example.COM', 'example.com'],
    ['https://Example.com:8443/some/path?x=1', 'example.com'],
    ['  api.example.com  ', 'api.example.com'],
    ['*.Example.com', '*.example.com'],
    ['http://203.0.113.9/', '203.0.113.9'],
    ['example.com.', 'example.com'],
  ])('normalises %j to %j', (input, expected) => {
    expect(normalizeTargetHost(input)).toBe(expected);
  });

  it.each(['', '   ', 'no_underscores.example.com', 'bad host.com', 'single', '-bad.example.com', '*.1.2.3.4', 'a..b.com', 'http://'])(
    'rejects %j',
    (input) => {
      expect(normalizeTargetHost(input)).toBeNull();
    },
  );
});

describe('proof locations', () => {
  it('uses the apex for wildcard targets', () => {
    expect(dnsRecordName('*.example.com')).toBe('_testsphere-verify.example.com');
    expect(dnsRecordName('api.example.com')).toBe('_testsphere-verify.api.example.com');
    expect(httpProofUrl('*.example.com')).toBe('https://example.com/.well-known/testsphere-verify.txt');
    expect(dnsRecordValue('ts-abc')).toBe('testsphere-verify=ts-abc');
  });
  it('creates unguessable, unique tokens', () => {
    const a = generateVerificationToken();
    expect(a).toMatch(/^ts-[0-9a-f]{32}$/);
    expect(generateVerificationToken()).not.toBe(a);
  });
});

describe('hostMatchesTarget', () => {
  it('matches exact hosts case-insensitively', () => {
    expect(hostMatchesTarget('example.com', 'EXAMPLE.com')).toBe(true);
    expect(hostMatchesTarget('example.com', 'api.example.com')).toBe(false);
  });
  it('lets a wildcard cover subdomains but not the apex or look-alikes', () => {
    expect(hostMatchesTarget('*.example.com', 'api.example.com')).toBe(true);
    expect(hostMatchesTarget('*.example.com', 'a.b.example.com')).toBe(true);
    expect(hostMatchesTarget('*.example.com', 'example.com')).toBe(false);
    expect(hostMatchesTarget('*.example.com', 'badexample.com')).toBe(false);
    expect(hostMatchesTarget('*.example.com', 'example.com.evil.test')).toBe(false);
  });
});

describe('readPolicyMode', () => {
  it('defaults to report mode', () => {
    expect(readPolicyMode(undefined)).toBe('report');
    expect(readPolicyMode('nonsense')).toBe('report');
    expect(readPolicyMode(' ENFORCE ')).toBe('enforce');
    expect(readPolicyMode('off')).toBe('off');
  });
});

describe('evaluateTargetPolicy', () => {
  const now = new Date('2026-12-04T00:00:00Z');
  const future = new Date('2027-06-01T00:00:00Z');
  const past = new Date('2026-01-01T00:00:00Z');
  const targets: PolicyTarget[] = [
    { id: 'ok', host: 'app.example.com', status: 'VERIFIED', expiresAt: future },
    { id: 'wild', host: '*.shop.example.com', status: 'VERIFIED', expiresAt: null },
    { id: 'pending', host: 'pending.example.com', status: 'PENDING', expiresAt: null },
    { id: 'susp', host: 'susp.example.com', status: 'SUSPENDED', expiresAt: future },
    { id: 'old', host: 'old.example.com', status: 'VERIFIED', expiresAt: past },
  ];
  const run = (mode: 'off' | 'report' | 'enforce', host: string, organizationId: string | null = 'org1') =>
    evaluateTargetPolicy({ mode, organizationId, urlHost: host, targets, now });

  it('allows a verified target in every mode', () => {
    for (const mode of ['off', 'report', 'enforce'] as const) {
      expect(run(mode, 'app.example.com')).toMatchObject({ allowed: true, wouldBlock: false });
    }
    expect(run('enforce', 'app.example.com').targetId).toBe('ok');
    expect(run('enforce', 'eu.shop.example.com').targetId).toBe('wild');
  });

  it('skips everything when off', () => {
    expect(run('off', 'unknown.test')).toMatchObject({ allowed: true, wouldBlock: false, reason: null });
  });

  it('reports but does not block in report mode', () => {
    const decision = run('report', 'unknown.test');
    expect(decision).toMatchObject({ allowed: true, wouldBlock: true });
    expect(decision.reason).toMatch(/not a registered test target/);
  });

  it.each([
    ['unknown.test', /not a registered test target/],
    ['pending.example.com', /not been verified/],
    ['susp.example.com', /suspended/],
    ['old.example.com', /expired/],
  ])('blocks %s when enforced', (host, reason) => {
    const decision = run('enforce', host);
    expect(decision).toMatchObject({ allowed: false, wouldBlock: true });
    expect(decision.reason).toMatch(reason);
  });

  it('blocks users without an organisation when enforced, with a clear reason', () => {
    const decision = run('enforce', 'app.example.com', null);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/not assigned to an organisation/);
  });
});
