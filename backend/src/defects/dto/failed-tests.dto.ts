import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export const FAILED_TEST_SOURCES = [
  'TEST_EXECUTION',
  'AUTOMATION',
  'PERFORMANCE',
  'SECURITY',
  'API',
  'DATABASE',
] as const;
export type FailedTestSource = (typeof FAILED_TEST_SOURCES)[number];

export class ListFailedTestsQueryDto {
  @IsUUID()
  productId: string;
}

export class FailedTestItemDto {
  @IsIn(FAILED_TEST_SOURCES as unknown as string[])
  source: FailedTestSource;

  @IsUUID()
  sourceId: string;
}

export class CreateDefectsFromFailedTestsDto {
  @IsUUID()
  productId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => FailedTestItemDto)
  items: FailedTestItemDto[];
}
