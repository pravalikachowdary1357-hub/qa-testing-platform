import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { DatabaseAssertionType } from '../../../generated/prisma/enums.js';

export class UpdateDatabaseTestDto {
  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsOptional()
  @IsUUID()
  environmentId?: string;

  @IsOptional()
  @IsUUID()
  releaseId?: string;

  @IsOptional()
  @IsUUID()
  testCaseId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_]{1,40}$/, { message: 'connectionKey may only contain letters, digits and underscores' })
  connectionKey?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  query?: string;

  @IsOptional()
  @IsEnum(DatabaseAssertionType)
  assertionType?: DatabaseAssertionType;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  expectedValue?: string;
}
