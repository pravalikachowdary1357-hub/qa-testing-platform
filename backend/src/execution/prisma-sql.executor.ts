import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import type { SqlExecutor } from './queue/job-queue';

// Lets the plain-SQL JobQueue run on the application's existing database
// connection pool (no second pool, same DATABASE_URL).
@Injectable()
export class PrismaSqlExecutor implements SqlExecutor {
  constructor(private readonly prisma: PrismaService) {}

  query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    return this.prisma.$queryRawUnsafe<T[]>(text, ...params);
  }
}
