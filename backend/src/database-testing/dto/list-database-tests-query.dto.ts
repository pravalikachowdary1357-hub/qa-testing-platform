import { IsOptional, IsUUID } from 'class-validator';

export class ListDatabaseTestsQueryDto {
  @IsOptional()
  @IsUUID()
  productId?: string;
}
