import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService, type RedisStatus } from '../common/redis/redis.service';
import { Public } from '../auth/decorators';

type HealthBody = {
  status: 'ok' | 'degraded';
  uptimeSeconds: number;
  dependencies: { database: 'up' | 'down'; redis: RedisStatus };
};

// Probes must answer before any credential exists, and the orchestrator has
// none to present.
@Public()
@ApiTags('health')
@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** Liveness: the process is running. Deliberately touches no dependency. */
  @Get('health')
  @ApiOkResponse({ description: 'The process is alive.' })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /**
   * Readiness: safe to route traffic here. Returns 503 when a dependency is
   * down so the load balancer pulls the instance instead of serving errors.
   */
  @Get('health/ready')
  async ready(@Res({ passthrough: true }) response: Response): Promise<HealthBody> {
    const [database, redis] = await Promise.all([this.checkDatabase(), this.redis.status()]);

    // A deliberately disabled Redis is a supported single-instance setup; a
    // configured-but-unreachable Redis is a real outage.
    const healthy = database && redis !== 'down';
    response.status(healthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);

    return {
      status: healthy ? 'ok' : 'degraded',
      uptimeSeconds: Math.round(process.uptime()),
      dependencies: { database: database ? 'up' : 'down', redis },
    };
  }

  private async checkDatabase(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
