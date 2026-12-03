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
  Query,
  UseGuards,
} from '@nestjs/common';
import { DatabaseTestingService } from './database-testing.service';
import { CreateDatabaseTestDto } from './dto/create-database-test.dto';
import { UpdateDatabaseTestDto } from './dto/update-database-test.dto';
import { ListDatabaseTestsQueryDto } from './dto/list-database-tests-query.dto';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission } from '../auth/require-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/current-user.decorator';

@AuditTrail('DatabaseTest')
@Controller('database-tests')
@UseGuards(AuthGuard, PermissionsGuard)
export class DatabaseTestingController {
  constructor(private readonly service: DatabaseTestingService) {}

  @Get()
  @RequirePermission('database_testing:read')
  findAll(@Query() query: ListDatabaseTestsQueryDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.service.findAll(query.productId, actor.organizationId);
  }

  @Get(':id')
  @RequirePermission('database_testing:read')
  findOne(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.service.findOne(id, actor.organizationId);
  }

  @Post()
  @RequirePermission('database_testing:write')
  create(@Body() dto: CreateDatabaseTestDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.service.create(dto, actor);
  }

  @Patch(':id')
  @RequirePermission('database_testing:write')
  update(@Param('id') id: string, @Body() dto: UpdateDatabaseTestDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.service.update(id, dto, actor);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('database_testing:manage')
  remove(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.service.remove(id, actor);
  }

  @Post(':id/run')
  @RequirePermission('database_testing:execute')
  run(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.service.run(id, actor);
  }
}
