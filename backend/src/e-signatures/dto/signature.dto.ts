import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ESIGN_MEANINGS } from '../e-signature.util';
import type { ESignMeaning } from '../e-signature.util';

// Sent with an action that needs an electronic signature. The password and
// code are only checked, never stored or logged.
export class SignatureInputDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  code?: string;

  @IsIn(ESIGN_MEANINGS)
  meaning: ESignMeaning;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
