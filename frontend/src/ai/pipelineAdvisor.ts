// Rule-based advice for the Product Pipeline (no API key, no network calls).
// Given a step and its state it says what to do next, who can do it and how.
// The rules follow TestSphere's real workflow: cases go Draft -> Ready -> Approved,
// plans need exit criteria before sign-off, UAT and release need sign-off, and so on.

import type { PipelineStage, ProductPipelineRow, StageState } from '../api/productPipeline';

export interface StageAdvice {
  headline: string; // one line: what to do now
  who: string; // role that normally does it
  steps: string[]; // how, in order
}

type Rule = Partial<Record<StageState, StageAdvice>>;

const RULES: Record<string, Rule> = {
  requirements: {
    NOT_STARTED: {
      headline: 'Add the first requirement.',
      who: 'Product Owner or Test Manager',
      steps: ['Open Requirements and press Create Requirement.', 'Write what the product must do and add acceptance criteria.', 'Save it, then send it for review.'],
    },
    IN_PROGRESS: {
      headline: 'Get every requirement approved.',
      who: 'Product Owner or Test Manager (needs the approve permission)',
      steps: ['Open Requirements and open the requirement (eye icon).', 'On the Approval tab press Submit for Review if it is still Draft.', 'A reviewer then opens the same tab and presses Approve.'],
    },
  },
  plan: {
    NOT_STARTED: {
      headline: 'Create a test plan.',
      who: 'Test Manager or Test Lead',
      steps: ['Open Test Planning and create a plan for this product.', 'Fill scope, approach and exit criteria. Exit criteria are required later.'],
    },
    IN_PROGRESS: {
      headline: 'Finish and sign off the plan.',
      who: 'Test Manager',
      steps: ['Check the exit criteria are filled in.', 'Set the plan to Completed.', 'The Test Manager signs it off.'],
    },
  },
  cases: {
    NOT_STARTED: {
      headline: 'Write test cases for the requirements.',
      who: 'Tester or Test Lead',
      steps: ['Create a Test Scenario linked to a requirement.', 'Create test cases under it with steps and expected results.'],
    },
    IN_PROGRESS: {
      headline: 'Move test cases to Approved.',
      who: 'Tester submits, Test Manager approves',
      steps: ['On Test Cases press the send icon on each Draft case.', 'The Test Manager presses the gavel icon and chooses Approve.'],
    },
  },
  manual: {
    NOT_STARTED: {
      headline: 'Run the approved test cases.',
      who: 'Tester',
      steps: ['Open Test Execution and press New execution.', 'Pick a test case and environment and record Pass, Fail or Blocked.'],
    },
    IN_PROGRESS: {
      headline: 'Record the remaining executions.',
      who: 'Tester',
      steps: ['Open Test Execution and find the cases with no result yet.', 'Record Pass, Fail or Blocked for each one.'],
    },
    ATTENTION: {
      headline: 'Handle the failed or blocked tests.',
      who: 'Tester, then Developer',
      steps: ['On Defects press From failed tests to log defects.', 'The developer fixes them and sets Ready for Retest.', 'Run the test again and record the new result.'],
    },
  },
  api: {
    NOT_STARTED: { headline: 'Add API tests.', who: 'Tester or Automation Engineer', steps: ['Open API Testing and add a request with the expected status and assertions.', 'Press Run.'] },
    IN_PROGRESS: { headline: 'Run the remaining API tests.', who: 'Tester or Automation Engineer', steps: ['Open API Testing and press Run all.'] },
    ATTENTION: { headline: 'Fix the failing API tests.', who: 'Developer or Automation Engineer', steps: ['Open API Testing and read the failure message.', 'Fix the app or correct the expected status or assertion.', 'Run again until it passes.'] },
  },
  automation: {
    NOT_STARTED: { headline: 'Add an automated script.', who: 'Automation Engineer', steps: ['Open Automation and press New Automation, linked to a test case.', 'Run it outside TestSphere and record the result.'] },
    IN_PROGRESS: { headline: 'Record the missing automation runs.', who: 'Automation Engineer', steps: ['Run the script.', 'In Automation use the record-result icon and save Pass or Fail.'] },
    ATTENTION: { headline: 'Fix the failing automation.', who: 'Automation Engineer and Developer', steps: ['Find the cause: the app or the script.', 'Fix it and run the script again.', 'Record the new result, then retest and close the linked defect.'] },
  },
  performance: {
    NOT_STARTED: { headline: 'Add a performance test.', who: 'Performance Tester or Test Lead', steps: ['Open Performance Testing and set the target URL, virtual users and duration.', 'Add thresholds and press Run.'] },
    IN_PROGRESS: { headline: 'Run the remaining performance tests.', who: 'Performance Tester', steps: ['Open Performance Testing and press Run on each pending test.'] },
    ATTENTION: { headline: 'Investigate the failed thresholds.', who: 'Developer and Performance Tester', steps: ['Open the run and see which threshold was missed.', 'Tune the app or confirm the threshold is realistic.', 'Run again.'] },
  },
  security: {
    NOT_STARTED: { headline: 'Add a security test.', who: 'Security Tester or Test Lead', steps: ['Open Security Testing and add a test for the login or API.', 'Press Execute.'] },
    IN_PROGRESS: { headline: 'Finish the security tests.', who: 'Security Tester', steps: ['Open the test, press Execute, then record the outcome.', 'Press Complete Test.'] },
    ATTENTION: { headline: 'Close the open security findings.', who: 'Security Tester and Developer', steps: ['Open the test and edit each open finding.', 'Fix it and mark it Resolved, or mark it Accepted with a reason.', 'Press Complete Test.'] },
  },
  database: {
    NOT_STARTED: { headline: 'Add a database check.', who: 'Database Test Engineer', steps: ['Ask an administrator to set DB_TEST_<NAME>_URL on the backend.', 'Open Database Testing, add a read-only SELECT with an expected result, and press Run.'] },
    IN_PROGRESS: { headline: 'Run the remaining database tests.', who: 'Database Test Engineer', steps: ['Open Database Testing and press Run on each test.'] },
    ATTENTION: { headline: 'Fix the failing database test.', who: 'Database Test Engineer', steps: ['Open the latest run and read the message.', 'If it says it could not connect, check the DB_TEST_<NAME>_URL value.', 'If the result differs, fix the query or the data, then run again.'] },
  },
  defects: {
    ATTENTION: { headline: 'Work the open defects to Closed.', who: 'Test Manager assigns, Developer fixes, Tester retests', steps: ['Open Defects and assign each open defect.', 'The developer sets In Progress, then Fixed.', 'The tester retests, then sets Retested and Closed.'] },
    IN_PROGRESS: { headline: 'Keep defects moving.', who: 'Developer and Tester', steps: ['Open Defects and check each open defect has an owner.', 'Retest anything marked Fixed.'] },
  },
  uat: {
    NOT_STARTED: { headline: 'Start user acceptance testing.', who: 'UAT Coordinator', steps: ['Open UAT and create a cycle.', 'Add UAT test cases and record executions.'] },
    IN_PROGRESS: { headline: 'Complete and sign off UAT.', who: 'UAT Coordinator, then Product Owner', steps: ['Finish the executions and set the cycle to Completed.', 'The Product Owner signs it off.'] },
    ATTENTION: { headline: 'Resolve the UAT failures.', who: 'UAT Coordinator and Developer', steps: ['Open UAT and check the failed cases.', 'Fix the cause and re-run them.'] },
  },
  release: {
    NOT_STARTED: { headline: 'Prepare the release.', who: 'Test Manager', steps: ['Open Release Quality and create the release for this product.'] },
    IN_PROGRESS: { headline: 'Sign off the release.', who: 'Test Manager or Product Owner', steps: ['Check the quality gates in Release Quality.', 'Set the release to Completed (UAT must be done first).', 'Sign it off.'] },
    ATTENTION: { headline: 'Clear what blocks the release.', who: 'Test Manager', steps: ['Open Release Quality and read the failed quality gates.', 'Fix those items, then check again.'] },
  },
};

const DONE: StageAdvice = { headline: 'Nothing to do - this step is complete.', who: '', steps: [] };

export function adviseStage(stage: PipelineStage): StageAdvice | null {
  if (stage.state === 'NOT_SUPPORTED') return null;
  if (stage.state === 'DONE') return DONE;
  const rule = RULES[stage.key]?.[stage.state];
  if (rule) return rule;
  // Safe fallback for a state a step has no special rule for.
  const near = RULES[stage.key]?.IN_PROGRESS ?? RULES[stage.key]?.NOT_STARTED;
  return near ?? null;
}

export interface Priority {
  stage: PipelineStage;
  advice: StageAdvice;
  reason: string;
}

// What to do next, most urgent first: problems, then work in progress, then the
// earliest step not started (later steps usually wait on it).
export function topPriorities(product: ProductPipelineRow, limit = 3): Priority[] {
  const out: Priority[] = [];
  const add = (s: PipelineStage, reason: string) => {
    const advice = adviseStage(s);
    if (advice && s.state !== 'DONE') out.push({ stage: s, advice, reason });
  };
  product.stages.filter((s) => s.state === 'ATTENTION').forEach((s) => add(s, `Needs attention: ${s.summary}`));
  product.stages.filter((s) => s.state === 'IN_PROGRESS').forEach((s) => add(s, `In progress: ${s.summary}`));
  const firstNotStarted = product.stages.find((s) => s.state === 'NOT_STARTED');
  if (firstNotStarted && out.length < limit) add(firstNotStarted, 'Next step to start');
  return out.slice(0, limit);
}
