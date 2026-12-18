import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Tab, Tabs } from '@mui/material';
import InsightsIcon from '@mui/icons-material/Insights';
import PlayCircleIcon from '@mui/icons-material/PlayCircle';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import AssignmentIcon from '@mui/icons-material/Assignment';
import TimelineIcon from '@mui/icons-material/Timeline';
import BugReportIcon from '@mui/icons-material/BugReport';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import ApiIcon from '@mui/icons-material/Api';
import SpeedIcon from '@mui/icons-material/Speed';
import SecurityIcon from '@mui/icons-material/Security';
import HowToRegIcon from '@mui/icons-material/HowToReg';
import VerifiedIcon from '@mui/icons-material/Verified';
import LanguageIcon from '@mui/icons-material/Language';
import StorageIcon from '@mui/icons-material/Storage';
import ReplayIcon from '@mui/icons-material/Replay';
import { PageHeader } from '../components/common/PageHeader';
import { OverviewTab } from '../components/reports/tabs/OverviewTab';
import { TestExecutionTab } from '../components/reports/tabs/TestExecutionTab';
import { TestCaseStatusTab } from '../components/reports/tabs/TestCaseStatusTab';
import { RequirementCoverageTab } from '../components/reports/tabs/RequirementCoverageTab';
import { TraceabilityTab } from '../components/reports/tabs/TraceabilityTab';
import { DefectsTab } from '../components/reports/tabs/DefectsTab';
import { AutomationTab } from '../components/reports/tabs/AutomationTab';
import { ApiTestingTab } from '../components/reports/tabs/ApiTestingTab';
import { PerformanceTab } from '../components/reports/tabs/PerformanceTab';
import { SecurityTab } from '../components/reports/tabs/SecurityTab';
import { BrowserTab } from '../components/reports/tabs/BrowserTab';
import { DatabaseTab } from '../components/reports/tabs/DatabaseTab';
import { RetestTab } from '../components/reports/tabs/RetestTab';
import { UatTab } from '../components/reports/tabs/UatTab';
import { ReleaseQualityTab } from '../components/reports/tabs/ReleaseQualityTab';
import { fetchProducts } from '../api/products';
import { fetchEnvironments } from '../api/environments';
import type { ApiProduct } from '../types/product';
import type { ApiEnvironment } from '../types/environment';

// Each tab has a short key so other pages (the Product Pipeline) can link
// straight to one report: /reports?tab=database. The report opens for the
// product selected in the header.
const REPORT_TABS = [
  { key: 'overview', label: 'Overview', icon: InsightsIcon },
  { key: 'execution', label: 'Test Execution', icon: PlayCircleIcon },
  { key: 'cases', label: 'Test Case Status', icon: FactCheckIcon },
  { key: 'coverage', label: 'Requirement Coverage', icon: AssignmentIcon },
  { key: 'traceability', label: 'Traceability', icon: TimelineIcon },
  { key: 'defects', label: 'Defects', icon: BugReportIcon },
  { key: 'automation', label: 'Automation', icon: SmartToyIcon },
  { key: 'api', label: 'API Testing', icon: ApiIcon },
  { key: 'performance', label: 'Performance', icon: SpeedIcon },
  { key: 'security', label: 'Security', icon: SecurityIcon },
  { key: 'browser', label: 'Browser', icon: LanguageIcon },
  { key: 'database', label: 'Database', icon: StorageIcon },
  { key: 'retest', label: 'Retesting', icon: ReplayIcon },
  { key: 'uat', label: 'UAT', icon: HowToRegIcon },
  { key: 'release', label: 'Release Quality', icon: VerifiedIcon },
] as const;



export function ReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = REPORT_TABS.findIndex((t) => t.key === searchParams.get('tab'));
  const [tab, setTab] = useState(requested >= 0 ? requested : 0);
  const [products, setProducts] = useState<ApiProduct[]>([]);
  const [environments, setEnvironments] = useState<ApiEnvironment[]>([]);

  // Follow the link if the address changes while the page is open.
  useEffect(() => {
    if (requested >= 0) setTab(requested);
  }, [requested]);

  useEffect(() => {
    let cancelled = false;
    fetchProducts()
      .then((data) => {
        if (!cancelled) setProducts(data);
      })
      .catch(() => {});
    fetchEnvironments()
      .then((data) => {
        if (!cancelled) setEnvironments(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const key = REPORT_TABS[tab].key;
  const changeTab = (value: number) => {
    setTab(value);
    setSearchParams({ tab: REPORT_TABS[value].key }, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Real-time reporting generated from live test, defect, and quality data"
      />

      <Tabs
        value={tab}
        onChange={(_, value) => changeTab(value)}
        variant="scrollable"
        scrollButtons="auto"
        sx={{ mb: 3, borderBottom: 1, borderColor: 'divider' }}
      >
        {REPORT_TABS.map((t) => (
          <Tab key={t.key} label={t.label} icon={<t.icon fontSize="small" />} iconPosition="start" />
        ))}
      </Tabs>

      {key === 'overview' && <OverviewTab products={products} />}
      {key === 'execution' && <TestExecutionTab products={products} environments={environments} />}
      {key === 'cases' && <TestCaseStatusTab products={products} />}
      {key === 'coverage' && <RequirementCoverageTab products={products} />}
      {key === 'traceability' && <TraceabilityTab products={products} />}
      {key === 'defects' && <DefectsTab products={products} environments={environments} />}
      {key === 'automation' && <AutomationTab products={products} environments={environments} />}
      {key === 'api' && <ApiTestingTab products={products} environments={environments} />}
      {key === 'performance' && <PerformanceTab products={products} environments={environments} />}
      {key === 'security' && <SecurityTab products={products} environments={environments} />}
      {key === 'browser' && <BrowserTab products={products} />}
      {key === 'database' && <DatabaseTab products={products} />}
      {key === 'retest' && <RetestTab products={products} />}
      {key === 'uat' && <UatTab products={products} />}
      {key === 'release' && <ReleaseQualityTab products={products} environments={environments} />}
    </>
  );
}
