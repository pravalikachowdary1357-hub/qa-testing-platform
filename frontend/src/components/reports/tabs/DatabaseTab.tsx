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
import StorageIcon from '@mui/icons-material/Storage';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { useState } from 'react';
import { SummaryCard } from '../../common/SummaryCard';
import { StatusChip } from '../../common/StatusChip';
import { ReportToolbar } from '../ReportToolbar';
import { BreakdownBar, colorForStatusLabel } from '../BreakdownBar';
import { ReportRecordDialog } from '../ReportRecordDialog';
import { useReportData } from '../../../hooks/useReportData';
import { ASSERTION_LABELS, fetchDatabaseTests } from '../../../api/databaseTesting';
import type { DatabaseTest } from '../../../api/databaseTesting';
import { ApiError } from '../../../api/client';
import { exportToCsv } from '../../../utils/csvExport';
import { useProductContext } from '../../../context/ProductContext';
import type { ApiProduct } from '../../../types/product';

// Database report: every saved database test with its latest result. A test
// passes when its read-only query gives the expected answer.

const RESULT_LABELS: Record<string, string> = {
  PASSED: 'Passed',
  FAILED: 'Failed',
  ERROR: 'Error',
  NOT_RUN: 'Not Run',
};

interface DatabaseReport {
  unavailable: string | null;
  tests: DatabaseTest[];
}

async function fetchDatabaseReport(productId: string): Promise<DatabaseReport> {
  try {
    return { unavailable: null, tests: await fetchDatabaseTests(productId || undefined) };
  } catch (err) {
    if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
      return { unavailable: 'Your role cannot open Database Testing, so this report is not available.', tests: [] };
    }
    throw err;
  }
}

const resultOf = (t: DatabaseTest) => t.lastRunStatus ?? 'NOT_RUN';
const checkText = (t: DatabaseTest) =>
  `${ASSERTION_LABELS[t.assertionType]}${t.expectedValue !== null ? `: ${t.expectedValue}` : ''}`;

interface DatabaseTabProps {
  products: ApiProduct[];
}

export function DatabaseTab({ products }: DatabaseTabProps) {
  const theme = useTheme();
  const { currentProduct } = useProductContext();
  const [productId, setProductId] = useState(currentProduct?.id ?? '');
  const [result, setResult] = useState('');
  const [viewing, setViewing] = useState<DatabaseTest | null>(null);

  const { data, error, loading, refresh } = useReportData(() => fetchDatabaseReport(productId), [productId]);

  const all = data?.tests ?? [];
  const rows = result ? all.filter((t) => resultOf(t) === result) : all;
  const count = (status: string) => all.filter((t) => resultOf(t) === status).length;
  const run = all.length - count('NOT_RUN');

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
          label="Last Result"
          value={result}
          onChange={(e) => setResult(e.target.value)}
          sx={{ width: { xs: '100%', sm: 150 } }}
        >
          <MenuItem value="">All Results</MenuItem>
          {Object.entries(RESULT_LABELS).map(([value, label]) => (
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
                  exportToCsv('database-report.csv', rows, [
                    { header: 'Test', value: (t) => t.name },
                    { header: 'Product', value: (t) => t.product?.name },
                    { header: 'Environment', value: (t) => t.environment?.name },
                    { header: 'Connection', value: (t) => t.connectionKey },
                    { header: 'Query', value: (t) => t.query },
                    { header: 'Check', value: checkText },
                    { header: 'Last Result', value: (t) => RESULT_LABELS[resultOf(t)] },
                    { header: 'Message', value: (t) => t.lastRunMessage },
                    { header: 'Last Run', value: (t) => (t.lastRunAt ? new Date(t.lastRunAt).toLocaleString() : '') },
                  ])
              : undefined
          }
          exportDisabled={rows.length === 0}
          openModulePath="/database-testing"
          openModuleLabel="Open in Database Testing"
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
              <SummaryCard title="Database Tests" value={all.length} icon={StorageIcon} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard title="Run" value={`${run} of ${all.length}`} icon={StorageIcon} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard
                title="Pass Rate"
                value={run ? `${Math.round((count('PASSED') / run) * 100)}%` : '—'}
                icon={StorageIcon}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <SummaryCard title="Failed or Error" value={count('FAILED') + count('ERROR')} icon={StorageIcon} />
            </Grid>
          </Grid>

          <BreakdownBar
            emptyLabel="No database tests yet."
            segments={[
              { key: 'passed', label: 'Passed', value: count('PASSED'), color: colorForStatusLabel('Passed', theme) },
              { key: 'failed', label: 'Failed', value: count('FAILED'), color: colorForStatusLabel('Failed', theme) },
              { key: 'error', label: 'Error', value: count('ERROR'), color: theme.palette.warning.main },
              { key: 'notRun', label: 'Not Run', value: count('NOT_RUN'), color: colorForStatusLabel('Not Run', theme) },
            ]}
          />

          <Typography variant="caption" color="text.secondary">
            Each test runs one read-only query (10 s limit, 10,000 rows) on a separate test database. Connection details stay on
            the worker's computer and are never stored in TestSphere.
          </Typography>

          {rows.length === 0 ? (
            <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
              <Typography color="text.secondary">No database tests match the current filters.</Typography>
            </Paper>
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Test</TableCell>
                    <TableCell>Connection</TableCell>
                    <TableCell>Check</TableCell>
                    <TableCell>Last Result</TableCell>
                    <TableCell>Last Run</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((t) => (
                    <TableRow key={t.id} hover>
                      <TableCell sx={{ maxWidth: 260 }}>
                        <Typography variant="body2">{t.name}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap component="div">
                          {t.product?.name}
                        </Typography>
                      </TableCell>
                      <TableCell>{t.connectionKey}</TableCell>
                      <TableCell>{checkText(t)}</TableCell>
                      <TableCell>
                        <StatusChip status={RESULT_LABELS[resultOf(t)]} />
                      </TableCell>
                      <TableCell>{t.lastRunAt ? new Date(t.lastRunAt).toLocaleString() : '—'}</TableCell>
                      <TableCell align="right">
                        <Tooltip title="View">
                          <IconButton size="small" onClick={() => setViewing(t)}>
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
        title={viewing ? viewing.name : null}
        subtitle={viewing?.product?.name}
        fields={
          viewing
            ? [
                { label: 'Description', value: viewing.description },
                { label: 'Environment', value: viewing.environment?.name },
                { label: 'Connection', value: viewing.connectionKey },
                {
                  label: 'Query',
                  value: (
                    <Box component="code" sx={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>
                      {viewing.query}
                    </Box>
                  ),
                },
                { label: 'Check', value: checkText(viewing) },
                { label: 'Last Result', value: RESULT_LABELS[resultOf(viewing)] },
                { label: 'Message', value: viewing.lastRunMessage },
                { label: 'Last Run', value: viewing.lastRunAt ? new Date(viewing.lastRunAt).toLocaleString() : null },
              ]
            : []
        }
        onClose={() => setViewing(null)}
      />
    </Box>
  );
}
