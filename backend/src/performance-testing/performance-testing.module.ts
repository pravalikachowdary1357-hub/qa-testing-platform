import { Module } from '@nestjs/common';
import { PerformanceTestingController } from './performance-testing.controller';
import { PerformanceTestingService } from './performance-testing.service';
import { TargetsModule } from '../targets/targets.module';

@Module({
  imports: [TargetsModule],
  controllers: [PerformanceTestingController],
  providers: [PerformanceTestingService],
})
export class PerformanceTestingModule {}
