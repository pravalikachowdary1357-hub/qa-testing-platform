// Help entries for the assistant. An entry matches when the question contains every key.
// Specific entries come first. Paths are real TestSphere routes.
export interface GuideEntry {
  keys: string[];
  answer: string;
  path: string;
}

export const GUIDE: GuideEntry[] = [
  { keys: ['log', 'defect'], answer: 'Defects, then New defect. Fill steps, expected and actual result and pick the environment. Or press Fail on a test execution and use "From failed tests" on the Defects page.', path: '/defects' },
  { keys: ['create', 'defect'], answer: 'Defects, then New defect. Add steps, expected and actual result, severity and environment.', path: '/defects' },
  { keys: ['report', 'defect'], answer: 'Defects, then New defect. A complete report has steps, expected result, actual result and an environment.', path: '/defects' },
  { keys: ['assign', 'defect'], answer: 'Open the defect, choose "Assigned to" and save. The assistant suggests the least busy developer.', path: '/defects' },
  { keys: ['retest', 'defect'], answer: 'When a developer sets a defect to Fixed or Ready for Retest, run the test again, then set the defect to Retested and Closed (or Reopened).', path: '/defects' },
  { keys: ['failed', 'tests'], answer: 'On the Defects page use "From failed tests" to create defects from failed manual, API, automation, performance, security and database tests.', path: '/defects' },
  { keys: ['create', 'test case'], answer: 'Test Cases, then New test case. Add steps and an expected result, link a scenario, then set the status to Ready to submit it for review.', path: '/test-cases' },
  { keys: ['submit', 'review'], answer: 'On Test Cases, press the send icon on a Draft case. The Test Manager then approves it with the gavel icon.', path: '/test-cases' },
  { keys: ['approve', 'test case'], answer: 'Only the Test Manager can approve. On Test Cases press the gavel icon on a Ready case and choose Approve, Return or Reject.', path: '/test-cases' },
  { keys: ['create', 'scenario'], answer: 'Test Scenarios, then New scenario. Link it to a requirement so coverage counts it.', path: '/test-scenarios' },
  { keys: ['link', 'requirement'], answer: 'Create a test scenario and choose the requirement. Test cases under that scenario then count as covering the requirement.', path: '/test-scenarios' },
  { keys: ['create', 'requirement'], answer: 'Requirements, then New requirement. Add acceptance criteria, then send it for review.', path: '/requirements' },
  { keys: ['create', 'plan'], answer: 'Test Planning, then New plan. Add exit criteria before the sign-off at the end.', path: '/test-planning' },
  { keys: ['sign off', 'plan'], answer: 'Set the plan to Completed (needs exit criteria), then the Test Manager signs it off.', path: '/test-planning' },
  { keys: ['run', 'test'], answer: 'Test Execution, then New execution. Pick the test case and environment and record Pass, Fail or Blocked.', path: '/test-execution' },
  { keys: ['record', 'execution'], answer: 'Test Execution, then New execution. Pick the test case and environment and record the result.', path: '/test-execution' },
  { keys: ['api', 'test'], answer: 'API Testing: add a request with expected status and assertions, then use Run or Run all.', path: '/api-testing' },
  { keys: ['load', 'test'], answer: 'Performance Testing: set the target URL, virtual users and duration, add thresholds, then Run.', path: '/performance-testing' },
  { keys: ['performance', 'test'], answer: 'Performance Testing: set the target URL, virtual users and duration, add thresholds, then Run.', path: '/performance-testing' },
  { keys: ['security', 'test'], answer: 'Security Testing: add a security test, record findings, and track them to Resolved.', path: '/security-testing' },
  { keys: ['database', 'test'], answer: 'Database Testing: add a read-only SELECT with an expected result and press Run. The server needs DB_TEST_<NAME>_URL for the connection.', path: '/database-testing' },
  { keys: ['automation'], answer: 'Automation: link an automation to a test case and record each run result.', path: '/automation' },
  { keys: ['uat'], answer: 'UAT: create a cycle, add UAT test cases, record executions, set the cycle Completed, then the Product Owner signs off.', path: '/uat' },
  { keys: ['sign off', 'release'], answer: 'Release Quality: set the release to Completed. The Test Manager or Product Owner then signs it off.', path: '/release-quality' },
  { keys: ['release', 'readiness'], answer: 'Release Quality shows the quality gates for each release.', path: '/release-quality' },
  { keys: ['traceability'], answer: 'Traceability shows each requirement down to scenarios, test cases, executions and defects.', path: '/traceability' },
  { keys: ['pipeline'], answer: 'Product Pipeline shows every product and which testing step it is in.', path: '/product-pipeline' },
  { keys: ['reports'], answer: 'Reports has tabs for coverage, execution, defects, automation, API, performance, security, UAT and release quality.', path: '/reports' },
  { keys: ['import', 'test case'], answer: 'On Test Cases use the import button to upload a spreadsheet.', path: '/test-cases' },
  { keys: ['add', 'user'], answer: 'Settings, then Users (System Administrator).', path: '/settings' },
  { keys: ['permission'], answer: 'Settings, then Roles & Permissions. Tick what each role may do.', path: '/settings' },
  { keys: ['change', 'password'], answer: 'Settings, then Profile.', path: '/settings' },
  { keys: ['create', 'product'], answer: 'Projects, then New product (System Administrator or Test Manager).', path: '/projects' },
];
