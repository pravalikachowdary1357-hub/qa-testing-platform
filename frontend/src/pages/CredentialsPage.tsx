import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem,
  Paper, Snackbar, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { PageHeader } from '../components/common/PageHeader';
import { useAuth } from '../context/AuthContext';
import { createCredential, deleteCredential, fetchCredentials, rotateCredential } from '../api/credentials';
import type { CredentialKind, CredentialSummary } from '../api/credentials';
import { fetchTargets } from '../api/execution';
import type { ApiTestTarget } from '../types/execution';

const KIND_LABEL: Record<CredentialKind, string> = {
  BEARER_TOKEN: 'Bearer token',
  BASIC_AUTH: 'Username and password',
  API_KEY_HEADER: 'API key in a header',
  CUSTOM_HEADER: 'Custom header',
};
const NEEDS_HEADER: CredentialKind[] = ['API_KEY_HEADER', 'CUSTOM_HEADER'];
const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '-');

export function CredentialsPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('credentials:manage');
  const [items, setItems] = useState<CredentialSummary[]>([]);
  const [targets, setTargets] = useState<ApiTestTarget[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<CredentialSummary | null>(null);
  const [rotating, setRotating] = useState<CredentialSummary | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, targetList] = await Promise.all([fetchCredentials(), fetchTargets().catch(() => [] as ApiTestTarget[])]);
      setItems(list);
      setTargets(targetList);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load credentials');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const targetName = (id: string | null) => (id ? targets.find((t) => t.id === id)?.name ?? 'Unknown target' : 'Any target');

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      setMessage(done);
      await load();
      return true;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Action failed');
      return false;
    }
  };

  return (
    <Box>
      <PageHeader
        title="Credentials"
        subtitle="Logins and keys used when tests run. Secrets are stored encrypted and are never shown again."
        actions={canManage ? <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setAdding(true)}>Add credential</Button> : undefined}
      />
      <Alert severity="info" sx={{ mb: 2 }}>
        Write-only vault: after you save a secret, nobody (including administrators) can read it back. To change it, rotate it.
      </Alert>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading ? <CircularProgress /> : (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell><TableCell>Type</TableCell><TableCell>Used for</TableCell>
                <TableCell>Fingerprint</TableCell><TableCell>Last rotated</TableCell><TableCell>Last used</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.length === 0 && (
                <TableRow><TableCell colSpan={6}><Typography color="text.secondary">No credentials yet. Add one only if the site you test needs a login or key.</Typography></TableCell></TableRow>
              )}
              {items.map((c) => (
                <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => setSelected(c)}>
                  <TableCell>{c.name}</TableCell>
                  <TableCell><Chip size="small" label={KIND_LABEL[c.kind]} />{c.headerName ? <Typography component="span" variant="caption" sx={{ ml: 1, fontFamily: 'monospace' }}>{c.headerName}</Typography> : null}</TableCell>
                  <TableCell>{targetName(c.testTargetId)}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{c.fingerprint}</TableCell>
                  <TableCell>{formatDate(c.rotatedAt)}</TableCell>
                  <TableCell>{formatDate(c.lastUsedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {adding && (
        <AddCredentialDialog
          targets={targets}
          onClose={() => setAdding(false)}
          onSubmit={async (data) => { if (await run(() => createCredential(data), 'Credential saved. The secret cannot be shown again.')) setAdding(false); }}
        />
      )}
      {selected && !rotating && (
        <Dialog open onClose={() => setSelected(null)} fullWidth maxWidth="sm">
          <DialogTitle>{selected.name}</DialogTitle>
          <DialogContent>
            <Typography variant="body2">Type: {KIND_LABEL[selected.kind]}{selected.headerName ? ` (${selected.headerName})` : ''}</Typography>
            <Typography variant="body2">Used for: {targetName(selected.testTargetId)}</Typography>
            <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>Fingerprint: {selected.fingerprint}</Typography>
            <Typography variant="body2">Created: {formatDate(selected.createdAt)}</Typography>
            <Typography variant="body2">Last rotated: {formatDate(selected.rotatedAt)}</Typography>
            <Typography variant="body2">Last used: {formatDate(selected.lastUsedAt)}</Typography>
          </DialogContent>
          <DialogActions>
            {canManage && <Button onClick={() => setRotating(selected)}>Rotate secret</Button>}
            {canManage && (
              <Button color="error" onClick={async () => { if (await run(() => deleteCredential(selected.id), 'Credential deleted')) setSelected(null); }}>Delete</Button>
            )}
            <Button onClick={() => setSelected(null)}>Close</Button>
          </DialogActions>
        </Dialog>
      )}
      {rotating && (
        <RotateDialog
          credential={rotating}
          onClose={() => setRotating(null)}
          onSubmit={async (value) => { if (await run(() => rotateCredential(rotating.id, value), 'Secret rotated')) { setRotating(null); setSelected(null); } }}
        />
      )}
      <Snackbar open={Boolean(message)} autoHideDuration={6000} onClose={() => setMessage(null)} message={message ?? ''} />
    </Box>
  );
}

// Each dialog is its own component and is unmounted on close, so the secret
// the person typed is dropped from memory as soon as the dialog goes away.
function AddCredentialDialog(props: {
  targets: ApiTestTarget[];
  onClose: () => void;
  onSubmit: (d: { name: string; kind: CredentialKind; headerName?: string; testTargetId?: string; value: string }) => void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CredentialKind>('BEARER_TOKEN');
  const [headerName, setHeaderName] = useState('');
  const [targetId, setTargetId] = useState('');
  const [secret, setSecret] = useState('');
  const [username, setUsername] = useState('');
  const isBasic = kind === 'BASIC_AUTH';
  const needsHeader = NEEDS_HEADER.includes(kind);
  const headerOk = !needsHeader || /^[A-Za-z0-9-]{1,64}$/.test(headerName.trim());
  const secretOk = isBasic ? username.trim().length > 0 && secret.length > 0 && !username.includes(':') : secret.length > 0;
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add credential</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }} component="form" autoComplete="off" onSubmit={(e) => e.preventDefault()}>
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <TextField select label="Type" value={kind} onChange={(e) => setKind(e.target.value as CredentialKind)}>
            {(Object.keys(KIND_LABEL) as CredentialKind[]).map((k) => <MenuItem key={k} value={k}>{KIND_LABEL[k]}</MenuItem>)}
          </TextField>
          {needsHeader && (
            <TextField label="Header name" value={headerName} onChange={(e) => setHeaderName(e.target.value)} required
              error={headerName.length > 0 && !headerOk} helperText="For example X-API-Key (letters, digits and dashes only)" />
          )}
          <TextField select label="Use only for this target (optional)" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            <MenuItem value="">Any target</MenuItem>
            {props.targets.map((t) => <MenuItem key={t.id} value={t.id}>{t.name} ({t.host})</MenuItem>)}
          </TextField>
          {isBasic && (
            <TextField label="Username" value={username} onChange={(e) => setUsername(e.target.value)} required
              error={username.includes(':')} helperText={username.includes(':') ? 'The username cannot contain a colon.' : undefined}
              slotProps={{ htmlInput: { autoComplete: 'off' } }} />
          )}
          <TextField label={isBasic ? 'Password' : 'Secret'} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} required
            helperText="Stored encrypted. It cannot be viewed again after you save."
            slotProps={{ htmlInput: { autoComplete: 'new-password' } }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Cancel</Button>
        <Button variant="contained" disabled={!name.trim() || !headerOk || !secretOk}
          onClick={() => props.onSubmit({
            name: name.trim(), kind,
            headerName: needsHeader ? headerName.trim() : undefined,
            testTargetId: targetId || undefined,
            value: isBasic ? `${username.trim()}:${secret}` : secret,
          })}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

function RotateDialog(props: { credential: CredentialSummary; onClose: () => void; onSubmit: (value: string) => void }) {
  const [secret, setSecret] = useState('');
  const isBasic = props.credential.kind === 'BASIC_AUTH';
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>Rotate secret: {props.credential.name}</DialogTitle>
      <DialogContent>
        <Alert severity="info" sx={{ my: 2 }}>
          {isBasic ? 'Enter the username and password together as username:password.' : 'Enter the new secret.'} The old one stops working immediately.
        </Alert>
        <TextField fullWidth label="New secret" type="password" value={secret} onChange={(e) => setSecret(e.target.value)}
          slotProps={{ htmlInput: { autoComplete: 'new-password' } }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Cancel</Button>
        <Button variant="contained" disabled={secret.length === 0} onClick={() => props.onSubmit(secret)}>Rotate</Button>
      </DialogActions>
    </Dialog>
  );
}
