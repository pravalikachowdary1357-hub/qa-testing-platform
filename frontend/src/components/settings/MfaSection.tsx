import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Link, Paper, Stack, TextField, Typography } from '@mui/material';
import { disableMfa, enableMfa, fetchMfaStatus, startMfaSetup } from '../../api/auth';
import type { ApiMfaSetup, ApiMfaStatus } from '../../types/auth';

// Two-step sign-in (authenticator app) for the signed-in user. Shown on the
// Profile tab. When the server switch MFA_ENABLED is off, it says so and
// offers nothing.
export function MfaSection() {
  const [status, setStatus] = useState<ApiMfaStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<ApiMfaSetup | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);

  const load = () => {
    setLoadError(null);
    fetchMfaStatus()
      .then(setStatus)
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'Failed to load two-step sign-in status.'));
  };

  useEffect(load, []);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setBusy(false);
    }
  };

  const handleStart = () =>
    run(async () => {
      setSetup(await startMfaSetup(password));
      setPassword('');
      setCode('');
    }, 'Could not start the setup.');

  const handleEnable = () =>
    run(async () => {
      const result = await enableMfa(code);
      setBackupCodes(result.backupCodes);
      setSetup(null);
      setCode('');
      load();
    }, 'Could not turn on two-step sign-in.');

  const handleDisable = () =>
    run(async () => {
      await disableMfa(password, code);
      setDisabling(false);
      setPassword('');
      setCode('');
      load();
    }, 'Could not turn off two-step sign-in.');

  return (
    <Paper variant="outlined" sx={{ p: 3 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 2 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          Two-Step Sign-In
        </Typography>
        {status?.featureEnabled && (
          <Chip size="small" color={status.enabled ? 'success' : 'default'} label={status.enabled ? 'On' : 'Off'} />
        )}
      </Stack>

      {loadError && <Alert severity="error">{loadError}</Alert>}
      {status && !status.featureEnabled && (
        <Alert severity="info">Two-step sign-in is not turned on for this system. Ask a System Administrator.</Alert>
      )}

      {status?.featureEnabled && (
        <Stack spacing={2} sx={{ maxWidth: 480 }}>
          {error && <Alert severity="error">{error}</Alert>}

          {backupCodes && (
            <Alert severity="warning">
              <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
                Save these backup codes now. Each works once if you lose your phone. They will not be shown again.
              </Typography>
              <Box component="pre" sx={{ m: 0, fontFamily: 'monospace', fontSize: 14 }}>
                {backupCodes.join('\n')}
              </Box>
              <Button size="small" sx={{ mt: 1 }} onClick={() => setBackupCodes(null)}>
                I have saved them
              </Button>
            </Alert>
          )}

          {!status.enabled && !setup && (
            <>
              <Typography variant="body2" color="text.secondary">
                Adds a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator) to your
                sign-in.
              </Typography>
              <TextField
                label="Your password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
              <Box>
                <Button variant="contained" onClick={handleStart} disabled={busy || !password}>
                  Set up two-step sign-in
                </Button>
              </Box>
            </>
          )}

          {!status.enabled && setup && (
            <>
              <Typography variant="body2">
                1. In your authenticator app choose "Add account" then "Enter a setup key", and type this key:
              </Typography>
              <Box
                sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 1, fontFamily: 'monospace', wordBreak: 'break-all' }}
              >
                {setup.secret}
              </Box>
              <Typography variant="caption" color="text.secondary">
                On a phone you can also open this link:{' '}
                <Link href={setup.otpauthUrl} underline="hover">
                  open in authenticator app
                </Link>
              </Typography>
              <Typography variant="body2">2. Type the 6-digit code the app shows:</Typography>
              <TextField
                label="6-digit code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 8 } }}
              />
              <Stack direction="row" spacing={1}>
                <Button variant="contained" onClick={handleEnable} disabled={busy || code.length < 6}>
                  Turn on
                </Button>
                <Button onClick={() => setSetup(null)} disabled={busy}>
                  Cancel
                </Button>
              </Stack>
            </>
          )}

          {status.enabled && !disabling && (
            <>
              <Typography variant="body2" color="text.secondary">
                A code is needed every time you sign in. Backup codes left: {status.backupCodesLeft}.
              </Typography>
              <Box>
                <Button color="error" variant="outlined" onClick={() => setDisabling(true)}>
                  Turn off
                </Button>
              </Box>
            </>
          )}

          {status.enabled && disabling && (
            <>
              <Typography variant="body2" color="text.secondary">
                To turn it off, give your password and a current code (or a backup code).
              </Typography>
              <TextField
                label="Your password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
              <TextField label="Code" value={code} onChange={(e) => setCode(e.target.value)} />
              <Stack direction="row" spacing={1}>
                <Button color="error" variant="contained" onClick={handleDisable} disabled={busy || !password || !code}>
                  Turn off
                </Button>
                <Button
                  onClick={() => {
                    setDisabling(false);
                    setPassword('');
                    setCode('');
                  }}
                  disabled={busy}
                >
                  Cancel
                </Button>
              </Stack>
            </>
          )}
        </Stack>
      )}
    </Paper>
  );
}
