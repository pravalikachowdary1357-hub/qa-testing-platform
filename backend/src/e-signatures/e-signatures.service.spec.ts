import { randomBytes } from 'node:crypto';
import { hashPassword } from '../auth/password.util';
import { MfaService } from '../auth/mfa/mfa.service';
import { timeStep, totpCodeForStep } from '../auth/mfa/totp.util';
import { ESIGN_MAX_FAILURES, ESignaturesService } from './e-signatures.service';
import { canonicalJson, contentHash } from './e-signature.util';

// In-memory stand-in for the Prisma calls used by signing, so the rules are
// tested without a database.
function makeService() {
  const users = new Map<string, Record<string, any>>();
  const audit: Record<string, any>[] = [];
  const signatures: Record<string, any>[] = [];
  const prisma = {
    user: {
      findUnique: async ({ where }: any) => {
        const row = users.get(where.id);
        return row ? { ...row, role: { name: 'Test Manager' } } : null;
      },
      update: async ({ where, data }: any) => {
        Object.assign(users.get(where.id)!, data);
        return { ...users.get(where.id) };
      },
    },
    auditLog: {
      create: async ({ data }: any) => {
        const row = { ...data, createdAt: new Date() };
        audit.push(row);
        return row;
      },
      count: async ({ where }: any) =>
        audit.filter(
          (a) =>
            a.actorUserId === where.actorUserId &&
            a.action === where.action &&
            a.createdAt >= where.createdAt.gte,
        ).length,
    },
    electronicSignature: {
      create: async ({ data }: any) => {
        signatures.push({ id: `s${signatures.length + 1}`, ...data });
        return data;
      },
      findMany: async ({ where }: any) =>
        signatures.filter((s) => s.entityType === where.entityType && s.entityId === where.entityId),
    },
  };
  const mfa = new MfaService(prisma as any);
  return { users, audit, signatures, mfa, service: new ESignaturesService(prisma as any, mfa) };
}

const KEY = `k1:${randomBytes(32).toString('base64')}`;
const TARGET = {
  organizationId: 'org1',
  entityType: 'TestPlan',
  entityId: 'p1',
  action: 'APPROVE',
  content: { id: 'p1', name: 'Plan A', exitCriteria: 'All pass' },
};

async function addUser(users: Map<string, Record<string, any>>) {
  users.set('u1', {
    id: 'u1',
    name: 'Tess Manager',
    email: 'tm@example.com',
    status: 'ACTIVE',
    passwordHash: await hashPassword('Secret#123'),
    mfaSecret: null,
    mfaEnabledAt: null,
    mfaBackupCodes: null,
    mfaLastStep: null,
    mfaFailedAttempts: 0,
    mfaLockedUntil: null,
  });
}

describe('ESignaturesService', () => {
  const OLD_ENV = { ...process.env };
  beforeEach(() => {
    process.env.ESIGN_ENABLED = 'true';
    process.env.MFA_ENABLED = 'false';
    process.env.TESTSPHERE_VAULT_KEYS = KEY;
  });
  afterEach(() => {
    process.env = { ...OLD_ENV };
  });

  it('is off unless ESIGN_ENABLED=true', () => {
    const { service } = makeService();
    process.env.ESIGN_ENABLED = 'false';
    expect(service.featureEnabled()).toBe(false);
    delete process.env.ESIGN_ENABLED;
    expect(service.featureEnabled()).toBe(false);
  });

  it('asks for a signature when none is sent', async () => {
    const { users, service } = makeService();
    await addUser(users);
    await expect(service.verifySigner('u1', undefined)).rejects.toThrow('needs your electronic signature');
  });

  it('refuses a wrong password with 403, not 401, and logs it without the password', async () => {
    const { users, audit, service } = makeService();
    await addUser(users);
    const attempt = service.verifySigner('u1', { password: 'wrong-pass', meaning: 'APPROVED' });
    await expect(attempt).rejects.toMatchObject({ status: 403 });
    expect(audit).toHaveLength(1);
    expect(audit[0].action).toBe('esign-failed');
    expect(JSON.stringify(audit)).not.toContain('wrong-pass');
  });

  it('accepts the right password and returns the signer snapshot', async () => {
    const { users, service } = makeService();
    await addUser(users);
    const signer = await service.verifySigner('u1', { password: 'Secret#123', meaning: 'APPROVED' });
    expect(signer).toEqual({
      signerUserId: 'u1',
      signerName: 'Tess Manager',
      signerEmail: 'tm@example.com',
      signerRole: 'Test Manager',
      method: 'PASSWORD',
    });
  });

  it('blocks signing after too many wrong tries', async () => {
    const { users, service } = makeService();
    await addUser(users);
    for (let i = 0; i < ESIGN_MAX_FAILURES; i++) {
      await expect(service.verifySigner('u1', { password: 'bad', meaning: 'APPROVED' })).rejects.toThrow();
    }
    await expect(
      service.verifySigner('u1', { password: 'Secret#123', meaning: 'APPROVED' }),
    ).rejects.toThrow('Too many wrong signing attempts');
  });

  it('needs a two-step code when the user has MFA and MFA is on', async () => {
    process.env.MFA_ENABLED = 'true';
    const { users, mfa, service } = makeService();
    await addUser(users);
    const { secret } = await mfa.beginSetup('u1', 'Secret#123');
    await mfa.confirmSetup('u1', totpCodeForStep(secret, timeStep(Date.now())));
    users.get('u1')!.mfaLastStep = timeStep(Date.now()) - 5;

    await expect(
      service.verifySigner('u1', { password: 'Secret#123', meaning: 'APPROVED' }),
    ).rejects.toThrow('6-digit code');
    await expect(
      service.verifySigner('u1', { password: 'Secret#123', code: '000000', meaning: 'APPROVED' }),
    ).rejects.toMatchObject({ status: 403 });

    const good = totpCodeForStep(secret, timeStep(Date.now()));
    const signer = await service.verifySigner('u1', { password: 'Secret#123', code: good, meaning: 'APPROVED' });
    expect(signer.method).toBe('PASSWORD_AND_CODE');
    expect((await service.status('u1')).codeRequired).toBe(true);
  });

  it('saves a signature that shows as valid until the record changes', async () => {
    const { users, service } = makeService();
    await addUser(users);
    const input = { password: 'Secret#123', meaning: 'APPROVED' as const, reason: 'Ready' };
    const signer = await service.verifySigner('u1', input);
    await service.buildCreate(TARGET, signer, input);

    const [ok] = await service.listFor('TestPlan', 'p1', TARGET.content);
    expect(ok).toMatchObject({ meaning: 'APPROVED', signerName: 'Tess Manager', recordUnchanged: true, entryIntact: true });
    expect(JSON.stringify(ok)).not.toContain('Secret#123');

    const [changed] = await service.listFor('TestPlan', 'p1', { ...TARGET.content, exitCriteria: 'Edited' });
    expect(changed.recordUnchanged).toBe(false);
    expect(changed.entryIntact).toBe(true);
  });

  it('detects a tampered signature row', async () => {
    const { users, signatures, service } = makeService();
    await addUser(users);
    const input = { password: 'Secret#123', meaning: 'APPROVED' as const };
    await service.buildCreate(TARGET, await service.verifySigner('u1', input), input);
    signatures[0].signerName = 'Someone Else';
    const [row] = await service.listFor('TestPlan', 'p1', TARGET.content);
    expect(row.entryIntact).toBe(false);
  });

  it('hashes content the same way whatever the key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(contentHash({ a: 1, b: 2 })).toBe(contentHash({ b: 2, a: 1 }));
  });
});
