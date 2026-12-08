import { Module } from '@nestjs/common';
import { ApiTestingController } from './api-testing.controller';
import { ApiTestingService } from './api-testing.service';
import { DefectsModule } from '../defects/defects.module';
import { TargetsModule } from '../targets/targets.module';

@Module({
  imports: [DefectsModule, TargetsModule],
  controllers: [ApiTestingController],
  providers: [ApiTestingService],
})
export class ApiTestingModule {}
