import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { AuthModule } from '../auth/auth.module';
import { TargetsModule } from '../targets/targets.module';
import { CredentialsModule } from '../credentials/credentials.module';
import { DefectsModule } from '../defects/defects.module';
import { ExecutionController } from './execution.controller';
import { WorkerGatewayController } from './worker-gateway.controller';
import { ExecutionService } from './execution.service';
import { ExecutionDefectsService } from './execution-defects.service';
import { EvidenceService } from './evidence.service';
import { PrismaSqlExecutor } from './prisma-sql.executor';
import { WorkerTokenGuard } from './worker-token.guard';

@Module({
  imports: [AuditLogModule, AuthModule, TargetsModule, CredentialsModule, DefectsModule],
  controllers: [ExecutionController, WorkerGatewayController],
  providers: [ExecutionService, ExecutionDefectsService, EvidenceService, PrismaSqlExecutor, WorkerTokenGuard],
  exports: [ExecutionService, EvidenceService],
})
export class ExecutionModule {}
