import { apiFetch } from './client';
import type { ApiCurrentUser, ApiMfaSetup, ApiMfaStatus, ApiSession, LoginResponse, LoginResult } from '../types/auth';

export function login(email: string, password: string): Promise<LoginResult> {
  return apiFetch<LoginResult>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

// Second step of a two-step sign-in.
export function verifyMfa(mfaToken: string, code: string): Promise<LoginResponse> {
  return apiFetch<LoginResponse>('/auth/mfa/verify', {
    method: 'POST',
    body: JSON.stringify({ mfaToken, code }),
  });
}

export function fetchMfaStatus(): Promise<ApiMfaStatus> {
  return apiFetch<ApiMfaStatus>('/auth/mfa/status');
}

export function startMfaSetup(password: string): Promise<ApiMfaSetup> {
  return apiFetch<ApiMfaSetup>('/auth/mfa/setup', { method: 'POST', body: JSON.stringify({ password }) });
}

export function enableMfa(code: string): Promise<{ backupCodes: string[] }> {
  return apiFetch<{ backupCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: JSON.stringify({ code }) });
}

export function disableMfa(password: string, code: string): Promise<void> {
  return apiFetch<void>('/auth/mfa/disable', { method: 'POST', body: JSON.stringify({ password, code }) });
}

export function logout(): Promise<void> {
  return apiFetch<void>('/auth/logout', { method: 'POST' });
}

export function fetchCurrentUser(): Promise<ApiCurrentUser> {
  return apiFetch<ApiCurrentUser>('/auth/me');
}

export function fetchSessions(): Promise<ApiSession[]> {
  return apiFetch<ApiSession[]>('/auth/sessions');
}

export function revokeSession(id: string): Promise<void> {
  return apiFetch<void>(`/auth/sessions/${id}`, { method: 'DELETE' });
}

export function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return apiFetch<void>('/auth/password', {
    method: 'PATCH',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}
