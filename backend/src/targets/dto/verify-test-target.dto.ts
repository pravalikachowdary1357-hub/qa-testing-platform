import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class VerifyTestTargetDto {
  // Required for ATTESTATION: who confirms ownership and on what basis.
  @IsOptional()
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  attestationNote?: string;
}
