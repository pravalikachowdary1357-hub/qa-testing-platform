import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RotateCredentialDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  value: string;
}
