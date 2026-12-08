import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { TargetVerificationMethod } from '../../../generated/prisma/enums.js';

export class UpdateTestTargetDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  // Changing the method issues a new token and sends the target back to PENDING.
  @IsOptional()
  @IsEnum(TargetVerificationMethod)
  verificationMethod?: TargetVerificationMethod;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
