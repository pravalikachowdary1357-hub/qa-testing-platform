import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { Prisma } from '../../generated/prisma/client.js';
import { CredentialKind } from '../../generated/prisma/enums.js';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { assertSameOrganization } from '../common/organization-scope.util';
import {
  VaultConfigError,
  VaultDecryptError,
  decryptSecret,
  encryptSecret,
  parseVaultKeys,
  secretFingerprint,
  type VaultKey,
} from '../security/secret-crypto.util';
import { CreateCredentialDto } from './dto/create-credential.dto';
import { RotateCredentialDto } from './dto/rotate-credential.dto';

// TS-SEC-13. The vault is write-only from the API's point of view: the list
// and detail endpoints return names, kinds and fingerprints, never values.
// The one place a value is ever decrypted is resolveHeader(), which only the
// execution gateway calls to build the headers of a run.

const PUBLIC_SELECT = {
  id: true,
  organizationId: true,
  testTargetId: true,
  name: true,
  kind: true,
  headerName: true,
  keyId: true,
  fingerprint: true,
  rotatedAt: true,
  lastUsedAt: true,
  createdAt: true,
  updatedAt: true,
};

@Injectable()
export class CredentialsService {
  private readonly logger = new Logger(CredentialsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private keys(): VaultKey[] {
    try {
      return parseVaultKeys(process.env.TESTSPHERE_VAULT_KEYS);
    } catch (error) {
      if (error instanceof VaultConfigError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  findAll(actor: AuthenticatedUser) {
    return this.prisma.credentialVaultEntry.findMany({
      where: actor.organizationId ? { organizationId: actor.organizationId } : {},
      select: PUBLIC_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(dto: CreateCredentialDto, actor: AuthenticatedUser) {
    if (!actor.organizationId) {
      throw new BadRequestException(
        'Your account is not assigned to an organisation. Ask an administrator to assign one before storing credentials.',
      );
    }
    const needsHeader = dto.kind === CredentialKind.API_KEY_HEADER || dto.kind === CredentialKind.CUSTOM_HEADER;
    if (needsHeader && !dto.headerName) {
      throw new BadRequestException('headerName is required for this kind of credential.');
    }
    if (dto.kind === CredentialKind.BASIC_AUTH && !dto.value.includes(':')) {
      throw new BadRequestException('A basic-auth credential must be entered as "username:password".');
    }
    if (dto.testTargetId) {
      const target = await this.prisma.testTarget.findUnique({
        where: { id: dto.testTargetId },
        select: { organizationId: true },
      });
      if (!target || target.organizationId !== actor.organizationId) {
        throw new BadRequestException('The selected test target was not found in your organisation.');
      }
    }

    const keys = this.keys();
    const id = randomUUID();
    const ciphertext = encryptSecret(dto.value, keys, `${actor.organizationId}:${id}`);
    try {
      return await this.prisma.credentialVaultEntry.create({
        data: {
          id,
          organizationId: actor.organizationId,
          testTargetId: dto.testTargetId ?? null,
          name: dto.name.trim(),
          kind: dto.kind,
          headerName: needsHeader ? dto.headerName : null,
          ciphertext,
          keyId: keys[0].id,
          fingerprint: secretFingerprint(dto.value),
          createdByUserId: actor.id,
        },
        select: PUBLIC_SELECT,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`A credential named "${dto.name}" already exists.`);
      }
      throw error;
    }
  }

  async rotate(id: string, dto: RotateCredentialDto, actor: AuthenticatedUser) {
    const entry = await this.load(id, actor);
    if (entry.kind === CredentialKind.BASIC_AUTH && !dto.value.includes(':')) {
      throw new BadRequestException('A basic-auth credential must be entered as "username:password".');
    }
    const keys = this.keys();
    return this.prisma.credentialVaultEntry.update({
      where: { id },
      data: {
        ciphertext: encryptSecret(dto.value, keys, `${entry.organizationId}:${id}`),
        keyId: keys[0].id,
        fingerprint: secretFingerprint(dto.value),
        rotatedAt: new Date(),
      },
      select: PUBLIC_SELECT,
    });
  }

  async remove(id: string, actor: AuthenticatedUser) {
    await this.load(id, actor);
    await this.prisma.credentialVaultEntry.delete({ where: { id } });
  }

  /**
   * Builds the HTTP header a stored credential stands for. Used only by the
   * execution gateway when it prepares a job for a worker; never exposed by a
   * controller. Returns null when the credential is missing or belongs to a
   * different organisation.
   */
  async resolveHeader(
    id: string,
    organizationId: string | null,
  ): Promise<{ name: string; value: string } | null> {
    const entry = await this.prisma.credentialVaultEntry.findUnique({ where: { id } });
    if (!entry || (organizationId && entry.organizationId !== organizationId)) return null;
    let secret: string;
    try {
      secret = decryptSecret(entry.ciphertext, this.keys(), `${entry.organizationId}:${entry.id}`);
    } catch (error) {
      if (error instanceof VaultDecryptError) {
        this.logger.error(`Credential ${id} could not be decrypted (wrong key or altered data).`);
        return null;
      }
      throw error;
    }
    await this.prisma.credentialVaultEntry
      .update({ where: { id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
    switch (entry.kind) {
      case CredentialKind.BEARER_TOKEN:
        return { name: 'Authorization', value: `Bearer ${secret}` };
      case CredentialKind.BASIC_AUTH:
        return { name: 'Authorization', value: `Basic ${Buffer.from(secret).toString('base64')}` };
      default:
        return entry.headerName ? { name: entry.headerName, value: secret } : null;
    }
  }

  private async load(id: string, actor: AuthenticatedUser) {
    const entry = await this.prisma.credentialVaultEntry.findUnique({ where: { id } });
    if (!entry) throw new NotFoundException(`Credential ${id} not found`);
    assertSameOrganization(actor.organizationId, entry.organizationId, `Credential ${id} not found`);
    return entry;
  }
}
