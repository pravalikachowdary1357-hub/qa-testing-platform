import { AuditTrail } from '../audit-log/audit-trail.interceptor';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { TargetsService } from './targets.service';
import { CreateTestTargetDto } from './dto/create-test-target.dto';
import { UpdateTestTargetDto } from './dto/update-test-target.dto';
import { VerifyTestTargetDto } from './dto/verify-test-target.dto';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission } from '../auth/require-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { TargetPolicyService } from './target-policy.service';

@AuditTrail('TestTarget')
@Controller('targets')
@UseGuards(AuthGuard, PermissionsGuard)
export class TargetsController {
  constructor(
    private readonly targets: TargetsService,
    private readonly policy: TargetPolicyService,
  ) {}

  @Get()
  @RequirePermission('targets:read')
  findAll(@CurrentUser() actor: AuthenticatedUser) {
    return this.targets.findAll(actor);
  }

  // Declared before ':id' so the two paths never clash.
  @Get('policy')
  @RequirePermission('targets:read')
  policyStatus() {
    return { mode: this.policy.mode() };
  }

  @Get(':id')
  @RequirePermission('targets:read')
  findOne(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.targets.findOne(id, actor);
  }

  @Post()
  @RequirePermission('targets:write')
  create(@Body() dto: CreateTestTargetDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.targets.create(dto, actor);
  }

  @Patch(':id')
  @RequirePermission('targets:write')
  update(@Param('id') id: string, @Body() dto: UpdateTestTargetDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.targets.update(id, dto, actor);
  }

  // DNS and file proofs need targets:write; an attestation is checked for
  // targets:manage inside the service.
  @Post(':id/verify')
  @RequirePermission('targets:write')
  verify(@Param('id') id: string, @Body() dto: VerifyTestTargetDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.targets.verify(id, dto, actor);
  }

  @Post(':id/suspend')
  @RequirePermission('targets:manage')
  suspend(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.targets.suspend(id, actor);
  }

  @Post(':id/reinstate')
  @RequirePermission('targets:manage')
  reinstate(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.targets.reinstate(id, actor);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('targets:manage')
  remove(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.targets.remove(id, actor);
  }
}
