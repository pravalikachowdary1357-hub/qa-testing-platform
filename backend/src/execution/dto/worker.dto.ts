import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

const TYPES = ['API_TEST', 'API_TEST_BATCH', 'LOAD_TEST', 'DATABASE_TEST', 'BROWSER_TEST'];

export class WorkerIdentityDto {
  @IsString()
  @MaxLength(120)
  workerId!: string;
}

export class WorkerClaimDto extends WorkerIdentityDto {
  @IsArray()
  @ArrayMaxSize(4)
  @IsIn(TYPES, { each: true })
  types!: string[];
}

export class WorkerLogDto extends WorkerIdentityDto {
  @IsIn(['DEBUG', 'INFO', 'WARN', 'ERROR'])
  level!: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

  @IsString()
  @MaxLength(4000)
  message!: string;
}

export class WorkerEvidenceDto extends WorkerIdentityDto {
  @IsOptional()
  @IsString()
  kind?: string;

  @IsString()
  @MaxLength(200)
  fileName!: string;

  @IsString()
  @MaxLength(100)
  contentType!: string;

  /** Base64 of the file; the gateway enforces the size limit after decoding. */
  @IsString()
  @MaxLength(8 * 1024 * 1024)
  contentBase64!: string;
}

export class WorkerCompleteDto extends WorkerIdentityDto {
  @IsIn(['SUCCEEDED', 'FAILED'])
  status!: 'SUCCEEDED' | 'FAILED';

  @IsOptional()
  @IsObject()
  result?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  errorMessage?: string;

  @IsOptional()
  @IsBoolean()
  retryable?: boolean;
}

export class WorkerLeaseDto extends WorkerIdentityDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(300000)
  leaseMs?: number;
}
