import { apiFetch } from './client';
import type { ESignatureStatus } from '../types/eSignature';

// Whether electronic signatures are switched on, and whether this user must
// also type a two-step code. If the call fails, signing is treated as off and
// the backend still decides (it refuses an approval without a signature).
export async function fetchESignatureStatus(): Promise<ESignatureStatus> {
  try {
    return await apiFetch<ESignatureStatus>('/e-signatures/status');
  } catch {
    return { enabled: false, codeRequired: false, meanings: [] };
  }
}
