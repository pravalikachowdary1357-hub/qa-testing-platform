import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { DatabaseAssertionType } from '../../../generated/prisma/enums.js';

export class CreateDatabaseTestDto {
  @IsUUID()
  productId: string;

  @IsOptional()
  @IsUUID()
  environmentId?: string;

  @IsOptional()
  @IsUUID()
  releaseId?: string;

  @IsOptional()
  @IsUUID()
  testCaseId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  // Name of a connection an administrator configured on the server
  // (environment variable DB_TEST_<NAME>_URL). Credentials are never stored here.
  @IsString()
  @Matches(/^[A-Za-z0-9_]{1,40}$/, { message: 'connectionKey may only contain letters, digits and underscores' })
  connectionKey: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  query: string;

  @IsEnum(DatabaseAssertionType)
  assertionType: DatabaseAssertionType;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  expectedValue?: string;
}
