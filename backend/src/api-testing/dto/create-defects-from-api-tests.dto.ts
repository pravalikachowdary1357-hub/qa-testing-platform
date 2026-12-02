import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';

export class CreateDefectsFromApiTestsDto {
  // Ids of API test runs (executions) that failed.
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  executionIds: string[];
}
