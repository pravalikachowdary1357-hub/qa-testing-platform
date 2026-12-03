import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import { PageHeader } from '../components/common/PageHeader';
import { useAuth } from '../context/AuthContext';
import { useProductContext } from '../context/ProductContext';
import { fetchEnvironments } from '../api/environments';
import { ApiError } from '../api/client';
import {
  ASSERTION_LABELS,
  createDatabaseTest,
  deleteDatabaseTest,
  fetchDatabaseTests,
  runDatabaseTest,
  updateDatabaseTest,
} from '../api/databaseTesting';
import type {
  DatabaseAssertionType,
  DatabaseRunStatus,
  DatabaseTest,
  DatabaseTestPayload,
} from '../api/databaseTesting';
import type { ApiEnvironment } from '../types/environment';

const STATUS_COLOR: Record<DatabaseRunStatus, 'success' | 'error' | 'warning'> = {
  PASSED: 'success',
  FAILED: 'error',
  ERROR: 'warning',
};

interface FormState {
  productId: string;
  environmentId: string;
  name: string;
  description: string;
  connectionKey: string;
  query: string;
  assertionType: DatabaseAssertionType;
  expectedValue: string;
}

const EMPTY_FORM: FormState = {
  productId: '',
  environmentId: '',
  name: '',
  description: '',
  connectionKey: '',
  query: '',
  assertionType: 'ROW_COUNT_EQUALS',
  expectedValue: '0',
};

const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiError || err instanceof Error ? err.message : fallback;

export function DatabaseTestingPage() {
  const { hasPermission } = useAuth();
  const { currentProduct, products } = useProductContext();
  const canWrite = hasPermission('database_testing:write');
  const canRun = hasPermission('database_testing:execute');
  const canManage = hasPermission('database_testing:manage');

  const [tests, setTests] = useState<DatabaseTest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [snackbar, setSnackbar] = useState<{ message: string; severity: 'success' | 'error' | 'info' } | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [environments, setEnvironments] = useState<ApiEnvironment[]>([]);
  const [deleting, setDeleting] = useState<DatabaseTest | null>(null);

  const load = () =>
    fetchDatabaseTests(currentProduct?.id)
      .then((data) => {
        setTests(data);
        setError(null);
      })
      .catch((err: unknown) => setError(errorText(err, 'Failed to load database tests.')));

  useEffect(() => {
    setTests(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProduct?.id]);

  useEffect(() => {
    if (!form.productId) {
      setEnvironments([]);
      return;
    }
    fetchEnvironments(form.productId)
      .then(setEnvironments)
      .catch(() => setEnvironments([]));
  }, [form.productId]);

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, productId: currentProduct?.id ?? '' });
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (t: DatabaseTest) => {
    setEditingId(t.id);
    setForm({
      productId: t.productId,
      environmentId: t.environmentId ?? '',
      name: t.name,
      description: t.description ?? '',
      connectionKey: t.connectionKey,
      query: t.query,
      assertionType: t.assertionType,
      expectedValue: t.expectedValue ?? '',
    });
    setFormError(null);
    setDialogOpen(true);
  };

  const save = async () => {
    if (!form.productId || !form.name.trim() || !form.connectionKey.trim() || !form.query.trim() || !form.expectedValue.trim()) {
      setFormError('Product, name, connection, query and expected value are required.');
      return;
    }
    const payload: DatabaseTestPayload = {
      productId: form.productId,
      environmentId: form.environmentId || undefined,
      name: form.name.trim(),
      description: form.description.trim() || undefined,
      connectionKey: form.connectionKey.trim(),
      query: form.query.trim(),
      assertionType: form.assertionType,
      expectedValue: form.expectedValue.trim(),
    };
    setSaving(true);
    try {
      if (editingId) await updateDatabaseTest(editingId, payload);
      else await createDatabaseTest(payload);
      setDialogOpen(false);
      await load();
      setSnackbar({ message: editingId ? 'Database test updated.' : 'Database test created.', severity: 'success' });
    } catch (err) {
      setFormError(errorText(err, 'Could not save the database test.'));
    } finally {
      setSaving(false);
    }
  };

  const run = async (t: DatabaseTest) => {
    setRunningId(t.id);
    try {
      const result = await runDatabaseTest(t.id);
      await load();
      setSnackbar({
        message: `${result.status}: ${result.message ?? ''}`,
        severity: result.status === 'PASSED' ? 'success' : 'error',
      });
    } catch (err) {
      setSnackbar({ message: errorText(err, 'Could not run the test.'), severity: 'error' });
    } finally {
      setRunningId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteDatabaseTest(deleting.id);
      setDeleting(null);
      await load();
      setSnackbar({ message: 'Database test deleted.', severity: 'success' });
    } catch (err) {
      setDeleting(null);
      setSnackbar({ message: errorText(err, 'Could not delete the test.'), severity: 'error' });
    }
  };

  return (
    <Box>
      <PageHeader
        title="Database Testing"
        subtitle="Read-only SQL checks: data integrity, row counts and reconciliation, with pass/fail history."
        actions={
          canWrite ? (
            <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>
              New database test
            </Button>
          ) : undefined
        }
      />
      <Alert severity="info" sx={{ mb: 2 }}>
        Only a single SELECT statement is allowed and it runs in a read-only transaction. Connections are set up by an
        administrator on the server (environment variable <code>DB_TEST_&lt;NAME&gt;_URL</code>); no passwords are stored
        in TestSphere. Enter just the NAME as the connection.
      </Alert>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!tests && !error && <CircularProgress />}
      {tests && tests.length === 0 && <Alert severity="info">No database tests yet.</Alert>}
      {tests && tests.length > 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Product</TableCell>
                <TableCell>Connection</TableCell>
                <TableCell>Check</TableCell>
                <TableCell>Last result</TableCell>
                <TableCell>Last run</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {tests.map((t) => (
                <TableRow key={t.id} hover>
                  <TableCell>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{t.name}</Typography>
                    {t.description && <Typography variant="caption" color="text.secondary">{t.description}</Typography>}
                  </TableCell>
                  <TableCell>{t.product.name}</TableCell>
                  <TableCell>{t.connectionKey}</TableCell>
                  <TableCell>{ASSERTION_LABELS[t.assertionType]}: {t.expectedValue}</TableCell>
                  <TableCell>
                    {t.lastRunStatus ? (
                      <Tooltip title={t.lastRunMessage ?? ''}>
                        <Chip size="small" label={t.lastRunStatus} color={STATUS_COLOR[t.lastRunStatus]} />
                      </Tooltip>
                    ) : (
                      <Chip size="small" variant="outlined" label="Not run" />
                    )}
                  </TableCell>
                  <TableCell>{t.lastRunAt ? new Date(t.lastRunAt).toLocaleString() : '-'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {canRun && (
                      <Tooltip title="Run now">
                        <span>
                          <IconButton size="small" color="primary" disabled={runningId === t.id} onClick={() => run(t)}>
                            {runningId === t.id ? <CircularProgress size={18} /> : <PlayArrowIcon fontSize="small" />}
                          </IconButton>
                        </span>
                      </Tooltip>
                    )}
                    {canWrite && (
                      <Tooltip title="Edit">
                        <IconButton size="small" onClick={() => openEdit(t)}><EditIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                    {canManage && (
                      <Tooltip title="Delete">
                        <IconButton size="small" color="error" onClick={() => setDeleting(t)}><DeleteIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{editingId ? 'Edit database test' : 'New database test'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {formError && <Alert severity="error">{formError}</Alert>}
            <TextField select label="Product" required value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value, environmentId: '' })}>
              {products.map((p) => (
                <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>
              ))}
            </TextField>
            <TextField select label="Environment (optional)" value={form.environmentId} onChange={(e) => setForm({ ...form, environmentId: e.target.value })}>
              <MenuItem value="">None</MenuItem>
              {environments.map((e) => (
                <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>
              ))}
            </TextField>
            <TextField label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <TextField label="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            <TextField
              label="Connection name"
              required
              helperText="Letters, digits, underscore. Server needs DB_TEST_<NAME>_URL."
              value={form.connectionKey}
              onChange={(e) => setForm({ ...form, connectionKey: e.target.value })}
            />
            <TextField
              label="SQL (single SELECT)"
              required
              multiline
              minRows={3}
              value={form.query}
              onChange={(e) => setForm({ ...form, query: e.target.value })}
              slotProps={{ htmlInput: { style: { fontFamily: 'monospace' } } }}
            />
            <TextField select label="Assertion" value={form.assertionType} onChange={(e) => setForm({ ...form, assertionType: e.target.value as DatabaseAssertionType })}>
              {(Object.keys(ASSERTION_LABELS) as DatabaseAssertionType[]).map((k) => (
                <MenuItem key={k} value={k}>{ASSERTION_LABELS[k]}</MenuItem>
              ))}
            </TextField>
            <TextField label="Expected value" required value={form.expectedValue} onChange={(e) => setForm({ ...form, expectedValue: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(deleting)} onClose={() => setDeleting(null)}>
        <DialogTitle>Delete database test?</DialogTitle>
        <DialogContent>
          <Typography>"{deleting?.name}" and its run history will be removed. This cannot be undone.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={confirmDelete}>Delete</Button>
        </DialogActions>
      </Dialog>

      <Snackbar open={Boolean(snackbar)} autoHideDuration={8000} onClose={() => setSnackbar(null)}>
        {snackbar ? (
          <Alert severity={snackbar.severity} onClose={() => setSnackbar(null)} sx={{ width: '100%' }}>
            {snackbar.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
