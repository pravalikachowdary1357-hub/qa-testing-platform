import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { workflow2Enabled } from '../common/workflow2-gate.middleware';
import { buildWorkflow2Stages, type PipelineJobInput, type PipelineTargetInput } from './workflow2-stages';

export type StageState = 'NOT_STARTED' | 'IN_PROGRESS' | 'DONE' | 'ATTENTION' | 'NOT_SUPPORTED';

export interface PipelineStage {
  key: string;
  label: string;
  state: StageState;
  summary: string;
}

export interface ProductPipelineRow {
  productId: string;
  name: string;
  productKey: string | null;
  status: string;
  currentStep: string;
  progressPct: number;
  stages: PipelineStage[];
}

const CLOSED_DEFECTS = ['RESOLVED', 'CLOSED', 'REJECTED', 'DUPLICATE', 'CANNOT_REPRODUCE'];

@Injectable()
export class ProductPipelineService {
  constructor(private readonly prisma: PrismaService) {}

  async getPipeline(organizationId?: string | null): Promise<{ stageLabels: string[]; products: ProductPipelineRow[] }> {
    const orgWhere = organizationId ? { organizationId } : {};
    const products = await this.prisma.product.findMany({
      where: orgWhere,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        productKey: true,
        status: true,
        requirements: { select: { status: true } },
        testPlans: { select: { status: true } },
        testScenarios: {
          select: {
            testCases: {
              select: {
                status: true,
                testExecutions: { select: { status: true, executedAt: true }, orderBy: { executedAt: 'desc' as const } },
                automations: { select: { lastRunStatus: true } },
              },
            },
          },
        },
        apiTestRequests: { select: { expectedStatus: true, executions: { select: { statusCode: true }, take: 1, orderBy: { executedAt: 'desc' as const } } } },
        performanceTests: { select: { lastRunStatus: true } },
        databaseTests: { select: { lastRunStatus: true } },
        securityTests: { select: { status: true, findings: { select: { status: true } } } },
        defects: { select: { status: true } },
        uatCycles: { select: { status: true } },
        releases: { select: { status: true } },
      },
    });

    // Workflow 2 steps only exist when Workflow 2 is switched on; otherwise the pipeline is exactly as before.
    let targets: PipelineTargetInput[] = [];
    const jobsByProduct = new Map<string, PipelineJobInput[]>();
    const w2 = workflow2Enabled();
    if (w2) {
      targets = await this.prisma.testTarget.findMany({ where: orgWhere, select: { status: true } });
      const jobs = await this.prisma.executionJob.findMany({
        where: { productId: { in: products.map((p) => p.id) } },
        orderBy: { createdAt: 'desc' },
        take: 5000,
        select: { id: true, productId: true, status: true, retryOfJobId: true, evidence: { select: { id: true }, take: 1 } },
      });
      for (const j of jobs) {
        if (!j.productId) continue;
        const list = jobsByProduct.get(j.productId) ?? [];
        list.push({ id: j.id, status: j.status, retryOfJobId: j.retryOfJobId, hasEvidence: j.evidence.length > 0 });
        jobsByProduct.set(j.productId, list);
      }
    }

    const rows = products.map((p) => this.buildRow(p as any, w2 ? buildWorkflow2Stages(targets, jobsByProduct.get(p.id) ?? []) : null));
    return { stageLabels: rows[0]?.stages.map((s) => s.label) ?? [], products: rows };
  }

  private buildRow(p: any, w2: ReturnType<typeof buildWorkflow2Stages> | null = null): ProductPipelineRow {
    const stages: PipelineStage[] = [];

    // 1 Requirements
    const reqs = p.requirements as { status: string }[];
    const reqOk = reqs.filter((r) => ['APPROVED', 'IMPLEMENTED', 'VERIFIED'].includes(r.status)).length;
    stages.push({
      key: 'requirements', label: 'Requirements',
      state: reqs.length === 0 ? 'NOT_STARTED' : reqOk === reqs.length ? 'DONE' : 'IN_PROGRESS',
      summary: reqs.length === 0 ? 'None yet' : `${reqOk}/${reqs.length} approved`,
    });

    // 2 Test plan
    const plans = p.testPlans as { status: string }[];
    const done = plans.some((x) => x.status === 'COMPLETED');
    const active = plans.some((x) => ['APPROVED', 'ACTIVE'].includes(x.status));
    stages.push({
      key: 'plan', label: 'Test plan',
      state: plans.length === 0 ? 'NOT_STARTED' : done ? 'DONE' : 'IN_PROGRESS',
      summary: plans.length === 0 ? 'No plan' : done ? 'Signed off' : active ? 'Active' : 'Draft / in review',
    });

    // 3 Test cases
    const cases = (p.testScenarios as any[]).flatMap((s) => s.testCases) as any[];
    const approved = cases.filter((c) => c.status === 'APPROVED').length;
    stages.push({
      key: 'cases', label: 'Test cases',
      state: cases.length === 0 ? 'NOT_STARTED' : approved === cases.length ? 'DONE' : 'IN_PROGRESS',
      summary: cases.length === 0 ? 'None yet' : `${approved}/${cases.length} approved`,
    });

    // Workflow 2: target registration -> security check -> run/queue -> worker/evidence -> Execution Center
    if (w2) stages.push(w2.targets, w2.targetcheck, w2.runs, w2.worker, w2.center);

    // 4 Manual execution
    const latest = cases.map((c) => c.testExecutions[0]?.status as string | undefined);
    const executed = latest.filter(Boolean).length;
    const passed = latest.filter((s) => s === 'PASS').length;
    const failed = latest.filter((s) => s === 'FAIL' || s === 'BLOCKED').length;
    stages.push({
      key: 'manual', label: 'Manual testing',
      state: executed === 0 ? 'NOT_STARTED' : failed > 0 ? 'ATTENTION' : executed === cases.length ? 'DONE' : 'IN_PROGRESS',
      summary: executed === 0 ? 'Not executed' : `${passed} pass, ${failed} fail/blocked of ${cases.length}`,
    });

    // 5 API
    const apis = p.apiTestRequests as any[];
    const apiRun = apis.filter((a) => a.executions.length > 0);
    const apiBad = apiRun.filter((a) => a.expectedStatus != null && a.executions[0].statusCode !== a.expectedStatus).length;
    stages.push({
      key: 'api', label: 'API testing',
      state: apis.length === 0 ? 'NOT_STARTED' : apiBad > 0 ? 'ATTENTION' : apiRun.length === apis.length ? 'DONE' : 'IN_PROGRESS',
      summary: apis.length === 0 ? 'No API tests' : `${apiRun.length}/${apis.length} run${apiBad ? `, ${apiBad} failing` : ''}`,
    });

    // 6 Automation
    const autos = cases.flatMap((c) => c.automations) as { lastRunStatus: string }[];
    const autoRun = autos.filter((a) => a.lastRunStatus !== 'NOT_RUN');
    const autoBad = autoRun.filter((a) => a.lastRunStatus !== 'PASS').length;
    stages.push({
      key: 'automation', label: 'Automation',
      state: autos.length === 0 ? 'NOT_STARTED' : autoBad > 0 ? 'ATTENTION' : autoRun.length === autos.length ? 'DONE' : 'IN_PROGRESS',
      summary: autos.length === 0 ? 'None' : `${autoRun.length}/${autos.length} run${autoBad ? `, ${autoBad} failing` : ''}`,
    });

    // 7 Performance
    const perf = p.performanceTests as { lastRunStatus: string | null }[];
    const perfRun = perf.filter((x) => x.lastRunStatus);
    const perfBad = perfRun.filter((x) => x.lastRunStatus === 'FAILED').length;
    stages.push({
      key: 'performance', label: 'Performance',
      state: perf.length === 0 ? 'NOT_STARTED' : perfBad > 0 ? 'ATTENTION' : perfRun.length === perf.length ? 'DONE' : 'IN_PROGRESS',
      summary: perf.length === 0 ? 'None' : `${perfRun.length}/${perf.length} run${perfBad ? `, ${perfBad} failed` : ''}`,
    });

    // 8 Security
    const sec = p.securityTests as { status: string; findings: { status: string }[] }[];
    const openFindings = sec.flatMap((s) => s.findings).filter((f) => ['OPEN', 'IN_PROGRESS', 'REOPENED'].includes(f.status)).length;
    const secDone = sec.filter((s) => s.status === 'PASSED' || s.status === 'FAILED').length;
    stages.push({
      key: 'security', label: 'Security',
      state: sec.length === 0 ? 'NOT_STARTED' : openFindings > 0 ? 'ATTENTION' : secDone === sec.length ? 'DONE' : 'IN_PROGRESS',
      summary: sec.length === 0 ? 'None' : `${secDone}/${sec.length} done, ${openFindings} open finding(s)`,
    });

    // 9 Database (no module yet)
    const dbt = p.databaseTests as { lastRunStatus: string | null }[];
    const dbRun = dbt.filter((x) => x.lastRunStatus);
    const dbBad = dbRun.filter((x) => x.lastRunStatus !== 'PASSED').length;
    stages.push({
      key: 'database', label: 'Database',
      state: dbt.length === 0 ? 'NOT_STARTED' : dbBad > 0 ? 'ATTENTION' : dbRun.length === dbt.length ? 'DONE' : 'IN_PROGRESS',
      summary: dbt.length === 0 ? 'None' : `${dbRun.length}/${dbt.length} run${dbBad ? `, ${dbBad} failing` : ''}`,
    });

    // 10 Defects
    const defects = p.defects as { status: string }[];
    const open = defects.filter((d) => !CLOSED_DEFECTS.includes(d.status)).length;
    stages.push({
      key: 'defects', label: 'Defects',
      state: defects.length === 0 ? 'NOT_STARTED' : open > 0 ? 'ATTENTION' : 'DONE',
      summary: defects.length === 0 ? 'No defects' : `${open} open / ${defects.length} total`,
    });

    // Workflow 2: retesting follows the defect step
    if (w2) stages.push(w2.retest);

    // 11 UAT
    const uat = p.uatCycles as { status: string }[];
    const uatApproved = uat.some((u) => u.status === 'APPROVED');
    const uatRejected = uat.some((u) => u.status === 'REJECTED');
    stages.push({
      key: 'uat', label: 'UAT',
      state: uat.length === 0 ? 'NOT_STARTED' : uatApproved ? 'DONE' : uatRejected ? 'ATTENTION' : 'IN_PROGRESS',
      summary: uat.length === 0 ? 'No cycle' : uatApproved ? 'Approved' : uatRejected ? 'Rejected' : uat.some((u) => u.status === 'COMPLETED') ? 'Awaiting sign-off' : 'In progress',
    });

    // 12 Release
    const rel = p.releases as { status: string }[];
    const relApproved = rel.some((r) => r.status === 'APPROVED');
    const relRejected = rel.some((r) => r.status === 'REJECTED');
    stages.push({
      key: 'release', label: 'Release',
      state: rel.length === 0 ? 'NOT_STARTED' : relApproved ? 'DONE' : relRejected ? 'ATTENTION' : 'IN_PROGRESS',
      summary: rel.length === 0 ? 'No release' : relApproved ? 'Approved' : relRejected ? 'Rejected' : rel.some((r) => r.status === 'COMPLETED') ? 'Awaiting sign-off' : 'Planned / testing',
    });

    const countable = stages.filter((s) => s.state !== 'NOT_SUPPORTED');
    const doneCount = countable.filter((s) => s.state === 'DONE').length;
    const next = countable.find((s) => s.state !== 'DONE');
    return {
      productId: p.id,
      name: p.name,
      productKey: p.productKey,
      status: p.status,
      currentStep: next ? `${next.label}${next.state === 'NOT_STARTED' ? ' (not started)' : next.state === 'ATTENTION' ? ' (needs attention)' : ''}` : 'Complete',
      progressPct: Math.round((doneCount / countable.length) * 100),
      stages,
    };
  }
}
