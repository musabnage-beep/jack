import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { locationReportSchema } from '@jack/contracts';
import type { LocationReportInput, LocationReportResult, OrderTrackingDto } from '@jack/contracts';

import { CurrentDriver, CurrentUser, Roles } from '../auth/decorators';
import { TrackingService } from './tracking.service';
import { zodBody } from '../common/validation/zod.pipe';
import type { RequestDriver, RequestUser } from '../auth/auth.types';

/**
 * Where a driver's phone puts what its GPS saw.
 *
 * One route, and note what it does not take: no courier id, no driver id, no
 * timestamp the server invents. `@CurrentDriver()` is the courier record the
 * guard resolved from the session, `:orderId` is checked against that driver's
 * own delivery, and every fix carries the time the chip recorded it.
 *
 * No `Idempotency-Key`, deliberately, and it is not an oversight. A location
 * upload is already idempotent at the storage layer: the unique index on
 * (delivery, instant) means sending the same batch twice writes the same trail
 * as sending it once. A key would be a second mechanism for a problem that is
 * already solved, and one more thing for a phone with no signal to get wrong.
 */
@ApiBearerAuth()
@ApiTags('driver')
@Roles('driver')
@Controller('driver')
export class DriverLocationController {
  constructor(private readonly tracking: TrackingService) {}

  /**
   * Upload one or more fixes.
   *
   * A batch, because the offline case is the normal case - a phone that lost
   * signal under a flyover has four minutes of real readings to hand over the
   * moment it reconnects.
   *
   * The reply's `trackingActive` is the instruction that matters. When it is
   * false the app stops sampling, and it is a normal 201 rather than an error
   * precisely so the app treats it as an answer instead of retrying it.
   */
  @Post('orders/:orderId/location')
  report(
    @CurrentDriver() driver: RequestDriver,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(zodBody(locationReportSchema)) body: LocationReportInput,
  ): Promise<LocationReportResult> {
    return this.tracking.report(driver, orderId, body);
  }
}

/**
 * Where everyone else reads it.
 *
 * Open to every signed-in role and scoped by `OrderAudienceService`, which is
 * the same object the socket gateway asks before it lets a client into an
 * order's room. Two copies of "who may watch this" would make the socket a way
 * around the REST check, or the other way about.
 *
 * This is the read a client does when a screen opens or a socket reconnects; the
 * live updates arrive over the socket afterwards. Both render from the same
 * shape, so a customer who loses their connection mid-delivery sees the map
 * redraw rather than disappear.
 */
@ApiBearerAuth()
@ApiTags('orders')
@Controller('orders')
export class OrderTrackingController {
  constructor(private readonly tracking: TrackingService) {}

  @Get(':orderId/tracking')
  forOrder(
    @CurrentUser() user: RequestUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<OrderTrackingDto> {
    return this.tracking.forOrder(user, orderId);
  }
}
