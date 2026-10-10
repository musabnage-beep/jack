import { Module } from '@nestjs/common';

import { CartModule } from '../cart/cart.module';
import { CheckoutService } from './checkout.service';
import { CouriersController } from './couriers.controller';
import { CouriersService } from './couriers.service';
import { DeliveryIssuesController } from './delivery-issues.controller';
import { DeliveryIssuesService } from './delivery-issues.service';
import { DeliveryVerificationService } from './delivery-verification.service';
import { InventoryModule } from '../inventory/inventory.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersController } from './orders.controller';
import { OrdersManageController } from './orders.manage.controller';
import { OrdersService } from './orders.service';
import { TrackingModule } from '../tracking/tracking.module';

/**
 * Orders: checkout, the customer's history, and the Employee Dashboard queue.
 *
 * CartModule is imported for PricingService, so checkout charges using the exact
 * code that produced the quote. InventoryModule is imported so stock leaves the
 * shelf through the same ledger primitive a manual adjustment uses.
 * NotificationsModule is imported so a driver hears about an assignment the
 * moment it commits, rather than the next time they pull to refresh.
 * TrackingModule is imported so the customer's live map opens and closes with
 * the order's status, from the one place that status ever changes.
 *
 * OrdersManageController is registered first on purpose: Nest matches routes in
 * the order they are registered, and `orders/:id` would otherwise swallow
 * `orders/manage` and answer a staff request with a customer-only 403.
 */
@Module({
  imports: [CartModule, InventoryModule, NotificationsModule, TrackingModule],
  controllers: [
    OrdersManageController,
    DeliveryIssuesController,
    OrdersController,
    CouriersController,
  ],
  providers: [
    OrdersService,
    CheckoutService,
    CouriersService,
    DeliveryVerificationService,
    DeliveryIssuesService,
  ],
  exports: [OrdersService, CheckoutService, DeliveryVerificationService, DeliveryIssuesService],
})
export class OrdersModule {}
