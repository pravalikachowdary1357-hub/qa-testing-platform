import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { CredentialKind } from '../../../generated/prisma/enums.js';

export class CreateCredentialDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsEnum(CredentialKind)
  kind: CredentialKind;

  // Header to send for API_KEY_HEADER and CUSTOM_HEADER.
  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{1,64}$/, { message: 'headerName must be a valid HTTP header name.' })
  headerName?: string;

  @IsOptional()
  @IsUUID()
  testTargetId?: string;

  // The secret itself. Write-only: it is encrypted on arrival and never
  // returned by any endpoint. BASIC_AUTH expects "username:password".
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  value: string;
}
