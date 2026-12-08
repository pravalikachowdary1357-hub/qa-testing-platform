import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

// Pure helpers for the verified-target allow-list (TS-SEC-11). Nothing here
// touches the database or the network, so the rules are unit tested directly.

export type TargetPolicyMode = 'off' | 'report' | 'enforce';

export const VERIFY_DNS_PREFIX = '_testsphere-verify';
export const VERIFY_HTTP_PATH = '/.well-known/testsphere-verify.txt';
export const DEFAULT_VERIFICATION_TTL_DAYS = 180;

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/**
 * Accepts "https://Example.com:8443/x", "example.com" or "*.example.com" and
 * returns the lower-case host that is stored ("example.com", "*.example.com").
 * Returns null for anything that cannot be a registrable test host.
 */
export function normalizeTargetHost(input: string): string | null {
  const raw = input.trim().toLowerCase();
  if (!raw || /\s/.test(raw)) return null;
  const wildcard = raw.startsWith('*.');
  const candidate = wildcard ? raw.slice(2) : raw;
  let host: string;
  try {
    host = new URL(candidate.includes('://') ? candidate : `https://${candidate}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return null;
  if (isIP(host)) return wildcard ? null : host;
  const labels = host.split('.');
  if (labels.length < 2 && host !== 'localhost') return null;
  if (!labels.every((label) => LABEL.test(label))) return null;
  return wildcard ? `*.${host}` : host;
}

/** "*.example.com" -> "example.com"; used to build the proof locations. */
export function targetApexHost(host: string): string {
  return host.startsWith('*.') ? host.slice(2) : host;
}

export function generateVerificationToken(): string {
  return `ts-${randomBytes(16).toString('hex')}`;
}

export function dnsRecordName(host: string): string {
  return `${VERIFY_DNS_PREFIX}.${targetApexHost(host)}`;
}

export function dnsRecordValue(token: string): string {
  return `testsphere-verify=${token}`;
}

export function httpProofUrl(host: string): string {
  return `https://${targetApexHost(host)}${VERIFY_HTTP_PATH}`;
}

/** Exact match, or "*.example.com" for any subdomain (not the apex itself). */
export function hostMatchesTarget(targetHost: string, requestHost: string): boolean {
  const target = targetHost.toLowerCase();
  const host = requestHost.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (target.startsWith('*.')) return host.endsWith(target.slice(1)) && host.length > target.length - 1;
  return target === host;
}

export interface PolicyTarget {
  id: string;
  host: string;
  status: 'PENDING' | 'VERIFIED' | 'SUSPENDED';
  expiresAt: Date | null;
}

export interface PolicyDecision {
  allowed: boolean;
  /** What would happen if the policy were enforced. */
  wouldBlock: boolean;
  mode: TargetPolicyMode;
  targetId: string | null;
  reason: string | null;
}

export function readPolicyMode(value: string | undefined): TargetPolicyMode {
  const mode = (value ?? '').trim().toLowerCase();
  return mode === 'off' || mode === 'enforce' ? mode : 'report';
}

/**
 * Decides whether a request to `urlHost` is covered by a verified,
 * unexpired target of the caller's organisation. `report` mode never blocks
 * (it only says what enforcement would do), `off` skips the check entirely.
 */
export function evaluateTargetPolicy(input: {
  mode: TargetPolicyMode;
  organizationId: string | null;
  urlHost: string;
  targets: PolicyTarget[];
  now?: Date;
}): PolicyDecision {
  const { mode, organizationId, urlHost, targets } = input;
  const now = input.now ?? new Date();
  const base = { mode, targetId: null as string | null };
  if (mode === 'off') return { ...base, allowed: true, wouldBlock: false, reason: null };

  let reason: string | null = null;
  let matched: PolicyTarget | null = null;
  if (!organizationId) {
    reason = 'Your account is not assigned to an organisation, so no verified test target can cover this host.';
  } else {
    const candidates = targets.filter((target) => hostMatchesTarget(target.host, urlHost));
    matched =
      candidates.find((t) => t.status === 'VERIFIED' && (!t.expiresAt || t.expiresAt.getTime() > now.getTime())) ?? null;
    if (!matched) {
      if (candidates.length === 0) {
        reason = `"${urlHost}" is not a registered test target. Register and verify it under Test Targets first.`;
      } else if (candidates.some((t) => t.status === 'SUSPENDED')) {
        reason = `The test target for "${urlHost}" is suspended.`;
      } else if (candidates.some((t) => t.status === 'VERIFIED')) {
        reason = `The verification for "${urlHost}" has expired. Verify the target again.`;
      } else {
        reason = `The test target for "${urlHost}" has not been verified yet.`;
      }
    }
  }
  if (matched) return { ...base, targetId: matched.id, allowed: true, wouldBlock: false, reason: null };
  return { ...base, allowed: mode !== 'enforce', wouldBlock: true, reason };
}
