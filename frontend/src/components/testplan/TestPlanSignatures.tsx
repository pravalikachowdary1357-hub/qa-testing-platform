import { useEffect, useState } from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import { fetchTestPlanSignatures } from '../../api/testPlans';
import type { ApiElectronicSignature } from '../../types/eSignature';

// Electronic signatures on a test plan, with two checks from the server:
// the plan still matches what was signed, and the signature entry is intact.
// Shows nothing when the plan has no signatures (e.g. the switch is off).
export function TestPlanSignatures({ testPlanId }: { testPlanId: string }) {
  const [rows, setRows] = useState<ApiElectronicSignature[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetchTestPlanSignatures(testPlanId)
      .then((data) => {
        if (!cancelled) setRows(data);
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      });
    return () => {
      cancelled = true;
    };
  }, [testPlanId]);

  if (rows.length === 0) return null;

  return (
    <Box>
      <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 0.5 }}>
        Electronic signatures
      </Typography>
      <Stack spacing={1}>
        {rows.map((s) => (
          <Box key={s.id} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {s.signerName} ({s.signerRole}) &middot; {new Date(s.signedAt).toLocaleString()}
            </Typography>
            <Typography variant="body2">{s.meaningLabel}</Typography>
            {s.reason && (
              <Typography variant="body2" color="text.secondary">
                Reason: {s.reason}
              </Typography>
            )}
            <Stack direction="row" spacing={1} sx={{ mt: 0.5, flexWrap: 'wrap', gap: 0.5 }}>
              <Chip
                size="small"
                label={s.method === 'PASSWORD_AND_CODE' ? 'Password + two-step code' : 'Password'}
              />
              <Chip
                size="small"
                color={s.recordUnchanged ? 'success' : 'warning'}
                label={s.recordUnchanged ? 'Plan unchanged since signing' : 'Plan changed after signing'}
              />
              {!s.entryIntact && <Chip size="small" color="error" label="Signature entry altered" />}
            </Stack>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}
