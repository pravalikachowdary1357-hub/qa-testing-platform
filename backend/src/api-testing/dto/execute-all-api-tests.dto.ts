import { IsOptional, IsUUID } from 'class-validator';

export class ExecuteAllApiTestsDto {
  @IsUUID()
  productId: string;

  // Optional: run only the requests that use this environment.
  @IsOptional()
  @IsUUID()
  environmentId?: string;
}
