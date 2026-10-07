import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

import { AppConfig } from '../../config/config.module';

export type RedisStatus = 'up' | 'down' | 'disabled';

/**
 * Optional Redis connection.
 *
 * Nothing durable lives here - sessions, OTPs and idempotency keys are all in
 * Postgres. Redis exists so that several API instances can share ephemeral
 * state (rate-limit counters, the socket.io adapter). With REDIS_URL unset the
 * API is fully correct as a single instance and reports itself as such.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly connection: Redis | null;

  constructor(config: AppConfig) {
    const url = config.get('REDIS_URL');

    if (url === undefined) {
      this.connection = null;
      this.logger.warn('REDIS_URL is not set - running single-instance without Redis');
      return;
    }

    this.connection = new Redis(url, {
      maxRetriesPerRequest: 3,
      // Fail fast at the edges instead of silently queueing commands while down.
      enableOfflineQueue: false,
    });

    this.connection.on('error', (error: Error) => {
      this.logger.error(`Redis error: ${error.message}`);
    });
  }

  get enabled(): boolean {
    return this.connection !== null;
  }

  /** Throws when Redis is not configured, so callers cannot silently no-op. */
  get client(): Redis {
    if (this.connection === null) {
      throw new Error('Redis is not configured. Set REDIS_URL to use this feature.');
    }
    return this.connection;
  }

  async onModuleDestroy(): Promise<void> {
    await this.connection?.quit();
  }

  async status(): Promise<RedisStatus> {
    if (this.connection === null) return 'disabled';
    try {
      return (await this.connection.ping()) === 'PONG' ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }
}
