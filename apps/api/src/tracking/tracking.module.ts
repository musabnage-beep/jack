import { Module } from '@nestjs/common';

import { DriverLocationController, OrderTrackingController } from './tracking.controller';
import { LocationRetentionService } from './location-retention.service';
import { RoutingModule } from '../routing/routing.module';
import { TrackingService } from './tracking.service';

/**
 * Live driver location, end to end.
 *
 * It imports only `RoutingModule`. `RealtimeModule` is global, `PrismaModule` is
 * global, and everything else it needs is here - which is what lets
 * `OrdersModule` import *this* to announce that a tracking window opened without
 * the two closing into a cycle. The dependency runs one way on purpose: orders
 * know when tracking starts and stops, and tracking knows nothing about how an
 * order advances.
 *
 * Routing points the same way. Tracking asks it to price a journey; it never
 * calls back, and it has no idea an order exists.
 */
@Module({
  imports: [RoutingModule],
  controllers: [DriverLocationController, OrderTrackingController],
  providers: [TrackingService, LocationRetentionService],
  exports: [TrackingService],
})
export class TrackingModule {}
