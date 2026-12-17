import { Alert, MenuItem, Stack, TextField, Typography } from '@mui/material';
import type { ESignatureStatus, SignatureInput } from '../../types/eSignature';

// The "sign with your password" part of an approval dialog. Shown only when
// electronic signatures are switched on (ESIGN_ENABLED on the backend).
export function SignatureFields({
  status,
  value,
  onChange,
}: {
  status: ESignatureStatus;
  value: SignatureInput;
  onChange: (next: SignatureInput) => void;
}) {
  return (
    <Stack spacing={2} sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 1 }}>
      <Typography variant="subtitle2">Electronic signature</Typography>
      <Alert severity="info" sx={{ py: 0 }}>
        By signing, you confirm this is your own signature and it has the same meaning as your
        handwritten signature.
      </Alert>
      <TextField
        select
        label="Meaning of this signature"
        value={value.meaning}
        onChange={(e) => onChange({ ...value, meaning: e.target.value as SignatureInput['meaning'] })}
        fullWidth
      >
        {status.meanings.map((m) => (
          <MenuItem key={m.value} value={m.value}>
            {m.label}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label="Your password"
        type="password"
        autoComplete="current-password"
        value={value.password}
        onChange={(e) => onChange({ ...value, password: e.target.value })}
        fullWidth
        required
      />
      {status.codeRequired && (
        <TextField
          label="Code from your authenticator app"
          helperText="Or one of your backup codes"
          autoComplete="one-time-code"
          value={value.code ?? ''}
          onChange={(e) => onChange({ ...value, code: e.target.value })}
          fullWidth
          required
        />
      )}
      <TextField
        label="Reason (optional)"
        value={value.reason ?? ''}
        onChange={(e) => onChange({ ...value, reason: e.target.value })}
        fullWidth
      />
    </Stack>
  );
}

export const EMPTY_SIGNATURE: SignatureInput = { password: '', code: '', meaning: 'APPROVED', reason: '' };

/** Cleans the form value before sending: trims, drops empty optional fields. */
export function toSignaturePayload(value: SignatureInput): SignatureInput {
  return {
    password: value.password,
    meaning: value.meaning,
    ...(value.code?.trim() ? { code: value.code.trim() } : {}),
    ...(value.reason?.trim() ? { reason: value.reason.trim() } : {}),
  };
}
