import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem,
  Paper, Snackbar, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { PageHeader } from '../components/common/PageHeader';
import { useAuth } from '../context/AuthContext';
import {
  createTarget, deleteTarget, fetchTargetPolicy, fetchTargets, reinstateTarget, suspendTarget, verifyTarget,
} from '../api/execution';
import type { ApiTestTarget, TargetStatus, TargetVerificationMethod } from '../types/execution';

const TONE: Record<TargetStatus, 'success' | 'warning' | 'error'> = {
  VERIFIED: 'success', PENDING: 'warning', SUSPENDED: 'error',
};
const METHOD_LABEL: Record<TargetVerificationMethod, string> = {
  DNS_TXT: 'DNS TXT record', HTTP_FILE: 'File on the website', ATTESTATION: 'Written attestation',
};
const POLICY_TEXT = {
  off: 'Target policy is OFF: tests can reach any public host.',
  report: 'Target policy is in REPORT mode: nothing is blocked yet, but tests against unverified hosts are logged in the audit log.',
  enforce: 'Target policy is ENFORCED: tests can only reach verified targets.',
};

export function TestTargetsPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('targets:write');
  const canManage = hasPermission('targets:manage');
  const [targets, setTargets] = useState<ApiTestTarget[]>([]);
  const [mode, setMode] = useState<'off' | 'report' | 'enforce'>('report');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<ApiTestTarget | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, policy] = await Promise.all([fetchTargets(), fetchTargetPolicy().catch(() => null)]);
      setTargets(list);
      if (policy) setMode(policy.mode);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load test targets');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      setMessage(done);
      await load();
      setSelected(null);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Action failed');
    }
  };

  return (
    <Box>
      <PageHeader
        title="Test Targets"
        subtitle="Register and verify the websites and APIs your organisation is allowed to test."
        actions={canWrite ? <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setAdding(true)}>Add target</Button> : undefined}
      />
      <Alert severity={mode === 'enforce' ? 'success' : 'info'} sx={{ mb: 2 }}>{POLICY_TEXT[mode]}</Alert>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading ? <CircularProgress /> : (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell><TableCell>Host</TableCell><TableCell>Status</TableCell>
                <TableCell>Method</TableCell><TableCell>Verified until</TableCell><TableCell>Environments</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {targets.length === 0 && (
                <TableRow><TableCell colSpan={6}><Typography color="text.secondary">No targets yet. Add the host you test against, then verify you control it.</Typography></TableCell></TableRow>
              )}
              {targets.map((t) => (
                <TableRow key={t.id} hover sx={{ cursor: 'pointer' }} onClick={() => setSelected(t)}>
                  <TableCell>{t.name}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{t.host}</TableCell>
                  <TableCell><Chip size="small" color={TONE[t.status]} label={t.status.charAt(0) + t.status.slice(1).toLowerCase()} /></TableCell>
                  <TableCell>{METHOD_LABEL[t.verificationMethod]}</TableCell>
                  <TableCell>{t.expiresAt ? new Date(t.expiresAt).toLocaleDateString() : '-'}</TableCell>
                  <TableCell>{t.environments.map((e) => e.name).join(', ') || '-'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <AddTargetDialog open={adding} onClose={() => setAdding(false)} onSubmit={(data) => run(async () => { await createTarget(data); setAdding(false); }, 'Target added. Follow the steps to verify it.')} />
      {selected && (
        <TargetDetailDialog
          target={selected} canWrite={canWrite} canManage={canManage} onClose={() => setSelected(null)}
          onVerify={(note) => run(() => verifyTarget(selected.id, note), 'Verification checked')}
          onSuspend={() => run(() => suspendTarget(selected.id), 'Target suspended')}
          onReinstate={() => run(() => reinstateTarget(selected.id), 'Target reinstated')}
          onDelete={() => run(() => deleteTarget(selected.id), 'Target deleted')}
        />
      )}
      <Snackbar open={Boolean(message)} autoHideDuration={6000} onClose={() => setMessage(null)} message={message ?? ''} />
    </Box>
  );
}

function AddTargetDialog(props: { open: boolean; onClose: () => void; onSubmit: (d: { name: string; host: string; verificationMethod: TargetVerificationMethod; notes?: string }) => void }) {
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [method, setMethod] = useState<TargetVerificationMethod>('DNS_TXT');
  const [notes, setNotes] = useState('');
  return (
    <Dialog open={props.open} onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add test target</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <TextField label="Host" value={host} onChange={(e) => setHost(e.target.value)} required
            helperText="For example app.example.com, or *.example.com to cover every subdomain" />
          <TextField select label="How will you prove you control it?" value={method} onChange={(e) => setMethod(e.target.value as TargetVerificationMethod)}>
            {(Object.keys(METHOD_LABEL) as TargetVerificationMethod[]).map((m) => <MenuItem key={m} value={m}>{METHOD_LABEL[m]}</MenuItem>)}
          </TextField>
          <TextField label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Cancel</Button>
        <Button variant="contained" disabled={!name.trim() || !host.trim()} onClick={() => props.onSubmit({ name: name.trim(), host: host.trim(), verificationMethod: method, notes: notes.trim() || undefined })}>Add</Button>
      </DialogActions>
    </Dialog>
  );
}

function TargetDetailDialog(props: {
  target: ApiTestTarget; canWrite: boolean; canManage: boolean; onClose: () => void;
  onVerify: (note?: string) => void; onSuspend: () => void; onReinstate: () => void; onDelete: () => void;
}) {
  const { target: t } = props;
  const [note, setNote] = useState('');
  const i = t.instructions;
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t.name} <Chip size="small" sx={{ ml: 1 }} color={TONE[t.status]} label={t.status} /></DialogTitle>
      <DialogContent>
        <Typography sx={{ fontFamily: 'monospace', mb: 2 }}>{t.host}</Typography>
        {t.status !== 'VERIFIED' && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {i.method === 'DNS_TXT' && <>Add this DNS record, wait for it to update, then press Verify.<br />Type: {i.recordType}<br />Name: <b>{i.recordName}</b><br />Value: <b>{i.recordValue}</b></>}
            {i.method === 'HTTP_FILE' && <>Publish a text file at <b>{i.url}</b> that contains exactly: <b>{i.fileContent}</b>, then press Verify.</>}
            {i.method === 'ATTESTATION' && <>Confirm in writing that your organisation owns this host and authorises testing it.</>}
          </Alert>
        )}
        {i.method === 'ATTESTATION' && t.status !== 'VERIFIED' && props.canManage && (
          <TextField fullWidth multiline minRows={2} label="Attestation (at least 10 characters)" value={note} onChange={(e) => setNote(e.target.value)} />
        )}
        {t.attestationNote && <Typography variant="body2">Attestation: {t.attestationNote}</Typography>}
        {t.notes && <Typography variant="body2" color="text.secondary">{t.notes}</Typography>}
        {t.status === 'VERIFIED' && t.expiresAt && <Typography variant="body2">Verification expires {new Date(t.expiresAt).toLocaleDateString()}.</Typography>}
      </DialogContent>
      <DialogActions>
        {props.canWrite && (i.method !== 'ATTESTATION' || props.canManage) && t.status !== 'VERIFIED' && t.status !== 'SUSPENDED' && (
          <Button variant="contained" onClick={() => props.onVerify(i.method === 'ATTESTATION' ? note : undefined)} disabled={i.method === 'ATTESTATION' && note.trim().length < 10}>Verify</Button>
        )}
        {props.canManage && t.status === 'VERIFIED' && <Button color="warning" onClick={props.onSuspend}>Suspend</Button>}
        {props.canManage && t.status === 'SUSPENDED' && <Button onClick={props.onReinstate}>Reinstate</Button>}
        {props.canManage && <Button color="error" onClick={props.onDelete}>Delete</Button>}
        <Button onClick={props.onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
