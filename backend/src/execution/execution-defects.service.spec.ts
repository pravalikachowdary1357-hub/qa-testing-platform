import { autoDefectsEnabled } from './execution-defects.service';

describe('autoDefectsEnabled', () => {
  it('is off by default', () => {
    expect(autoDefectsEnabled({} as NodeJS.ProcessEnv)).toBe(false);
  });
  it('needs BOTH Workflow 2 and the switch', () => {
    expect(autoDefectsEnabled({ WORKFLOW2_ENABLED: 'true' } as NodeJS.ProcessEnv)).toBe(false);
    expect(autoDefectsEnabled({ AUTO_DEFECTS_FROM_EXECUTIONS: 'true' } as NodeJS.ProcessEnv)).toBe(false);
    expect(autoDefectsEnabled({ WORKFLOW2_ENABLED: 'true', AUTO_DEFECTS_FROM_EXECUTIONS: 'true' } as NodeJS.ProcessEnv)).toBe(true);
  });
  it('treats anything but the word true as off', () => {
    expect(autoDefectsEnabled({ WORKFLOW2_ENABLED: 'true', AUTO_DEFECTS_FROM_EXECUTIONS: '1' } as NodeJS.ProcessEnv)).toBe(false);
  });
});
