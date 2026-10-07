import { Module } from '@nestjs/common';

import { DriverLocationController, OrderTrackingController } from './tracking.controller';
import { LocationRetentionService } from './location-retention.service';
import { TrackingService } from './tracking.service';

/**
 * Live driver location, end to end.
 *
 * It imports nothing. `RealtimeModule` is global, `PrismaModule` is global, and
 * everything else it needs is here - which is what lets `OrdersModule` import
 * *this* to announce that a tracking window opened without the two closing into
 * a cycle. The dependency runs one way on purpose: orders know when tracking
 * starts and stops, and tracking knows nothing about how an order advances.
 */
@Module({
  controllers: [DriverLocationController, OrderTrackingController],
  providers: [TrackingService, LocationRetentionService],
  exports: [TrackingService],
})
export class TrackingModule {}
