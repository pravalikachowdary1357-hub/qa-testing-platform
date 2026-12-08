import { lookup as dnsLookup } from 'node:dns';
import type { LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

// TestSphere sends real HTTP requests to whatever URL a tester enters. Without
// a guard, anyone with access to the testing pages could aim those requests at
// the server's own network (internal services, cloud metadata addresses) and
// read the answer back (SSRF). This module is the single outbound guard for
// every execution engine (TS-SEC-10):
//
//  * only http(s) URLs,
//  * only public IP addresses, checked on the exact address the socket
//    connects to (no gap between "check" and "connect" for DNS rebinding),
//  * a denied-port list for well-known infrastructure services (or a strict
//    allow-list when OUTBOUND_ALLOWED_PORTS is set),
//  * redirects followed by hand, each hop re-checked, credentials removed when
//    the redirect leaves the original site,
//  * an optional extra check (policyCheck) for the verified-target allow-list.
//
// ALLOW_PRIVATE_TEST_TARGETS=true lets a self-hosted runner reach private
// addresses. It is ignored when NODE_ENV=production unless
// ALLOW_PRIVATE_TEST_TARGETS_IN_PRODUCTION=true is also set on purpose.

export class BlockedTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedTargetError';
  }
}

export interface OutboundPolicy {
  allowPrivate: boolean;
  /** When set, only these ports may be used. */
  allowedPorts: Set<number> | null;
  deniedPorts: Set<number>;
}

/** Ports of infrastructure services that a web test has no business reaching. */
export const DEFAULT_DENIED_PORTS: readonly number[] = [
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103,
  104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 445, 465, 512,
  513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1433,
  1521, 1723, 2049, 2181, 2375, 2376, 3128, 3306, 3389, 4369, 5432, 5672, 5900, 5984, 6379, 6666, 6667,
  6697, 8500, 9042, 9092, 9200, 9300, 11211, 15672, 27017, 27018, 50070,
];

export function readOutboundPolicy(env: NodeJS.ProcessEnv = process.env): OutboundPolicy {
  const privateRequested = env.ALLOW_PRIVATE_TEST_TARGETS === 'true';
  const isProduction = env.NODE_ENV === 'production';
  const allowPrivate =
    privateRequested && (!isProduction || env.ALLOW_PRIVATE_TEST_TARGETS_IN_PRODUCTION === 'true');

  const allowedPorts = parsePortList(env.OUTBOUND_ALLOWED_PORTS);
  const extraDenied = parsePortList(env.OUTBOUND_DENIED_PORTS) ?? new Set<number>();
  return {
    allowPrivate,
    allowedPorts,
    deniedPorts: new Set([...DEFAULT_DENIED_PORTS, ...extraDenied]),
  };
}

function parsePortList(value: string | undefined): Set<number> | null {
  if (!value || !value.trim()) return null;
  const ports = value
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((port) => Number.isInteger(port) && port > 0 && port < 65536);
  return ports.length > 0 ? new Set(ports) : null;
}

// ---------------------------------------------------------------- addresses

const blocked = new BlockList();
const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes broadcast
];
const BLOCKED_V6: Array<[string, number]> = [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64 (embeds an IPv4 address)
  ['64:ff9b:1::', 48],
  ['100::', 64], // discard
  ['2001::', 32], // Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (deprecated)
  ['ff00::', 8], // multicast
];
for (const [net, bits] of BLOCKED_V4) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of BLOCKED_V6) blocked.addSubnet(net, bits, 'ipv6');

/** Returns the IPv4 text when an IPv6 address is just a wrapped IPv4 address. */
function unwrapMappedIpv4(address: string): string | null {
  const lower = address.toLowerCase();
  const dotted = lower.match(/^(?:0{0,4}:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return dotted[1];
  const hex = lower.match(/^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const high = parseInt(hex[1], 16);
    const low = parseInt(hex[2], 16);
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return null;
}

/** True when the address is not a plain public internet address. */
export function isBlockedAddress(rawAddress: string): boolean {
  const address = rawAddress.replace(/^\[|\]$/g, '').split('%')[0];
  const version = isIP(address);
  if (version === 0) return true; // not an IP at all: treat as unsafe
  if (version === 4) return blocked.check(address, 'ipv4');
  const mapped = unwrapMappedIpv4(address);
  if (mapped && isIP(mapped) === 4) return blocked.check(mapped, 'ipv4');
  return blocked.check(address, 'ipv6');
}

const PRIVATE_MESSAGE =
  'Blocked: this address points to a private or internal network. Only public URLs can be tested from TestSphere.';

// ------------------------------------------------------------------ checks

function parseUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new BlockedTargetError('The request URL is not valid.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedTargetError('Only http:// and https:// URLs can be tested.');
  }
  return url;
}

function effectivePort(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === 'https:' ? 443 : 80;
}

function assertPortAllowed(url: URL, policy: OutboundPolicy): void {
  const port = effectivePort(url);
  if (policy.allowedPorts && !policy.allowedPorts.has(port)) {
    throw new BlockedTargetError(`Blocked: port ${port} is not in the list of allowed test ports.`);
  }
  if (policy.deniedPorts.has(port) && !policy.allowPrivate) {
    throw new BlockedTargetError(
      `Blocked: port ${port} is reserved for infrastructure services and cannot be used as a test target.`,
    );
  }
}

type LookupFn = (
  hostname: string,
  options: { all: true; verbatim?: boolean },
  callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

const systemLookup: LookupFn = (hostname, options, callback) => {
  dnsLookup(hostname, options, callback as never);
};

function resolveAll(hostname: string, lookupFn: LookupFn): Promise<LookupAddress[]> {
  return new Promise((resolve) => {
    lookupFn(hostname, { all: true, verbatim: true }, (error, addresses) => {
      resolve(error || !addresses ? [] : addresses);
    });
  });
}

/**
 * Throws BlockedTargetError unless the URL is http(s), uses an acceptable port
 * and every address its host resolves to is public. This is a pre-flight check
 * for friendly error messages; the connection itself is pinned separately by
 * guardedLookup, so a host that changes its answer in between still cannot
 * reach a private address.
 */
export async function assertPublicHttpUrl(
  rawUrl: string,
  options: { policy?: OutboundPolicy; lookup?: LookupFn } = {},
): Promise<void> {
  const policy = options.policy ?? readOutboundPolicy();
  const url = parseUrl(rawUrl);
  assertPortAllowed(url, policy);
  if (policy.allowPrivate) return;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await resolveAll(host, options.lookup ?? systemLookup)).map((a) => a.address);
  if (addresses.length === 0) {
    throw new BlockedTargetError(`Could not resolve the host "${host}".`);
  }
  if (addresses.some(isBlockedAddress)) {
    throw new BlockedTargetError(PRIVATE_MESSAGE);
  }
}

/**
 * A DNS lookup function for http(s).request that refuses private answers.
 * Because the socket connects to the address returned from this same call,
 * there is no window between checking and connecting.
 */
export function createGuardedLookup(policy: OutboundPolicy, lookupFn: LookupFn = systemLookup) {
  return (
    hostname: string,
    options: { all?: boolean; family?: number },
    callback: (error: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void,
  ): void => {
    void resolveAll(hostname, lookupFn).then((addresses) => {
      if (addresses.length === 0) {
        const error: NodeJS.ErrnoException = new Error(`Could not resolve the host "${hostname}".`);
        error.code = 'ENOTFOUND';
        callback(error);
        return;
      }
      if (!policy.allowPrivate && addresses.some((entry) => isBlockedAddress(entry.address))) {
        const error: NodeJS.ErrnoException = new BlockedTargetError(PRIVATE_MESSAGE);
        error.code = 'EBLOCKEDTARGET';
        callback(error);
        return;
      }
      const wanted =
        options.family === 4 || options.family === 6
          ? addresses.filter((entry) => entry.family === options.family)
          : addresses;
      const usable = wanted.length > 0 ? wanted : addresses;
      if (options.all) {
        callback(null, usable);
      } else {
        callback(null, usable[0].address, usable[0].family);
      }
    });
  };
}

// ------------------------------------------------------------------- fetch

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

export interface SafeFetchInit extends Omit<RequestInit, 'headers' | 'body'> {
  headers?: Record<string, string>;
  body?: string | Uint8Array | null;
}

export interface SafeFetchOptions {
  maxRedirects?: number;
  policy?: OutboundPolicy;
  /** Test hook and future hook for custom resolvers. */
  lookup?: LookupFn;
  /**
   * Extra check run before every hop, for example "is this host a verified
   * target of the caller's organisation". Throw BlockedTargetError to refuse.
   */
  policyCheck?: (url: URL) => Promise<void> | void;
}

function decompressIfNeeded(stream: Readable, encoding: string | undefined): Readable {
  switch ((encoding ?? '').toLowerCase().trim()) {
    case 'gzip':
    case 'x-gzip':
      return stream.pipe(createGunzip());
    case 'deflate':
      return stream.pipe(createInflate());
    case 'br':
      return stream.pipe(createBrotliDecompress());
    default:
      return stream;
  }
}

function singleRequest(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | null | undefined,
  signal: AbortSignal | null | undefined,
  policy: OutboundPolicy,
  lookupFn: LookupFn,
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) {
      const abort = new Error('This operation was aborted');
      abort.name = 'AbortError';
      reject(abort);
      return;
    }
    const transport = url.protocol === 'https:' ? https : http;
    const requestHeaders: Record<string, string> = { 'accept-encoding': 'gzip, deflate, br', ...lowerKeys(headers) };
    if (body != null && requestHeaders['content-length'] === undefined) {
      requestHeaders['content-length'] = String(typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength);
    }
    const request = transport.request(
      url,
      {
        method,
        headers: requestHeaders,
        lookup: createGuardedLookup(policy, lookupFn) as never,
      },
      (incoming) => {
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value === undefined) continue;
          for (const item of Array.isArray(value) ? value : [value]) responseHeaders.append(name, item);
        }
        const encoding = incoming.headers['content-encoding'];
        const status = incoming.statusCode ?? 0;
        let payload: BodyInit | null = null;
        if (!NULL_BODY_STATUSES.has(status) && method !== 'HEAD') {
          const decoded = decompressIfNeeded(incoming, Array.isArray(encoding) ? encoding[0] : encoding);
          if (decoded !== incoming) {
            responseHeaders.delete('content-encoding');
            responseHeaders.delete('content-length');
          }
          payload = Readable.toWeb(decoded) as unknown as BodyInit;
        } else {
          incoming.resume();
        }
        resolve(new Response(payload, { status, statusText: incoming.statusMessage ?? '', headers: responseHeaders }));
      },
    );
    const onAbort = () => {
      const abort = new Error('This operation was aborted');
      abort.name = 'AbortError';
      request.destroy(abort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    request.on('error', (error: NodeJS.ErrnoException) => {
      signal?.removeEventListener('abort', onAbort);
      if (error.code === 'EBLOCKEDTARGET') reject(new BlockedTargetError(error.message));
      else if (error.code === 'ENOTFOUND') reject(new BlockedTargetError(`Could not resolve the host "${url.hostname}".`));
      else reject(error);
    });
    request.on('close', () => signal?.removeEventListener('abort', onAbort));
    if (body != null) request.write(body);
    request.end();
  });
}

function lowerKeys(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
}

/**
 * fetch() replacement for every outbound test request. Same Response object
 * the callers already use, but each hop is checked and the connection is
 * pinned to a verified public address.
 */
export async function safeFetch(
  rawUrl: string,
  init: SafeFetchInit = {},
  maxRedirectsOrOptions: number | SafeFetchOptions = 5,
): Promise<Response> {
  const options: SafeFetchOptions =
    typeof maxRedirectsOrOptions === 'number' ? { maxRedirects: maxRedirectsOrOptions } : maxRedirectsOrOptions;
  const maxRedirects = options.maxRedirects ?? 5;
  const policy = options.policy ?? readOutboundPolicy();
  const lookupFn = options.lookup ?? systemLookup;

  let url = rawUrl;
  let method = (init.method ?? 'GET').toUpperCase();
  let body = init.body;
  let headers: Record<string, string> = { ...(init.headers ?? {}) };

  for (let hop = 0; ; hop += 1) {
    const parsed = parseUrl(url);
    assertPortAllowed(parsed, policy);
    if (options.policyCheck) await options.policyCheck(parsed);
    // Hostnames are checked by the pinned lookup at connect time (one DNS
    // answer, no extra round trip that would distort load-test timings).
    // Node skips DNS for IP-literal hosts, so those are checked here.
    const literal = parsed.hostname.replace(/^\[|\]$/g, '');
    if (!policy.allowPrivate && isIP(literal) && isBlockedAddress(literal)) {
      throw new BlockedTargetError(PRIVATE_MESSAGE);
    }

    const response = await singleRequest(parsed, method, headers, body, init.signal, policy, lookupFn);
    const location = response.headers.get('location');
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;
    await response.body?.cancel().catch(() => undefined);
    if (hop >= maxRedirects) throw new BlockedTargetError('Too many redirects.');

    const next = new URL(location, url);
    if (next.origin !== parsed.origin) {
      // Never forward credentials to a different site.
      headers = Object.fromEntries(
        Object.entries(headers).filter(
          ([name]) => !['authorization', 'cookie', 'proxy-authorization'].includes(name.toLowerCase()),
        ),
      );
    }
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
      method = 'GET';
      body = undefined;
      headers = Object.fromEntries(
        Object.entries(headers).filter(([name]) => !['content-type', 'content-length'].includes(name.toLowerCase())),
      );
    }
    url = next.toString();
  }
}
