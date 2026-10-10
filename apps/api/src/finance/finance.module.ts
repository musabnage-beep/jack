import { Module } from '@nestjs/common';

import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';

/**
 * Cash collection, settlement and the figures drawn from them.
 *
 * It owns no order logic and imports no order module. Everything it reads was
 * written by the delivery pipeline - `Delivery.driverEarning` and the
 * `CodCollection` row, both filed in the same transaction that marked the order
 * delivered - and everything it writes is a `CashSettlement`. The separation is
 * the design: an order's status and its cash are different facts with different
 * lifecycles, and a module that could reach into both would eventually let one
 * decide the other.
 *
 * `FinanceService` is exported because the Driver App's controller serves a
 * driver's own earnings from it. Same service, same SQL, narrower scope.
 */
@Module({
  controllers: [FinanceController],
  providers: [FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}
