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
import SendIcon from '@mui/icons-material/Send';
import { PageHeader } from '../components/common/PageHeader';
import { StatusChip } from '../components/common/StatusChip';
import { ImportExportToolbar } from '../components/common/ImportExportToolbar';
import { useReportHeader } from '../utils/useReportHeader';
import { exportTestCaseReport } from '../utils/qmicsReport';
import { ImportResultDialog } from '../components/common/ImportResultDialog';
import type { ImportResultSummary } from '../components/common/ImportResultDialog';
import { TestCaseFormDialog } from '../components/testcase/TestCaseFormDialog';
import { TestCaseDetailDialog } from '../components/testcase/TestCaseDetailDialog';
import { DeleteTestCaseDialog } from '../components/testcase/DeleteTestCaseDialog';
import { ReviewDecisionDialog } from '../components/testplan/TestPlanDecisionDialogs';
import { useAuth } from '../context/AuthContext';
import {
  createTestCase,
  deleteTestCase,
  fetchTestCases,
  importTestCases,
  reviewTestCase,
  updateTestCase,
} from '../api/testCases';
import { fetchTestScenarios } from '../api/testScenarios';
import { fetchReleases } from '../api/release';
import { ApiError } from '../api/client';
import { exportToCsvWithAudit } from '../utils/csvExport';
import { useProductContext } from '../context/ProductContext';
import type {
  ApiTestCase,
  ApiTestCasePriority,
  ApiTestCaseStatus,
  CreateTestCasePayload,
  TestCasePriority,
  TestCaseStatus,
} from '../types/testCase';
import type { ApiTestScenario } from '../types/testScenario';
import type { ApiRelease } from '../types/release';

const PRIORITY_LABELS: Record<ApiTestCasePriority, TestCasePriority> = {
  CRITICAL: 'Critical',
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};

const STATUS_LABELS: Record<ApiTestCaseStatus, TestCaseStatus> = {
  DRAFT: 'Draft',
  READY: 'Ready',
  APPROVED: 'Approved',
  DEPRECATED: 'Deprecated',
};

const PRIORITY_RANK: Record<ApiTestCasePriority, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

type SortOption = 'newest' | 'oldest' | 'priority' | 'title';

const ALL = 'ALL' as const;

export function TestCasesPage() {
  const { currentProduct } = useProductContext();
  const reportHeader = useReportHeader('Test Cases');
  const [testCases, setTestCases] = useState<ApiTestCase[] | null>(null);
  const [testScenarios, setTestScenarios] = useState<ApiTestScenario[]>([]);
  const [releases, setReleases] = useState<ApiRelease[]>([]);
  const [error, setError] = useState<string | null>(null);
  // True when the scenarios fetch that feeds the create-case dialog came
  // back 403'd rather than genuinely empty.
  const [scenariosForbidden, setScenariosForbidden] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [scenarioFilter, setScenarioFilter] = useState<string | typeof ALL>(ALL);
  const [statusFilter, setStatusFilter] = useState<ApiTestCaseStatus | typeof ALL>(ALL);
  const [priorityFilter, setPriorityFilter] = useState<ApiTestCasePriority | typeof ALL>(ALL);
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null);
  const [editingTestCase, setEditingTestCase] = useState<ApiTestCase | null>(null);
  const [viewingTestCaseId, setViewingTestCaseId] = useState<string | null>(null);
  const [deletingTestCase, setDeletingTestCase] = useState<ApiTestCase | null>(null);

  const [snackbar, setSnackbar] = useState<{ message: string; severity: 'success' | 'error' } | null>(
    null,
  );
  const [importResult, setImportResult] = useState<ImportResultSummary | null>(null);
  const { hasPermission } = useAuth();
  const canApprove = hasPermission('test_cases:approve');
  const canWrite = hasPermission('test_cases:write');
  const [reviewingTestCase, setReviewingTestCase] = useState<ApiTestCase | null>(null);

  const loadTestCases = () => {
    setError(null);
    return fetchTestCases(currentProduct?.id)
      .then((data) => setTestCases(data))
      .catch((err: unknown) => {
        setError(
          err instanceof ApiError
            ? `Failed to load test cases (HTTP ${err.status}).`
            : 'Failed to load test cases. Is the backend running?',
        );
      });
  };

  useEffect(() => {
    let cancelled = false;
    setTestCases(null);

    fetchTestCases(currentProduct?.id)
      .then((data) => {
        if (!cancelled) setTestCases(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? `Failed to load test cases (HTTP ${err.status}).`
            : 'Failed to load test cases. Is the backend running?',
        );
      });

    fetchTestScenarios(currentProduct?.id)
      .then((data) => {
        if (!cancelled) setTestScenarios(data);
      })
      .catch((err: unknown) => {
        // Only feeds the create/edit dropdown and the filter bar.
        if (cancelled) return;
        setScenariosForbidden(err instanceof ApiError && err.status === 403);
      });

    fetchReleases()
      .then((data) => {
        if (!cancelled) setReleases(data);
      })
      .catch(() => {
        // Only feeds the create/edit dropdown's optional Release field.
      });

    return () => {
      cancelled = true;
    };
  }, [currentProduct?.id]);

  const visibleTestCases = useMemo(() => {
    if (!testCases) return [];

    const query = searchQuery.trim().toLowerCase();
    const filtered = testCases.filter((testCase) => {
      if (query && !testCase.title.toLowerCase().includes(query)) return false;
      if (scenarioFilter !== ALL && testCase.testScenarioId !== scenarioFilter) return false;
      if (statusFilter !== ALL && testCase.status !== statusFilter) return false;
      if (priorityFilter !== ALL && testCase.priority !== priorityFilter) return false;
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
      case 'title':
        sorted.sort((a, b) => a.title.localeCompare(b.title));
        break;
    }
    return sorted;
  }, [testCases, searchQuery, scenarioFilter, statusFilter, priorityFilter, sortBy]);

  const isLoading = testCases === null && !error;
  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    scenarioFilter !== ALL ||
    statusFilter !== ALL ||
    priorityFilter !== ALL;

  const handleCreateSubmit = async (data: CreateTestCasePayload) => {
    await createTestCase(data);
    await loadTestCases();
    setSnackbar({ message: 'Test case created.', severity: 'success' });
  };

  const handleEditSubmit = async (data: CreateTestCasePayload) => {
    if (!editingTestCase) return;
    await updateTestCase(editingTestCase.id, data);
    await loadTestCases();
    setSnackbar({ message: 'Test case updated.', severity: 'success' });
  };

  const handleSubmitForReview = async (testCase: ApiTestCase) => {
    try {
      await updateTestCase(testCase.id, { status: 'READY' });
      await loadTestCases();
      setSnackbar({ message: 'Submitted for review. The Test Manager has been notified.', severity: 'success' });
    } catch (err) {
      setSnackbar({ message: err instanceof Error ? err.message : 'Could not submit for review.', severity: 'error' });
    }
  };

  const handleReview = async (
    decision: Parameters<typeof reviewTestCase>[1],
    comment: string,
  ) => {
    if (!reviewingTestCase) return;
    await reviewTestCase(reviewingTestCase.id, decision, comment || undefined);
    await loadTestCases();
    setSnackbar({
      message: decision === 'APPROVED' ? 'Test case approved.' : 'Decision saved; test case moved back to Draft.',
      severity: 'success',
    });
  };

  const handleDeleteConfirm = async () => {
    if (!deletingTestCase) return;
    await deleteTestCase(deletingTestCase.id);
    await loadTestCases();
    setSnackbar({ message: 'Test case deleted.', severity: 'success' });
  };

  const handleImport = async (file: File) => {
    if (!currentProduct) {
      setSnackbar({ message: 'Select a project before importing test cases.', severity: 'error' });
      return;
    }
    try {
      const result = await importTestCases(currentProduct.id, file);
      setImportResult(result);
      await loadTestCases();
    } catch (err: unknown) {
      setSnackbar({
        message: err instanceof ApiError ? `Import failed (HTTP ${err.status}).` : 'Import failed.',
        severity: 'error',
      });
    }
  };

  // IDs (TC-001...) follow creation order across the whole project so a test
  // case keeps the same number whatever filter or sort is active.
  const handleExportReport = () => {
    const idOf = new Map(
      [...(testCases ?? [])]
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((tc, index) => [tc.id, `TC-${String(index + 1).padStart(3, '0')}`] as const),
    );
    exportTestCaseReport(
      reportHeader,
      visibleTestCases.map((tc) => ({
        id: idOf.get(tc.id) ?? '',
        objective: tc.title,
        preCondition: tc.preconditions ?? '',
        steps: tc.steps.length > 0
          ? [...tc.steps].sort((a, b) => a.stepNumber - b.stepNumber).map((step) => `${step.stepNumber}. ${step.action}`).join('\n')
          : tc.description,
        inputData: '',
        expectedResult: tc.expectedResult,
        actualResult: '',
        remarks: `Scenario: ${tc.testScenario.title}\nPriority: ${PRIORITY_LABELS[tc.priority]} | Status: ${STATUS_LABELS[tc.status]}`,
      })),
    );
  };

  const handleExport = () => {
    exportToCsvWithAudit('TestCase', 'test-cases.csv', visibleTestCases, [
      { header: 'Title', value: (tc) => tc.title },
      { header: 'Test Scenario', value: (tc) => tc.testScenario.title },
      { header: 'Priority', value: (tc) => PRIORITY_LABELS[tc.priority] },
      { header: 'Status', value: (tc) => STATUS_LABELS[tc.status] },
      { header: 'Preconditions', value: (tc) => tc.preconditions ?? '' },
      { header: 'Expected Result', value: (tc) => tc.expectedResult },
      { header: 'Created', value: (tc) => new Date(tc.createdAt).toLocaleDateString() },
    ]);
  };

  return (
    <>
      <PageHeader
        title="Test Cases"
        subtitle="Detailed, executable test procedures derived from test scenarios"
        actions={
          <Stack direction="row" spacing={1}>
            <ImportExportToolbar
              onImport={handleImport}
              onExport={handleExport}
              onExportReport={handleExportReport}
              importDisabled={!currentProduct}
              exportDisabled={!testCases || testCases.length === 0}
              importLabel="Import Test Cases"
              exportLabel="Export Test Cases"
            />
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setFormMode('create')}>
              Create Test Case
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
            placeholder="Search test cases by title…"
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
            label="Test Scenario"
            value={scenarioFilter}
            onChange={(e) => setScenarioFilter(e.target.value)}
            sx={{ width: { xs: '100%', sm: 180 } }}
          >
            <MenuItem value={ALL}>All Scenarios</MenuItem>
            {testScenarios.map((scenario) => (
              <MenuItem key={scenario.id} value={scenario.id}>
                {scenario.title}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ApiTestCaseStatus | typeof ALL)}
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
            onChange={(e) => setPriorityFilter(e.target.value as ApiTestCasePriority | typeof ALL)}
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
            <MenuItem value="title">Title (A-Z)</MenuItem>
          </TextField>
        </Stack>
      )}

      {isLoading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      )}

      {error && <Alert severity="error">{error}</Alert>}

      {testCases && testCases.length === 0 && (
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            No test cases found.
          </Typography>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setFormMode('create')}>
            Create Test Case
          </Button>
        </Paper>
      )}

      {testCases && testCases.length > 0 && visibleTestCases.length === 0 && (
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
          <Typography color="text.secondary">
            {hasActiveFilters
              ? 'No test cases match the current search/filters.'
              : 'No test cases found.'}
          </Typography>
        </Paper>
      )}

      {visibleTestCases.length > 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Title</TableCell>
                <TableCell>Test Scenario</TableCell>
                <TableCell>Steps</TableCell>
                <TableCell>Priority</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Created</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visibleTestCases.map((testCase) => (
                <TableRow key={testCase.id} hover>
                  <TableCell sx={{ maxWidth: 220 }}>
                    <Typography variant="body2" noWrap>
                      {testCase.title}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ maxWidth: 180 }}>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {testCase.testScenario.title}
                    </Typography>
                  </TableCell>
                  <TableCell>{testCase.steps.length}</TableCell>
                  <TableCell>
                    <StatusChip status={PRIORITY_LABELS[testCase.priority]} />
                  </TableCell>
                  <TableCell>
                    <StatusChip status={STATUS_LABELS[testCase.status]} />
                  </TableCell>
                  <TableCell>{new Date(testCase.createdAt).toLocaleDateString()}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {canWrite && testCase.status === 'DRAFT' && (
                      <Tooltip title="Submit for review">
                        <IconButton
                          size="small"
                          color="primary"
                          aria-label={`Submit ${testCase.title} for review`}
                          onClick={() => handleSubmitForReview(testCase)}
                        >
                          <SendIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {canApprove && testCase.status === 'READY' && (
                      <Tooltip title="Review (approve / return / reject)">
                        <IconButton
                          size="small"
                          color="secondary"
                          aria-label={`Review ${testCase.title}`}
                          onClick={() => setReviewingTestCase(testCase)}
                        >
                          <GavelIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    <Tooltip title="View">
                      <IconButton size="small" onClick={() => setViewingTestCaseId(testCase.id)}>
                        <VisibilityIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Edit">
                      <IconButton
                        size="small"
                        onClick={() => {
                          setEditingTestCase(testCase);
                          setFormMode('edit');
                        }}
                      >
                        <EditIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete">
                      <IconButton size="small" onClick={() => setDeletingTestCase(testCase)}>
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

      <TestCaseFormDialog
        open={formMode !== null}
        mode={formMode ?? 'create'}
        testScenarios={testScenarios}
        scenariosForbidden={scenariosForbidden}
        releases={releases}
        initialValues={
          formMode === 'edit' && editingTestCase
            ? {
                testScenarioId: editingTestCase.testScenarioId,
                title: editingTestCase.title,
                description: editingTestCase.description,
                preconditions: editingTestCase.preconditions ?? '',
                expectedResult: editingTestCase.expectedResult,
                priority: editingTestCase.priority,
                status: editingTestCase.status,
                releaseId: editingTestCase.releaseId ?? '',
                steps: editingTestCase.steps
                  .slice()
                  .sort((a, b) => a.stepNumber - b.stepNumber)
                  .map((step) => ({ action: step.action, expectedResult: step.expectedResult })),
              }
            : undefined
        }
        onClose={() => {
          setFormMode(null);
          setEditingTestCase(null);
        }}
        onSubmit={formMode === 'edit' ? handleEditSubmit : handleCreateSubmit}
      />

      <TestCaseDetailDialog
        testCaseId={viewingTestCaseId}
        onClose={() => setViewingTestCaseId(null)}
      />

      <DeleteTestCaseDialog
        testCase={deletingTestCase}
        onClose={() => setDeletingTestCase(null)}
        onConfirm={handleDeleteConfirm}
      />

      <ReviewDecisionDialog
        open={Boolean(reviewingTestCase)}
        title="Review test case"
        itemName={reviewingTestCase?.title ?? ''}
        onClose={() => setReviewingTestCase(null)}
        onSubmit={handleReview}
      />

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
