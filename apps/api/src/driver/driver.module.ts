import { Module } from '@nestjs/common';

import { DriverController } from './driver.controller';
import { DriverService } from './driver.service';
import { FinanceModule } from '../finance/finance.module';
import { OrdersModule } from '../orders/orders.module';

/**
 * The Driver App's surface.
 *
 * Thin by design. It owns exactly one thing - a driver's shift - and imports
 * `OrdersModule` and `FinanceModule` for everything else, so an order a driver
 * reads or advances goes through the same service the Employee Dashboard uses,
 * and the earnings on their home screen are summed by the same SQL the branch's
 * cash report is built from. The alternative - a driver-shaped copy of either -
 * is how two systems end up disagreeing about what an order's status is, or
 * about what a driver is owed.
 */
@Module({
  imports: [OrdersModule, FinanceModule],
  controllers: [DriverController],
  providers: [DriverService],
})
export class DriverModule {}
