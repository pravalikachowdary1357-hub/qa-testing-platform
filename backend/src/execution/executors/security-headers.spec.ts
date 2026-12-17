import { analyzeSecurityHeaders } from './security-headers';

describe('analyzeSecurityHeaders', () => {
  it('lists present and missing recommended headers (names are case-insensitive)', () => {
    const r = analyzeSecurityHeaders(
      { 'Strict-Transport-Security': 'max-age=1', 'X-Content-Type-Options': 'nosniff' },
      'https://site.test/',
    );
    expect(r.isHttps).toBe(true);
    expect(r.present).toEqual(['Strict-Transport-Security (HSTS)', 'X-Content-Type-Options']);
    expect(r.missing).toContain('Content-Security-Policy');
    expect(r.missing).toContain('Referrer-Policy');
    expect(r.notes).toEqual([]);
  });

  it('does not ask for HSTS on plain http and notes the missing HTTPS', () => {
    const r = analyzeSecurityHeaders({}, 'http://site.test/');
    expect(r.isHttps).toBe(false);
    expect(r.missing).not.toContain('Strict-Transport-Security (HSTS)');
    expect(r.notes).toContain('The page is not served over HTTPS.');
  });

  it('accepts CSP frame-ancestors instead of X-Frame-Options', () => {
    const r = analyzeSecurityHeaders({ 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" }, 'https://site.test/');
    expect(r.present).toContain('X-Frame-Options (or CSP frame-ancestors)');
    expect(r.present).toContain('Content-Security-Policy');
  });

  it('copes with missing headers entirely', () => {
    const r = analyzeSecurityHeaders(null, 'https://site.test/');
    expect(r.notes).toContain('Response headers were not available.');
    expect(r.missing.length).toBeGreaterThan(0);
  });
});
