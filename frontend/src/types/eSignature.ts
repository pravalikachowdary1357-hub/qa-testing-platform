export type ESignMeaning = 'APPROVED' | 'REVIEWED' | 'RESPONSIBLE';

export interface ESignatureStatus {
  enabled: boolean;
  codeRequired: boolean;
  meanings: { value: ESignMeaning; label: string }[];
}

// Sent with an action that needs a signature. Never stored in the browser.
export interface SignatureInput {
  password: string;
  code?: string;
  meaning: ESignMeaning;
  reason?: string;
}

export interface ApiElectronicSignature {
  id: string;
  action: string;
  meaning: ESignMeaning;
  meaningLabel: string;
  reason: string | null;
  signerName: string;
  signerEmail: string;
  signerRole: string;
  method: 'PASSWORD' | 'PASSWORD_AND_CODE';
  signedAt: string;
  recordUnchanged: boolean;
  entryIntact: boolean;
}
