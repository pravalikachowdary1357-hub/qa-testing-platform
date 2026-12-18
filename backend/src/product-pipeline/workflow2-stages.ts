import type { PipelineStage, StageState } from './product-pipeline.service';

// The Workflow 2 steps of the Product Pipeline: target registration, security check, run and
// queue, worker/logs/evidence, Execution Center (retry/cancel) and retesting. Pure functions,
// so they can be tested without a database. Only used when WORKFLOW2_ENABLED=true.

export interface PipelineTargetInput {
  status: string; // PENDING | VERIFIED | SUSPENDED (| expired)
}

export interface PipelineJobInput {
  id: string;
  status: string; // QUEUED | RUNNING | SUCCEEDED | FAILED | CANCELLED | TIMED_OUT
  retryOfJobId: string | null;
  hasEvidence: boolean;
}

export type Workflow2Stages = Record<'targets' | 'targetcheck' | 'runs' | 'worker' | 'center' | 'retest', PipelineStage>;

const WAITING = ['QUEUED', 'RUNNING'];
const BAD = ['FAILED', 'TIMED_OUT'];

export function buildWorkflow2Stages(targets: PipelineTargetInput[], jobs: PipelineJobInput[]): Workflow2Stages {
  const verified = targets.filter((t) => t.status === 'VERIFIED').length;
  const pending = targets.filter((t) => t.status === 'PENDING').length;
  const suspended = targets.filter((t) => t.status === 'SUSPENDED').length;

  const targetsStage: PipelineStage = {
    key: 'targets', label: 'Target registration',
    state: targets.length === 0 ? 'NOT_STARTED' : 'DONE',
    summary: targets.length === 0 ? 'No target registered' : `${targets.length} target(s) registered`,
  };

  let checkState: StageState;
  if (targets.length === 0) checkState = 'NOT_STARTED';
  else if (verified > 0) checkState = 'DONE';
  else if (suspended > 0 && pending === 0) checkState = 'ATTENTION';
  else checkState = 'IN_PROGRESS';
  const targetCheck: PipelineStage = {
    key: 'targetcheck', label: 'Security check',
    state: checkState,
    summary: targets.length === 0 ? 'Nothing to verify yet' : `${verified} verified${pending ? `, ${pending} waiting` : ''}${suspended ? `, ${suspended} suspended` : ''}`,
  };

  const waiting = jobs.filter((j) => WAITING.includes(j.status)).length;
  const runs: PipelineStage = {
    key: 'runs', label: 'Run & queue',
    state: jobs.length === 0 ? 'NOT_STARTED' : waiting > 0 ? 'IN_PROGRESS' : 'DONE',
    summary: jobs.length === 0 ? 'No runs yet' : `${jobs.length} run(s)${waiting ? `, ${waiting} waiting or running` : ''}`,
  };

  const finished = jobs.filter((j) => !WAITING.includes(j.status));
  const succeeded = jobs.filter((j) => j.status === 'SUCCEEDED').length;
  const withEvidence = finished.filter((j) => j.hasEvidence).length;
  const worker: PipelineStage = {
    key: 'worker', label: 'Worker, logs & evidence',
    state: jobs.length === 0 ? 'NOT_STARTED' : finished.length === 0 ? 'IN_PROGRESS' : withEvidence > 0 ? 'DONE' : 'IN_PROGRESS',
    summary: jobs.length === 0 ? 'No worker runs yet' : `${succeeded} succeeded, ${withEvidence} with evidence`,
  };

  // A failed run counts as "needs attention" until a retry of it has succeeded.
  const retriedOk = new Set(jobs.filter((j) => j.status === 'SUCCEEDED' && j.retryOfJobId).map((j) => j.retryOfJobId as string));
  const unresolved = jobs.filter((j) => BAD.includes(j.status) && !retriedOk.has(j.id)).length;
  const center: PipelineStage = {
    key: 'center', label: 'Execution Center',
    state: jobs.length === 0 ? 'NOT_STARTED' : unresolved > 0 ? 'ATTENTION' : 'DONE',
    summary: jobs.length === 0 ? 'No runs to manage' : unresolved > 0 ? `${unresolved} failed run(s): retry or cancel` : 'No failed runs',
  };

  const retries = jobs.filter((j) => j.retryOfJobId);
  // A retest that failed but was itself retried successfully later is settled,
  // the same way a failed run is settled once a retry of it succeeds.
  const retriesOk = retries.filter((j) => j.status === 'SUCCEEDED' || retriedOk.has(j.id)).length;
  const retriesWaiting = retries.filter((j) => WAITING.includes(j.status)).length;
  const retest: PipelineStage = {
    key: 'retest', label: 'Retesting',
    state: retries.length === 0 ? 'NOT_STARTED' : retriesWaiting > 0 || retriesOk < retries.length ? 'IN_PROGRESS' : 'DONE',
    summary: retries.length === 0 ? 'No retests yet' : `${retriesOk}/${retries.length} retest(s) passed`,
  };

  return { targets: targetsStage, targetcheck: targetCheck, runs, worker, center, retest };
}
