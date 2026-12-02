import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import type { ChipProps } from '@mui/material';
import { useEffect, useState } from 'react';
import type {
  ApiCreateDefectsResult,
  ApiRunAllOutcome,
  ApiRunAllSummary,
} from '../../types/apiTesting';

const OUTCOME_LABELS: Record<ApiRunAllOutcome, string> = {
  PASSED: 'Passed',
  FAILED: 'Failed',
  ERROR: 'Error',
  NOT_CHECKED: 'Not checked',
  SKIPPED: 'Skipped',
};

const OUTCOME_COLORS: Record<ApiRunAllOutcome, ChipProps['color']> = {
  PASSED: 'success',
  FAILED: 'error',
  ERROR: 'error',
  NOT_CHECKED: 'default',
  SKIPPED: 'warning',
};

interface ApiRunAllSummaryDialogProps {
  summary: ApiRunAllSummary | null;
  onClose: () => void;
  onOpenRequest: (id: string) => void;
  // Omit when the user's role cannot create defects.
  onCreateDefects?: (executionIds: string[]) => Promise<ApiCreateDefectsResult>;
}

export function ApiRunAllSummaryDialog({
  summary,
  onClose,
  onOpenRequest,
  onCreateDefects,
}: ApiRunAllSummaryDialogProps) {
  const seconds = summary ? (summary.durationMs / 1000).toFixed(1) : '0';
  const [creating, setCreating] = useState(false);
  const [defectResult, setDefectResult] = useState<ApiCreateDefectsResult | null>(null);
  const [defectError, setDefectError] = useState<string | null>(null);

  // A new run starts with a clean defect message.
  useEffect(() => {
    setDefectResult(null);
    setDefectError(null);
    setCreating(false);
  }, [summary]);

  const failedExecutionIds = (summary?.results ?? [])
    .filter((item) => item.outcome === 'FAILED' && item.executionId)
    .map((item) => item.executionId as string);

  const handleCreateDefects = async () => {
    if (!onCreateDefects) return;
    setCreating(true);
    setDefectError(null);
    try {
      setDefectResult(await onCreateDefects(failedExecutionIds));
    } catch {
      setDefectError('Could not create the defects. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={summary !== null} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Run all results</DialogTitle>
      <DialogContent dividers>
        {summary && (
          <>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mb: 2 }}>
              <Chip label={`${summary.total} run`} />
              <Chip color="success" label={`${summary.passed} passed`} />
              <Chip
                color={summary.failed > 0 ? 'error' : 'default'}
                label={`${summary.failed} failed`}
              />
              <Chip
                color={summary.errored > 0 ? 'error' : 'default'}
                variant={summary.errored > 0 ? 'filled' : 'outlined'}
                label={`${summary.errored} error`}
              />
              {summary.notChecked > 0 && (
                <Chip variant="outlined" label={`${summary.notChecked} not checked`} />
              )}
              {summary.skipped > 0 && (
                <Chip color="warning" label={`${summary.skipped} skipped`} />
              )}
              <Chip variant="outlined" label={`${seconds} s`} />
            </Stack>

            {summary.total === 0 && (
              <Alert severity="info">There are no API tests to run for this selection.</Alert>
            )}
            {summary.truncated && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                Only the first {summary.maxRequests} requests were run. Use the environment
                filter to run the rest in smaller groups.
              </Alert>
            )}
            {summary.skipped > 0 && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                The time limit for one run was reached. Press Run all again to run the skipped
                requests.
              </Alert>
            )}

            {defectResult && (
              <Alert severity={defectResult.createdCount > 0 ? 'success' : 'info'} sx={{ mb: 2 }}>
                {defectResult.createdCount} defect(s) created
                {defectResult.skippedCount > 0
                  ? `, ${defectResult.skippedCount} skipped (${defectResult.skipped
                      .map((s) => `${s.name ?? 'run'}: ${s.reason}`)
                      .join('; ')})`
                  : ''}
                . Open the Defects page to see them.
              </Alert>
            )}
            {defectError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {defectError}
              </Alert>
            )}

            {summary.results.length > 0 && (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Request</TableCell>
                      <TableCell>Result</TableCell>
                      <TableCell>Status</TableCell>
                      <TableCell>Time</TableCell>
                      <TableCell>Details</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {summary.results.map((item) => (
                      <TableRow
                        key={item.id}
                        hover
                        sx={{ cursor: 'pointer' }}
                        onClick={() => onOpenRequest(item.id)}
                      >
                        <TableCell sx={{ maxWidth: 220 }}>
                          <Typography variant="body2" noWrap>
                            {item.name}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            color={OUTCOME_COLORS[item.outcome]}
                            label={OUTCOME_LABELS[item.outcome]}
                          />
                        </TableCell>
                        <TableCell>{item.statusCode ?? '—'}</TableCell>
                        <TableCell>
                          {item.responseTimeMs != null ? `${item.responseTimeMs} ms` : '—'}
                        </TableCell>
                        <TableCell sx={{ maxWidth: 260 }}>
                          <Box>
                            <Typography variant="body2" color="text.secondary" noWrap>
                              {item.message ?? ''}
                            </Typography>
                          </Box>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              Click a row to open that request and see the full response and check details.
            </Typography>
          </>
        )}
      </DialogContent>
      <DialogActions>
        {onCreateDefects && failedExecutionIds.length > 0 && !defectResult && (
          <Button
            color="error"
            variant="outlined"
            onClick={handleCreateDefects}
            disabled={creating}
          >
            {creating
              ? 'Creating defects…'
              : `Create defects for failed (${failedExecutionIds.length})`}
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
