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
import LanguageIcon from '@mui/icons-material/Language';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { useState } from 'react';
import { SummaryCard } from '../../common/SummaryCard';
import { StatusChip } from '../../common/StatusChip';
import { ReportToolbar } from '../ReportToolbar';
import { BreakdownBar, colorForStatusLabel } from '../BreakdownBar';
import { ReportRecordDialog } from '../ReportRecordDialog';
import { useReportData } from '../../../hooks/useReportData';
import { fetchExecution, fetchExecutions } from '../../../api/execution';
import { ApiError } from '../../../api/client';
import { exportToCsv } from '../../../utils/csvExport';
import { useProductContext } from '../../../context/ProductContext';
import type { ApiProduct } from '../../../types/product';
import type { ExecutionJobSummary } from '../../../types/execution';

// Browser report: every finished browser check (one page opened by the
// worker), newest first. Built from the Execution Center data, so it needs
// Workflow 2 and access to the Execution Center. Page-discovery runs from
// Auto-scan are left out: they list pages, they don't check one.

const MAX_RUNS = 50;
const FINISHED = new Set(['SUCCEEDED', 'FAILED', 'TIMED_OUT']);

interface BrowserCheckItem {
  check: string;
  passed: boolean;
  detail?: string;
}

export interface BrowserReportRow {
  id: string;
  productId: string | null;
  page: string;
  title: string | null;
  passed: boolean;
  httpStatus: number | null;
  loadMs: number | null;
  /** null = not measured (runs from before the security-header check existed). */
  missingHeaders: string[] | null;
  checks: BrowserCheckItem[];
  errorMessage: string | null;
  checkedAt: string;
  isRetry: boolean;
}

interface BrowserReport {
  unavailable: string | null;
  rows: BrowserReportRow[];
  truncated: boolean;
  totalMatching: number;
}

type RawResult = {
  finalUrl?: string | null;
  httpStatus?: number | null;
  title?: string | null;
  loadMs?: number | null;
  security?: { missing?: string[] } | null;
  checks?: BrowserCheckItem[];
  errorMessage?: string | null;
};

function toRow(job: ExecutionJobSummary): BrowserReportRow | null {
  const r = job.result as RawResult | null | undefined;
  if (!r || !('httpStatus' in r)) return null; // page-discovery run, or no result
  return {
    id: job.id,
    productId: job.productId,
    page: r.finalUrl ?? '(page did not open)',
    title: r.title ?? null,
    passed: job.status === 'SUCCEEDED',
    httpStatus: r.httpStatus ?? null,
    loadMs: r.loadMs ?? null,
    missingHeaders: r.security ? (r.security.missing ?? []) : null,
    checks: Array.isArray(r.checks) ? r.checks : [],
    errorMessage: r.errorMessage ?? job.errorMessage ?? null,
    checkedAt: job.finishedAt ?? job.createdAt,
    isRetry: Boolean(job.retryOfJobId),
  };
}

async function fetchBrowserReport(productId: string, dateFrom: string, dateTo: string): Promise<BrowserReport> {
  let jobs: ExecutionJobSummary[];
  try {
    jobs = await fetchExecutions(productId ? { productId } : {});
  } catch (err) {
    if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
      return {
        unavailable:
          'Browser results come from the Execution Center. Your role cannot open it, or Workflow 2 is switched off.',
        rows: [],
        truncated: false,
        totalMatching: 0,
      };
    }
    throw err;
  }
  const from = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
  const to = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;
  const matching = jobs
    .filter((j) => j.type === 'BROWSER_TEST' && FINISHED.has(j.status))
    .filter((j) => {
      const t = new Date(j.createdAt).getTime();
      return (from === null || t >= from) && (to === null || t <= to);
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const recent = matching.slice(0, MAX_RUNS);
  const full = await Promise.all(recent.map((j) => fetchExecution(j.id).catch(() => null)));
  const rows = full.flatMap((j) => {
    const row = j ? toRow(j) : null;
    return row ? [row] : [];
  });
  return { unavailable: null, rows, truncated: matching.length > MAX_RUNS, totalMatching: matching.length };
}

const headersText = (r: BrowserReportRow) =>
  r.missingHeaders === null ? 'Not measured (older run)' : r.missingHeaders.length === 0 ? 'None' : r.missingHeaders.join(', ');

interface BrowserTabProps {
  products: ApiProduct[];
}

export function BrowserTab({ products }: BrowserTabProps) {
  const theme = useTheme();
  const { currentProduct } = useProductContext();
  const [productId, setProductId] = useState(currentProduct?.id ?? '');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [result, setResult] = useState('');
  const [viewing, setViewing] = useState<BrowserReportRow | null>(null);

  const { data, error, loading, refresh } = useReportData(
    () => fetchBrowserReport(productId, dateFrom, dateTo),
    [productId, dateFrom, dateTo],
  );

  const allRows = data?.rows ?? [];
  const rows = result ? allRows.filter((r) => (result === 'PASSED' ? r.passed : !r.passed)) : allRows;
  const passed = allRows.filter((r) => r.passed).length;
  const failed = allRows.length - passed;
  const pages = new Set(allRows.map((r) => r.page)).size;
  const timed = allRows.filter((r) => r.loadMs !== null);
  const avgLoad = timed.length ? Math.round(timed.reduce((sum, r) => sum + (r.loadMs as number), 0) / timed.length) : null;
  const weakPages = new Set(allRows.filter((r) => r.missingHeaders && r.missingHeaders.length > 0).map((r) => r.page)).size;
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
          size="small"
          label="From"
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          slotProps={{ inputLabel: { shrink: true } }}
          sx={{ width: { xs: '100%', sm: 160 } }}
        />
        <TextField
          size="small"
          label="To"
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          slotProps={{ inputLabel: { shrink: true } }}
          sx={{ width: { xs: '100%', sm: 160 } }}
        />
        <TextField
          select
          size="small"
          label="Result"
          value={result}
          onChange={(e) => setResult(e.target.value)}
          sx={{ width: { xs: '100%', sm: 150 } }}
        >
          <MenuItem value="">All Results</MenuItem>
          <MenuItem value="PASSED">Passed</MenuItem>
          <MenuItem value="FAILED">Failed</MenuItem>
        </TextField>
      </Stack>

      <Box sx={{ mb: 2 }}>
        <ReportToolbar
          onRefresh={refresh}
          onExport={
            rows.length
              ? () =>
                  exportToCsv('browser-report.csv', rows, [
                    { header: 'Product', value: (r) => productName(r.productId) },
                    { header: 'Page', value: (r) => r.page },
                    { header: 'Page Title', value: (r) => r.title },
                    { header: 'Result', value: (r) => (r.passed ? 'Passed' : 'Failed') },
                    { header: 'HTTP Status', value: (r) => r.httpStatus },
                    { header: 'Load (ms)', value: (r) => r.loadMs },
                    { header: 'Missing Security Headers', value: headersText },
                    { header: 'Checks Passed', value: (r) => `${r.checks.filter((c) => c.passed).length}/${r.checks.length}` },
                    { header: 'Retry', value: (r) => (r.isRetry ? 'Yes' : 'No') },
                    { header: 'Error', value: (r) => r.errorMessage },
                    { header: 'Checked At', value: (r) => new Date(r.checkedAt).toLocaleString() },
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
              <SummaryCard title="Browser Checks" value={allRows.length} icon={LanguageIcon} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard
                title="Pass Rate"
                value={allRows.length ? `${Math.round((passed / allRows.length) * 100)}%` : '—'}
                icon={LanguageIcon}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard title="Avg Load Time" value={avgLoad !== null ? `${avgLoad} ms` : '—'} icon={LanguageIcon} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard title="Pages Missing Headers" value={`${weakPages} of ${pages}`} icon={LanguageIcon} />
            </Grid>
          </Grid>

          <BreakdownBar
            emptyLabel="No browser checks yet."
            segments={[
              { key: 'passed', label: 'Passed', value: passed, color: colorForStatusLabel('Passed', theme) },
              { key: 'failed', label: 'Failed', value: failed, color: colorForStatusLabel('Failed', theme) },
            ]}
          />

          <Typography variant="caption" color="text.secondary">
            The security-header look is passive: it reads what each page already sends. It is not a penetration test.
          </Typography>

          {rows.length === 0 ? (
            <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
              <Typography color="text.secondary">
                No browser checks match the current filters. Run one from the Execution Center (Run a test, or Auto-scan).
              </Typography>
            </Paper>
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Page</TableCell>
                    <TableCell>Result</TableCell>
                    <TableCell align="right">HTTP</TableCell>
                    <TableCell align="right">Load</TableCell>
                    <TableCell>Missing Security Headers</TableCell>
                    <TableCell>Checked At</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id} hover>
                      <TableCell sx={{ maxWidth: 280, wordBreak: 'break-all' }}>
                        <Typography variant="body2">{row.page}</Typography>
                        {row.title && (
                          <Typography variant="caption" color="text.secondary" noWrap component="div">
                            {row.title}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusChip status={row.passed ? 'Passed' : 'Failed'} />
                      </TableCell>
                      <TableCell align="right">{row.httpStatus ?? '—'}</TableCell>
                      <TableCell align="right">{row.loadMs !== null ? `${row.loadMs} ms` : '—'}</TableCell>
                      <TableCell sx={{ maxWidth: 260 }}>
                        <Typography variant="body2">{headersText(row)}</Typography>
                      </TableCell>
                      <TableCell>{new Date(row.checkedAt).toLocaleString()}</TableCell>
                      <TableCell align="right">
                        <Tooltip title="View">
                          <IconButton size="small" onClick={() => setViewing(row)}>
                            <VisibilityIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {data.truncated && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', p: 1 }}>
                  Showing the newest {MAX_RUNS} of {data.totalMatching} browser checks. Narrow the dates to see older ones.
                </Typography>
              )}
            </TableContainer>
          )}
        </Stack>
      )}

      <ReportRecordDialog
        title={viewing ? viewing.page : null}
        subtitle={viewing ? productName(viewing.productId) : undefined}
        fields={
          viewing
            ? [
                { label: 'Result', value: viewing.passed ? 'Passed' : 'Failed' },
                { label: 'Page Title', value: viewing.title },
                { label: 'HTTP Status', value: viewing.httpStatus !== null ? String(viewing.httpStatus) : null },
                { label: 'Load Time', value: viewing.loadMs !== null ? `${viewing.loadMs} ms` : null },
                { label: 'Missing Security Headers', value: headersText(viewing) },
                {
                  label: 'Checks',
                  value: viewing.checks.length
                    ? viewing.checks.map((c) => (
                        <Box key={c.check} component="span" sx={{ display: 'block' }}>
                          {c.passed ? 'Pass' : 'Fail'}: {c.check}
                          {c.detail ? ` (${c.detail})` : ''}
                        </Box>
                      ))
                    : null,
                },
                { label: 'Retry Run', value: viewing.isRetry ? 'Yes' : 'No' },
                { label: 'Error Message', value: viewing.errorMessage },
                { label: 'Checked At', value: new Date(viewing.checkedAt).toLocaleString() },
              ]
            : []
        }
        onClose={() => setViewing(null)}
      />
    </Box>
  );
}
