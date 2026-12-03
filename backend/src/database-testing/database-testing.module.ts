import { Module } from '@nestjs/common';
import { DatabaseTestingController } from './database-testing.controller';
import { DatabaseTestingService } from './database-testing.service';

@Module({
  controllers: [DatabaseTestingController],
  providers: [DatabaseTestingService],
})
export class DatabaseTestingModule {}
