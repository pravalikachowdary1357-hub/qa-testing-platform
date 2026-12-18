import {
  Alert,
  Box,
  CircularProgress,
  Grid,
  IconButton,
  MenuItem,
  Paper,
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
  useTheme,
} from '@mui/material';
import ReplayIcon from '@mui/icons-material/Replay';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { useState } from 'react';
import { SummaryCard } from '../../common/SummaryCard';
import { StatusChip } from '../../common/StatusChip';
import { ReportToolbar } from '../ReportToolbar';
import { BreakdownBar, colorForStatusLabel } from '../BreakdownBar';
import { ReportRecordDialog } from '../ReportRecordDialog';
import { useReportData } from '../../../hooks/useReportData';
import { fetchExecutions } from '../../../api/execution';
import { ApiError } from '../../../api/client';
import { exportToCsv } from '../../../utils/csvExport';
import { useProductContext } from '../../../context/ProductContext';
import type { ApiProduct } from '../../../types/product';
import type { ExecutionJobSummary } from '../../../types/execution';

// Retesting report: every retry of a failed run, what failed first and how
// the retest went. A retest is "settled" when it passed, or when a later
// retry of it passed (the same rule the Product Pipeline uses).

const STATUS_LABELS: Record<string, string> = {
  QUEUED: 'Queued',
  RUNNING: 'Running',
  SUCCEEDED: 'Passed',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  TIMED_OUT: 'Timed Out',
};

export interface RetestRow {
  id: string;
  type: string;
  productId: string | null;
  status: string;
  error: string | null;
  retestedAt: string;
  originalAt: string | null;
  originalError: string | null;
  originalStatus: string | null;
  settled: boolean;
  waiting: boolean;
}

interface RetestReport {
  unavailable: string | null;
  rows: RetestRow[];
}

const typeLabel = (type: string) => type.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

async function fetchRetestReport(productId: string): Promise<RetestReport> {
  let jobs: ExecutionJobSummary[];
  try {
    jobs = await fetchExecutions(productId ? { productId } : {});
  } catch (err) {
    if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
      return {
        unavailable: 'Retests come from the Execution Center. Your role cannot open it, or Workflow 2 is switched off.',
        rows: [],
      };
    }
    throw err;
  }
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const retriedOk = new Set(jobs.filter((j) => j.status === 'SUCCEEDED' && j.retryOfJobId).map((j) => j.retryOfJobId as string));
  const rows = jobs
    .filter((j) => j.retryOfJobId)
    .map((j): RetestRow => {
      const original = byId.get(j.retryOfJobId as string);
      return {
        id: j.id,
        type: typeLabel(j.type),
        productId: j.productId,
        status: j.status,
        error: j.errorMessage,
        retestedAt: j.finishedAt ?? j.createdAt,
        originalAt: original?.createdAt ?? null,
        originalError: original?.errorMessage ?? null,
        originalStatus: original?.status ?? null,
        settled: j.status === 'SUCCEEDED' || retriedOk.has(j.id),
        waiting: j.status === 'QUEUED' || j.status === 'RUNNING',
      };
    })
    .sort((a, b) => new Date(b.retestedAt).getTime() - new Date(a.retestedAt).getTime());
  return { unavailable: null, rows };
}

interface RetestTabProps {
  products: ApiProduct[];
}

export function RetestTab({ products }: RetestTabProps) {
  const theme = useTheme();
  const { currentProduct } = useProductContext();
  const [productId, setProductId] = useState(currentProduct?.id ?? '');
  const [result, setResult] = useState('');
  const [viewing, setViewing] = useState<RetestRow | null>(null);

  const { data, error, loading, refresh } = useReportData(() => fetchRetestReport(productId), [productId]);

  const all = data?.rows ?? [];
  const rows = result ? all.filter((r) => r.status === result) : all;
  const passed = all.filter((r) => r.status === 'SUCCEEDED').length;
  const failed = all.filter((r) => r.status === 'FAILED' || r.status === 'TIMED_OUT').length;
  const waiting = all.filter((r) => r.waiting).length;
  const settled = all.filter((r) => r.settled).length;
  const open = all.filter((r) => !r.settled && !r.waiting).length;
  const productName = (id: string | null) => products.find((p) => p.id === id)?.name ?? '';

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} useFlexGap sx={{ mb: 2, flexWrap: 'wrap' }}>
        <TextField
          select
          size="small"
          label="Project"
          value={productId}
          onChange={(e) => setProductId(e.target.value)}
          sx={{ width: { xs: '100%', sm: 180 } }}
        >
          <MenuItem value="">All Projects</MenuItem>
          {products.map((p) => (
            <MenuItem key={p.id} value={p.id}>
              {p.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="Retest Result"
          value={result}
          onChange={(e) => setResult(e.target.value)}
          sx={{ width: { xs: '100%', sm: 160 } }}
        >
          <MenuItem value="">All Results</MenuItem>
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <MenuItem key={value} value={value}>
              {label}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      <Box sx={{ mb: 2 }}>
        <ReportToolbar
          onRefresh={refresh}
          onExport={
            rows.length
              ? () =>
                  exportToCsv('retest-report.csv', rows, [
                    { header: 'Test Type', value: (r) => r.type },
                    { header: 'Product', value: (r) => productName(r.productId) },
                    { header: 'Original Run', value: (r) => (r.originalAt ? new Date(r.originalAt).toLocaleString() : '') },
                    { header: 'Why It Failed', value: (r) => r.originalError },
                    { header: 'Retest Result', value: (r) => STATUS_LABELS[r.status] ?? r.status },
                    { header: 'Retest Error', value: (r) => r.error },
                    { header: 'Retested At', value: (r) => new Date(r.retestedAt).toLocaleString() },
                    { header: 'Settled', value: (r) => (r.settled ? 'Yes' : r.waiting ? 'Waiting' : 'No') },
                  ])
              : undefined
          }
          exportDisabled={rows.length === 0}
          openModulePath="/execution-center"
          openModuleLabel="Open in Execution Center"
        />
      </Box>

      {loading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      {data?.unavailable && <Alert severity="info">{data.unavailable}</Alert>}

      {data && !data.unavailable && (
        <Stack spacing={2}>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard title="Retests" value={all.length} icon={ReplayIcon} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard title="Passed" value={passed} icon={ReplayIcon} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard title="Settled" value={`${settled} of ${all.length}`} icon={ReplayIcon} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard title="Still Open" value={open} icon={ReplayIcon} />
            </Grid>
          </Grid>

          <BreakdownBar
            emptyLabel="No retests yet."
            segments={[
              { key: 'passed', label: 'Passed', value: passed, color: colorForStatusLabel('Passed', theme) },
              { key: 'failed', label: 'Failed', value: failed, color: colorForStatusLabel('Failed', theme) },
              { key: 'waiting', label: 'Waiting', value: waiting, color: colorForStatusLabel('Queued', theme) },
            ]}
          />

          <Typography variant="caption" color="text.secondary">
            A retest is settled when it passed, or when a later retry of it passed. Failed retests stay in the list so the
            history is complete.
          </Typography>

          {rows.length === 0 ? (
            <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
              <Typography color="text.secondary">
                No retests match the current filters. Retry a failed run in the Execution Center to retest it.
              </Typography>
            </Paper>
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Test Type</TableCell>
                    <TableCell>Why It Failed First</TableCell>
                    <TableCell>Retest Result</TableCell>
                    <TableCell>Settled</TableCell>
                    <TableCell>Retested At</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} hover>
                      <TableCell>{r.type}</TableCell>
                      <TableCell sx={{ maxWidth: 280 }}>
                        <Typography variant="body2" noWrap>
                          {r.originalError || '—'}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <StatusChip status={STATUS_LABELS[r.status] ?? r.status} />
                      </TableCell>
                      <TableCell>{r.settled ? 'Yes' : r.waiting ? 'Waiting' : 'No'}</TableCell>
                      <TableCell>{new Date(r.retestedAt).toLocaleString()}</TableCell>
                      <TableCell align="right">
                        <Tooltip title="View">
                          <IconButton size="small" onClick={() => setViewing(r)}>
                            <VisibilityIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Stack>
      )}

      <ReportRecordDialog
        title={viewing ? `${viewing.type} retest` : null}
        subtitle={viewing ? productName(viewing.productId) : undefined}
        fields={
          viewing
            ? [
                { label: 'Original Run', value: viewing.originalAt ? new Date(viewing.originalAt).toLocaleString() : null },
                { label: 'Original Result', value: viewing.originalStatus ? STATUS_LABELS[viewing.originalStatus] : null },
                { label: 'Why It Failed', value: viewing.originalError },
                { label: 'Retest Result', value: STATUS_LABELS[viewing.status] ?? viewing.status },
                { label: 'Retest Error', value: viewing.error },
                { label: 'Retested At', value: new Date(viewing.retestedAt).toLocaleString() },
                { label: 'Settled', value: viewing.settled ? 'Yes' : viewing.waiting ? 'Waiting' : 'No' },
              ]
            : []
        }
        onClose={() => setViewing(null)}
      />
    </Box>
  );
}
