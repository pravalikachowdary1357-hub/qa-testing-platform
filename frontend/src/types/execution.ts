export type TargetStatus = 'PENDING' | 'VERIFIED' | 'SUSPENDED';
export type TargetVerificationMethod = 'DNS_TXT' | 'HTTP_FILE' | 'ATTESTATION';

export interface TargetInstructions {
  method: TargetVerificationMethod;
  recordType?: string;
  recordName?: string;
  recordValue?: string;
  url?: string;
  fileContent?: string;
}

export interface ApiTestTarget {
  id: string;
  name: string;
  host: string;
  status: TargetStatus;
  verificationMethod: TargetVerificationMethod;
  verifiedAt: string | null;
  expiresAt: string | null;
  notes: string | null;
  attestationNote: string | null;
  environments: { id: string; name: string }[];
  instructions: TargetInstructions;
}

export interface CreateTargetPayload {
  name: string;
  host: string;
  verificationMethod?: TargetVerificationMethod;
  notes?: string;
}

export type ExecutionStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'TIMED_OUT';

export interface ExecutionJobSummary {
  id: string;
  type: string;
  status: ExecutionStatus;
  productId: string | null;
  environmentId: string | null;
  attempts: number;
  maxAttempts: number;
  errorMessage: string | null;
  sourceEntityType: string | null;
  sourceEntityId: string | null;
  retryOfJobId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  cancelRequestedAt: string | null;
  /** What the worker reported when the job finished (shape depends on the job type). */
  result?: Record<string, unknown> | null;
}

export interface ExecutionJobLog {
  id: string;
  level: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
  message: string;
  createdAt: string;
}

export interface ExecutionEvidence {
  id: string;
  kind: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
}
