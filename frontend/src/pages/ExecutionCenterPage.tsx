import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Link, MenuItem,
  Paper, Snackbar, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import { PageHeader } from '../components/common/PageHeader';
import { useAuth } from '../context/AuthContext';
import { useProductContext } from '../context/ProductContext';
import { fetchApiTestRequests } from '../api/apiTesting';
import { fetchPerformanceTests } from '../api/performanceTesting';
import { fetchDatabaseTests } from '../api/databaseTesting';
import {
  cancelExecution, downloadEvidence, fetchExecution, fetchExecutionEvidence, fetchExecutionLogs, fetchExecutions,
  createDefectFromExecution, queueApiTest, queueBrowserCheck, queueDatabaseTest, queueLoadTest, retryExecution,
} from '../api/execution';
import type { BrowserCheckPayload } from '../api/execution';
import type { ExecutionEvidence, ExecutionJobLog, ExecutionJobSummary, ExecutionStatus } from '../types/execution';

const TONE: Record<ExecutionStatus, 'default' | 'info' | 'success' | 'error' | 'warning'> = {
  QUEUED: 'default', RUNNING: 'info', SUCCEEDED: 'success', FAILED: 'error', CANCELLED: 'warning', TIMED_OUT: 'error',
};
const LABEL: Record<ExecutionStatus, string> = {
  QUEUED: 'Queued', RUNNING: 'Running', SUCCEEDED: 'Succeeded', FAILED: 'Failed', CANCELLED: 'Cancelled', TIMED_OUT: 'Timed out',
};
const isActive = (s: ExecutionStatus) => s === 'QUEUED' || s === 'RUNNING';
const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : '-');
const duration = (j: ExecutionJobSummary) =>
  j.startedAt && j.finishedAt ? `${((new Date(j.finishedAt).getTime() - new Date(j.startedAt).getTime()) / 1000).toFixed(1)} s` : '-';

export function ExecutionCenterPage() {
  const { hasPermission } = useAuth();
  const { currentProduct } = useProductContext();
  const canRun = hasPermission('executions:execute');
  const canRunLoad = canRun && hasPermission('performance_testing:execute');
  const canRunDatabase = canRun && hasPermission('database_testing:execute');
  const canRunBrowser = canRun && hasPermission('automation:execute');
  const [jobs, setJobs] = useState<ExecutionJobSummary[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setJobs(await fetchExecutions({ status: status || undefined, productId: currentProduct?.id }));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load executions');
    } finally {
      setLoading(false);
    }
  }, [status, currentProduct?.id]);

  useEffect(() => { setLoading(true); void load(); }, [load]);
  // Refresh while anything is still queued or running.
  const anyActive = jobs.some((j) => isActive(j.status));
  useEffect(() => {
    if (!anyActive) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [anyActive, load]);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); setMessage(done); await load(); } catch (e) { setMessage(e instanceof Error ? e.message : 'Action failed'); }
  };

  return (
    <Box>
      <PageHeader
        title="Execution Center"
        subtitle="Queued and finished test runs, with logs and evidence."
        actions={canRun ? <Button variant="outlined" startIcon={<PlayArrowIcon />} onClick={() => setRunning(true)}>Run a test</Button> : undefined}
      />
      <Stack direction="row" spacing={2} sx={{ mb: 2 }}>
        <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="">All</MenuItem>
          {(Object.keys(LABEL) as ExecutionStatus[]).map((s) => <MenuItem key={s} value={s}>{LABEL[s]}</MenuItem>)}
        </TextField>
        <Button onClick={() => void load()}>Refresh</Button>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading ? <CircularProgress /> : (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Type</TableCell><TableCell>Status</TableCell><TableCell>Queued</TableCell>
                <TableCell>Duration</TableCell><TableCell>Attempts</TableCell><TableCell>Result</TableCell><TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {jobs.length === 0 && <TableRow><TableCell colSpan={7}><Typography color="text.secondary">Nothing has been queued yet.</Typography></TableCell></TableRow>}
              {jobs.map((j) => (
                <TableRow key={j.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(j.id)}>
                  <TableCell>{j.type.replace('_', ' ')}{j.retryOfJobId ? ' (retry)' : ''}</TableCell>
                  <TableCell><Chip size="small" color={TONE[j.status]} label={LABEL[j.status]} /></TableCell>
                  <TableCell>{fmt(j.createdAt)}</TableCell>
                  <TableCell>{duration(j)}</TableCell>
                  <TableCell>{j.attempts}/{j.maxAttempts}</TableCell>
                  <TableCell sx={{ maxWidth: 280 }}><Typography variant="body2" noWrap>{j.errorMessage ?? (j.status === 'SUCCEEDED' ? 'Completed' : '')}</Typography></TableCell>
                  <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                    {canRun && isActive(j.status) && <Button size="small" color="warning" onClick={() => act(() => cancelExecution(j.id), 'Cancel requested')}>Cancel</Button>}
                    {canRun && ['FAILED', 'TIMED_OUT', 'CANCELLED'].includes(j.status) && <Button size="small" onClick={() => act(() => retryExecution(j.id), 'Queued again')}>Retry</Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <RunTestDialog open={running} productId={currentProduct?.id} canRunLoad={canRunLoad} canRunDatabase={canRunDatabase} canRunBrowser={canRunBrowser} onClose={() => setRunning(false)}
        onRunBrowser={(payload) => act(async () => { await queueBrowserCheck(payload); setRunning(false); }, 'Queued. A worker will open the page shortly.')}
        onRun={(kind, id) => act(async () => { await (kind === 'load' ? queueLoadTest(id) : kind === 'database' ? queueDatabaseTest(id) : queueApiTest(id)); setRunning(false); }, 'Queued. A worker will pick it up shortly.')} />
      {openId && <JobDialog id={openId} onClose={() => setOpenId(null)} />}
      <Snackbar open={Boolean(message)} autoHideDuration={6000} onClose={() => setMessage(null)} message={message ?? ''} />
    </Box>
  );
}

type TestKind = 'api' | 'load' | 'database' | 'browser';
interface RunnableItem { id: string; label: string }

function RunTestDialog(props: { open: boolean; productId?: string; canRunLoad: boolean; canRunDatabase: boolean; canRunBrowser: boolean; onClose: () => void; onRun: (kind: TestKind, id: string) => void; onRunBrowser: (payload: BrowserCheckPayload) => void }) {
  const [kind, setKind] = useState<TestKind>('api');
  const [items, setItems] = useState<RunnableItem[]>([]);
  const [selected, setSelected] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [pageUrl, setPageUrl] = useState('');
  const [titleText, setTitleText] = useState('');
  const [pageText, setPageText] = useState('');
  const [discover, setDiscover] = useState(false);
  useEffect(() => {
    if (!props.open || kind === 'browser') return;
    setSelected('');
    setErr(null);
    const load = kind === 'load'
      ? fetchPerformanceTests(props.productId).then((list) => list.map((t) => ({ id: t.id, label: `${t.name} (${t.virtualUsers} users, ${t.durationSeconds}s)` })))
      : kind === 'database'
        ? fetchDatabaseTests(props.productId).then((list) => list.map((t) => ({ id: t.id, label: `${t.name} (connection ${t.connectionKey})` })))
        : fetchApiTestRequests(props.productId).then((list) => list.map((r) => ({ id: r.id, label: `${r.method} ${r.name}` })));
    load.then(setItems).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load the tests'));
  }, [props.open, props.productId, kind]);
  return (
    <Dialog open={props.open} onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>Run a test through the queue</DialogTitle>
      <DialogContent>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          {(props.canRunLoad || props.canRunDatabase || props.canRunBrowser) && (
            <TextField select fullWidth label="Type of test" value={kind} onChange={(e) => setKind(e.target.value as TestKind)}>
              <MenuItem value="api">API test</MenuItem>
              {props.canRunLoad && <MenuItem value="load">Load test</MenuItem>}
              {props.canRunDatabase && <MenuItem value="database">Database test</MenuItem>}
              {props.canRunBrowser && <MenuItem value="browser">Browser check</MenuItem>}
            </TextField>
          )}
          {kind === 'browser' ? (
            <>
              <TextField fullWidth label="Page address" placeholder="https://staging.example.com/login" value={pageUrl} onChange={(e) => setPageUrl(e.target.value)} />
              <FormControlLabel
                control={<Checkbox checked={discover} onChange={(e) => setDiscover(e.target.checked)} />}
                label="Find the pages of this site instead (up to 15 pages, public pages only, no logins)"
              />
              {!discover && (
                <>
                  <TextField fullWidth label="Title should contain (optional)" value={titleText} onChange={(e) => setTitleText(e.target.value)} />
                  <TextField fullWidth label="Page should show this text (optional)" value={pageText} onChange={(e) => setPageText(e.target.value)} />
                </>
              )}
            </>
          ) : (
            <TextField select fullWidth label={kind === 'load' ? 'Load test' : kind === 'database' ? 'Database test' : 'API test request'} value={selected} onChange={(e) => setSelected(e.target.value)}>
              {items.map((r) => <MenuItem key={r.id} value={r.id}>{r.label}</MenuItem>)}
            </TextField>
          )}
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {kind === 'load'
            ? 'The run is added to the queue and a worker sends the load. Cancel stops it. The result is also saved in the performance test history.'
            : kind === 'browser'
              ? (discover
                ? 'A worker opens the page and follows its links to other pages of the same site (never other sites, never logout or delete links, never with a login). When it finishes, open the run to queue a browser check for any page it found.'
                : 'A worker opens the page in a real browser, checks it loads and (optionally) the title and text, and saves a screenshot as evidence. The page must be on a registered test target when the policy is enforced.')
              : kind === 'database'
              ? 'The run is added to the queue. A worker runs the read-only query on its own configured connection. The result is also saved in the database test history.'
              : 'The run is added to the queue and executed by a worker. The result is also saved in the API test history.'}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={kind === 'browser' ? !(props.productId && /^https?:\/\/\S+$/i.test(pageUrl.trim())) : !selected}
          onClick={() => (kind === 'browser'
            ? props.onRunBrowser(discover
              ? { productId: props.productId as string, url: pageUrl.trim(), discover: true }
              : { productId: props.productId as string, url: pageUrl.trim(), expectedTitleContains: titleText.trim() || undefined, expectedText: pageText.trim() || undefined })
            : props.onRun(kind, selected))}
        >Queue run</Button>
      </DialogActions>
    </Dialog>
  );
}

function JobDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [job, setJob] = useState<ExecutionJobSummary | null>(null);
  const [logs, setLogs] = useState<ExecutionJobLog[]>([]);
  const [evidence, setEvidence] = useState<ExecutionEvidence[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [defectNote, setDefectNote] = useState<string | null>(null);
  const [queuedPages, setQueuedPages] = useState<string[]>([]);
  const [pageNote, setPageNote] = useState<string | null>(null);
  const { hasPermission } = useAuth();

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const j = await fetchExecution(id);
        const [l, e] = await Promise.all([
          fetchExecutionLogs(id),
          hasPermission('evidence:read') ? fetchExecutionEvidence(id) : Promise.resolve([]),
        ]);
        if (stop) return;
        setJob(j); setLogs(l); setEvidence(e);
        if (isActive(j.status)) timer = setTimeout(tick, 2000);
      } catch (error) {
        if (!stop) setErr(error instanceof Error ? error.message : 'Could not load the job');
      }
    };
    void tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [id, hasPermission]);

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Execution {job && <Chip size="small" sx={{ ml: 1 }} color={TONE[job.status]} label={LABEL[job.status]} />}</DialogTitle>
      <DialogContent>
        {err && <Alert severity="error">{err}</Alert>}
        {job && (
          <Stack spacing={1} sx={{ mb: 2 }}>
            <Typography variant="body2">Queued {fmt(job.createdAt)} · Started {fmt(job.startedAt)} · Finished {fmt(job.finishedAt)} · Attempt {job.attempts}/{job.maxAttempts}</Typography>
            {job.errorMessage && <Alert severity={job.status === 'SUCCEEDED' ? 'info' : 'warning'}>{job.errorMessage}</Alert>}
            {(job.status === 'FAILED' || job.status === 'TIMED_OUT') && hasPermission('defects:write') && (
              <Box>
                <Button size="small" variant="outlined" onClick={() => {
                  createDefectFromExecution(job.id)
                    .then((r) => setDefectNote(r.created ? `Defect report created: ${r.title}` : `An open defect already exists: ${r.title}`))
                    .catch((e) => setDefectNote(e instanceof Error ? e.message : 'Could not create the defect report'));
                }}>Create defect report</Button>
                {defectNote && <Alert severity="info" sx={{ mt: 1 }}>{defectNote}</Alert>}
              </Box>
            )}
          </Stack>
        )}
        {job && job.type === 'BROWSER_TEST' && Array.isArray((job.result as { pages?: unknown } | null | undefined)?.pages) && (
          <Box sx={{ mb: 2 }}>
            <Typography variant="subtitle2">Pages found</Typography>
            {pageNote && <Alert severity="info" sx={{ my: 1 }}>{pageNote}</Alert>}
            <Paper variant="outlined" sx={{ p: 1, maxHeight: 220, overflow: 'auto' }}>
              {((job.result as { pages: Array<{ url: string; status: number | null; title: string | null; error?: string }> }).pages).map((p) => (
                <Stack key={p.url} direction="row" spacing={1} sx={{ py: 0.25, alignItems: 'center' }}>
                  <Typography variant="body2" sx={{ flex: 1, wordBreak: 'break-all' }}>
                    {p.url}{' '}
                    <Typography component="span" variant="caption" color="text.secondary">
                      {p.error ? `could not open (${p.error})` : `${p.status ?? '-'} · ${p.title || 'no title'}`}
                    </Typography>
                  </Typography>
                  {job.productId && hasPermission('automation:execute') && !p.error && (
                    <Button
                      size="small"
                      disabled={queuedPages.includes(p.url)}
                      onClick={() => {
                        queueBrowserCheck({ productId: job.productId as string, url: p.url })
                          .then(() => { setQueuedPages((q) => [...q, p.url]); setPageNote('Browser check queued. Find it in the run list.'); })
                          .catch((e) => setPageNote(e instanceof Error ? e.message : 'Could not queue the browser check'));
                      }}
                    >{queuedPages.includes(p.url) ? 'Queued' : 'Check this page'}</Button>
                  )}
                </Stack>
              ))}
            </Paper>
          </Box>
        )}
        <Typography variant="subtitle2">Log</Typography>
        <Paper variant="outlined" sx={{ p: 1, maxHeight: 240, overflow: 'auto', fontFamily: 'monospace', fontSize: 12, mb: 2 }}>
          {logs.length === 0 && <Typography variant="body2" color="text.secondary">No log lines yet.</Typography>}
          {logs.map((l) => (
            <div key={l.id} style={{ color: l.level === 'ERROR' ? '#D6364F' : l.level === 'WARN' ? '#B07A00' : undefined }}>
              {new Date(l.createdAt).toLocaleTimeString()} [{l.level}] {l.message}
            </div>
          ))}
        </Paper>
        {hasPermission('evidence:read') && (
          <>
            <Typography variant="subtitle2">Evidence</Typography>
            {evidence.length === 0 && <Typography variant="body2" color="text.secondary">No evidence files.</Typography>}
            {evidence.map((ev) => (
              <Typography key={ev.id} variant="body2">
                <Link component="button" onClick={() => void downloadEvidence(ev)}>{ev.fileName}</Link> · {(ev.sizeBytes / 1024).toFixed(1)} KB · sha256 {ev.sha256.slice(0, 12)}
              </Typography>
            ))}
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
