import { Module } from '@nestjs/common';
import { TargetsController } from './targets.controller';
import { TargetsService } from './targets.service';
import { TargetPolicyService } from './target-policy.service';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuditLogModule, AuthModule],
  controllers: [TargetsController],
  providers: [TargetsService, TargetPolicyService],
  exports: [TargetPolicyService],
})
export class TargetsModule {}
