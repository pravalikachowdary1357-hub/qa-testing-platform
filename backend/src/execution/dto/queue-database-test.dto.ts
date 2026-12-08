import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class QueueDatabaseTestDto {
  @IsUUID()
  databaseTestId!: string;

  /** Same key twice for the same organisation returns the first job. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}
