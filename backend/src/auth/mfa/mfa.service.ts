import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma.service';
import { comparePassword } from '../password.util';
import {
  VaultConfigError,
  decryptSecret,
  encryptSecret,
  parseVaultKeys,
  type VaultKey,
} from '../../security/secret-crypto.util';
import { readMfaToken, signMfaToken } from './mfa-token.util';
import {
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  looksLikeBackupCode,
  otpauthUrl,
  verifyTotp,
} from './totp.util';

// Two-step sign-in (MFA), authenticator-app codes plus one-time backup codes.
//
// Nothing here changes sign-in unless the backend switch MFA_ENABLED=true is
// set. With the switch off, every user signs in with a password only, even
// users who already enrolled, so the feature can be removed in one step.

export const MFA_MAX_FAILURES = 5;
export const MFA_LOCK_MS = 5 * 60 * 1000;

interface MfaUserRow {
  id: string;
  mfaSecret: string | null;
  mfaEnabledAt: Date | null;
}

@Injectable()
export class MfaService {
  constructor(private readonly prisma: PrismaService) {}

  featureEnabled(): boolean {
    return process.env.MFA_ENABLED === 'true';
  }

  /** True when this user must give a code to finish signing in. */
  isRequiredFor(user: MfaUserRow): boolean {
    return this.featureEnabled() && Boolean(user.mfaEnabledAt && user.mfaSecret);
  }

  private keys(): VaultKey[] {
    try {
      return parseVaultKeys(process.env.TESTSPHERE_VAULT_KEYS);
    } catch (error) {
      if (error instanceof VaultConfigError) {
        throw new ServiceUnavailableException('Two-step sign-in cannot be used until the server key is configured.');
      }
      throw error;
    }
  }

  private requireFeature(): void {
    if (!this.featureEnabled()) {
      throw new ServiceUnavailableException('Two-step sign-in is not turned on for this system.');
    }
  }

  private aad(userId: string): string {
    return `mfa|${userId}`;
  }

  createChallenge(userId: string): string {
    return signMfaToken(userId, this.keys());
  }

  readChallenge(token: string): string {
    const userId = readMfaToken(token, this.keys());
    if (!userId) throw new UnauthorizedException('This sign-in step has expired. Please sign in again.');
    return userId;
  }

  async status(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { mfaEnabledAt: true, mfaBackupCodes: true },
    });
    const left = user?.mfaBackupCodes ? (JSON.parse(user.mfaBackupCodes) as string[]).length : 0;
    return {
      featureEnabled: this.featureEnabled(),
      enabled: Boolean(user?.mfaEnabledAt),
      enabledAt: user?.mfaEnabledAt ?? null,
      backupCodesLeft: user?.mfaEnabledAt ? left : 0,
    };
  }

  /** Step 1 of turning MFA on: password check, then a new secret to scan. */
  async beginSetup(userId: string, password: string) {
    this.requireFeature();
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Session is invalid.');
    if (!(await comparePassword(password, user.passwordHash))) {
      throw new ForbiddenException('Password is incorrect.');
    }
    if (user.mfaEnabledAt) throw new ConflictException('Two-step sign-in is already turned on.');
    const secret = generateTotpSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mfaSecret: encryptSecret(secret, this.keys(), this.aad(userId)),
        mfaEnabledAt: null,
        mfaBackupCodes: null,
        mfaLastStep: null,
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
      },
    });
    return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
  }

  /** Step 2: the user types a code from the app. Turns MFA on, returns backup codes once. */
  async confirmSetup(userId: string, code: string) {
    this.requireFeature();
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Session is invalid.');
    if (user.mfaEnabledAt) throw new ConflictException('Two-step sign-in is already turned on.');
    if (!user.mfaSecret) throw new BadRequestException('Start the setup first.');
    const secret = decryptSecret(user.mfaSecret, this.keys(), this.aad(userId));
    const step = verifyTotp(secret, code);
    if (step === null) throw new BadRequestException('That code is not correct. Check the app and try again.');
    const backupCodes = generateBackupCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mfaEnabledAt: new Date(),
        mfaLastStep: step,
        mfaBackupCodes: JSON.stringify(backupCodes.map(hashBackupCode)),
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
      },
    });
    return { backupCodes };
  }

  /** Turns MFA off. Needs the password AND a current code (or a backup code). */
  async disable(userId: string, password: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Session is invalid.');
    if (!(await comparePassword(password, user.passwordHash))) {
      throw new ForbiddenException('Password is incorrect.');
    }
    if (!user.mfaEnabledAt || !user.mfaSecret) throw new BadRequestException('Two-step sign-in is not turned on.');
    await this.checkCode(userId, code);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mfaSecret: null,
        mfaEnabledAt: null,
        mfaBackupCodes: null,
        mfaLastStep: null,
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
      },
    });
  }

  /**
   * Checks a 6-digit app code or a backup code for a user who has MFA on.
   * Counts failures and locks the check for a few minutes after too many.
   * A code that was already used is refused; a backup code works once.
   */
  async checkCode(userId: string, rawCode: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.mfaSecret || !user.mfaEnabledAt) {
      throw new UnauthorizedException('Two-step sign-in is not set up for this account.');
    }
    if (user.mfaLockedUntil && user.mfaLockedUntil.getTime() > Date.now()) {
      throw new ForbiddenException('Too many wrong codes. Try again in a few minutes.');
    }
    const keys = this.keys();
    const code = rawCode.trim();

    if (looksLikeBackupCode(code)) {
      const hashes = user.mfaBackupCodes ? (JSON.parse(user.mfaBackupCodes) as string[]) : [];
      const hash = hashBackupCode(code);
      if (hashes.includes(hash)) {
        await this.prisma.user.update({
          where: { id: userId },
          data: {
            mfaBackupCodes: JSON.stringify(hashes.filter((h) => h !== hash)),
            mfaFailedAttempts: 0,
            mfaLockedUntil: null,
          },
        });
        return;
      }
    } else {
      const secret = decryptSecret(user.mfaSecret, keys, this.aad(userId));
      const step = verifyTotp(secret, code, Date.now(), user.mfaLastStep);
      if (step !== null) {
        await this.prisma.user.update({
          where: { id: userId },
          data: { mfaLastStep: step, mfaFailedAttempts: 0, mfaLockedUntil: null },
        });
        return;
      }
    }

    const failures = user.mfaFailedAttempts + 1;
    const lock = failures >= MFA_MAX_FAILURES;
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mfaFailedAttempts: lock ? 0 : failures,
        mfaLockedUntil: lock ? new Date(Date.now() + MFA_LOCK_MS) : user.mfaLockedUntil,
      },
    });
    throw new UnauthorizedException('That code is not correct.');
  }
}
