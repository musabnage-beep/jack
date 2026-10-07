import { Module } from '@nestjs/common';

import { DriverController } from './driver.controller';
import { DriverService } from './driver.service';
import { OrdersModule } from '../orders/orders.module';

/**
 * The Driver App's surface.
 *
 * Thin by design. It owns exactly one thing - a driver's shift - and imports
 * `OrdersModule` for everything else, so an order a driver reads or advances
 * goes through the same service the Employee Dashboard uses. The alternative,
 * a driver-shaped copy of the order logic, is how two systems end up disagreeing
 * about what an order's status is.
 */
@Module({
  imports: [OrdersModule],
  controllers: [DriverController],
  providers: [DriverService],
})
export class DriverModule {}
