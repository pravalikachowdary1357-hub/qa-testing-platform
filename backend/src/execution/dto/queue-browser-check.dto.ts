import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, IsUrl, Max, MaxLength, Min } from 'class-validator';

export class QueueBrowserCheckDto {
  @IsUUID()
  productId!: string;

  @IsOptional()
  @IsUUID()
  environmentId?: string;

  /** The page to open. Must be on a registered test target when the policy is enforced. */
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true, require_tld: false }, { message: 'Enter a full page address starting with http:// or https://' })
  @MaxLength(2000)
  url!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  expectedTitleContains?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  expectedText?: string;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(599)
  expectedStatus?: number;

  /** Optional stored credential; its header goes only to the page's own host, added by the gateway. */
  @IsOptional()
  @IsUUID()
  credentialId?: string;

  /** True: list the pages of the same site (no logins) instead of checking this one page. */
  @IsOptional()
  @IsBoolean()
  discover?: boolean;

  /** Discovery only: the most pages to open (default 15, at most 40). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(40)
  maxPages?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}
