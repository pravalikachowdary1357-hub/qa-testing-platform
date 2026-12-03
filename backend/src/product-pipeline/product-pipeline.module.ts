import { Module } from '@nestjs/common';
import { ProductPipelineController } from './product-pipeline.controller';
import { ProductPipelineService } from './product-pipeline.service';

@Module({
  controllers: [ProductPipelineController],
  providers: [ProductPipelineService],
})
export class ProductPipelineModule {}
