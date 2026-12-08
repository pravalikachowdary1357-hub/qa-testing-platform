import { purgeExpiredEvidence, retentionCutoff, retentionDays } from './evidence-retention';

describe('evidence retention', () => {
  it('is off unless EVIDENCE_RETENTION_DAYS is a whole number of 1 or more', () => {
    expect(retentionDays({} as NodeJS.ProcessEnv)).toBeNull();
    expect(retentionDays({ EVIDENCE_RETENTION_DAYS: '' } as NodeJS.ProcessEnv)).toBeNull();
    expect(retentionDays({ EVIDENCE_RETENTION_DAYS: '0' } as NodeJS.ProcessEnv)).toBeNull();
    expect(retentionDays({ EVIDENCE_RETENTION_DAYS: '-5' } as NodeJS.ProcessEnv)).toBeNull();
    expect(retentionDays({ EVIDENCE_RETENTION_DAYS: '1.5' } as NodeJS.ProcessEnv)).toBeNull();
    expect(retentionDays({ EVIDENCE_RETENTION_DAYS: 'abc' } as NodeJS.ProcessEnv)).toBeNull();
    expect(retentionDays({ EVIDENCE_RETENTION_DAYS: '30' } as NodeJS.ProcessEnv)).toBe(30);
  });

  it('computes the cutoff in days', () => {
    const now = new Date('2026-12-08T00:00:00Z');
    expect(retentionCutoff(30, now).toISOString()).toBe('2026-11-08T00:00:00.000Z');
  });

  it('with no setting, removes only files whose own retention date has passed', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 2 });
    const now = new Date('2026-12-08T00:00:00Z');
    const n = await purgeExpiredEvidence({ executionEvidence: { deleteMany } } as never, {} as NodeJS.ProcessEnv, now);
    expect(n).toBe(2);
    expect(deleteMany).toHaveBeenCalledWith({ where: { retentionUntil: { lt: now } } });
  });

  it('with a setting, also removes files older than that many days', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 5 });
    const now = new Date('2026-12-08T00:00:00Z');
    await purgeExpiredEvidence({ executionEvidence: { deleteMany } } as never, { EVIDENCE_RETENTION_DAYS: '30' } as NodeJS.ProcessEnv, now);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { OR: [{ retentionUntil: { lt: now } }, { createdAt: { lt: new Date('2026-11-08T00:00:00.000Z') } }] },
    });
  });
});
