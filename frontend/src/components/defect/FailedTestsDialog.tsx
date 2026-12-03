import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import type { ChipProps } from '@mui/material';
import { createDefectsFromFailedTests, fetchFailedTests } from '../../api/defects';
import type {
  FailedTestCandidate,
  FailedTestSource,
  FromFailedTestsResult,
} from '../../api/defects';

const SOURCE_LABELS: Record<FailedTestSource, string> = {
  TEST_EXECUTION: 'Manual test',
  AUTOMATION: 'Automation',
  PERFORMANCE: 'Performance',
  SECURITY: 'Security',
  API: 'API',
  DATABASE: 'Database',
};

const SEVERITY_COLORS: Record<string, ChipProps['color']> = {
  CRITICAL: 'error',
  MAJOR: 'warning',
  MINOR: 'info',
  TRIVIAL: 'default',
};

interface FailedTestsDialogProps {
  open: boolean;
  productId: string | undefined;
  onClose: () => void;
  // Called after defects were created so the page can reload its list.
  onCreated: (result: FromFailedTestsResult) => void;
}

export function FailedTestsDialog({ open, productId, onClose, onCreated }: FailedTestsDialogProps) {
  const [items, setItems] = useState<FailedTestCandidate[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<FromFailedTestsResult | null>(null);

  useEffect(() => {
    if (!open || !productId) return;
    let cancelled = false;
    setItems(null);
    setLoadError(null);
    setResult(null);
    setSelected(new Set());
    fetchFailedTests(productId)
      .then((data) => {
        if (cancelled) return;
        setItems(data);
        // Everything that does not already have an open defect starts ticked.
        setSelected(new Set(data.filter((d) => !d.alreadyOpen).map((d) => d.key)));
      })
      .catch(() => {
        if (!cancelled) setLoadError('Could not load the failed tests. Please try again.');
      });
    return () => {
      cancelled = true;
    };
  }, [open, productId]);

  const selectable = (items ?? []).filter((d) => !d.alreadyOpen);
  const allSelected = selectable.length > 0 && selectable.every((d) => selected.has(d.key));

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleCreate = async () => {
    if (!productId) return;
    setCreating(true);
    setLoadError(null);
    try {
      const chosen = (items ?? []).filter((d) => selected.has(d.key));
      const outcome = await createDefectsFromFailedTests(
        productId,
        chosen.map((d) => ({ source: d.source, sourceId: d.sourceId })),
      );
      setResult(outcome);
      onCreated(outcome);
    } catch {
      setLoadError('Could not create the defects. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Create defects from failed tests</DialogTitle>
      <DialogContent dividers>
        {!items && !loadError && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
            <CircularProgress />
          </Box>
        )}
        {loadError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {loadError}
          </Alert>
        )}
        {result && (
          <Alert severity={result.createdCount > 0 ? 'success' : 'info'} sx={{ mb: 2 }}>
            {result.createdCount} defect(s) created
            {result.skippedCount > 0
              ? `, ${result.skippedCount} skipped (${result.skipped
                  .map((s) => `${s.title ?? 'item'}: ${s.reason}`)
                  .join('; ')})`
              : ''}
            .
          </Alert>
        )}
        {items && items.length === 0 && (
          <Alert severity="info">
            No failed tests found for this product. Manual, automation, performance, security
            and API tests are all checked.
          </Alert>
        )}
        {items && items.length > 0 && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Latest failure of each test. Tests that already have an open defect are greyed out
              so you never file the same defect twice.
            </Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox">
                      <Checkbox
                        checked={allSelected}
                        indeterminate={!allSelected && selected.size > 0}
                        disabled={selectable.length === 0 || creating || Boolean(result)}
                        onChange={() =>
                          setSelected(allSelected ? new Set() : new Set(selectable.map((d) => d.key)))
                        }
                      />
                    </TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Defect title</TableCell>
                    <TableCell>Severity</TableCell>
                    <TableCell>What failed</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.key} hover sx={item.alreadyOpen ? { opacity: 0.5 } : undefined}>
                      <TableCell padding="checkbox">
                        <Checkbox
                          checked={selected.has(item.key)}
                          disabled={item.alreadyOpen || creating || Boolean(result)}
                          onChange={() => toggle(item.key)}
                        />
                      </TableCell>
                      <TableCell>
                        <Chip size="small" variant="outlined" label={SOURCE_LABELS[item.source]} />
                      </TableCell>
                      <TableCell sx={{ maxWidth: 240 }}>
                        <Typography variant="body2">{item.title}</Typography>
                        {item.alreadyOpen && (
                          <Typography variant="caption" color="text.secondary">
                            Open defect exists
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          color={SEVERITY_COLORS[item.severity] ?? 'default'}
                          label={item.severity.charAt(0) + item.severity.slice(1).toLowerCase()}
                        />
                      </TableCell>
                      <TableCell sx={{ maxWidth: 260 }}>
                        <Typography variant="body2" color="text.secondary">
                          {item.detail}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        )}
      </DialogContent>
      <DialogActions>
        {items && items.length > 0 && !result && (
          <Button
            variant="contained"
            color="error"
            onClick={handleCreate}
            disabled={creating || selected.size === 0}
          >
            {creating ? 'Creating…' : `Create defects (${selected.size})`}
          </Button>
        )}
        <Button onClick={onClose}>{result ? 'Done' : 'Cancel'}</Button>
      </DialogActions>
    </Dialog>
  );
}
