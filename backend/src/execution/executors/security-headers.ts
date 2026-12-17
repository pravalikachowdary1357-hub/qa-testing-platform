// Passive security-header check for the Auto-scan. It only READS the headers a page already sent;
// it never sends anything extra and never tries to attack the site.

export interface SecurityHeaderReport {
  isHttps: boolean;
  /** Friendly names of the recommended headers the page sent. */
  present: string[];
  /** Friendly names of the recommended headers the page did not send. */
  missing: string[];
  /** Plain-English remarks (for example "not served over HTTPS"). */
  notes: string[];
}

interface WantedHeader {
  name: string;
  label: string;
  httpsOnly?: boolean;
}

const WANTED: WantedHeader[] = [
  { name: 'strict-transport-security', label: 'Strict-Transport-Security (HSTS)', httpsOnly: true },
  { name: 'content-security-policy', label: 'Content-Security-Policy' },
  { name: 'x-content-type-options', label: 'X-Content-Type-Options' },
  { name: 'x-frame-options', label: 'X-Frame-Options (or CSP frame-ancestors)' },
  { name: 'referrer-policy', label: 'Referrer-Policy' },
];

export function analyzeSecurityHeaders(
  rawHeaders: Record<string, string> | null | undefined,
  finalUrl: string | null,
): SecurityHeaderReport {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawHeaders ?? {})) headers[key.toLowerCase()] = String(value);

  let isHttps = false;
  try {
    isHttps = finalUrl ? new URL(finalUrl).protocol === 'https:' : false;
  } catch {
    isHttps = false;
  }

  const present: string[] = [];
  const missing: string[] = [];
  const notes: string[] = [];

  for (const wanted of WANTED) {
    if (wanted.httpsOnly && !isHttps) continue; // HSTS is meaningless on plain http
    let has = wanted.name in headers;
    // A CSP frame-ancestors rule protects against framing just like X-Frame-Options.
    if (!has && wanted.name === 'x-frame-options') has = /frame-ancestors/i.test(headers['content-security-policy'] ?? '');
    (has ? present : missing).push(wanted.label);
  }

  if (!isHttps && finalUrl) notes.push('The page is not served over HTTPS.');
  if (rawHeaders == null) notes.push('Response headers were not available.');
  return { isHttps, present, missing, notes };
}
