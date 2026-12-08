import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { TargetVerificationMethod } from '../../../generated/prisma/enums.js';

export class CreateTestTargetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  // "app.example.com", "https://app.example.com:8443/", or "*.example.com"
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  host: string;

  @IsOptional()
  @IsEnum(TargetVerificationMethod)
  verificationMethod?: TargetVerificationMethod;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
