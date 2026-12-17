import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  InputAdornment,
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
import SearchIcon from '@mui/icons-material/Search';
import VisibilityIcon from '@mui/icons-material/Visibility';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import GavelIcon from '@mui/icons-material/Gavel';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import AssessmentIcon from '@mui/icons-material/Assessment';
import StarIcon from '@mui/icons-material/Star';
import { PageHeader } from '../components/common/PageHeader';
import { StatusChip } from '../components/common/StatusChip';
import { ImportExportToolbar } from '../components/common/ImportExportToolbar';
import { useReportHeader } from '../utils/useReportHeader';
import { exportListReport } from '../utils/qmicsReport';
import { ImportResultDialog } from '../components/common/ImportResultDialog';
import type { ImportResultSummary } from '../components/common/ImportResultDialog';
import { TestPlanFormDialog } from '../components/testplan/TestPlanFormDialog';
import { TestPlanDetailDialog } from '../components/testplan/TestPlanDetailDialog';
import { DeleteTestPlanDialog } from '../components/testplan/DeleteTestPlanDialog';
import {
  TestPlanCompleteDialog,
  TestPlanReviewDialog,
} from '../components/testplan/TestPlanDecisionDialogs';
import { TestPlanSummaryReportDialog } from '../components/testplan/TestPlanSummaryReportDialog';
import { EMPTY_GOVERNANCE } from '../components/testplan/governance';
import { useAuth } from '../context/AuthContext';
import {
  completeTestPlan,
  createTestPlan,
  deleteTestPlan,
  reviewTestPlan,
  fetchTestPlans,
  importTestPlans,
  updateTestPlan,
} from '../api/testPlans';
import { fetchProducts } from '../api/products';
import { fetchRequirements } from '../api/requirements';
import { fetchReleases } from '../api/release';
import { ApiError } from '../api/client';
import { exportToCsvWithAudit } from '../utils/csvExport';
import { useProductContext } from '../context/ProductContext';
import type {
  ApiTestPlan,
  ApiTestPlanPriority,
  ApiTestPlanStatus,
  CreateTestPlanPayload,
  TestPlanPriority,
  TestPlanStatus,
} from '../types/testPlan';
import type { ApiProduct } from '../types/product';
import type { ApiRequirement } from '../types/requirement';
import type { ApiRelease } from '../types/release';

const STATUS_LABELS: Record<ApiTestPlanStatus, TestPlanStatus> = {
  DRAFT: 'Draft',
  IN_REVIEW: 'In Review',
  APPROVED: 'Approved',
  ACTIVE: 'Active',
  COMPLETED: 'Completed',
  ARCHIVED: 'Archived',
};

const PRIORITY_LABELS: Record<ApiTestPlanPriority, TestPlanPriority> = {
  CRITICAL: 'Critical',
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};

const PRIORITY_RANK: Record<ApiTestPlanPriority, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

type SortOption = 'newest' | 'oldest' | 'priority' | 'name';

const ALL = 'ALL' as const;

function formatDateRange(start: string | null, end: string | null): string {
  const fmt = (d: string) => new Date(d).toLocaleDateString();
  if (start && end) return `${fmt(start)} – ${fmt(end)}`;
  if (start) return `From ${fmt(start)}`;
  if (end) return `Until ${fmt(end)}`;
  return '—';
}

export function TestPlansPage() {
  const { currentProduct } = useProductContext();
  const reportHeader = useReportHeader('Test Planning');
  const { hasPermission } = useAuth();
  const canApprove = hasPermission('test_plans:approve');
  const [reviewingPlan, setReviewingPlan] = useState<ApiTestPlan | null>(null);
  const [completingPlan, setCompletingPlan] = useState<ApiTestPlan | null>(null);
  const [reportPlanId, setReportPlanId] = useState<string | null>(null);
  const [testPlans, setTestPlans] = useState<ApiTestPlan[] | null>(null);
  const [products, setProducts] = useState<ApiProduct[]>([]);
  const [releases, setReleases] = useState<ApiRelease[]>([]);
  const [requirements, setRequirements] = useState<ApiRequirement[]>([]);
  const [error, setError] = useState<string | null>(null);
  // True when the products fetch that feeds the create-plan dialog came
  // back 403'd rather than genuinely empty.
  const [productsForbidden, setProductsForbidden] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ApiTestPlanStatus | typeof ALL>(ALL);
  const [priorityFilter, setPriorityFilter] = useState<ApiTestPlanPriority | typeof ALL>(ALL);
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null);
  const [editingTestPlan, setEditingTestPlan] = useState<ApiTestPlan | null>(null);
  const [viewingTestPlanId, setViewingTestPlanId] = useState<string | null>(null);
  const [deletingTestPlan, setDeletingTestPlan] = useState<ApiTestPlan | null>(null);

  const [snackbar, setSnackbar] = useState<{ message: string; severity: 'success' | 'error' } | null>(
    null,
  );
  const [importResult, setImportResult] = useState<ImportResultSummary | null>(null);

  const loadTestPlans = () => {
    setError(null);
    return fetchTestPlans(currentProduct?.id)
      .then((data) => setTestPlans(data))
      .catch((err: unknown) => {
        setError(
          err instanceof ApiError
            ? `Failed to load test plans (HTTP ${err.status}).`
            : 'Failed to load test plans. Is the backend running?',
        );
      });
  };

  useEffect(() => {
    let cancelled = false;
    setTestPlans(null);

    fetchTestPlans(currentProduct?.id)
      .then((data) => {
        if (!cancelled) setTestPlans(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? `Failed to load test plans (HTTP ${err.status}).`
            : 'Failed to load test plans. Is the backend running?',
        );
      });

    fetchProducts()
      .then((data) => {
        if (!cancelled) setProducts(data);
      })
      .catch((err: unknown) => {
        // The product list only feeds the create/edit dropdown and the
        // filter bar; a failure here surfaces naturally as "no products
        // available" rather than blocking the test plans list itself.
        if (cancelled) return;
        setProductsForbidden(err instanceof ApiError && err.status === 403);
      });

    fetchRequirements()
      .then((data) => {
        if (!cancelled) setRequirements(data);
      })
      .catch(() => {
        // Same reasoning as products: only feeds the requirement picker.
      });

    fetchReleases()
      .then((data) => {
        if (!cancelled) setReleases(data);
      })
      .catch(() => {
        // Only feeds the optional Release picker in the create/edit form.
      });

    return () => {
      cancelled = true;
    };
  }, [currentProduct?.id]);

  const visibleTestPlans = useMemo(() => {
    if (!testPlans) return [];

    const query = searchQuery.trim().toLowerCase();
    const filtered = testPlans.filter((plan) => {
      if (query && !plan.name.toLowerCase().includes(query)) return false;
      if (statusFilter !== ALL && plan.status !== statusFilter) return false;
      if (priorityFilter !== ALL && plan.priority !== priorityFilter) return false;
      return true;
    });

    const sorted = [...filtered];
    switch (sortBy) {
      case 'newest':
        sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        break;
      case 'oldest':
        sorted.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        break;
      case 'priority':
        sorted.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
        break;
      case 'name':
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
    }
    return sorted;
  }, [testPlans, searchQuery, statusFilter, priorityFilter, sortBy]);

  const isLoading = testPlans === null && !error;
  const hasActiveFilters =
    searchQuery.trim() !== '' || statusFilter !== ALL || priorityFilter !== ALL;

  const handleCreateSubmit = async (data: CreateTestPlanPayload) => {
    await createTestPlan(data);
    await loadTestPlans();
    setSnackbar({ message: 'Test plan created.', severity: 'success' });
  };

  const handleEditSubmit = async (data: CreateTestPlanPayload) => {
    if (!editingTestPlan) return;
    await updateTestPlan(editingTestPlan.id, data);
    await loadTestPlans();
    setSnackbar({ message: 'Test plan updated.', severity: 'success' });
  };

  const handleReview = async (
    decision: Parameters<typeof reviewTestPlan>[1],
    comment: string,
    signature?: Parameters<typeof reviewTestPlan>[3],
  ) => {
    if (!reviewingPlan) return;
    await reviewTestPlan(reviewingPlan.id, decision, comment || undefined, signature);
    await loadTestPlans();
    setSnackbar({
      message: decision === 'APPROVED' ? 'Test plan approved.' : 'Decision saved; plan moved back to Draft.',
      severity: 'success',
    });
  };

  const handleComplete = async (summary: string) => {
    if (!completingPlan) return;
    await completeTestPlan(completingPlan.id, summary);
    await loadTestPlans();
    setSnackbar({ message: 'Test completion signed off.', severity: 'success' });
  };

  const handleDeleteConfirm = async () => {
    if (!deletingTestPlan) return;
    await deleteTestPlan(deletingTestPlan.id);
    await loadTestPlans();
    setSnackbar({ message: 'Test plan deleted.', severity: 'success' });
  };

  const handleImport = async (file: File) => {
    if (!currentProduct) {
      setSnackbar({ message: 'Select a project before importing test plans.', severity: 'error' });
      return;
    }
    try {
      const result = await importTestPlans(currentProduct.id, file);
      setImportResult(result);
      await loadTestPlans();
    } catch (err: unknown) {
      setSnackbar({
        message: err instanceof ApiError ? `Import failed (HTTP ${err.status}).` : 'Import failed.',
        severity: 'error',
      });
    }
  };

  const handleExportReport = () => {
    exportListReport(reportHeader, {
      title: 'Test Plan Report',
      sheetName: 'Test Plans',
      tableTitle: 'TEST PLAN DETAILS',
      filenamePrefix: 'Test_Plan_Report',
      entityType: 'TestPlan',
      columns: [
        { header: 'Test Plan', width: 28 },
        { header: 'Description', width: 44 },
        { header: 'Status', width: 13 },
        { header: 'Priority', width: 11 },
        { header: 'Owner', width: 18 },
        { header: 'Start\nDate', width: 12 },
        { header: 'End\nDate', width: 12 },
        { header: 'Master\nPlan', width: 9 },
        { header: 'Effort\n(hours)', width: 9 },
        { header: 'Exit Criteria', width: 34 },
        { header: 'Approved By', width: 18 },
        { header: 'Completion\nSigned Off By', width: 18 },
      ],
      rows: visibleTestPlans.map((p) => [
        p.name,
        p.description,
        STATUS_LABELS[p.status],
        PRIORITY_LABELS[p.priority],
        p.owner,
        p.startDate ? new Date(p.startDate).toLocaleDateString('en-GB') : '',
        p.endDate ? new Date(p.endDate).toLocaleDateString('en-GB') : '',
        p.isMaster ? 'Yes' : 'No',
        p.estimatedEffortHours ?? '',
        p.exitCriteria ?? '',
        p.status !== 'DRAFT' ? (p.reviewedBy?.name ?? '') : '',
        p.completedBy?.name ?? '',
      ]),
    });
  };

  const handleExport = () => {
    exportToCsvWithAudit('TestPlan', 'test-plans.csv', visibleTestPlans, [
      { header: 'Name', value: (p) => p.name },
      { header: 'Description', value: (p) => p.description },
      { header: 'Status', value: (p) => STATUS_LABELS[p.status] },
      { header: 'Priority', value: (p) => PRIORITY_LABELS[p.priority] },
      { header: 'Owner', value: (p) => p.owner },
      { header: 'Start Date', value: (p) => (p.startDate ? new Date(p.startDate).toLocaleDateString() : '') },
      { header: 'End Date', value: (p) => (p.endDate ? new Date(p.endDate).toLocaleDateString() : '') },
      { header: 'Master Plan', value: (p) => (p.isMaster ? 'Yes' : 'No') },
      { header: 'Estimated Effort (h)', value: (p) => (p.estimatedEffortHours ?? '').toString() },
      { header: 'Exit Criteria', value: (p) => p.exitCriteria ?? '' },
      { header: 'Approved By', value: (p) => (p.status !== 'DRAFT' ? (p.reviewedBy?.name ?? '') : '') },
      { header: 'Completion Signed Off By', value: (p) => p.completedBy?.name ?? '' },
      { header: 'Created', value: (p) => new Date(p.createdAt).toLocaleDateString() },
    ]);
  };

  return (
    <>
      <PageHeader
        title="Test Planning"
        subtitle="Plan and organize test coverage across projects and requirements"
        actions={
          <Stack direction="row" spacing={1}>
            <ImportExportToolbar
              onImport={handleImport}
              onExport={handleExport}
              onExportReport={handleExportReport}
              importDisabled={!currentProduct}
              exportDisabled={!testPlans || testPlans.length === 0}
              importLabel="Import Test Plans"
              exportLabel="Export Test Plans"
            />
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setFormMode('create')}>
              Create Test Plan
            </Button>
          </Stack>
        }
      />

      {!isLoading && !error && (
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={2}
          useFlexGap
          sx={{ mb: 2, flexWrap: 'wrap' }}
        >
          <TextField
            size="small"
            placeholder="Search test plans by name…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            sx={{ width: { xs: '100%', sm: 240 } }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
          <TextField
            select
            size="small"
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ApiTestPlanStatus | typeof ALL)}
            sx={{ width: { xs: '100%', sm: 150 } }}
          >
            <MenuItem value={ALL}>All Statuses</MenuItem>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <MenuItem key={value} value={value}>
                {label}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as ApiTestPlanPriority | typeof ALL)}
            sx={{ width: { xs: '100%', sm: 150 } }}
          >
            <MenuItem value={ALL}>All Priorities</MenuItem>
            {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
              <MenuItem key={value} value={value}>
                {label}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Sort by"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            sx={{ width: { xs: '100%', sm: 170 } }}
          >
            <MenuItem value="newest">Newest first</MenuItem>
            <MenuItem value="oldest">Oldest first</MenuItem>
            <MenuItem value="priority">Priority (High-Low)</MenuItem>
            <MenuItem value="name">Name (A-Z)</MenuItem>
          </TextField>
        </Stack>
      )}

      {isLoading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      )}

      {error && <Alert severity="error">{error}</Alert>}

      {testPlans && testPlans.length === 0 && (
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            No test plans found.
          </Typography>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setFormMode('create')}>
            Create Test Plan
          </Button>
        </Paper>
      )}

      {testPlans && testPlans.length > 0 && visibleTestPlans.length === 0 && (
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
          <Typography color="text.secondary">
            {hasActiveFilters
              ? 'No test plans match the current search/filters.'
              : 'No test plans found.'}
          </Typography>
        </Paper>
      )}

      {visibleTestPlans.length > 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Project</TableCell>
                <TableCell>Owner</TableCell>
                <TableCell>Priority</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Timeline</TableCell>
                <TableCell>Requirements</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visibleTestPlans.map((plan) => (
                <TableRow key={plan.id} hover>
                  <TableCell sx={{ maxWidth: 220 }}>
                    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                      {plan.isMaster && (
                        <Tooltip title="Master test plan">
                          <StarIcon fontSize="small" color="secondary" />
                        </Tooltip>
                      )}
                      <Typography variant="body2" noWrap>
                        {plan.name}
                      </Typography>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      {plan.product.name}
                    </Typography>
                  </TableCell>
                  <TableCell>{plan.owner}</TableCell>
                  <TableCell>
                    <StatusChip status={PRIORITY_LABELS[plan.priority]} />
                  </TableCell>
                  <TableCell>
                    <StatusChip status={STATUS_LABELS[plan.status]} />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {formatDateRange(plan.startDate, plan.endDate)}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      {plan.requirements.length === 0
                        ? '—'
                        : `${plan.requirements.length} linked`}
                    </Typography>
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {canApprove && plan.status === 'IN_REVIEW' && (
                      <Tooltip title="Review (approve / return / reject)">
                        <IconButton
                          size="small"
                          color="secondary"
                          aria-label={`Review ${plan.name}`}
                          onClick={() => setReviewingPlan(plan)}
                        >
                          <GavelIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {canApprove && (plan.status === 'APPROVED' || plan.status === 'ACTIVE') && (
                      <Tooltip title="Sign off completion">
                        <IconButton
                          size="small"
                          color="success"
                          aria-label={`Sign off completion of ${plan.name}`}
                          onClick={() => setCompletingPlan(plan)}
                        >
                          <TaskAltIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    <Tooltip title="Status / summary report">
                      <IconButton
                        size="small"
                        aria-label={`Report for ${plan.name}`}
                        onClick={() => setReportPlanId(plan.id)}
                      >
                        <AssessmentIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="View">
                      <IconButton size="small" onClick={() => setViewingTestPlanId(plan.id)}>
                        <VisibilityIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Edit">
                      <IconButton
                        size="small"
                        onClick={() => {
                          setEditingTestPlan(plan);
                          setFormMode('edit');
                        }}
                      >
                        <EditIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete">
                      <IconButton size="small" onClick={() => setDeletingTestPlan(plan)}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <TestPlanFormDialog
        open={formMode !== null}
        mode={formMode ?? 'create'}
        products={products}
        productsForbidden={productsForbidden}
        releases={releases}
        requirements={requirements}
        currentProductId={currentProduct?.id}
        initialValues={
          formMode === 'edit' && editingTestPlan
            ? {
                productId: editingTestPlan.productId,
                releaseId: editingTestPlan.releaseId ?? '',
                name: editingTestPlan.name,
                description: editingTestPlan.description,
                status: editingTestPlan.status,
                priority: editingTestPlan.priority,
                owner: editingTestPlan.owner,
                startDate: editingTestPlan.startDate ? editingTestPlan.startDate.slice(0, 10) : '',
                endDate: editingTestPlan.endDate ? editingTestPlan.endDate.slice(0, 10) : '',
                requirementIds: editingTestPlan.requirements.map((r) => r.id),
                governance: {
                  ...EMPTY_GOVERNANCE,
                  isMaster: editingTestPlan.isMaster ?? false,
                  scope: editingTestPlan.scope ?? '',
                  objectives: editingTestPlan.objectives ?? '',
                  testLevels: editingTestPlan.testLevels ?? [],
                  testTypes: editingTestPlan.testTypes ?? [],
                  approach: editingTestPlan.approach ?? '',
                  entryCriteria: editingTestPlan.entryCriteria ?? '',
                  exitCriteria: editingTestPlan.exitCriteria ?? '',
                  estimatedEffortHours:
                    editingTestPlan.estimatedEffortHours !== null &&
                    editingTestPlan.estimatedEffortHours !== undefined
                      ? String(editingTestPlan.estimatedEffortHours)
                      : '',
                  resources: editingTestPlan.resources ?? '',
                  risks: editingTestPlan.risks ?? '',
                  milestones: (editingTestPlan.milestones ?? []).map((m) => ({
                    name: m.name,
                    dueDate: m.dueDate ? m.dueDate.slice(0, 10) : '',
                    done: Boolean(m.done),
                  })),
                },
              }
            : undefined
        }
        onClose={() => {
          setFormMode(null);
          setEditingTestPlan(null);
        }}
        onSubmit={formMode === 'edit' ? handleEditSubmit : handleCreateSubmit}
      />

      <TestPlanDetailDialog
        testPlanId={viewingTestPlanId}
        onClose={() => setViewingTestPlanId(null)}
      />

      <DeleteTestPlanDialog
        testPlan={deletingTestPlan}
        onClose={() => setDeletingTestPlan(null)}
        onConfirm={handleDeleteConfirm}
      />

      <TestPlanReviewDialog
        plan={reviewingPlan}
        onClose={() => setReviewingPlan(null)}
        onSubmit={handleReview}
      />

      <TestPlanCompleteDialog
        plan={completingPlan}
        onClose={() => setCompletingPlan(null)}
        onSubmit={handleComplete}
      />

      <TestPlanSummaryReportDialog testPlanId={reportPlanId} onClose={() => setReportPlanId(null)} />

      <ImportResultDialog result={importResult} onClose={() => setImportResult(null)} />

      <Snackbar
        open={Boolean(snackbar)}
        autoHideDuration={4000}
        onClose={() => setSnackbar(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {snackbar ? (
          <Alert severity={snackbar.severity} onClose={() => setSnackbar(null)} sx={{ width: '100%' }}>
            {snackbar.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </>
  );
}
