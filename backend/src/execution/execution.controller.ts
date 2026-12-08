import { Body, Controller, Get, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuditTrail } from '../audit-log/audit-trail.interceptor';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission } from '../auth/require-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { ExecutionService } from './execution.service';
import { ExecutionDefectsService } from './execution-defects.service';
import { EvidenceService } from './evidence.service';
import { QueueLoadTestDto } from './dto/queue-load-test.dto';
import { QueueApiTestDto } from './dto/queue-api-test.dto';
import { QueueDatabaseTestDto } from './dto/queue-database-test.dto';
import { QueueBrowserCheckDto } from './dto/queue-browser-check.dto';

@AuditTrail('ExecutionJob')
@Controller('executions')
@UseGuards(AuthGuard, PermissionsGuard)
export class ExecutionController {
  constructor(
    private readonly executions: ExecutionService,
    private readonly evidence: EvidenceService,
    private readonly executionDefects: ExecutionDefectsService,
  ) {}

  @Get()
  @RequirePermission('executions:read')
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('productId') productId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.executions.list(actor, { status, type, productId, limit: limit ? Number(limit) : undefined });
  }

  // Declared before ':id' so "evidence" is never read as a job id.
  @Get('evidence/:evidenceId/download')
  @RequirePermission('evidence:read')
  async download(
    @Param('evidenceId') evidenceId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const { meta, content } = await this.evidence.read(evidenceId, actor);
    res.setHeader('Content-Type', meta.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${meta.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Content-Length', String(content.length));
    res.end(content);
  }

  @Post('load-tests')
  @RequirePermission('executions:execute')
  queueLoadTest(@Body() dto: QueueLoadTestDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.executions.queueLoadTest(dto, actor);
  }

  @Post('browser-checks')
  @RequirePermission('executions:execute')
  queueBrowserCheck(@Body() dto: QueueBrowserCheckDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.executions.queueBrowserCheck(dto, actor);
  }

  @Post('database-tests')
  @RequirePermission('executions:execute')
  queueDatabaseTest(@Body() dto: QueueDatabaseTestDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.executions.queueDatabaseTest(dto, actor);
  }

  @Post('api-tests')
  @RequirePermission('executions:execute')
  queueApiTest(@Body() dto: QueueApiTestDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.executions.queueApiTest(dto, actor);
  }

  @Get(':id')
  @RequirePermission('executions:read')
  get(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.executions.get(id, actor);
  }

  @Get(':id/logs')
  @RequirePermission('executions:read')
  logs(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser, @Query('after') after?: string) {
    return this.executions.logs(id, actor, after);
  }

  @Get(':id/evidence')
  @RequirePermission('evidence:read')
  async evidenceList(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    await this.executions.get(id, actor);
    return this.evidence.list(id);
  }

  // A person turns a failed run into a Defect Report (needs defects:write; executions:read is checked in the service).
  @Post(':id/defect')
  @RequirePermission('defects:write')
  createDefect(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.executionDefects.createForUser(id, actor);
  }

  @Post(':id/cancel')
  @RequirePermission('executions:execute')
  cancel(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.executions.cancel(id, actor);
  }

  @Post(':id/retry')
  @RequirePermission('executions:execute')
  retry(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.executions.retry(id, actor);
  }
}
