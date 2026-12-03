import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  LinearProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material';
import { PageHeader } from '../components/common/PageHeader';
import { fetchProductPipeline } from '../api/productPipeline';
import type { ProductPipeline, StageState } from '../api/productPipeline';

const STATE_STYLE: Record<StageState, { label: string; color: 'default' | 'info' | 'success' | 'warning' }> = {
  NOT_STARTED: { label: 'Not started', color: 'default' },
  IN_PROGRESS: { label: 'In progress', color: 'info' },
  DONE: { label: 'Done', color: 'success' },
  ATTENTION: { label: 'Needs attention', color: 'warning' },
  NOT_SUPPORTED: { label: 'N/A', color: 'default' },
};

export function ProductPipelinePage() {
  const [data, setData] = useState<ProductPipeline | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchProductPipeline()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load pipeline'));
  }, []);

  return (
    <Box>
      <PageHeader
        title="Product Pipeline"
        subtitle="Every product, and which testing step it is in: requirements through release sign-off."
      />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!data && !error && <CircularProgress />}
      {data && data.products.length === 0 && <Alert severity="info">No products yet.</Alert>}
      {data && data.products.length > 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ minWidth: 180 }}>Product</TableCell>
                <TableCell sx={{ minWidth: 160 }}>Current step</TableCell>
                <TableCell sx={{ minWidth: 120 }}>Progress</TableCell>
                {data.stageLabels.map((l) => (
                  <TableCell key={l} align="center" sx={{ minWidth: 110 }}>{l}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {data.products.map((p) => (
                <TableRow key={p.productId} hover>
                  <TableCell>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{p.name}</Typography>
                    {p.productKey && <Typography variant="caption" color="text.secondary">{p.productKey}</Typography>}
                  </TableCell>
                  <TableCell>{p.currentStep}</TableCell>
                  <TableCell>
                    <Stack spacing={0.5}>
                      <LinearProgress variant="determinate" value={p.progressPct} />
                      <Typography variant="caption">{p.progressPct}%</Typography>
                    </Stack>
                  </TableCell>
                  {p.stages.map((s) => {
                    const st = STATE_STYLE[s.state];
                    return (
                      <TableCell key={s.key} align="center">
                        <Tooltip title={s.summary}>
                          <Chip size="small" label={st.label} color={st.color} variant={s.state === 'NOT_STARTED' || s.state === 'NOT_SUPPORTED' ? 'outlined' : 'filled'} />
                        </Tooltip>
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Box>
  );
}
