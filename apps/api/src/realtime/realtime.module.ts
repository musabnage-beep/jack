import { Global, Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { OrderAudienceService } from './order-audience.service';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';

/**
 * Everything that pushes to a connected client.
 *
 * Global, and it imports no feature module. Both of those are about the same
 * problem. `OrdersService` announces a status change, `TrackingService`
 * announces a driver's position, and a future module will announce something
 * else - so almost every feature needs `RealtimeService`, and if this module
 * imported any of them back, the graph would close into a cycle on the first
 * one. `OrderAudienceService` queries Prisma directly for precisely this
 * reason rather than calling into `OrdersService` for the order it needs.
 *
 * `AuthModule` is the one import, for `PrincipalService`, because the gateway
 * must answer "who is this" the same way the HTTP guard does.
 */
@Global()
@Module({
  imports: [AuthModule],
  providers: [RealtimeGateway, RealtimeService, OrderAudienceService],
  exports: [RealtimeService, OrderAudienceService],
})
export class RealtimeModule {}
