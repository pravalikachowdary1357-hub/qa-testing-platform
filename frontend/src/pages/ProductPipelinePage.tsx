import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  LinearProgress,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '../components/common/PageHeader';
import { fetchProductPipeline } from '../api/productPipeline';
import type { PipelineStage, ProductPipeline, ProductPipelineRow, StageState } from '../api/productPipeline';
import { useProductContext } from '../context/ProductContext';

const STATE_STYLE: Record<StageState, { label: string; color: 'default' | 'info' | 'success' | 'warning' }> = {
  NOT_STARTED: { label: 'Not started', color: 'default' },
  IN_PROGRESS: { label: 'In progress', color: 'info' },
  DONE: { label: 'Done', color: 'success' },
  ATTENTION: { label: 'Needs attention', color: 'warning' },
  NOT_SUPPORTED: { label: 'N/A', color: 'default' },
};

// Where each stage's work lives. Clicking a stage opens that page for the product.
const STAGE_ROUTE: Record<string, string> = {
  requirements: '/requirements',
  plan: '/test-planning',
  cases: '/test-cases',
  manual: '/test-execution',
  api: '/api-testing',
  automation: '/automation',
  performance: '/performance-testing',
  security: '/security-testing',
  database: '/database-testing',
  defects: '/defects',
  uat: '/uat',
  release: '/release-quality',
};

const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Plan', keys: ['requirements', 'plan', 'cases'] },
  { title: 'Test', keys: ['manual', 'api', 'automation', 'performance', 'security', 'database', 'defects'] },
  { title: 'Release', keys: ['uat', 'release'] },
];

type Filter = 'ALL' | 'ATTENTION' | 'ACTIVE' | 'COMPLETE';

function isComplete(p: ProductPipelineRow): boolean {
  return p.stages.every((s) => s.state === 'DONE' || s.state === 'NOT_SUPPORTED');
}

function attentionStages(p: ProductPipelineRow): PipelineStage[] {
  return p.stages.filter((s) => s.state === 'ATTENTION');
}

function statusLine(p: ProductPipelineRow): { text: string; color: 'success' | 'warning' | 'info' | 'default' } {
  if (isComplete(p)) return { text: 'All steps complete', color: 'success' };
  const att = attentionStages(p);
  if (att.length > 0) {
    return { text: `${att.length} step${att.length > 1 ? 's' : ''} need attention`, color: 'warning' };
  }
  const active = p.stages.some((s) => s.state === 'IN_PROGRESS' || s.state === 'DONE');
  return active ? { text: `In progress: ${p.currentStep}`, color: 'info' } : { text: 'Not started', color: 'default' };
}

function nextAction(p: ProductPipelineRow): string | null {
  if (isComplete(p)) return null;
  const att = attentionStages(p)[0];
  if (att) return `Next: ${att.label} - ${att.summary}`;
  const next = p.stages.find((s) => s.state === 'IN_PROGRESS') ?? p.stages.find((s) => s.state === 'NOT_STARTED');
  return next ? `Next: ${next.label} - ${next.summary}` : null;
}

export function ProductPipelinePage() {
  const navigate = useNavigate();
  const { products, setCurrentProduct } = useProductContext();
  const [data, setData] = useState<ProductPipeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('ALL');

  useEffect(() => {
    fetchProductPipeline()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load pipeline'));
  }, []);

  const counts = useMemo(() => {
    const list = data?.products ?? [];
    return {
      ALL: list.length,
      ATTENTION: list.filter((p) => !isComplete(p) && attentionStages(p).length > 0).length,
      ACTIVE: list.filter((p) => !isComplete(p) && attentionStages(p).length === 0).length,
      COMPLETE: list.filter(isComplete).length,
    };
  }, [data]);

  const visible = useMemo(() => {
    const list = data?.products ?? [];
    switch (filter) {
      case 'ATTENTION':
        return list.filter((p) => !isComplete(p) && attentionStages(p).length > 0);
      case 'ACTIVE':
        return list.filter((p) => !isComplete(p) && attentionStages(p).length === 0);
      case 'COMPLETE':
        return list.filter(isComplete);
      default:
        return list;
    }
  }, [data, filter]);

  const openStage = (p: ProductPipelineRow, stageKey: string) => {
    const target = products.find((x) => x.id === p.productId);
    if (target) setCurrentProduct(target);
    navigate(STAGE_ROUTE[stageKey] ?? '/');
  };

  return (
    <Box>
      <PageHeader
        title="Product Pipeline"
        subtitle="Every product at a glance: what is done, what needs attention, and what to do next. Click any step to open its work."
      />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!data && !error && <CircularProgress />}
      {data && data.products.length === 0 && <Alert severity="info">No products yet.</Alert>}
      {data && data.products.length > 0 && (
        <>
          <Stack direction="row" spacing={2} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1, alignItems: 'center' }}>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={filter}
              onChange={(_, v: Filter | null) => v && setFilter(v)}
            >
              <ToggleButton value="ALL">All ({counts.ALL})</ToggleButton>
              <ToggleButton value="ATTENTION">Needs attention ({counts.ATTENTION})</ToggleButton>
              <ToggleButton value="ACTIVE">In progress ({counts.ACTIVE})</ToggleButton>
              <ToggleButton value="COMPLETE">Complete ({counts.COMPLETE})</ToggleButton>
            </ToggleButtonGroup>
            <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
              {(['DONE', 'IN_PROGRESS', 'ATTENTION', 'NOT_STARTED'] as StageState[]).map((s) => (
                <Chip
                  key={s}
                  size="small"
                  label={STATE_STYLE[s].label}
                  color={STATE_STYLE[s].color}
                  variant={s === 'NOT_STARTED' ? 'outlined' : 'filled'}
                />
              ))}
            </Stack>
          </Stack>

          {visible.length === 0 && <Alert severity="info">No products match this filter.</Alert>}

          <Stack spacing={2}>
            {visible.map((p) => {
              const line = statusLine(p);
              const next = nextAction(p);
              return (
                <Card key={p.productId} variant="outlined">
                  <CardContent>
                    <Stack
                      direction="row"
                      spacing={2}
                      sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 1 }}
                    >
                      <Box>
                        <Typography variant="h6" sx={{ fontWeight: 700 }}>{p.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {p.productKey ?? 'No key'} - {p.status}
                        </Typography>
                      </Box>
                      <Chip label={line.text} color={line.color} variant={line.color === 'default' ? 'outlined' : 'filled'} />
                    </Stack>

                    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', mt: 1.5 }}>
                      <LinearProgress variant="determinate" value={p.progressPct} sx={{ flex: 1, height: 8, borderRadius: 4 }} />
                      <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 40 }}>{p.progressPct}%</Typography>
                    </Stack>
                    {next && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{next}</Typography>
                    )}

                    <Divider sx={{ my: 1.5 }} />

                    <Stack spacing={1.25}>
                      {GROUPS.map((g) => (
                        <Box key={g.title}>
                          <Typography variant="overline" color="text.secondary">{g.title}</Typography>
                          <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75 }}>
                            {g.keys.map((k) => {
                              const s = p.stages.find((x) => x.key === k);
                              if (!s) return null;
                              const st = STATE_STYLE[s.state];
                              return (
                                <Tooltip key={k} title={`${s.summary} - click to open`}>
                                  <Chip
                                    clickable
                                    onClick={() => openStage(p, k)}
                                    label={`${s.label}: ${st.label}`}
                                    color={st.color}
                                    variant={s.state === 'NOT_STARTED' || s.state === 'NOT_SUPPORTED' ? 'outlined' : 'filled'}
                                  />
                                </Tooltip>
                              );
                            })}
                          </Stack>
                        </Box>
                      ))}
                    </Stack>
                  </CardContent>
                </Card>
              );
            })}
          </Stack>
        </>
      )}
    </Box>
  );
}
