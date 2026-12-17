import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class MfaVerifyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  mfaToken: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code: string;
}

export class MfaPasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password: string;
}

export class MfaCodeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code: string;
}

export class MfaDisableDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code: string;
}
