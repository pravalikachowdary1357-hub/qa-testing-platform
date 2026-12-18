import { Alert, Box, Chip, Paper, Stack, Typography } from '@mui/material';
import AssessmentIcon from '@mui/icons-material/Assessment';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import type { ProductPipelineRow, StageState } from '../../api/productPipeline';

// "Reports for this product" on the Product Pipeline: one place to open the
// report of every testing type, already filtered to the selected product.
// Each card shows the matching pipeline step's state, so it is clear which
// reports are final and which are still in progress.

interface ReportLink {
  label: string;
  /** Where the report lives: a Reports tab key, or a page path. */
  path: string;
  /** Pipeline step that feeds this report, for the status chip. */
  stage?: string;
  hint?: string;
}

const GROUPS: { title: string; links: ReportLink[] }[] = [
  {
    title: 'Summary',
    links: [
      { label: 'Overview', path: '/reports?tab=overview' },
      { label: 'Release Quality', path: '/reports?tab=release', stage: 'release' },
      { label: 'Traceability', path: '/reports?tab=traceability' },
    ],
  },
  {
    title: 'Plan',
    links: [
      { label: 'Requirement Coverage', path: '/reports?tab=coverage', stage: 'requirements' },
      { label: 'Test Plan Summary', path: '/test-planning', stage: 'plan', hint: 'Open the plan, then Summary report' },
      { label: 'Test Case Status', path: '/reports?tab=cases', stage: 'cases' },
    ],
  },
  {
    title: 'Testing',
    links: [
      { label: 'Manual Testing', path: '/reports?tab=execution', stage: 'manual' },
      { label: 'API Testing', path: '/reports?tab=api', stage: 'api' },
      { label: 'Automation', path: '/reports?tab=automation', stage: 'automation' },
      { label: 'Performance', path: '/reports?tab=performance', stage: 'performance' },
      { label: 'Security', path: '/reports?tab=security', stage: 'security' },
      { label: 'Browser', path: '/reports?tab=browser', stage: 'runs' },
      { label: 'Auto-scan & Headers', path: '/execution-center', stage: 'runs', hint: 'Click "Auto-scan report"' },
      { label: 'Database', path: '/reports?tab=database', stage: 'database' },
    ],
  },
  {
    title: 'Fix and retest',
    links: [
      { label: 'Defects', path: '/reports?tab=defects', stage: 'defects' },
      { label: 'Retesting', path: '/reports?tab=retest', stage: 'retest' },
    ],
  },
  {
    title: 'Acceptance',
    links: [{ label: 'UAT', path: '/reports?tab=uat', stage: 'uat' }],
  },
];

const CHIP: Record<StageState, { label: string; color: 'default' | 'success' | 'warning' | 'error' | 'info' }> = {
  DONE: { label: 'Final', color: 'success' },
  IN_PROGRESS: { label: 'In progress', color: 'info' },
  ATTENTION: { label: 'Needs attention', color: 'error' },
  NOT_STARTED: { label: 'No data yet', color: 'default' },
  NOT_SUPPORTED: { label: 'N/A', color: 'default' },
};

export function ProductReportsPanel({
  product,
  canOpenReports,
  onOpen,
}: {
  product: ProductPipelineRow;
  canOpenReports: boolean;
  onOpen: (path: string) => void;
}) {
  const complete = product.stages.every((s) => s.state === 'DONE' || s.state === 'NOT_SUPPORTED');
  const stateOf = (key?: string) => (key ? product.stages.find((s) => s.key === key)?.state : undefined);
  // A step that only exists when Workflow 2 is on is left out when it is off.
  const visible = (link: ReportLink) => !link.stage || stateOf(link.stage) !== undefined;

  return (
    <Paper variant="outlined" sx={{ p: 2, mt: 3 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1 }}>
        <AssessmentIcon color="primary" />
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          Reports for this product
        </Typography>
      </Stack>

      {!canOpenReports ? (
        <Alert severity="info">Your role cannot open Reports. Ask a Test Manager for the reports of this product.</Alert>
      ) : (
        <>
          <Alert severity={complete ? 'success' : 'info'} sx={{ mb: 2 }}>
            {complete
              ? 'All steps are done, so every report below is final. Each one opens for this product and can be exported (CSV or QMICS Excel).'
              : `This product is ${product.progressPct}% done. Reports marked "Final" are complete; the others will change as testing continues.`}
          </Alert>

          {GROUPS.map((group) => {
            const links = group.links.filter(visible);
            if (links.length === 0) return null;
            return (
              <Box key={group.title} sx={{ mb: 2 }}>
                <Typography variant="overline" color="text.secondary">
                  {group.title}
                </Typography>
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '1fr 1fr 1fr' },
                    gap: 1,
                  }}
                >
                  {links.map((link) => {
                    const state = stateOf(link.stage);
                    const chip = state ? CHIP[state] : null;
                    return (
                      <Box
                        key={link.label}
                        role="button"
                        tabIndex={0}
                        onClick={() => onOpen(link.path)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpen(link.path);
                          }
                        }}
                        sx={{
                          p: 1.25,
                          border: 1,
                          borderColor: 'divider',
                          borderRadius: 1,
                          cursor: 'pointer',
                          '&:hover, &:focus-visible': { bgcolor: 'action.hover', outline: 'none' },
                        }}
                      >
                        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                          <Typography variant="body2" sx={{ fontWeight: 600, flex: 1 }}>
                            {link.label}
                          </Typography>
                          {chip && (
                            <Chip
                              size="small"
                              label={chip.label}
                              color={chip.color}
                              variant={chip.color === 'default' ? 'outlined' : 'filled'}
                            />
                          )}
                          <OpenInNewIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                        </Stack>
                        {link.hint && (
                          <Typography variant="caption" color="text.secondary">
                            {link.hint}
                          </Typography>
                        )}
                      </Box>
                    );
                  })}
                </Box>
              </Box>
            );
          })}
        </>
      )}
    </Paper>
  );
}
