import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  InputAdornment,
  LinearProgress,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import CheckIcon from '@mui/icons-material/Check';
import SearchIcon from '@mui/icons-material/Search';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '../components/common/PageHeader';
import { fetchProductPipeline } from '../api/productPipeline';
import type { ProductPipeline, ProductPipelineRow, StageState } from '../api/productPipeline';
import { useProductContext } from '../context/ProductContext';
import { useAuth } from '../context/AuthContext';
import { ProductReportsPanel } from '../components/reports/ProductReportsPanel';
import { isAIOn } from '../ai/aiSwitch';
import { adviseStage, topPriorities } from '../ai/pipelineAdvisor';

type Tone = 'default' | 'info' | 'success' | 'warning';

const STATE_STYLE: Record<StageState, { label: string; color: Tone; main: string }> = {
  NOT_STARTED: { label: 'Not started', color: 'default', main: 'text.disabled' },
  IN_PROGRESS: { label: 'In progress', color: 'info', main: 'info.main' },
  DONE: { label: 'Done', color: 'success', main: 'success.main' },
  ATTENTION: { label: 'Needs attention', color: 'warning', main: 'warning.main' },
  NOT_SUPPORTED: { label: 'N/A', color: 'default', main: 'text.disabled' },
};

// Where each step's work lives. "Open" takes you there with the product selected.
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
  // Target, run and evidence steps (shown when this feature is switched on)
  targets: '/test-targets',
  targetcheck: '/test-targets',
  runs: '/execution-center',
  worker: '/execution-center',
  center: '/execution-center',
  retest: '/execution-center',
};

const PHASES: { title: string; keys: string[] }[] = [
  { title: 'Plan', keys: ['requirements', 'plan', 'cases'] },
  { title: 'Target, run and evidence', keys: ['targets', 'targetcheck', 'runs', 'worker', 'center'] },
  { title: 'Test', keys: ['manual', 'api', 'automation', 'performance', 'security', 'database', 'defects', 'retest'] },
  { title: 'Release', keys: ['uat', 'release'] },
];

const isComplete = (p: ProductPipelineRow) => p.stages.every((s) => s.state === 'DONE' || s.state === 'NOT_SUPPORTED');
const hasAttention = (p: ProductPipelineRow) => p.stages.some((s) => s.state === 'ATTENTION');
const hasActivity = (p: ProductPipelineRow) => p.stages.some((s) => s.state !== 'NOT_STARTED' && s.state !== 'NOT_SUPPORTED');

// attention first, then active, then not started, then complete; progress breaks ties
function rank(p: ProductPipelineRow): number {
  if (isComplete(p)) return 3;
  if (hasAttention(p)) return 0;
  if (hasActivity(p)) return 1;
  return 2;
}

function badge(p: ProductPipelineRow): { text: string; color: Tone } {
  if (isComplete(p)) return { text: 'Complete', color: 'success' };
  if (hasAttention(p)) {
    const first = p.stages.find((s) => s.state === 'ATTENTION');
    return { text: `${first?.label ?? 'Step'} - needs attention`, color: 'warning' };
  }
  if (hasActivity(p)) return { text: p.currentStep, color: 'info' };
  return { text: 'Not started', color: 'default' };
}

function StepCircle({ n, state }: { n: number; state: StageState }) {
  const st = STATE_STYLE[state];
  const filled = state === 'DONE';
  return (
    <Box
      sx={{
        width: 34,
        height: 34,
        borderRadius: '50%',
        border: 2,
        borderColor: st.main,
        bgcolor: filled ? st.main : 'background.paper',
        color: filled ? 'common.white' : st.main,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontWeight: 700,
        fontSize: 14,
        flexShrink: 0,
        zIndex: 1,
      }}
    >
      {filled ? <CheckIcon sx={{ fontSize: 20 }} /> : n}
    </Box>
  );
}

export function ProductPipelinePage() {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const { products, setCurrentProduct } = useProductContext();
  const [data, setData] = useState<ProductPipeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null); // null = overview
  const [helpKey, setHelpKey] = useState<string | null>(null); // step whose AI help is open
  const aiOn = isAIOn();

  useEffect(() => {
    fetchProductPipeline()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load pipeline'));
  }, []);

  const sorted = useMemo(
    () => [...(data?.products ?? [])].sort((a, b) => rank(a) - rank(b) || b.progressPct - a.progressPct || a.name.localeCompare(b.name)),
    [data],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? sorted.filter((p) => p.name.toLowerCase().includes(q) || (p.productKey ?? '').toLowerCase().includes(q)) : sorted;
  }, [sorted, search]);

  const selected = sorted.find((p) => p.productId === selectedId) ?? null;

  const totals = useMemo(
    () => ({
      all: sorted.length,
      attention: sorted.filter((p) => !isComplete(p) && hasAttention(p)).length,
      active: sorted.filter((p) => !isComplete(p) && !hasAttention(p) && hasActivity(p)).length,
      notStarted: sorted.filter((p) => !isComplete(p) && !hasActivity(p)).length,
      complete: sorted.filter(isComplete).length,
    }),
    [sorted],
  );

  // For the overview: per step, how many products are in each state
  const stageOverview = useMemo(() => {
    const labels = data?.stageLabels ?? [];
    return labels.map((label, i) => {
      const counts: Record<StageState, number> = { NOT_STARTED: 0, IN_PROGRESS: 0, DONE: 0, ATTENTION: 0, NOT_SUPPORTED: 0 };
      let key = '';
      for (const p of sorted) {
        const s = p.stages[i];
        if (s) {
          counts[s.state] += 1;
          key = s.key;
        }
      }
      return { label, key, counts };
    });
  }, [data, sorted]);

  const openStage = (p: ProductPipelineRow, stageKey: string) => {
    openPath(p, STAGE_ROUTE[stageKey] ?? '/');
  };

  // Select the product first, so the page or report opens for this product.
  const openPath = (p: ProductPipelineRow, path: string) => {
    const target = products.find((x) => x.id === p.productId);
    if (target) setCurrentProduct(target);
    navigate(path);
  };

  const tiles: { label: string; value: number; color: string }[] = [
    { label: 'Products', value: totals.all, color: 'primary.main' },
    { label: 'Needs attention', value: totals.attention, color: 'warning.main' },
    { label: 'In progress', value: totals.active, color: 'info.main' },
    { label: 'Not started', value: totals.notStarted, color: 'text.secondary' },
    { label: 'Complete', value: totals.complete, color: 'success.main' },
  ];

  return (
    <Box>
      <PageHeader
        title="Product Pipeline"
        subtitle={`Every product moves through the same ${data?.stageLabels.length ?? 12} steps, from requirements to release. Pick a product to see exactly where it stands.`}
      />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!data && !error && <CircularProgress />}
      {data && data.products.length === 0 && <Alert severity="info">No products yet.</Alert>}

      {data && data.products.length > 0 && (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(5, 1fr)' }, gap: 1.5, mb: 2 }}>
            {tiles.map((t) => (
              <Paper key={t.label} variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="caption" color="text.secondary">{t.label}</Typography>
                <Typography variant="h5" sx={{ fontWeight: 700, color: t.color }}>{t.value}</Typography>
              </Paper>
            ))}
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(280px, 380px) 1fr' }, gap: 2, alignItems: 'start' }}>
            {/* LEFT: product list */}
            <Paper variant="outlined" sx={{ p: 1.5 }}>
              <TextField
                size="small"
                fullWidth
                placeholder="Search products..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>
                    ),
                  },
                }}
              />
              <Button
                fullWidth
                size="small"
                variant={selected ? 'text' : 'contained'}
                onClick={() => setSelectedId(null)}
                sx={{ mt: 1 }}
              >
                Overview of all products
              </Button>
              <Stack spacing={0.5} sx={{ mt: 1, maxHeight: { md: 640 }, overflowY: 'auto' }}>
                {visible.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>No products match.</Typography>}
                {visible.map((p) => {
                  const b = badge(p);
                  const active = p.productId === selectedId;
                  return (
                    <Box
                      key={p.productId}
                      onClick={() => setSelectedId(p.productId)}
                      sx={{
                        p: 1,
                        borderRadius: 1,
                        cursor: 'pointer',
                        border: 1,
                        borderColor: active ? 'primary.main' : 'transparent',
                        bgcolor: active ? 'action.selected' : 'transparent',
                        '&:hover': { bgcolor: 'action.hover' },
                      }}
                    >
                      <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
                        <Avatar sx={{ width: 34, height: 34, fontSize: 15, bgcolor: 'primary.main' }}>{p.name.charAt(0).toUpperCase()}</Avatar>
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>{p.name}</Typography>
                          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mt: 0.25 }}>
                            <Chip size="small" label={b.text} color={b.color} variant={b.color === 'default' ? 'outlined' : 'filled'} sx={{ maxWidth: 190 }} />
                            <Typography variant="caption" color="text.secondary">{p.progressPct}%</Typography>
                          </Stack>
                        </Box>
                      </Stack>
                    </Box>
                  );
                })}
              </Stack>
            </Paper>

            {/* RIGHT: tracker */}
            <Paper variant="outlined" sx={{ p: { xs: 1.5, md: 2.5 } }}>
              {!selected && (
                <>
                  <Typography variant="h6" sx={{ fontWeight: 700 }}>Pipeline overview</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    How many products are in each state at every step. Pick a product on the left to drill in.
                  </Typography>
                  <Stack spacing={1}>
                    {stageOverview.map((s, i) => (
                      <Stack
                        key={s.label}
                        direction="row"
                        spacing={1.5}
                        sx={{ alignItems: 'center', p: 1, borderRadius: 1, border: 1, borderColor: 'divider' }}
                      >
                        <StepCircle n={i + 1} state={s.counts.ATTENTION > 0 ? 'ATTENTION' : s.counts.IN_PROGRESS > 0 ? 'IN_PROGRESS' : s.counts.DONE > 0 ? 'DONE' : 'NOT_STARTED'} />
                        <Typography variant="body2" sx={{ fontWeight: 600, flex: 1 }}>{s.label}</Typography>
                        <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.5, justifyContent: 'flex-end' }}>
                          {(['DONE', 'IN_PROGRESS', 'ATTENTION'] as StageState[]).map((st) =>
                            s.counts[st] > 0 ? (
                              <Chip key={st} size="small" color={STATE_STYLE[st].color} label={`${s.counts[st]} ${STATE_STYLE[st].label.toLowerCase()}`} />
                            ) : null,
                          )}
                          <Chip size="small" variant="outlined" label={`${s.counts.NOT_STARTED} not started`} />
                        </Stack>
                      </Stack>
                    ))}
                  </Stack>
                </>
              )}

              {selected && (
                <>
                  <Stack direction="row" spacing={2} sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 1 }}>
                    <Box>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>{selected.name}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {selected.productKey ?? 'No key'} - {selected.status} - Current step: {selected.currentStep}
                      </Typography>
                    </Box>
                    <Chip label={badge(selected).text} color={badge(selected).color} variant={badge(selected).color === 'default' ? 'outlined' : 'filled'} />
                  </Stack>
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', mt: 1.5, mb: 2 }}>
                    <LinearProgress variant="determinate" value={selected.progressPct} sx={{ flex: 1, height: 8, borderRadius: 4 }} />
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{selected.progressPct}%</Typography>
                  </Stack>

                  {aiOn && (
                    <Paper
                      variant="outlined"
                      sx={{ p: 1.5, mb: 2, borderColor: 'primary.main', bgcolor: 'action.hover' }}
                    >
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.75 }}>
                        <AutoAwesomeIcon sx={{ fontSize: 20, color: 'primary.main' }} />
                        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>AI suggestions: do this next</Typography>
                      </Stack>
                      {topPriorities(selected).length === 0 ? (
                        <Typography variant="body2">
                          Every step is complete for this product. Nothing left to do.
                        </Typography>
                      ) : (
                        <Stack spacing={1}>
                          {topPriorities(selected).map((p, i) => (
                            <Box key={p.stage.key}>
                              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                {i + 1}. {p.stage.label}: {p.advice.headline}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                {p.reason}
                                {p.advice.who ? ` - Who: ${p.advice.who}` : ''}
                              </Typography>
                              <Box>
                                <Button size="small" onClick={() => setHelpKey(p.stage.key)}>
                                  Show how
                                </Button>
                                <Button size="small" onClick={() => openStage(selected, p.stage.key)}>
                                  Open {p.stage.label}
                                </Button>
                              </Box>
                            </Box>
                          ))}
                        </Stack>
                      )}
                    </Paper>
                  )}

                  {PHASES.filter((phase) => phase.keys.some((k) => selected.stages.some((x) => x.key === k))).map((phase) => (
                    <Box key={phase.title} sx={{ mb: 2 }}>
                      <Typography variant="overline" color="text.secondary">{phase.title}</Typography>
                      <Box>
                        {phase.keys.map((k, idx) => {
                          const s = selected.stages.find((x) => x.key === k);
                          if (!s) return null;
                          const number = selected.stages.findIndex((x) => x.key === k) + 1;
                          const st = STATE_STYLE[s.state];
                          const last = idx === phase.keys.length - 1;
                          const advice = aiOn && s.state !== 'DONE' && s.state !== 'NOT_SUPPORTED' ? adviseStage(s) : null;
                          return (
                            <Box key={k}>
                            <Stack
                              direction="row"
                              spacing={1.5}
                              onClick={() => openStage(selected, k)}
                              sx={{
                                position: 'relative',
                                alignItems: 'center',
                                py: 0.9,
                                px: 0.5,
                                borderRadius: 1,
                                cursor: 'pointer',
                                '&:hover': { bgcolor: 'action.hover' },
                                ...(last
                                  ? {}
                                  : {
                                      '&::after': {
                                        content: '""',
                                        position: 'absolute',
                                        left: 21,
                                        top: 'calc(50% + 17px)',
                                        height: 'calc(100% - 17px)',
                                        width: 2,
                                        bgcolor: 'divider',
                                      },
                                    }),
                              }}
                            >
                              <StepCircle n={number} state={s.state} />
                              <Box sx={{ flex: 1, minWidth: 0 }}>
                                <Typography variant="body2" sx={{ fontWeight: 600 }}>{s.label}</Typography>
                                <Typography variant="caption" color="text.secondary">{s.summary}</Typography>
                              </Box>
                              <Chip size="small" label={st.label} color={st.color} variant={s.state === 'NOT_STARTED' || s.state === 'NOT_SUPPORTED' ? 'outlined' : 'filled'} />
                              {advice && (
                                <Button
                                  size="small"
                                  startIcon={<AutoAwesomeIcon sx={{ fontSize: 16 }} />}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setHelpKey(helpKey === k ? null : k);
                                  }}
                                >
                                  How?
                                </Button>
                              )}
                              <OpenInNewIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                            </Stack>
                            {advice && (
                              <Collapse in={helpKey === k} unmountOnExit>
                                <Box sx={{ ml: 6, mr: 1, mb: 1, p: 1.25, borderRadius: 1, bgcolor: 'action.hover' }}>
                                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{advice.headline}</Typography>
                                  {advice.who && (
                                    <Typography variant="caption" color="text.secondary">Who: {advice.who}</Typography>
                                  )}
                                  <Box component="ol" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                                    {advice.steps.map((line) => (
                                      <Typography key={line} component="li" variant="body2">{line}</Typography>
                                    ))}
                                  </Box>
                                </Box>
                              </Collapse>
                            )}
                            </Box>
                          );
                        })}
                      </Box>
                    </Box>
                  ))}
                  <Typography variant="caption" color="text.secondary">Click any step to open its work for this product.</Typography>
                  <ProductReportsPanel
                    product={selected}
                    canOpenReports={hasPermission('reports:read')}
                    onOpen={(path) => openPath(selected, path)}
                  />
                </>
              )}
            </Paper>
          </Box>
        </>
      )}
    </Box>
  );
}
