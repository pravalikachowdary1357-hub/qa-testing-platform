export interface ApiCurrentUser {
  id: string;
  email: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  roleId: string;
  roleName: string;
  permissions: string[];
  emailNotificationsEnabled: boolean;
  // null for a platform-level user who is not assigned to an organization.
  organizationId: string | null;
}

export interface LoginResponse {
  token: string;
  user: ApiCurrentUser;
}

// Returned instead of a session when the account also needs a two-step code.
export interface MfaRequiredResponse {
  mfaRequired: true;
  mfaToken: string;
}

export type LoginResult = LoginResponse | MfaRequiredResponse;

export interface ApiMfaStatus {
  featureEnabled: boolean;
  enabled: boolean;
  enabledAt: string | null;
  backupCodesLeft: number;
}

export interface ApiMfaSetup {
  secret: string;
  otpauthUrl: string;
}

export interface ApiSession {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  userAgent: string | null;
  current: boolean;
}
