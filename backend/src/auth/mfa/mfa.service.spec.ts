import { randomBytes } from 'node:crypto';
import { hashPassword } from '../password.util';
import { MfaService, MFA_MAX_FAILURES } from './mfa.service';
import { timeStep, totpCodeForStep } from './totp.util';

// An in-memory stand-in for the two Prisma calls MfaService makes, so the
// rules (lock-out, single-use codes, switch off) are tested without a database.
function makeService() {
  const rows = new Map<string, Record<string, any>>();
  const prisma = {
    user: {
      findUnique: async ({ where }: any) => {
        const row = rows.get(where.id);
        return row ? { ...row } : null;
      },
      update: async ({ where, data }: any) => {
        const row = rows.get(where.id)!;
        Object.assign(row, data);
        return { ...row };
      },
    },
  };
  return { rows, service: new MfaService(prisma as any) };
}

const KEY = `k1:${randomBytes(32).toString('base64')}`;

describe('MfaService', () => {
  const OLD_ENV = { ...process.env };
  beforeEach(() => {
    process.env.MFA_ENABLED = 'true';
    process.env.TESTSPHERE_VAULT_KEYS = KEY;
  });
  afterEach(() => {
    process.env = { ...OLD_ENV };
  });

  async function enrolledUser() {
    const { rows, service } = makeService();
    rows.set('u1', {
      id: 'u1',
      email: 'a@b.com',
      passwordHash: await hashPassword('Secret#123'),
      mfaSecret: null,
      mfaEnabledAt: null,
      mfaBackupCodes: null,
      mfaLastStep: null,
      mfaFailedAttempts: 0,
      mfaLockedUntil: null,
    });
    const { secret } = await service.beginSetup('u1', 'Secret#123');
    const { backupCodes } = await service.confirmSetup('u1', totpCodeForStep(secret, timeStep(Date.now())));
    // Step used by confirmSetup; move the "last used" marker back so tests can use the current code again.
    rows.get('u1')!.mfaLastStep = timeStep(Date.now()) - 5;
    return { rows, service, secret, backupCodes };
  }

  it('does nothing when the switch is off', async () => {
    const { rows, service } = makeService();
    rows.set('u1', { id: 'u1', mfaSecret: 'x', mfaEnabledAt: new Date() });
    process.env.MFA_ENABLED = 'false';
    expect(service.isRequiredFor(rows.get('u1') as any)).toBe(false);
    await expect(service.beginSetup('u1', 'whatever')).rejects.toThrow('not turned on');
  });

  it('refuses setup with a wrong password', async () => {
    const { rows, service } = makeService();
    rows.set('u1', { id: 'u1', email: 'a@b.com', passwordHash: await hashPassword('Secret#123') });
    await expect(service.beginSetup('u1', 'wrong')).rejects.toThrow('Password is incorrect');
  });

  it('stores the secret encrypted and never in clear text', async () => {
    const { rows, service } = makeService();
    rows.set('u1', { id: 'u1', email: 'a@b.com', passwordHash: await hashPassword('Secret#123') });
    const { secret } = await service.beginSetup('u1', 'Secret#123');
    expect(rows.get('u1')!.mfaSecret).not.toContain(secret);
    expect(rows.get('u1')!.mfaSecret.startsWith('v1.k1.')).toBe(true);
  });

  it('is only required once setup is confirmed with a real code', async () => {
    const { rows, service } = makeService();
    rows.set('u1', { id: 'u1', email: 'a@b.com', passwordHash: await hashPassword('Secret#123') });
    await service.beginSetup('u1', 'Secret#123');
    expect(service.isRequiredFor(rows.get('u1') as any)).toBe(false);
    await expect(service.confirmSetup('u1', '000000')).rejects.toThrow('not correct');
    expect(service.isRequiredFor(rows.get('u1') as any)).toBe(false);
  });

  it('accepts a good code once and refuses the same code again', async () => {
    const { service, secret } = await enrolledUser();
    const code = totpCodeForStep(secret, timeStep(Date.now()));
    await expect(service.checkCode('u1', code)).resolves.toBeUndefined();
    await expect(service.checkCode('u1', code)).rejects.toThrow('not correct');
  });

  it('locks after too many wrong codes, even for the right code', async () => {
    const { service, secret } = await enrolledUser();
    for (let i = 0; i < MFA_MAX_FAILURES; i++) {
      await expect(service.checkCode('u1', '000000')).rejects.toThrow('not correct');
    }
    const good = totpCodeForStep(secret, timeStep(Date.now()));
    await expect(service.checkCode('u1', good)).rejects.toThrow('Too many wrong codes');
  });

  it('lets a backup code work exactly once', async () => {
    const { service, backupCodes, rows } = await enrolledUser();
    await expect(service.checkCode('u1', backupCodes[0])).resolves.toBeUndefined();
    await expect(service.checkCode('u1', backupCodes[0])).rejects.toThrow('not correct');
    await expect(service.checkCode('u1', backupCodes[1].toLowerCase())).resolves.toBeUndefined();
    expect(JSON.parse(rows.get('u1')!.mfaBackupCodes)).toHaveLength(backupCodes.length - 2);
  });

  it('turns off only with password and a valid code', async () => {
    const { service, secret, rows } = await enrolledUser();
    const code = totpCodeForStep(secret, timeStep(Date.now()));
    await expect(service.disable('u1', 'wrong', code)).rejects.toThrow('Password is incorrect');
    await service.disable('u1', 'Secret#123', code);
    expect(rows.get('u1')!.mfaEnabledAt).toBeNull();
    expect(rows.get('u1')!.mfaSecret).toBeNull();
    expect(service.isRequiredFor(rows.get('u1') as any)).toBe(false);
  });

  it('creates a challenge token that only reads back for the same server key', () => {
    const { service } = makeService();
    const token = service.createChallenge('u1');
    expect(service.readChallenge(token)).toBe('u1');
    expect(() => service.readChallenge('garbage')).toThrow('expired');
  });
});
