import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class QueueLoadTestDto {
  @IsUUID()
  performanceTestId!: string;

  /** Optional stored credential; its header is added by the gateway, never by the browser. */
  @IsOptional()
  @IsUUID()
  credentialId?: string;

  /** Same key twice for the same organisation returns the first job. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}
