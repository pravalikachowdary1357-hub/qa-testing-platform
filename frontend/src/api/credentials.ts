import { apiFetch } from './client';

// The vault is write-only: the API never returns a secret, only a name, a kind
// and a short fingerprint so people can tell two secrets apart.
export type CredentialKind = 'BEARER_TOKEN' | 'BASIC_AUTH' | 'API_KEY_HEADER' | 'CUSTOM_HEADER';

export interface CredentialSummary {
  id: string;
  testTargetId: string | null;
  name: string;
  kind: CredentialKind;
  headerName: string | null;
  keyId: string;
  fingerprint: string;
  rotatedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface CreateCredentialPayload {
  name: string;
  kind: CredentialKind;
  headerName?: string;
  testTargetId?: string;
  value: string;
}

export const fetchCredentials = () => apiFetch<CredentialSummary[]>('/credentials');
export const createCredential = (data: CreateCredentialPayload) =>
  apiFetch<CredentialSummary>('/credentials', { method: 'POST', body: JSON.stringify(data) });
export const rotateCredential = (id: string, value: string) =>
  apiFetch<CredentialSummary>(`/credentials/${id}/rotate`, { method: 'POST', body: JSON.stringify({ value }) });
export const deleteCredential = (id: string) => apiFetch<void>(`/credentials/${id}`, { method: 'DELETE' });
