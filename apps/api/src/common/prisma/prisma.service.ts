import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Postgres error codes we translate into domain failures rather than 500s.
 * See https://www.postgresql.org/docs/current/errcodes-appendix.html
 */
export const PG_SERIALIZATION_FAILURE = '40001';
export const PG_DEADLOCK_DETECTED = '40P01';
export const PG_LOCK_NOT_AVAILABLE = '55P03';

/** True when the failure is a transient concurrency conflict worth retrying. */
export function isRetryableDatabaseError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  // P2034 is Prisma's own "transaction failed due to a write conflict" wrapper.
  if (error.code === 'P2034') return true;
  const cause = error.meta?.['code'];
  return (
    cause === PG_SERIALIZATION_FAILURE ||
    cause === PG_DEADLOCK_DETECTED ||
    cause === PG_LOCK_NOT_AVAILABLE
  );
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Connected to Postgres');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Truncates every application table. Integration tests only - it refuses to
   * run outside NODE_ENV=test so it can never be pointed at a real database.
   */
  async truncateAll(): Promise<void> {
    if (process.env['NODE_ENV'] !== 'test') {
      throw new Error('truncateAll() is only available when NODE_ENV=test');
    }

    const tables = await this.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    `;

    if (tables.length === 0) return;

    const list = tables.map((row) => `"public"."${row.tablename}"`).join(', ');
    await this.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  }
}
