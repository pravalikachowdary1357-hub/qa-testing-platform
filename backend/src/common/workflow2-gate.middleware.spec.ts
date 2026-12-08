import type { NextFunction, Request, Response } from 'express';
import { workflow2Enabled, workflow2Gate } from './workflow2-gate.middleware';

function run(env: Record<string, string | undefined>, path: string) {
  let status = 0;
  let nextCalled = false;
  const res = {
    status(code: number) { status = code; return this; },
    json() { return this; },
  } as unknown as Response;
  workflow2Gate(env as NodeJS.ProcessEnv)({ path } as Request, res, (() => { nextCalled = true; }) as NextFunction);
  return { status, nextCalled };
}

describe('workflow2Gate', () => {
  it('is off unless WORKFLOW2_ENABLED is exactly "true"', () => {
    expect(workflow2Enabled({})).toBe(false);
    expect(workflow2Enabled({ WORKFLOW2_ENABLED: '1' } as NodeJS.ProcessEnv)).toBe(false);
    expect(workflow2Enabled({ WORKFLOW2_ENABLED: 'true' } as NodeJS.ProcessEnv)).toBe(true);
  });

  it('closes the Workflow 2 routes with 404 when off', () => {
    for (const path of ['/targets', '/targets/policy', '/executions', '/executions/abc/logs', '/worker/claim', '/credentials', '/credentials/abc/rotate']) {
      expect(run({}, path)).toEqual({ status: 404, nextCalled: false });
    }
  });

  it('never touches Workflow 1 routes, on or off', () => {
    for (const path of ['/', '/auth/login', '/defects', '/api-testing', '/api-testing/1/execute', '/performance-tests/1/run', '/test-executions', '/targetsfoo']) {
      expect(run({}, path)).toEqual({ status: 0, nextCalled: true });
    }
  });

  it('lets the Workflow 2 routes through when on', () => {
    expect(run({ WORKFLOW2_ENABLED: 'true' }, '/targets')).toEqual({ status: 0, nextCalled: true });
    expect(run({ WORKFLOW2_ENABLED: 'true' }, '/worker/claim')).toEqual({ status: 0, nextCalled: true });
  });
});
