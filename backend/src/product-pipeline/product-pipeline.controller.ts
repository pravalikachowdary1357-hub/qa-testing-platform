import { Controller, Get, UseGuards } from '@nestjs/common';
import { ProductPipelineService } from './product-pipeline.service';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission } from '../auth/require-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/current-user.decorator';

// Read-only cross-product tracker. Reuses traceability:read (held by Test
// Manager, Product Owner, Test Lead, etc.) so no new permission/seed is needed.
@Controller('product-pipeline')
@UseGuards(AuthGuard, PermissionsGuard)
export class ProductPipelineController {
  constructor(private readonly service: ProductPipelineService) {}

  @Get()
  @RequirePermission('traceability:read')
  getPipeline(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.getPipeline(actor.organizationId);
  }
}
