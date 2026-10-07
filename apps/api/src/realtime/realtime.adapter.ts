import { IoAdapter } from '@nestjs/platform-socket.io';
import { Logger } from '@nestjs/common';
import { createAdapter } from '@socket.io/redis-adapter';
import type { INestApplicationContext } from '@nestjs/common';
import type { ServerOptions } from 'socket.io';

import { AppConfig } from '../config/config.module';
import { RedisService } from '../common/redis/redis.service';

/**
 * The socket.io server this API actually runs.
 *
 * Two things are settled here rather than on the gateway decorator, because
 * both depend on configuration a decorator cannot read.
 *
 * The first is CORS. A handshake is a cross-origin request like any other, and
 * an allowlist that covers the REST API while the socket reflects any origin is
 * not an allowlist at all - the socket would simply be the way around it. The
 * list comes from the same `CORS_ORIGINS` that `main.ts` passes to `enableCors`.
 *
 * The second is the Redis adapter, and it is the difference between one API
 * instance and several. socket.io rooms are per-process: a driver's fix arrives
 * at whichever instance their phone is connected to, and the customer watching
 * that order may be holding a socket on a different one. Without the adapter
 * that emit reaches nobody, silently, and only under load - which is why
 * `env.ts` refuses to boot a production process with `REDIS_URL` unset.
 */
export class RealtimeIoAdapter extends IoAdapter {
  private readonly logger = new Logger(RealtimeIoAdapter.name);
  private readonly origins: string[];
  private readonly redis: RedisService;

  constructor(app: INestApplicationContext) {
    super(app);

    const config = app.get(AppConfig);
    const origins = config.get('CORS_ORIGINS');
    this.origins =
      origins.length > 0 ? origins : ['http://localhost:3000', 'http://localhost:3001'];
    this.redis = app.get(RedisService);
  }

  override createIOServer(port: number, options?: ServerOptions): unknown {
    const server = super.createIOServer(port, {
      ...options,
      cors: { origin: this.origins, credentials: true },
      // The phones are the reason. A driver riding between cell towers loses
      // the websocket regularly, and long-polling is what carries the session
      // across the gap instead of tearing it down and re-authenticating.
      transports: ['websocket', 'polling'],
    }) as {
      adapter: (factory: ReturnType<typeof createAdapter>) => void;
    };

    if (!this.redis.enabled) {
      this.logger.warn(
        'Redis is not configured - realtime events reach only the instance that raised them',
      );
      return server;
    }

    // Two connections, because the subscriber blocks: a client in subscribe mode
    // cannot issue the publishes the other half of the adapter needs to make.
    const pub = this.redis.client.duplicate();
    const sub = this.redis.client.duplicate();
    server.adapter(createAdapter(pub, sub));
    this.logger.log('Realtime events are shared across instances through Redis');

    return server;
  }
}
