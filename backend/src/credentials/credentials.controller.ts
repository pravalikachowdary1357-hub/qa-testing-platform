import { AuditTrail } from '../audit-log/audit-trail.interceptor';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CredentialsService } from './credentials.service';
import { CreateCredentialDto } from './dto/create-credential.dto';
import { RotateCredentialDto } from './dto/rotate-credential.dto';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission } from '../auth/require-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/current-user.decorator';

// The audit interceptor only copies a fixed whitelist of body fields (never
// "value"), so secrets cannot reach the audit trail.
@AuditTrail('Credential')
@Controller('credentials')
@UseGuards(AuthGuard, PermissionsGuard)
export class CredentialsController {
  constructor(private readonly credentials: CredentialsService) {}

  @Get()
  @RequirePermission('credentials:read')
  findAll(@CurrentUser() actor: AuthenticatedUser) {
    return this.credentials.findAll(actor);
  }

  @Post()
  @RequirePermission('credentials:manage')
  create(@Body() dto: CreateCredentialDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.credentials.create(dto, actor);
  }

  @Post(':id/rotate')
  @RequirePermission('credentials:manage')
  rotate(@Param('id') id: string, @Body() dto: RotateCredentialDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.credentials.rotate(id, dto, actor);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('credentials:manage')
  remove(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.credentials.remove(id, actor);
  }
}
